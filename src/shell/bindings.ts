import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  bindingChangesOfMessage,
  bindingIdsOfMessage,
  BINDING_MESSAGE_KEY,
  BINDINGS_FILE,
  bindingsPath,
  changeCommitIds,
  commitChanges,
  commitLines,
  EMPTY_TABLE,
  mergeTables,
  parseBindingLines,
  RECORD_TRAILER_KEY,
  type BindingLine,
  type BindingTable,
  type CodeCommit,
} from "../core/binding.ts";
import { RECORDS, twinRef } from "../core/store.ts";
import { replaceFile } from "./fs/io.ts";
import { readGit } from "./code-tree.ts";
import {
  artifactsAt,
  recordsHere,
  refValueOf,
  signatureOf,
  storeFolderOf,
  storeFolderPath,
  storeTwinNames,
  type GitRun,
} from "./store.ts";
import { withWriterLock, type BindingsAppended, type Held } from "./writer.ts";

/** How long a reader that refreshed the index waits for the lock to write it. */
const INDEX_LOCK_MS = 50;

/*
 * The index's answer to which record a code commit belongs to (J-252,
 * rulings 5 and 34; N-77, section 5, statement 7): local files, derived,
 * kept by the change so that what a commit writes and what a hook reads is
 * bounded by the change in hand and never by the lines the store holds.
 * Under the store's `local/derived/bindings/`:
 *
 * - `changes/<change>.json`, one change's lines on each twin, the record
 *   commits that appended them and the code commits the hooks saw made;
 * - `commits/<xx>/<rest>` and `records/<xx>/<rest>`, the changes whose lines
 *   name a code commit, or that a record commit appended lines of, one id a
 *   line, so a hook finds a commit's change with no git process;
 * - `twins/<twin>`, the twin's commit each change's file was read at.
 *
 * A command refreshes each twin that moved since, through the store's git
 * handle, and reads every change's file; the writer moves the files of the
 * changes it appended lines of in place. Deleting the folder loses nothing:
 * the next command reads the twins again.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/**
 * One change's part of the index: its lines, each once however many twins
 * hold it, the ids each twin holds, each record commit's ids of its lines,
 * and the commit each prepared line made.
 */
interface Shard {
  readonly lines: readonly BindingLine[];
  readonly twins: Readonly<Record<string, readonly string[]>>;
  readonly records: Readonly<Record<string, readonly string[]>>;
  readonly made: Readonly<Record<string, string>>;
  /** The changes whose lines name a code commit this change's lines name, so a reader of this change reads theirs too. */
  readonly neighbours: readonly string[];
}

const EMPTY_SHARD: Shard = { lines: [], twins: {}, records: {}, made: {}, neighbours: [] };

const LINE_FIELDS = z.looseObject({ id: z.string(), change: z.string() });

const SHARD = z.object({
  v: z.literal(1),
  lines: z.array(LINE_FIELDS),
  twins: z.record(z.string(), z.array(z.string())),
  records: z.record(z.string(), z.array(z.string())).catch({}),
  made: z.record(z.string(), z.string()).catch({}),
  neighbours: z.array(z.string()).catch([]),
});

/** A path under the index's folder. */
function indexPath(store: string, ...parts: readonly string[]): string {
  return storeFolderPath(store, "bindings", ...parts);
}

/** A change's id as a file's name, where it is one; undefined for any other text, which names no file. */
function changeFile(change: string): string | undefined {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(change) && !change.includes("..")
    ? `${change}.json`
    : undefined;
}

/** A commit's file under a key folder, fanned out by its first two characters. */
function keyPath(store: string, kind: "commits" | "records", key: string): string | undefined {
  return /^[0-9a-f]{40,64}$/.test(key)
    ? indexPath(store, kind, key.slice(0, 2), key.slice(2))
    : undefined;
}

/**
 * Whether the store's index stands, for a command that skips its scan where
 * nothing moved since.
 * @param store the store's folder
 * @returns true where its folders of stamps and of changes are both there
 */
export function indexStands(store: string): boolean {
  // Its stamps and its changes' files both, since stamps over no files are read again (ruling 35).
  return existsSync(indexPath(store, "twins")) && existsSync(indexPath(store, "changes"));
}

/**
 * What this process read of the index's files in one reading, by their
 * paths, so one reading reads each file once (ruling 35): every reading
 * and every write of this module forgets it, so a long process, the
 * inspector's server, reads a commit made after it started.
 */
const READ_SHARDS = new Map<string, Shard>();
const READ_KEYS = new Map<string, readonly string[]>();

/** Forget what this process read of the index. */
function forget(): void {
  READ_SHARDS.clear();
  READ_KEYS.clear();
}

/** One change's part as last written, empty where none reads. */
function readShard(store: string, change: string): Shard {
  const path = indexPath(store, "changes", changeFile(change) ?? "");
  const known = READ_SHARDS.get(path);
  if (known !== undefined) return known;
  const shard = readShardFile(store, change);
  READ_SHARDS.set(path, shard);
  return shard;
}

/** One change's part read from its file. */
function readShardFile(store: string, change: string): Shard {
  const file = changeFile(change);
  if (file === undefined) return EMPTY_SHARD;
  try {
    const parsed = SHARD.safeParse(
      JSON.parse(readFileSync(indexPath(store, "changes", file), "utf8")),
    );
    if (!parsed.success) return EMPTY_SHARD;
    // Each line read again through the line's own form, so a line that does not read counts for nothing.
    const lines = parseBindingLines(
      parsed.data.lines.map((line) => JSON.stringify(line)).join("\n"),
    );
    return {
      lines,
      twins: parsed.data.twins,
      records: parsed.data.records,
      made: parsed.data.made,
      neighbours: parsed.data.neighbours,
    };
  } catch {
    return EMPTY_SHARD;
  }
}

/** Write one change's part; one that cannot be written is read from the twins by the next command. */
function writeShard(store: string, change: string, shard: Shard): boolean {
  const file = changeFile(change);
  if (file === undefined) return true;
  forget();
  try {
    mkdirSync(indexPath(store, "changes"), { recursive: true });
  } catch {
    return false;
  }
  const path = indexPath(store, "changes", file);
  return replaceFile(path, `${JSON.stringify({ v: 1, ...shard })}\n`)._tag === "ok";
}

/** The changes a key's file names, none where it names none. */
function keyChanges(store: string, kind: "commits" | "records", key: string): readonly string[] {
  const path = keyPath(store, kind, key);
  if (path === undefined) return [];
  const known = READ_KEYS.get(path);
  if (known !== undefined) return known;
  let changes: readonly string[];
  try {
    changes = readFileSync(path, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => changeFile(line) !== undefined);
  } catch {
    changes = [];
  }
  READ_KEYS.set(path, changes);
  return changes;
}

/** Name a change in a key's file, where it is not named yet; a code commit two changes' lines name makes them neighbours. */
function noteKey(store: string, kind: "commits" | "records", key: string, change: string): boolean {
  const path = keyPath(store, kind, key);
  if (path === undefined || changeFile(change) === undefined) return true;
  const known = keyChanges(store, kind, key);
  let written = true;
  if (!known.includes(change)) {
    forget();
    try {
      mkdirSync(join(path, ".."), { recursive: true });
      written = replaceFile(path, `${[...known, change].join("\n")}\n`)._tag === "ok";
    } catch {
      written = false;
    }
  }
  // Two changes whose lines name one code commit are each other's neighbours, written again where one was lost (ruling 35).
  if (kind === "commits")
    for (const other of known.filter((each) => each !== change))
      written = neighbour(store, change, other) && neighbour(store, other, change) && written;
  return written;
}

/** Name another change among a change's neighbours, in its file, where it is not named yet. */
function neighbour(store: string, change: string, other: string): boolean {
  forget();
  const shard = readShard(store, change);
  if (shard.neighbours.includes(other)) return true;
  return writeShard(store, change, { ...shard, neighbours: [...shard.neighbours, other] });
}

/** Each code commit and record commit a part names, noted in its key's file. */
function noteKeys(store: string, change: string, shard: Shard): boolean {
  let written = true;
  for (const line of shard.lines)
    if (line.commit !== null) written = noteKey(store, "commits", line.commit, change) && written;
  for (const commit of Object.values(shard.made))
    written = noteKey(store, "commits", commit, change) && written;
  for (const record of Object.keys(shard.records))
    written = noteKey(store, "records", record, change) && written;
  return written;
}

/** A twin's name as a file's: every character a path cannot hold escaped. */
function twinFile(twin: string): string {
  return encodeURIComponent(twin);
}

/** The twin's commit the index was read at, "" where none was. */
function readStamp(store: string, twin: string): string {
  try {
    return readFileSync(indexPath(store, "twins", twinFile(twin)), "utf8").trim();
  } catch {
    return "";
  }
}

/** Every twin's stamp the index holds. */
function readStamps(store: string): Readonly<Record<string, string>> {
  let names: string[];
  try {
    names = readdirSync(indexPath(store, "twins"));
  } catch {
    return {};
  }
  return Object.fromEntries(
    names.flatMap((name) => {
      try {
        return [[decodeURIComponent(name), readStamp(store, decodeURIComponent(name))] as const];
      } catch {
        return [];
      }
    }),
  );
}

/** Write a twin's stamp, or remove it where the twin no longer stands. */
function writeStamp(store: string, twin: string, stamp: string | undefined): boolean {
  forget();
  const path = indexPath(store, "twins", twinFile(twin));
  try {
    if (stamp === undefined) {
      rmSync(path, { force: true });
      return true;
    }
    mkdirSync(indexPath(store, "twins"), { recursive: true });
    return replaceFile(path, `${stamp}\n`)._tag === "ok";
  } catch {
    return false;
  }
}

/** Every change's part the index holds, by the change. */
function readShards(store: string): ReadonlyMap<string, Shard> {
  let names: string[];
  try {
    names = readdirSync(indexPath(store, "changes"));
  } catch {
    return new Map();
  }
  return new Map(
    names
      .filter((name) => name.endsWith(".json"))
      .map((name) => {
        const change = name.slice(0, -".json".length);
        return [change, readShard(store, change)] as const;
      }),
  );
}

/** A table from the parts of the changes given. */
function tableOfShards(shards: ReadonlyMap<string, Shard>): BindingTable {
  return mergeTables(
    [...shards].map(([change, shard]) => ({
      lines: new Map([[change, shard.lines]]),
      records: new Map(Object.entries(shard.records)),
      made: new Map(Object.entries(shard.made)),
    })),
  );
}

/** A part with one twin's lines of it added, each line once, and the record commit's ids of them. */
function withLines(
  shard: Shard,
  twin: string,
  record: string,
  lines: readonly BindingLine[],
): Shard {
  const held = new Set(shard.lines.map((line) => line.id));
  const onTwin = shard.twins[twin] ?? [];
  return {
    lines: [...shard.lines, ...lines.filter((line) => !held.has(line.id))],
    twins: { ...shard.twins, [twin]: [...new Set([...onTwin, ...lines.map((line) => line.id)])] },
    records: {
      ...shard.records,
      [record]: [...new Set([...(shard.records[record] ?? []), ...lines.map((line) => line.id)])],
    },
    made: shard.made,
    neighbours: shard.neighbours,
  };
}

/**
 * Note in the index the code commit the hooks saw made from a prepared
 * line, with no git process (J-252, ruling 12), so a hook's reading ties it
 * before the next command writes its bound line, under the store's lock
 * (ruling 29); only the change's own files are written (ruling 34).
 * @param held proof that the store's lock is held
 * @param change the prepared line's change
 * @param line the prepared line's id
 * @param commit the code commit
 */
export function noteMade(held: Held, change: string, line: string, commit: string): void {
  // A writer reads afresh under the lock, never what this process read before it.
  forget();
  const shard = readShard(held.store, change);
  writeShard(held.store, change, { ...shard, made: { ...shard.made, [line]: commit } });
  noteKey(held.store, "commits", commit, change);
}

/**
 * Move the index on after the writer appended binding lines on a twin, with
 * no git process, under the store's lock (ruling 29): the lines and the
 * record commit added to the files of their changes alone (ruling 34), and
 * the twin's stamp moved where it stood at the parent.
 * @param held proof that the store's lock is held
 * @param parent the twin's commit the lines were appended on
 * @param appended what the writer appended
 */
export function noteAppended(held: Held, parent: string, appended: BindingsAppended): void {
  const { store } = held;
  forget();
  // The changes' files and their keys first, the twin's stamp last and only where each write before it
  // succeeded, so a kill or a failed write leaves the index behind the twin and never ahead (ruling 35).
  let written = true;
  for (const change of new Set(appended.lines.map((line) => line.change))) {
    const lines = appended.lines.filter((line) => line.change === change);
    const shard = withLines(readShard(store, change), appended.twin, appended.record, lines);
    written = writeShard(store, change, shard) && written;
    written = noteKey(store, "records", appended.record, change) && written;
    for (const line of lines)
      if (line.commit !== null) written = noteKey(store, "commits", line.commit, change) && written;
  }
  if (written && readStamp(store, appended.twin) === parent)
    written = writeStamp(store, appended.twin, appended.record);
}

/** The twins a store holds, its own by their branch names and the fetched ones by their whole refs (J-254, ruling 14), read by one git process. */
function storeTwins(store: string): readonly string[] {
  return storeTwinNames(store);
}

/** Each change's bindings file at a twin's commit, read by two git processes: the paths, then their texts. */
function filesAt(store: string, commit: string, changes?: readonly string[]): TwinRead["lines"] {
  const git = artifactsAt(store);
  const listed =
    changes ??
    git
      .text(["ls-tree", "-r", "--name-only", commit, "--", `${RECORDS.ledger}/`], QUIET)
      .split("\n")
      .flatMap((path) => {
        const match = new RegExp(`^${RECORDS.ledger}/([^/]+)/${BINDINGS_FILE}$`).exec(path.trim());
        return match?.[1] === undefined ? [] : [match[1]];
      });
  if (listed.length === 0) return {};
  const names = listed.map((change) => `${commit}:${bindingsPath(change)}`);
  const out = git.bytes(["cat-file", "--batch"], {
    ...QUIET,
    input: `${names.join("\n")}\n`,
    maxBuffer: 256 * 1024 * 1024,
  });
  const found: Record<string, readonly BindingLine[]> = {};
  let at = 0;
  for (const change of listed) {
    const newline = out.indexOf(10, at);
    if (newline === -1) break;
    const header = out.subarray(at, newline).toString("utf8").split(" ");
    at = newline + 1;
    if (header.length !== 3) {
      found[change] = [];
      continue;
    }
    const length = Number.parseInt(header[2] ?? "", 10);
    found[change] = parseBindingLines(out.subarray(at, at + length).toString("utf8"));
    at += length + 1;
  }
  return found;
}

/** The record commits a range of a twin's history holds, each with the binding lines its message names, and the changes those lines are of. */
interface RecordsRead {
  readonly records: Readonly<Record<string, readonly string[]>>;
  readonly changes: readonly string[];
}

/** The record commits of a range of a twin's history, read by one git process. */
function recordsIn(store: string, range: readonly string[]): RecordsRead {
  const listed = artifactsAt(store).text(
    ["log", "--format=%x1e%H%x00%B", `--grep=^${BINDING_MESSAGE_KEY}:`, ...range],
    QUIET,
  );
  const records: Record<string, readonly string[]> = {};
  const changes = new Set<string>();
  for (const entry of listed.split("\x1e")) {
    const [hash, message = ""] = entry.split("\0");
    if (hash === undefined || !/^[0-9a-f]{40,64}$/.test(hash.trim())) continue;
    records[hash.trim()] = bindingIdsOfMessage(message);
    for (const change of bindingChangesOfMessage(message)) changes.add(change);
  }
  return { records, changes: [...changes] };
}

/** Whether one commit of the store holds another in its history. */
function ancestorIn(store: string, older: string, newer: string): boolean {
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", older, newer], QUIET);
    return true;
  } catch {
    return false;
  }
}

/** One twin's lines of each change, and its record commits' ids, read again where its commit moved since the stamp. */
interface TwinRead {
  /** Each change read, with its lines on the twin; a change not named keeps what the index held. */
  readonly lines: Readonly<Record<string, readonly BindingLine[]>>;
  readonly records: Readonly<Record<string, readonly string[]>>;
  /** True where the whole twin was read, so a change it no longer holds lines of loses its lines there. */
  readonly whole: boolean;
}

/**
 * A twin read again where its commit moved since the index's stamp: the
 * record commits since the stamp, and each change whose lines they appended
 * read again; the whole twin read where the stamp is no ancestor.
 */
function twinAt(store: string, tip: string, stamp: string): TwinRead {
  if (stamp !== "" && ancestorIn(store, stamp, tip)) {
    const since = recordsIn(store, [`${stamp}..${tip}`]);
    return {
      lines: since.changes.length === 0 ? {} : filesAt(store, tip, since.changes),
      records: since.records,
      whole: false,
    };
  }
  return { lines: filesAt(store, tip), records: recordsIn(store, [tip]).records, whole: true };
}

/** A part with one twin's lines replaced by those read, or dropped where the twin holds none of them. */
function withTwin(
  shard: Shard,
  twin: string,
  lines: readonly BindingLine[] | undefined,
  records: Readonly<Record<string, readonly string[]>>,
): Shard {
  const twins = { ...shard.twins };
  if (lines === undefined) delete twins[twin];
  else twins[twin] = lines.map((line) => line.id);
  const ids = new Set((lines ?? []).map((line) => line.id));
  const own = Object.entries(records).flatMap(([record, listed]) => {
    const kept = listed.filter((id) => ids.has(id));
    return kept.length === 0 ? [] : [[record, kept] as const];
  });
  // A line stays while some twin holds it; one no twin holds any longer leaves the part.
  const standing = new Set(Object.values(twins).flat());
  const held = new Set(shard.lines.map((line) => line.id));
  const kept = [...shard.lines, ...(lines ?? []).filter((line) => !held.has(line.id))].filter(
    (line) => standing.has(line.id),
  );
  return {
    lines: kept,
    twins,
    records: { ...shard.records, ...Object.fromEntries(own) },
    made: shard.made,
    neighbours: shard.neighbours,
  };
}

/** Whether two runs of ids are the same in the same order. */
function sameIds(
  one: readonly string[] | undefined,
  other: readonly string[] | undefined,
): boolean {
  if (one === undefined || other === undefined) return one === other;
  return one.length === other.length && one.every((id, at) => id === other[at]);
}

/** Whether two parts name the same record commits. */
function sameRecords(one: Shard, other: Shard): boolean {
  return Object.keys(one.records).length === Object.keys(other.records).length;
}

/**
 * The index refreshed from the twins, for a command (J-252, ruling 16):
 * each twin of the store whose commit moved since the index's stamp read
 * again through git, a twin that no longer stands dropped, and the files of
 * the changes that moved written where they changed, under the store's lock
 * (ruling 29).
 * @param store the store's folder
 * @param held proof that the caller holds the store's lock, where it does
 * @param rebuild true to read every twin whole and lay the index again
 * @returns the table
 */
export function refreshedTable(store: string, held?: Held, rebuild = false): BindingTable {
  forget();
  // An index whose changes' files are gone is read again whole from the twins, never trusted (ruling 35).
  const whole = rebuild || !existsSync(indexPath(store, "changes"));
  const stamps = whole ? {} : readStamps(store);
  const shards = new Map(whole ? [] : readShards(store));
  // Every change a twin's reading reaches has its keys and neighbours written, changed or not (ruling 35).
  const reached = new Set<string>();
  const changed = new Set<string>();
  const nextStamps = new Map<string, string | undefined>();
  const standing = new Set<string>();
  for (const twin of storeTwins(store)) {
    const tip = refValueOf(store, twinRef(twin));
    if (tip === undefined) continue;
    standing.add(twin);
    const stamp = stamps[twin] ?? "";
    if (stamp === tip) continue;
    try {
      const read = twinAt(store, tip, stamp);
      const touched = read.whole
        ? new Set([...shards.keys(), ...Object.keys(read.lines)])
        : new Set(Object.keys(read.lines));
      for (const change of touched) reached.add(change);
      for (const change of touched) {
        const prior = shards.get(change) ?? EMPTY_SHARD;
        const next = withTwin(prior, twin, read.lines[change], read.records);
        // A change whose lines and records on the twin read as the index held them is not written again.
        if (sameIds(prior.twins[twin], next.twins[twin]) && sameRecords(prior, next)) continue;
        shards.set(change, next);
        changed.add(change);
      }
      nextStamps.set(twin, tip);
    } catch {
      // A twin that does not read keeps what the index held.
    }
  }
  for (const twin of Object.keys(stamps).filter((each) => !standing.has(each))) {
    for (const [change, shard] of shards)
      if (shard.twins[twin] !== undefined) {
        shards.set(change, withTwin(shard, twin, undefined, {}));
        changed.add(change);
      }
    nextStamps.set(twin, undefined);
  }
  // Written under the store's lock (ruling 29): the caller's, else a brief one of its own, and where that is
  // busy left for the next command, since it is derived; each change's made notes read again under it.
  const write = (): void => {
    forget();
    // A rebuild lays the folder again from nothing, so no file of the old reading stays behind; the hooks'
    // notes of commits made, which no twin holds, are kept.
    const before = whole ? readShards(store) : new Map<string, Shard>();
    if (whole) rmSync(indexPath(store), { recursive: true, force: true });
    let written = true;
    for (const change of new Set([...changed, ...reached])) {
      const shard = shards.get(change) ?? EMPTY_SHARD;
      const onDisk = whole ? (before.get(change) ?? EMPTY_SHARD) : readShard(store, change);
      const next = {
        ...shard,
        made: { ...onDisk.made, ...shard.made },
        neighbours: [...new Set([...onDisk.neighbours, ...shard.neighbours])],
      };
      if (changed.has(change)) written = writeShard(store, change, next) && written;
      written = noteKeys(store, change, next) && written;
    }
    // The stamps last, and only where every file before them was written (ruling 35); a reading of no
    // change leaves its changes' folder standing, so the next command finds the index whole (J-254, ruling 24).
    if (written) {
      try {
        mkdirSync(indexPath(store, "changes"), { recursive: true });
      } catch {
        // The next command reads the twins again.
      }
      for (const [twin, stamp] of nextStamps) writeStamp(store, twin, stamp);
    }
  };
  if (whole || changed.size > 0 || nextStamps.size > 0 || reached.size > 0) {
    if (held !== undefined) write();
    else withWriterLock(store, write, INDEX_LOCK_MS);
  }
  return tableOfShards(shards);
}

/**
 * The twins that hold each binding line, by the line's id, as the index
 * last read them, with no git process (J-253, ruling 9): what the follow
 * reads to know which twin holds a line of a commit the code now holds.
 * @param store the store's folder
 * @returns each line's twins
 */
export function lineTwins(store: string): ReadonlyMap<string, readonly string[]> {
  forget();
  const twins = new Map<string, string[]>();
  for (const shard of readShards(store).values())
    for (const [twin, ids] of Object.entries(shard.twins))
      for (const id of ids) twins.set(id, [...(twins.get(id) ?? []), twin]);
  return twins;
}

/** The store of a code checkout, named by its settings' pair; undefined where it is unpaired. */
function storeOfCheckout(root: string): string | undefined {
  const here = recordsHere(root);
  if (here !== undefined) return here.store;
  const signature = signatureOf(root);
  return signature === undefined ? undefined : storeFolderOf(root, signature);
}

/**
 * The bindings table of a code checkout's store: refreshed from the twins
 * for a command, or as the index last held it, with no git process.
 * @param root the code checkout's root
 * @param fresh true for a command, which reads each twin that moved
 * @returns the table, empty for an unpaired workspace
 */
export function bindingTable(root: string, fresh: boolean): BindingTable {
  const store = storeOfCheckout(root);
  if (store === undefined) return EMPTY_TABLE;
  if (fresh) return refreshedTable(store);
  // What a process read is kept for one reading, never its life (ruling 35).
  forget();
  return tableOfShards(readShards(store));
}

/** What a hook's reading of the index reaches: changes by their ids, the changes whose lines name code commits, and those record commits appended lines of. */
export interface IndexReach {
  readonly changes?: Iterable<string>;
  readonly commits?: Iterable<string>;
  readonly records?: Iterable<string>;
}

/**
 * The bindings table a hook reads (ruling 34), with no git process and
 * bounded by the changes in hand: the files of the changes named, of those
 * whose lines name the code commits given and of those the record commits
 * given appended lines of, and, so that a later line of another change
 * that ties one of their commits is not missed, of each change whose lines
 * name a commit of theirs.
 * @param root the code checkout's root
 * @param reach what the reading reaches
 * @returns the table, empty for an unpaired workspace
 */
export function scopedTable(root: string, reach: IndexReach): BindingTable {
  const store = storeOfCheckout(root);
  return store === undefined ? EMPTY_TABLE : storeScopedTable(store, reach);
}

/**
 * {@link scopedTable} over a store's folder.
 * @param store the store's folder
 * @param reach what the reading reaches
 * @returns the table
 */
export function storeScopedTable(store: string, reach: IndexReach): BindingTable {
  // What a process read is kept for one reading, never its life (ruling 35).
  forget();
  return scopedRead(store, reach);
}

/** A scoped reading over what this reading already read of the index. */
function scopedRead(store: string, reach: IndexReach): BindingTable {
  const wanted = new Set(reach.changes ?? []);
  for (const commit of reach.commits ?? [])
    for (const change of keyChanges(store, "commits", commit)) wanted.add(change);
  for (const record of reach.records ?? [])
    for (const change of keyChanges(store, "records", record)) wanted.add(change);
  const shards = new Map([...wanted].map((change) => [change, readShard(store, change)] as const));
  // A change whose lines name one of their commits, as a hand's binding over another change's, is read with them.
  const others = new Set<string>();
  for (const shard of shards.values())
    for (const other of shard.neighbours) if (!shards.has(other)) others.add(other);
  for (const change of others) shards.set(change, readShard(store, change));
  return tableOfShards(shards);
}

/**
 * The table a hook reads for a run of code commits on a branch (ruling 34):
 * the files of the branch's changes first, and those of the commits they
 * leave untied, by each commit's and its record's key, so a branch's own
 * commits cost no key's file read.
 * @param root the code checkout's root
 * @param changes the branch's changes
 * @param commits the code commits
 * @returns the table, empty for an unpaired workspace
 */
export function commitsTable(
  root: string,
  changes: ReadonlySet<string>,
  commits: readonly CodeCommit[],
): BindingTable {
  const store = storeOfCheckout(root);
  if (store === undefined) return EMPTY_TABLE;
  forget();
  const own = scopedRead(store, { changes });
  const tied = commitLines(own);
  const untied = commits.filter((commit) => !tied.has(commit.hash));
  if (untied.length === 0) return own;
  return scopedRead(store, {
    changes,
    commits: untied.map((commit) => commit.hash),
    records: untied.flatMap((commit) => (commit.record === undefined ? [] : [commit.record])),
  });
}

/**
 * The bindings table read from the twins themselves, the index laid again
 * from them where the store's lock is free (ruling 35): what `greenline
 * bindings --check` judges, so a fault it reports is the twins' own.
 * @param root the code checkout's root
 * @returns the table, empty for an unpaired workspace
 */
export function rebuiltBindingTable(root: string): BindingTable {
  const store = storeOfCheckout(root);
  return store === undefined ? EMPTY_TABLE : refreshedTable(store, undefined, true);
}

/**
 * Whether the index holds the lines a record commit appended, read with no git process.
 * @param store the store's folder
 * @param record the record commit
 * @returns true where a change's file names it
 */
export function recordIndexed(store: string, record: string): boolean {
  return keyChanges(store, "records", record).length > 0;
}

/**
 * Whether the store holds a commit, for a code commit whose trailer names a
 * record commit: one the store does not hold is loose (N-77, section 10,
 * statement 7).
 * @param root the code checkout's root
 * @returns the reader
 */
export function recordHeld(root: string): (record: string) => boolean {
  const store = storeOfCheckout(root);
  return (record) => {
    if (store === undefined || !/^[0-9a-f]{40,64}$/.test(record)) return false;
    try {
      artifactsAt(store).text(["cat-file", "-e", `${record}^{commit}`], QUIET);
      return true;
    } catch {
      return false;
    }
  };
}

/**
 * The code commits of a change, found by their bindings and never by a
 * trailer alone (ruling 14): each commit a line of the change ties to it,
 * in the order written, newest last.
 * @param root the code checkout's root
 * @param change the change
 * @param fresh true for a command
 * @returns the commits
 */
export function bindingCommitsOf(root: string, change: string, fresh: boolean): readonly string[] {
  // A hook's or a reader's reading takes the change's own file and those that tie its commits (ruling 34).
  return changeCommitIds(
    fresh ? bindingTable(root, true) : scopedTable(root, { changes: [change] }),
    change,
  );
}

/**
 * Each bound commit's change, by the commit, for a reader that maps many
 * commits at once.
 * @param root the code checkout's root
 * @param fresh true for a command
 * @returns the change of each tied commit
 */
export function boundChanges(root: string, fresh: boolean): ReadonlyMap<string, string> {
  return commitChanges(bindingTable(root, fresh));
}

/** The format of a code commit as the binding reads it: id, tree, parents and the record trailer. */
export const CODE_COMMIT_FORMAT: string = `%H%x00%T%x00%P%x00%(trailers:key=${RECORD_TRAILER_KEY},valueonly,separator=%x1f)`;

/**
 * A code commit's fields from one line of {@link CODE_COMMIT_FORMAT}.
 * @param line the line
 * @returns the commit, or undefined where the line does not read
 */
export function codeCommitOfLine(line: string): CodeCommit | undefined {
  const [hash = "", tree = "", parents = "", records = ""] = line.split("\0");
  if (!/^[0-9a-f]{40,64}$/.test(hash.trim())) return undefined;
  const record = records
    .split("\x1f")
    .map((value) => value.trim())
    .find((value) => /^[0-9a-f]{40,64}$/.test(value));
  return {
    hash: hash.trim(),
    tree: tree.trim(),
    parents: parents.split(" ").filter((parent) => parent !== ""),
    record,
  };
}

/**
 * Code commits read by one git process, each as the binding reads it.
 * @param root the code checkout's root
 * @param args the log's revisions and options after the format
 * @returns the commits, in git's order
 */
export function codeCommits(root: string, args: readonly string[]): readonly CodeCommit[] {
  const read = readGit(root, ["log", `--format=${CODE_COMMIT_FORMAT}`, ...args]);
  if (read._tag === "err") return [];
  return read.value.split("\n").flatMap((line) => {
    const commit = codeCommitOfLine(line);
    return commit === undefined ? [] : [commit];
  });
}
