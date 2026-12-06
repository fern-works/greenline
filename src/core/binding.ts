import { z } from "zod";
import { RECORDS } from "./store.ts";

/*
 * The binding (J-252; N-77, section 10): the tie between a code commit and
 * the record it was made with. At every commit the binder makes the
 * record's commit first, with a line that names the tree and the parents
 * the code commit will have, and the code commit's message names the
 * record's commit. Every binding event is one appended line in the
 * change's `bindings.jsonl` on the twin, and nothing there is edited or
 * removed (ruling 9). This half is pure: the line's form, the record
 * commit's message, and the answer to which change a code commit belongs
 * to and in which state, read from the lines alone.
 */

/** The trailer that names the record's commit a code commit was bound with (ruling 2). */
export const RECORD_TRAILER_KEY = "Greenline-Record";

/** The line in a record commit's message that names each binding line it appended. */
export const BINDING_MESSAGE_KEY = "Greenline-Binding";

/** The file of a change's bindings in its ledger folder. */
export const BINDINGS_FILE = "bindings.jsonl";

/**
 * A change's bindings file, from the records folder's root and in the
 * artifacts' tree.
 * @param change the change's id
 * @returns the path, `ledger/<id>/bindings.jsonl`
 */
export function bindingsPath(change: string): string {
  return `${RECORDS.ledger}/${change}/${BINDINGS_FILE}`;
}

/** Whether a path in a records folder is a change's bindings file, which the writer alone appends to. */
export function isBindingsPath(path: string): boolean {
  return new RegExp(`^${RECORDS.ledger}/[^/]+/${BINDINGS_FILE.replace(".", "\\.")}$`).test(path);
}

/**
 * The kinds of binding event (ruling 11), and `landed`, the line that
 * names a change's landing on the code's default branch (J-253, ruling 11).
 */
const BINDING_KINDS = ["prepared", "bound", "late", "guess", "rebound", "void", "landed"] as const;

/**
 * How a landing was found (J-253, ruling 11): by the change's own commits on
 * the default branch, its name anywhere in the landed commit's message, a
 * tree equal to its last commit's, a patch equal to one of its commits', or
 * the owner's word through `greenline land`; or `records`, the landing of a
 * change that reached done with no commit a line ties to it, whose twin the
 * save that set it done merged into the artifacts' `main`, its line naming
 * no commit (J-282, ruling 2).
 */
const LANDING_WAYS = ["commits", "name", "tree", "patch", "word", "records"] as const;

/** How a landing was found. */
export type LandingWay = (typeof LANDING_WAYS)[number];

/** One kind of binding event. */
export type BindingKind = (typeof BINDING_KINDS)[number];

/** Who wrote a line: the binder at a commit, a command later, the person by hand, the repairer after a rewrite, or the finder of a landing. */
export type BindingBy = "binder" | "command" | "hand" | "repairer" | "finder";

/**
 * One binding event, one line of `bindings.jsonl` (ruling 11): the change,
 * the event's kind, the tree the commit has or will have as git's tree and
 * as the code's tree where known, its parents, its patch's id, the code
 * commit where it is known, the line it finishes, voids or rebinds, and the
 * previous binding line written on the twin.
 */
export interface BindingLine {
  readonly v: 1;
  /** This line's own id, sixteen hex characters. */
  readonly id: string;
  readonly kind: BindingKind;
  readonly change: string;
  readonly at: string;
  readonly by: BindingBy;
  /** The code branch the commit was made on, null where none or unknown. */
  readonly branch: string | null;
  /** git's tree of the code commit. */
  readonly tree: string | null;
  /** The code's tree, the practice's own files left out (N-77, section 18), where known. */
  readonly code: string | null;
  readonly parents: readonly string[] | null;
  /** The patch's id, `git patch-id --stable` of the commit against its first parent, where known. */
  readonly patch: string | null;
  /** The code commit, where known; a prepared line knows none. */
  readonly commit: string | null;
  /** The line this one finishes, voids or rebinds. */
  readonly of: string | null;
  /** A rebound line's commit before the rewrite. */
  readonly from: string | null;
  /** The previous binding line written on the twin, null for the first. */
  readonly previous: string | null;
  /** A landed line's way it was found, the one field J-253 adds; absent on every other kind. */
  readonly how?: LandingWay | undefined;
}

const OBJECT = z.string().regex(/^[0-9a-f]{40,64}$/);

const LINE: z.ZodType<BindingLine> = z.object({
  v: z.literal(1),
  id: z.string().regex(/^[0-9a-f]{16}$/),
  kind: z.enum(BINDING_KINDS),
  change: z.string().min(1),
  at: z.string(),
  by: z.enum(["binder", "command", "hand", "repairer", "finder"]),
  branch: z.string().nullable(),
  tree: OBJECT.nullable(),
  code: OBJECT.nullable(),
  parents: z.array(OBJECT).nullable(),
  patch: OBJECT.nullable(),
  commit: OBJECT.nullable(),
  of: z.string().nullable(),
  from: OBJECT.nullable(),
  previous: z.string().nullable(),
  how: z.enum(LANDING_WAYS).optional(),
});

/**
 * The lines of a bindings file, each that reads; a line that does not read
 * is passed over, since nothing in the file is ever edited.
 * @param text the file's text
 * @returns the lines in the order they were appended
 */
export function parseBindingLines(text: string): readonly BindingLine[] {
  return text.split("\n").flatMap((raw) => {
    if (raw.trim() === "") return [];
    try {
      const parsed = LINE.safeParse(JSON.parse(raw));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

/**
 * One line as the file holds it, its fields in a fixed order and a newline after.
 * @param line the line
 * @returns its text
 */
export function bindingLineText(line: BindingLine): string {
  return `${JSON.stringify({
    v: line.v,
    id: line.id,
    kind: line.kind,
    change: line.change,
    at: line.at,
    by: line.by,
    branch: line.branch,
    tree: line.tree,
    code: line.code,
    parents: line.parents,
    patch: line.patch,
    commit: line.commit,
    of: line.of,
    from: line.from,
    previous: line.previous,
    // A landed line's way; JSON leaves the key out on every other kind, where it is undefined.
    how: line.how,
  })}\n`;
}

/** A line's fields beyond its id, its version and the previous binding, which the writer fills. */
export type BindingEvent = Omit<BindingLine, "v" | "id" | "previous">;

/**
 * The message of a record commit that appends binding lines: a subject that
 * names the change and one line for each binding appended, by its id and
 * kind, which the index reads to answer which line a record commit holds.
 * @param lines the lines appended, in order
 * @returns the message
 */
export function bindingMessage(lines: readonly BindingLine[]): string {
  const changes = [...new Set(lines.map((line) => line.change))];
  return [
    `bind ${changes.join(", ")}`,
    "",
    ...lines.map((line) => `${BINDING_MESSAGE_KEY}: ${line.id} ${line.kind} ${line.change}`),
    "",
  ].join("\n");
}

/**
 * The binding lines a record commit's message names, by their ids.
 * @param message the record commit's message
 * @returns the ids, in order
 */
export function bindingIdsOfMessage(message: string): readonly string[] {
  const key = new RegExp(`^${BINDING_MESSAGE_KEY}:\\s*([0-9a-f]{16})\\b`);
  return message.split("\n").flatMap((line) => {
    const id = key.exec(line.trim())?.[1];
    return id === undefined ? [] : [id];
  });
}

/**
 * The changes whose binding lines a record commit's message names.
 * @param message the record commit's message
 * @returns the changes, each once
 */
export function bindingChangesOfMessage(message: string): readonly string[] {
  const key = new RegExp(`^${BINDING_MESSAGE_KEY}:\\s*[0-9a-f]{16}\\s+\\S+\\s+(\\S+)`);
  return [
    ...new Set(
      message.split("\n").flatMap((line) => {
        const change = key.exec(line.trim())?.[1];
        return change === undefined ? [] : [change];
      }),
    ),
  ];
}

/** Whether two parent lists name the same commits in the same order. */
export function sameParents(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return false;
  return a.length === b.length && a.every((parent, at) => parent === b[at]);
}

/**
 * Every binding line of the store a reading holds, by change, and which
 * lines each record commit appended, by the record commit; and, from the
 * checkout's own notes, the code commit the hooks saw made from a prepared
 * line, by the line, which ties that commit before any line names it.
 */
export interface BindingTable {
  readonly lines: ReadonlyMap<string, readonly BindingLine[]>;
  readonly records: ReadonlyMap<string, readonly string[]>;
  readonly made?: ReadonlyMap<string, string>;
}

/** An empty table. */
export const EMPTY_TABLE: BindingTable = { lines: new Map(), records: new Map() };

/**
 * A table from lines read on several twins: each change's lines merged by
 * their ids, in the order they were written, and each record commit's ids.
 * @param parts the lines and records of each twin read
 * @returns the table
 */
export function mergeTables(parts: readonly BindingTable[]): BindingTable {
  const lines = new Map<string, Map<string, BindingLine>>();
  const records = new Map<string, readonly string[]>();
  const made = new Map<string, string>();
  for (const part of parts) {
    for (const [change, list] of part.lines) {
      const known = lines.get(change) ?? new Map<string, BindingLine>();
      for (const line of list) if (!known.has(line.id)) known.set(line.id, line);
      lines.set(change, known);
    }
    for (const [record, ids] of part.records)
      records.set(record, [...new Set([...(records.get(record) ?? []), ...ids])]);
    for (const [id, commit] of part.made ?? []) made.set(id, commit);
  }
  return {
    lines: new Map(
      [...lines].map(([change, known]) => [
        change,
        [...known.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)),
      ]),
    ),
    records,
    made,
  };
}

/** Every line of a table, in the order each change's file holds them. */
function allLines(table: BindingTable): readonly BindingLine[] {
  return [...table.lines.values()].flat();
}

/**
 * A line by its id, which a redaction's rebinding reads too (J-254, ruling 27).
 * @param table the table
 * @returns each line by its id
 */
export function lineById(table: BindingTable): ReadonlyMap<string, BindingLine> {
  return derived(table, "byId", () => new Map(allLines(table).map((line) => [line.id, line])));
}

/**
 * The record commit that appended a line, from the table's record commits
 * (J-256, ruling 12): what a viewer shows a code commit tied to.
 * @param table the table
 * @param line the line's id
 * @returns the record commit, or undefined where the table names none
 */
export function recordOfLine(table: BindingTable, line: string): string | undefined {
  return derived(table, "appendedBy", () => {
    const by = new Map<string, string>();
    for (const [record, ids] of table.records)
      for (const id of ids) if (!by.has(id)) by.set(id, record);
    return by;
  }).get(line);
}

/** What a table's readers derive from it, kept with the table, since a table is never changed once made. */
interface Derived {
  byId?: ReadonlyMap<string, BindingLine>;
  open?: readonly BindingLine[];
  tied?: ReadonlyMap<string, BindingLine>;
  appendedBy?: ReadonlyMap<string, string>;
}

const DERIVED = new WeakMap<BindingTable, Derived>();

/** A table's derived reading, made once for the table (ruling 34: a reader of many commits reads the table once). */
function derived<K extends keyof Derived>(
  table: BindingTable,
  key: K,
  make: () => NonNullable<Derived[K]>,
): NonNullable<Derived[K]> {
  const known = DERIVED.get(table) ?? {};
  const value = known[key];
  if (value !== undefined) return value;
  const made = make();
  DERIVED.set(table, { ...known, [key]: made });
  return made;
}

/**
 * The prepared lines nothing finished or voided: no bound line names one of
 * them and no void line does.
 * @param table the table
 * @returns the lines, in the order written
 */
export function openPrepared(table: BindingTable): readonly BindingLine[] {
  return derived(table, "open", () => openPreparedOf(table));
}

/** The open prepared lines, read from the table's lines. */
function openPreparedOf(table: BindingTable): readonly BindingLine[] {
  const lines = allLines(table);
  const closed = new Set(
    lines.flatMap((line) =>
      (line.kind === "bound" || line.kind === "void") && line.of !== null ? [line.of] : [],
    ),
  );
  return lines.filter((line) => line.kind === "prepared" && !closed.has(line.id));
}

/** How strongly a line ties its commit: a hand's word over every other, a guess under every other. */
function strength(line: BindingLine): number {
  if (line.by === "hand") return 3;
  return line.kind === "guess" ? 1 : 2;
}

/** The kinds of line that name a code commit they tie to their change, a landed commit among them (J-253, ruling 11). */
const TYING = new Set<BindingKind>(["bound", "late", "guess", "rebound", "landed"]);

/**
 * A change's landing as its lines give it (J-253, ruling 11; J-265, ruling
 * 7): the newest landed line, which names the landed commit and how it was
 * found; a change landed again on the owner's word has a line for each
 * landing, and an earlier line still ties its commit.
 * @param table the table
 * @param change the change
 * @returns the line, or undefined where the change has not landed
 */
export function landedLine(table: BindingTable, change: string): BindingLine | undefined {
  return (table.lines.get(change) ?? []).findLast((line) => line.kind === "landed");
}

/**
 * The line that ties each code commit, by the commit: of the lines that name
 * it, the strongest, the latest of equal strength; a void line that names a
 * commit unties what came before it; and, for a commit no line names yet,
 * the open prepared line the hooks saw it made from.
 * @param table the table
 * @returns each commit's line
 */
export function commitLines(table: BindingTable): ReadonlyMap<string, BindingLine> {
  return derived(table, "tied", () => commitLinesOf(table));
}

/** Each commit's tying line, read from the table's lines. */
function commitLinesOf(table: BindingTable): ReadonlyMap<string, BindingLine> {
  const tied = new Map<string, BindingLine>();
  const ordered = [...allLines(table)].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  for (const line of ordered) {
    if (line.commit === null) continue;
    if (line.kind === "void") {
      tied.delete(line.commit);
      continue;
    }
    if (!TYING.has(line.kind)) continue;
    const known = tied.get(line.commit);
    if (known === undefined || strength(line) >= strength(known)) tied.set(line.commit, line);
  }
  if (table.made !== undefined && table.made.size > 0)
    for (const line of openPrepared(table)) {
      const commit = table.made.get(line.id);
      if (commit !== undefined && !tied.has(commit)) tied.set(commit, line);
    }
  return tied;
}

/** A code commit as the binding reads it: its id, git's tree, its parents and the record its message names, if any. */
export interface CodeCommit {
  readonly hash: string;
  readonly tree: string;
  readonly parents: readonly string[];
  /** The value of its `Greenline-Record` trailer, undefined where it carries none. */
  readonly record: string | undefined;
}

/**
 * A code commit's state as seen from the code (N-77, section 10, statement
 * 7; ruling 15): bound by its binder's record commit or rebound after a
 * rewrite, bound late at a command, tied by a guess, raw with no tie, or
 * loose, naming a record commit this store does not hold yet.
 */
export type CommitState =
  | {
      readonly state: "bound" | "late" | "guess";
      readonly change: string;
      /** The line whose tree the commit is held to: the prepared line it finished, or the line that ties it. */
      readonly line: BindingLine;
    }
  | { readonly state: "raw" }
  | { readonly state: "loose"; readonly record: string };

/** The five states a code commit takes, in the order a reader names them (J-256, ruling 11). */
export const COMMIT_STATES = ["bound", "late", "guess", "raw", "loose"] as const;

/** One of the five states. */
export type CommitStateName = (typeof COMMIT_STATES)[number];

/** The state a tying line gives its commit: a landed commit is its change's, bound by its landing (J-253, ruling 11). */
function stateOfLine(line: BindingLine, byId: ReadonlyMap<string, BindingLine>): CommitState {
  if (line.kind === "late" || line.by === "hand")
    return { state: "late", change: line.change, line };
  if (line.kind === "guess") return { state: "guess", change: line.change, line };
  // A rebound line names the new commit's own tree; a bound line is held to the tree its prepared line named.
  if (line.kind === "rebound") return { state: "bound", change: line.change, line };
  const prepared = line.of === null ? undefined : byId.get(line.of);
  return { state: "bound", change: line.change, line: prepared ?? line };
}

/**
 * The changes a commit's state is read among (rulings 20, 30 and 32): an
 * open prepared line's tree and parents are matched only for the changes
 * open on the commit's branch, and a trailer's record only for those that
 * `carried` names, every change where it names none.
 */
export interface CommitScope {
  readonly open: ReadonlySet<string>;
  readonly carried?: ReadonlySet<string> | undefined;
}

/**
 * The changes whose own branch a code branch is (ruling 30): each change a
 * prepared line names on it, since the binder writes a prepared line on the
 * branch its commit is made on, whether the change is open, stopped or done
 * now; a line a command wrote names the command's branch and counts for
 * none.
 * @param table the table
 * @param branch the code branch, undefined where HEAD is detached
 * @returns the changes' ids
 */
export function changesOwning(
  table: BindingTable,
  branch: string | undefined,
): ReadonlySet<string> {
  if (branch === undefined) return new Set();
  return new Set(
    allLines(table).flatMap((line) =>
      line.kind === "prepared" && line.branch === branch ? [line.change] : [],
    ),
  );
}

/**
 * The prepared line a record commit appended, whatever tree it names, for
 * the record trailer a code commit carries.
 * @param table the table
 * @param record the record commit
 * @returns the line, or undefined where the table holds none
 */
export function recordLine(table: BindingTable, record: string): BindingLine | undefined {
  const byId = lineById(table);
  return (table.records.get(record) ?? [])
    .map((id) => byId.get(id))
    .find((line) => line?.kind === "prepared");
}

/**
 * Which change a code commit belongs to and in which state (rulings 14, 15
 * and 20), from the lines alone: the line that names it; else the prepared
 * line of the record commit its message names; else, with no such trailer,
 * an open prepared line whose tree and parents are the commit's, as a
 * personal install's commit carries no trailer; else raw, or loose where
 * its trailer names a record commit the store does not hold. A typed
 * change's line counts for nothing here. Where a scope is given, a match by
 * tree and parents is taken among the lines of the change open on the
 * commit's branch alone (rulings 20 and 32), and a match by trailer among
 * the changes of that branch, its own branch's included (ruling 30).
 * @param table the table
 * @param commit the code commit
 * @param held whether the store holds a record commit
 * @param scope the changes each match is taken among, every change where none is given
 * @returns the state
 */
export function commitState(
  table: BindingTable,
  commit: CodeCommit,
  held: (record: string) => boolean,
  scope?: CommitScope,
): CommitState {
  const byId = lineById(table);
  const tying = commitLines(table).get(commit.hash);
  if (tying !== undefined) return stateOfLine(tying, byId);
  const among = (changes: ReadonlySet<string> | undefined, line: BindingLine): boolean =>
    changes === undefined || changes.has(line.change);
  const inScope = (line: BindingLine): boolean => among(scope?.carried, line);
  if (commit.record !== undefined) {
    const ids = table.records.get(commit.record) ?? [];
    const prepared = ids
      .map((id) => byId.get(id))
      .find((line) => line?.kind === "prepared" && line.tree === commit.tree);
    if (prepared !== undefined && inScope(prepared))
      return { state: "bound", change: prepared.change, line: prepared };
    if (ids.length === 0 && !held(commit.record)) return { state: "loose", record: commit.record };
    return { state: "raw" };
  }
  const matched = openPrepared(table).find(
    (line) =>
      (scope === undefined || among(scope.open, line)) &&
      line.tree === commit.tree &&
      sameParents(line.parents, commit.parents),
  );
  return matched === undefined
    ? { state: "raw" }
    : { state: "bound", change: matched.change, line: matched };
}

/**
 * The code commits a change's lines name, each the change's by the line
 * that ties it, in the order they were written: what a reader takes as the
 * change's commits once the next command has bound them (ruling 14). A
 * guess is labelled and shown, and counts as the change's only once
 * `greenline bind` binds it.
 * @param table the table
 * @param change the change
 * @returns the commits
 */
export function changeCommitIds(table: BindingTable, change: string): readonly string[] {
  const tied = commitLines(table);
  const out: string[] = [];
  for (const line of table.lines.get(change) ?? []) {
    const commit =
      line.commit ?? (line.kind === "prepared" ? (table.made?.get(line.id) ?? null) : null);
    if (commit === null || out.includes(commit)) continue;
    const tie = tied.get(commit);
    if (tie?.change === change && tie.kind !== "guess") out.push(commit);
  }
  return out;
}

/**
 * Whether a change has no binding line of code (J-282, ruling 2): no line
 * ties a commit to it and no guess names one for it; its landed and void
 * lines, and a prepared line whose commit was never made, an aborted
 * commit's, are no code, since the binder writes no line for a change once
 * it is done.
 * @param table the table
 * @param change the change
 * @returns true where the change made no code commit
 */
export function holdsNoCode(table: BindingTable, change: string): boolean {
  if (changeCommitIds(table, change).length > 0) return false;
  return !(table.lines.get(change) ?? []).some((line) => line.kind === "guess");
}

/**
 * Whether a change's landing stands for its code (J-282, rulings 2 and 3):
 * a landed line stands, and it is a code landing, or the change holds no
 * code; a change landed by its records whose commit a line ties since has
 * code that has not landed.
 * @param table the table
 * @param change the change
 * @returns true where the change and its code have landed
 */
export function landedWithItsCode(table: BindingTable, change: string): boolean {
  const landed = landedLine(table, change);
  return landed !== undefined && (landed.how !== "records" || holdsNoCode(table, change));
}

/**
 * Each bound commit's change, by the commit, for a reader that maps many
 * commits at once, such as the history; a guess counts for none.
 * @param table the table
 * @returns the change of each commit a line binds
 */
export function commitChanges(table: BindingTable): ReadonlyMap<string, string> {
  return new Map(
    [...commitLines(table)].flatMap(([commit, line]) =>
      line.kind === "guess" ? [] : [[commit, line.change] as const],
    ),
  );
}

/** What `greenline bindings --check` found wrong with one binding: the code commit and why. */
export interface BindingFault {
  readonly commit: string;
  readonly change: string;
  readonly reason: string;
}

/**
 * The faults of every binding that names a code commit git holds (ruling
 * 15): the commit's tree is not the tree its record commit named. A commit
 * whose trailer names a record commit is held to that record's prepared
 * line.
 * @param table the table
 * @param trees git's tree of each code commit asked, undefined where git holds none
 * @param trailed the code commits whose trailer names a record commit, each with that record
 * @returns the faults, by commit
 */
export function bindingFaults(
  table: BindingTable,
  trees: ReadonlyMap<string, string | undefined>,
  trailed: ReadonlyMap<string, string>,
): readonly BindingFault[] {
  const byId = lineById(table);
  const faults: BindingFault[] = [];
  const short = (id: string): string => id.slice(0, 12);
  for (const [commit, tying] of commitLines(table)) {
    const state = stateOfLine(tying, byId);
    if (state.state === "raw" || state.state === "loose") continue;
    // A commit git does not hold here, one a rewrite replaced and gc pruned or another clone's, proves nothing either way (the review's F2).
    const tree = trees.get(commit);
    if (tree === undefined) continue;
    const named = state.line.tree;
    if (named !== null && named !== tree)
      faults.push({
        commit,
        change: tying.change,
        reason: `the commit ${short(commit)} has the tree ${short(tree)}, and its binding to change ${tying.change} named ${short(named)}`,
      });
  }
  for (const [commit, record] of trailed) {
    if (commitLines(table).has(commit)) continue;
    const ids = table.records.get(record) ?? [];
    const prepared = ids.map((id) => byId.get(id)).find((line) => line?.kind === "prepared");
    const tree = trees.get(commit);
    if (prepared === undefined || tree === undefined) continue;
    if (prepared.tree !== tree)
      faults.push({
        commit,
        change: prepared.change,
        reason: `the commit ${short(commit)} names the record commit ${short(record)}, whose binding to change ${prepared.change} named the tree ${short(prepared.tree ?? "")}, and the commit has ${short(tree)}`,
      });
  }
  return faults;
}

/**
 * The faults of the lines' chain (ruling 28): a line whose previous binding
 * no twin read holds, so a line between them was lost or edited away.
 * @param table the table
 * @returns the faults, by the line's commit where it names one, else its id
 */
export function chainFaults(table: BindingTable): readonly BindingFault[] {
  const lines = allLines(table);
  const ids = new Set(lines.map((line) => line.id));
  return lines.flatMap((line) =>
    line.previous === null || ids.has(line.previous)
      ? []
      : [
          {
            commit: line.commit ?? line.id,
            change: line.change,
            reason: `change ${line.change}'s binding line ${line.id} follows the line ${line.previous}, which no twin holds`,
          },
        ],
  );
}
