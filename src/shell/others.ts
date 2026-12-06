import { mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  authorshipOf,
  bookBlocksAdded,
  gainedEntries,
  filesOfOthers,
  NOTHING_TOLD,
  othersLine,
  othersReport,
  parseOthersIndex,
  parsePersonFile,
  parseTold,
  personPath,
  untoldDecisions,
  decisionLine,
  DECISIONS_KEPT,
  writeLines,
  type Authorship,
  type DecisionEntry,
  type PersonFile,
  type OtherChange,
  type OtherClaim,
  type OthersIndex,
  type OthersReport,
  type Person,
  type Told,
} from "../core/others.ts";
import { CLAIM_FILE, FETCHED_PREFIX, parseClaim } from "../core/remote.ts";
import { RECORDS } from "../core/store.ts";
import { personHere } from "./authorship.ts";
import { replaceFile } from "./fs/io.ts";
import { personalHandle } from "./settings.ts";
import {
  artifactsAt,
  checkoutPaths,
  recordsHere,
  refValueOf,
  storeFolderPath,
  type GitRun,
} from "./store.ts";

/*
 * Other people, the shell half (J-255, rulings 13 to 17 and 21): the one
 * reader of other people's twin claims and twins, run at a command's follow
 * after a fetch, which writes what an agent may know of them into the
 * store's derived index; and every reader of that index, each with no git
 * process, so a hook's event reads the index alone and never another twin
 * (N-77, section 5, statement 6). A twin whose tip did not move is not
 * read again. What each checkout was told is kept beside it, so a decision
 * and a write's overlap are named once.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** The states of a change that is no longer open. */
const CLOSED = new Set(["done", "dropped"]);

/**
 * The index of other people, read with no git process.
 * @param store the store's folder
 * @returns the index, or undefined where no reading was made
 */
function othersIndexOf(store: string): OthersIndex | undefined {
  try {
    return parseOthersIndex(readFileSync(storeFolderPath(store, "others"), "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * What a checkout was told of other people, read with no git process.
 * @param store the store's folder
 * @param checkout the checkout's name
 * @returns what was told
 */
function toldOf(store: string, checkout: string): Told {
  try {
    return parseTold(readFileSync(storeFolderPath(store, "told", `${checkout}.json`), "utf8"));
  } catch {
    return NOTHING_TOLD;
  }
}

/** Keep what a checkout was told; a note not written leaves the line to be said again. */
function noteTold(store: string, checkout: string, told: Told): void {
  try {
    mkdirSync(storeFolderPath(store, "told"), { recursive: true });
    void replaceFile(
      storeFolderPath(store, "told", `${checkout}.json`),
      `${JSON.stringify(told, null, 2)}\n`,
    );
  } catch {
    // Told again at the next reading.
  }
}

/** The store's checkouts, by name. */
function checkoutsOf(store: string): ReadonlySet<string> {
  return new Set(Object.keys(checkoutPaths(store)));
}

/** One fetched ref the reader reads: its name, commit, commit time and trailers. */
interface FetchedRef {
  readonly ref: string;
  readonly tip: string;
  readonly at: string;
  readonly trailers: Person;
}

/** The fetched claims, twins and `main` of the artifacts remote, read by one git process. */
function fetchedRefs(store: string): readonly FetchedRef[] {
  let listed: string;
  try {
    listed = artifactsAt(store).text(
      [
        "for-each-ref",
        "--format=%(refname)%01%(objectname)%01%(committerdate:iso-strict)%01%(contents)%02",
        `${FETCHED_PREFIX}claim/`,
        `${FETCHED_PREFIX}twin/`,
        `${FETCHED_PREFIX}main`,
      ],
      { ...QUIET, maxBuffer: 64 * 1024 * 1024 },
    );
  } catch {
    return [];
  }
  return listed.split("\u0002").flatMap((entry) => {
    const [ref, tip, at, message] = entry.replace(/^\n/, "").split("\u0001");
    if (ref === undefined || tip === undefined || ref === "") return [];
    const said = authorshipOf(message ?? "");
    return [{ ref, tip, at: at ?? "", trailers: { handle: said.handle, name: said.name } }];
  });
}

/** Blobs by their names, `<commit>:<path>`, read by one git process; a name that does not stand is left out. */
function blobs(store: string, names: readonly string[]): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  if (names.length === 0) return found;
  let out: Buffer;
  try {
    out = artifactsAt(store).bytes(["cat-file", "--batch"], {
      ...QUIET,
      input: `${names.join("\n")}\n`,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return found;
  }
  let at = 0;
  for (const name of names) {
    const newline = out.indexOf(10, at);
    if (newline === -1) break;
    const header = out.subarray(at, newline).toString("utf8").split(" ");
    at = newline + 1;
    if (header.length !== 3) continue;
    const length = Number.parseInt(header[2] ?? "", 10);
    found.set(name, out.subarray(at, at + length).toString("utf8"));
    at += length + 1;
  }
  return found;
}

/** The change records a twin's tip holds, by their paths, read by one git process. */
function recordPaths(store: string, tip: string): readonly string[] {
  try {
    return artifactsAt(store)
      .text(["ls-tree", "--name-only", `${tip}:${RECORDS.ledger}`], QUIET)
      .split("\n")
      .map((name) => name.trim())
      .filter((name) => name.endsWith(".md"))
      .map((name) => `${RECORDS.ledger}/${name}`);
  } catch {
    return [];
  }
}

/**
 * Who last wrote each change record a twin's tip holds (ruling 20): the
 * trailers of the newest commit, merges left out, that touched it, read by
 * one git process; a record whose commits carry none is left out.
 * @param store the store's folder
 * @param tip the twin's tip
 * @returns each record's author by its path
 */
function recordAuthors(store: string, tip: string): ReadonlyMap<string, Person> {
  const found = new Map<string, Person>();
  for (const [path, last] of lastWriters(store, tip, [`${RECORDS.ledger}/`], true))
    if (path.endsWith(".md")) found.set(path, { handle: last.by.handle, name: last.by.name });
  return found;
}

/** Who last wrote a path on a twin: the trailers of the newest commit that touched it, and that commit's place in the log, 0 the newest. */
export interface LastWrite {
  readonly by: Authorship;
  readonly order: number;
}

/**
 * Who last wrote each path under some folders of a twin (ruling 20; J-256,
 * rulings 11 and 12): the writer's trailers of the newest commit, merges
 * left out, that touched it, read by one git process. With `signed`, a
 * commit that carries no trailer is passed over, as an open change on
 * another's twin is told; without it, such a commit is the path's last, its
 * author not recorded.
 * @param store the store's folder
 * @param tip the twin's tip
 * @param folders the folders of the artifacts' tree read
 * @param signed whether only a commit with a trailer counts
 * @returns each path's last write, by the path
 */
export function lastWriters(
  store: string,
  tip: string,
  folders: readonly string[],
  signed: boolean,
): ReadonlyMap<string, LastWrite> {
  const found = new Map<string, LastWrite>();
  let log: string;
  try {
    log = artifactsAt(store).text(
      ["log", "--no-merges", "--format=%x01%B%x02", "--name-only", tip, "--", ...folders],
      { ...QUIET, maxBuffer: 256 * 1024 * 1024 },
    );
  } catch {
    return found;
  }
  let order = 0;
  for (const chunk of log.split("\u0001")) {
    const [message, names] = chunk.split("\u0002");
    if (names === undefined) continue;
    const by = authorshipOf(message ?? "");
    order += 1;
    if (signed && by.handle === undefined && by.name === undefined) continue;
    for (const path of names.split("\n").map((name) => name.trim()))
      if (path !== "" && !found.has(path)) found.set(path, { by, order });
  }
  return found;
}

/** One handle claimed on the artifacts' `main`, `people/<handle>.json` (J-255, ruling 10). */
export interface PeopleFile extends PersonFile {
  /** Its path in the artifacts' tree. */
  readonly path: string;
}

/**
 * The handles claimed on the artifacts' `main` as the store holds it, the
 * fetched `main` where one stands, else its own (J-256, ruling 13): each
 * `people/<handle>.json` that reads, read by two git processes.
 * @param store the store's folder
 * @returns the claims, by handle
 */
export function peopleClaimed(store: string): readonly PeopleFile[] {
  const main = refValueOf(store, `${FETCHED_PREFIX}main`) ?? refValueOf(store, "refs/heads/main");
  if (main === undefined) return [];
  let names: readonly string[];
  try {
    names = artifactsAt(store)
      .text(["ls-tree", "--name-only", `${main}:people`], QUIET)
      .split("\n")
      .map((name) => name.trim())
      .filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const texts = blobs(
    store,
    names.map((name) => `${main}:people/${name}`),
  );
  return names
    .flatMap((name) => {
      const file = parsePersonFile(texts.get(`${main}:people/${name}`) ?? "");
      return file === undefined || `${file.handle}.json` !== name
        ? []
        : [{ ...file, path: personPath(file.handle) }];
    })
    .sort((a, b) => (a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0));
}

/** A record's state, from its front matter. */
function stateOfText(text: string): string {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  return /^state:\s*"?([^"\s]+)"?\s*$/m.exec(front)?.[1] ?? "unknown";
}

/** The lines of context each commit's diff of the book carries: more than a book holds, so the diff shows it whole. */
const BOOK_CONTEXT = 1_000_000;

/**
 * The entries the decisions book gained on the fetched `main` between two
 * of its commits (ruling 21), each with the author its commit carries, read
 * by one git process, each commit's diff carrying the book whole.
 * @param store the store's folder
 * @param from the commit last read
 * @param to the fetched tip
 * @returns the entries, oldest first
 */
function bookGained(store: string, from: string, to: string): readonly DecisionEntry[] {
  let log: string;
  try {
    log = artifactsAt(store).text(
      [
        "log",
        "--reverse",
        "--no-merges",
        "--format=%x01%H%x02%cI%x02%B%x02",
        // No signature's lines and no colour among the diff's, whatever the person's git sets.
        "--no-show-signature",
        "--no-color",
        // The book whole as each commit's context, so an entry is read as its block (J-299, ruling 2).
        `--unified=${BOOK_CONTEXT}`,
        "-p",
        `${from}..${to}`,
        "--",
        RECORDS.decisions,
      ],
      { ...QUIET, maxBuffer: 64 * 1024 * 1024 },
    );
  } catch {
    return [];
  }
  const commits = log.split("\u0001").flatMap((chunk) => {
    const [commit, at, message, patch] = chunk.split("\u0002");
    if (commit === undefined || commit.trim() === "" || patch === undefined) return [];
    const said = authorshipOf(message ?? "");
    const facts = {
      author: { handle: said.handle, name: said.name },
      commit: commit.trim(),
      at: (at ?? "").trim(),
    };
    return [{ blocks: bookBlocksAdded(patch), facts }];
  });
  // An entry a later commit of this reading extended is named whole, once (J-299, ruling 2).
  return gainedEntries(commits).map(({ entry, facts }) => ({
    key: `${facts.commit}:${entry}`,
    entry,
    ...facts,
  }));
}

/**
 * The one reader of other people's twin claims and twins (ruling 13), run
 * at a command's follow after a fetch: for each claim its branch, its
 * holder, its files, since when and when this machine last saw its tip
 * move; for each twin another person holds its open changes by id and
 * state; the files this checkout's own claim would carry; and the entries
 * the decisions book gained on the fetched `main`. An unmoved claim or twin
 * is not read again. Written into the store's derived index; a reading that
 * fails leaves the last one standing.
 * @param store the store's folder
 * @param root the code checkout's root the follow runs in
 * @param claimFiles the files this checkout's own claim would carry, as the transport reads them
 * @param now the time now
 */
export function readOthers(
  store: string,
  root: string,
  claimFiles: (root: string) => readonly string[],
  now: Date = new Date(),
): void {
  try {
    const before = othersIndexOf(store);
    const refs = fetchedRefs(store);
    const stamp = now.toISOString();
    const checkouts = checkoutsOf(store);
    // Claims: a tip seen before keeps the time this machine first saw it.
    const claimRefs = refs.filter((ref) => ref.ref.startsWith(`${FETCHED_PREFIX}claim/`));
    const known = new Map((before?.claims ?? []).map((claim) => [claim.branch, claim]));
    const unread = claimRefs.filter(
      (ref) => known.get(ref.ref.slice(`${FETCHED_PREFIX}claim/`.length))?.tip !== ref.tip,
    );
    const files = blobs(
      store,
      unread.map((ref) => `${ref.tip}:${CLAIM_FILE}`),
    );
    const claims: OtherClaim[] = claimRefs.flatMap((ref) => {
      const branch = ref.ref.slice(`${FETCHED_PREFIX}claim/`.length);
      const prior = known.get(branch);
      const read =
        prior?.tip === ref.tip
          ? prior
          : (() => {
              const claim = parseClaim(files.get(`${ref.tip}:${CLAIM_FILE}`) ?? "");
              return claim === undefined
                ? undefined
                : {
                    branch,
                    holder: claim.holder,
                    files: claim.files,
                    since: claim.since,
                    tip: ref.tip,
                    seen: stamp,
                    own: false,
                  };
            })();
      if (read === undefined) return [];
      // A claim this store made, or one a checkout of it holds, is this person's own.
      const own =
        refValueOf(store, `refs/claims/${branch}`) === ref.tip || checkouts.has(read.holder.clone);
      return [{ ...read, own }];
    });
    const theirs = new Map(claims.filter((claim) => !claim.own).map((c) => [c.branch, c]));
    const ours = new Set(claims.filter((claim) => claim.own).map((claim) => claim.branch));
    // Twins: another person's are those whose branch this store's claim does not hold, nor a twin of this store with no claim.
    const twinRefs = refs.filter((ref) => {
      if (!ref.ref.startsWith(`${FETCHED_PREFIX}twin/`)) return false;
      const branch = ref.ref.slice(`${FETCHED_PREFIX}twin/`.length);
      if (ours.has(branch)) return false;
      return theirs.has(branch) || refValueOf(store, `refs/heads/twin/${branch}`) === undefined;
    });
    const twins: Record<string, string> = {};
    const changes: OtherChange[] = [];
    for (const ref of twinRefs) {
      const branch = ref.ref.slice(`${FETCHED_PREFIX}twin/`.length);
      twins[branch] = ref.tip;
      if (before?.twins[branch] === ref.tip) {
        changes.push(...before.changes.filter((change) => change.branch === branch));
        continue;
      }
      const holder = theirs.get(branch)?.holder;
      const author: Person =
        holder === undefined ? ref.trailers : { handle: holder.handle, name: holder.name };
      const paths = recordPaths(store, ref.tip);
      const authors =
        paths.length === 0 ? new Map<string, Person>() : recordAuthors(store, ref.tip);
      const texts = blobs(
        store,
        paths.map((path) => `${ref.tip}:${path}`),
      );
      for (const path of paths) {
        const state = stateOfText(texts.get(`${ref.tip}:${path}`) ?? "");
        if (CLOSED.has(state)) continue;
        changes.push({
          branch,
          id: path.slice(RECORDS.ledger.length + 1, -".md".length),
          state,
          // Who wrote the record, from its own commits' trailers, else the twin's holder (ruling 20).
          author: authors.get(path) ?? author,
          stamp: ref.at,
        });
      }
    }
    // This checkout's own claim's files, read only where another person's claim is known (ruling 14).
    const here = recordsHere(root);
    const noted = here === undefined ? [] : toldOf(store, here.name).written;
    const mine =
      here !== undefined && theirs.size > 0
        ? { ...before?.checkouts, [here.name]: claimFiles(root) }
        : { ...before?.checkouts };
    // The book's entries the fetched main gained since the last reading; the first reading starts from it.
    const main = refs.find((ref) => ref.ref === `${FETCHED_PREFIX}main`)?.tip;
    const gained =
      main === undefined || before?.main === undefined || before.main === main
        ? []
        : bookGained(store, before.main, main);
    const index: OthersIndex = {
      format: 1,
      read: stamp,
      me: personHere(root),
      claims,
      changes,
      twins,
      checkouts: mine,
      main: main ?? before?.main,
      decisions: [...(before?.decisions ?? []), ...gained].slice(-DECISIONS_KEPT),
    };
    mkdirSync(storeFolderPath(store, "derived"), { recursive: true });
    const written = replaceFile(
      storeFolderPath(store, "others"),
      `${JSON.stringify(index, null, 2)}\n`,
    );
    // The paths written before this reading began are in its files now, or no longer changed; a path a hook noted since stays (ruling 14; the review's finding 4).
    if (here !== undefined && written._tag === "ok" && noted.length > 0) {
      const told = toldOf(store, here.name);
      noteTold(store, here.name, {
        ...told,
        written: told.written.filter((path) => !noted.includes(path)),
      });
    }
  } catch {
    // The last reading stands; the next follow reads again.
  }
}

/**
 * The opening's lines of other people (rulings 15 and 21), read from the
 * index with no git process: the others' line while the index holds
 * another person's claim, and one line for each decision not yet told,
 * marked told where the opening is a turn's start.
 * @param root the code checkout's root
 * @param mark whether the lines are told now, at a turn's or a session's start
 * @param now the time now
 * @returns the lines, unindented
 */
export function othersOpeningLines(
  root: string,
  mark: boolean,
  now: Date = new Date(),
): readonly string[] {
  const here = recordsHere(root);
  if (here === undefined) return [];
  const index = othersIndexOf(here.store);
  if (index === undefined) return [];
  const told = toldOf(here.store, here.name);
  const line = othersLine(index, here.name, checkoutsOf(here.store), told, now);
  const decisions = untoldDecisions(index, told);
  if (mark && decisions.length > 0)
    noteTold(here.store, here.name, {
      ...told,
      decisions: [...told.decisions, ...decisions.map((entry) => entry.key)],
    });
  return [...(line === undefined ? [] : [line]), ...decisions.map(decisionLine)];
}

/**
 * The lines a write owes where another person's claim holds a path it
 * changed (ruling 15), once for each path and claim, read from the index
 * with no git process; the paths join this checkout's files for the
 * opening's overlap. Nothing is refused.
 * @param root the code checkout's root
 * @param paths the paths written, from the code's root
 * @param now the time now
 * @returns the lines, or undefined where none is owed
 */
export function othersAtWrite(
  root: string,
  paths: readonly string[],
  now: Date = new Date(),
): string | undefined {
  if (paths.length === 0) return undefined;
  const here = recordsHere(root);
  if (here === undefined) return undefined;
  const index = othersIndexOf(here.store);
  if (index === undefined || index.claims.every((claim) => claim.own)) return undefined;
  const told = toldOf(here.store, here.name);
  const owed = writeLines(index, checkoutsOf(here.store), told, paths, now);
  const written = [...new Set([...told.written, ...paths])];
  if (owed.keys.length > 0 || written.length !== told.written.length)
    noteTold(here.store, here.name, {
      ...told,
      writes: [...told.writes, ...owed.keys],
      written,
    });
  return owed.lines.length === 0 ? undefined : owed.lines.join("\n");
}

/** How far before a command's start a file's time still counts as its write, for a file system that keeps whole seconds, as the shell's other writes are read. */
const SHELL_WRITE_SLACK_MS = 1000;

/**
 * The lines a shell command owes where it changed a file another person's
 * claim holds (J-275, ruling 4): each file the others' claims hold whose
 * modification time falls at or after the command's start, read by file
 * reads with no git process, then told as a write tool's write is, once for
 * each path and claim; a file the command deleted is not seen. Nothing is
 * refused.
 * @param root the code checkout's root
 * @param since the command's start, in milliseconds since the epoch
 * @param now the time now
 * @returns the lines, or undefined where none is owed
 */
export function othersAtShell(
  root: string,
  since: number,
  now: Date = new Date(),
): string | undefined {
  const here = recordsHere(root);
  if (here === undefined) return undefined;
  const index = othersIndexOf(here.store);
  if (index === undefined) return undefined;
  const changed = filesOfOthers(index, checkoutsOf(here.store)).filter((path) => {
    try {
      return statSync(join(root, path)).mtimeMs >= since - SHELL_WRITE_SLACK_MS;
    } catch {
      return false;
    }
  });
  return othersAtWrite(root, changed, now);
}

/**
 * The others' line a save that stops a change prints (ruling 15): the
 * opening's, read from the index with no git process.
 * @param root the code checkout's root
 * @param now the time now
 * @returns the line, or undefined where no other claim is known
 */
export function othersAtStop(root: string, now: Date = new Date()): string | undefined {
  const here = recordsHere(root);
  if (here === undefined) return undefined;
  const index = othersIndexOf(here.store);
  if (index === undefined) return undefined;
  return othersLine(index, here.name, checkoutsOf(here.store), toldOf(here.store, here.name), now);
}

/**
 * The status's fields of other people (ruling 15), read with no git
 * process.
 * @param root the code checkout's root
 * @param now the time now
 * @returns the report, or undefined where the checkout names no store
 */
export function othersHere(root: string, now: Date = new Date()): OthersReport | undefined {
  const here = recordsHere(root);
  if (here === undefined) return undefined;
  return othersReport(
    othersIndexOf(here.store),
    here.name,
    checkoutsOf(here.store),
    toldOf(here.store, here.name),
    personalHandle(),
    now,
  );
}

/**
 * Another person's claim of a code branch, as the index last read it.
 * @param store the store's folder
 * @param branch the code branch
 * @returns the claim, or undefined
 */
export function claimOfBranch(store: string, branch: string): OtherClaim | undefined {
  return othersIndexOf(store)?.claims.find((claim) => claim.branch === branch);
}
