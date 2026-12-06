import { mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import {
  changeCommitIds,
  changesOwning,
  commitLines,
  holdsNoCode,
  landedLine,
  landedWithItsCode,
  type BindingEvent,
  type BindingLine,
  type BindingTable,
  type LandingWay,
} from "../core/binding.ts";
import { recordFacts } from "../core/git-hooks.ts";
import { commitPatches } from "./binder.ts";
import { lineTwins, noteAppended, refreshedTable, scopedTable } from "./bindings.ts";
import { readGit } from "./code-tree.ts";
import { replaceFile } from "./fs/io.ts";
import { defaultBranch } from "./hooks.ts";
import { holdingFor, holdingTwinsFor } from "./records.ts";
import {
  recordsOwed,
  writeRecordsOwed,
  type RecordsOwed,
  type RecordsWait,
} from "./records-owed.ts";
import { FETCHED_PREFIX, recordOfPath } from "../core/remote.ts";
import { twinRef } from "../core/store.ts";
import { landingHeldLine, redactedHistory, redactionsKnown, type Redaction } from "./redactions.ts";
import {
  artifactsAt,
  codeRefOf,
  folderTwinOf,
  recordsHere,
  refValueOf,
  storeFolderPath,
  type RecordsHere,
} from "./store.ts";
import { noteUnmerged, pruneUnmerged, storeHolds } from "./unmerged.ts";
import {
  appendBindings,
  mergeTwin,
  savedGuardLines,
  type Held,
  type MergePoint,
} from "./writer.ts";

/*
 * The landing, found and merged (J-253, rulings 11 and 12; N-77, section
 * 12, statements 2 and 3): at a command, the commits the code's default
 * branch gained since the last reading are read, and each is a change's
 * landing by the first of its own commits reaching the branch, its name
 * anywhere in the landed commit's whole message, never git's parsed
 * trailers, a tree equal to its last commit's, and a patch equal to one of
 * its own commits'; the owner's word, `greenline land`, is the fourth. A
 * landing merges into the artifacts' `main` the twins the change was made
 * on (ruling 23), a holding twin among them, with no working folder, and then
 * appends one `landed` line on `main` that names the landed commit, the
 * change and how it was found. A writer that loses a race finds the twins
 * already merged and the line written, and does nothing.
 */

/** The point after a landing's merges and before its line, where a test may stop it as a kill would (ruling 19). */
export type LandingPoint = "landing-merged";

/** How many commits of the default branch a first reading reads, so a long history costs one bounded read. */
const FIRST_READING = 200;

/** One landing found: the change, the landed commit, its tree and parents, and how it was found. */
export interface LandingFound {
  readonly change: string;
  readonly commit: string;
  readonly tree: string;
  readonly parents: readonly string[];
  readonly how: LandingWay;
}

/** The default branch's name and the refs that name it here and at the remote, with their commits. */
interface DefaultTips {
  readonly name: string;
  readonly tips: readonly string[];
}

/**
 * The code's default branch and its tips, read from git's files.
 * @param root the code checkout's root
 * @returns the branch's name and its tips here and at the remote
 */
function defaultTips(root: string): DefaultTips {
  const name = defaultBranch(root) ?? "main";
  const tips = [`refs/heads/${name}`, `refs/remotes/origin/${name}`].flatMap((ref) => {
    const commit = codeRefOf(root, ref);
    return commit === undefined ? [] : [commit];
  });
  return { name, tips: [...new Set(tips)] };
}

const READ_NOTE = z
  .object({ read: z.array(z.string()), changes: z.array(z.string()).optional() })
  .catch({ read: [] });

/** What the last reading read: the default branch's tips, and the changes it looked for (J-254, ruling 15). */
interface ReadNote {
  readonly read: readonly string[];
  readonly changes?: readonly string[] | undefined;
}

/**
 * The note of the default branch's tips the last reading read, kept per
 * checkout, so a tip one clone of a store holds and another lacks never
 * makes the other's reading fail or pass over its landings (ruling 25).
 */
function readPath(here: RecordsHere): string {
  return storeFolderPath(here.store, "followed", `${here.name}.landings.json`);
}

/** The default branch's tips this checkout's last reading read, and the changes it looked for; none where none did. */
function lastRead(here: RecordsHere): ReadNote {
  try {
    return READ_NOTE.parse(JSON.parse(readFileSync(readPath(here), "utf8")));
  } catch {
    return { read: [] };
  }
}

/** Note the tips a reading read and the changes it looked for, so the next reads only what came after, and a change it did not look for from the start. */
function noteRead(here: RecordsHere, tips: readonly string[], changes: readonly string[]): void {
  try {
    mkdirSync(storeFolderPath(here.store, "followed"), { recursive: true });
    void replaceFile(readPath(here), `${JSON.stringify({ read: tips, changes })}\n`);
  } catch {
    // A note not written makes the next reading read the commits again, which finds what is landed.
  }
}

/** A commit of the code as the finder reads it: its id, tree, parents and whole message. */
interface Landed {
  readonly hash: string;
  readonly tree: string;
  readonly parents: readonly string[];
  readonly message: string;
}

/** Commits read by one git process, each with its whole message. */
function commitsRead(root: string, commits: readonly string[]): readonly Landed[] {
  if (commits.length === 0) return [];
  const read = readGit(root, [
    "log",
    "--no-walk=unsorted",
    "--ignore-missing",
    "--format=%H%x00%T%x00%P%x00%B%x1e",
    ...commits,
  ]);
  if (read._tag === "err") return [];
  return read.value.split("\x1e").flatMap((entry) => {
    const [hash = "", tree = "", parents = "", message = ""] = entry.replace(/^\n/, "").split("\0");
    return /^[0-9a-f]{40,64}$/.test(hash)
      ? [{ hash, tree, parents: parents.split(" ").filter((each) => each !== ""), message }]
      : [];
  });
}

/** Commits listed by one `git rev-list`, newest first unless reversed. */
function listed(root: string, args: readonly string[]): readonly string[] {
  const read = readGit(root, ["rev-list", ...args]);
  return read._tag === "err"
    ? []
    : read.value
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^[0-9a-f]{40,64}$/.test(line));
}

/**
 * Whether a code commit this clone holds is held by none of the default
 * branch's tips: a landing undone (J-253, ruling 26; J-265, ruling 6).
 * @param root the code checkout's root
 * @param tips the default branch's tips
 * @param commit the landed commit
 * @returns true where the default branch no longer holds it
 */
function leftBranch(root: string, tips: DefaultTips, commit: string): boolean {
  if (readGit(root, ["cat-file", "-e", `${commit}^{commit}`])._tag === "err") return false;
  return !tips.tips.some((tip) => codeHolds(root, tip, commit));
}

/** Whether a commit of the code holds another, by one git process. */
function codeHolds(root: string, tip: string, commit: string): boolean {
  if (tip === commit) return true;
  return readGit(root, ["merge-base", "--is-ancestor", commit, tip])._tag === "ok";
}

/** A change the finder may find landed: its commits a line ties to it, newest last, the line of its last, and the lines whose patches are its own work. */
interface Candidate {
  readonly change: string;
  readonly commits: readonly string[];
  readonly last: BindingLine | undefined;
  readonly lines: readonly BindingLine[];
}

/**
 * The changes a landing may be found for: each a line ties a commit to,
 * that no landed line names yet, and whose own branch is not the default
 * branch, whose work lands where it is made: no line of it names the
 * default branch as its commit's, and the default is not `greenline/<id>`.
 */
function candidates(table: BindingTable, branch: string): readonly Candidate[] {
  const owned = changesOwning(table, branch);
  const tied = commitLines(table);
  return [...table.lines.keys()].flatMap((change): Candidate[] => {
    // A change's own branch is never the branch it lands on, whatever names it the default (J-228 S1).
    if (owned.has(change) || branch === `greenline/${change}`) return [];
    // A records landing names no commit, so a change it landed that later holds a tied commit lands with its code (J-282, ruling 2).
    const landed = landedLine(table, change);
    if (landed !== undefined && landed.how !== "records") return [];
    if (
      // A guess counts for no change, so its line on the default branch keeps nothing from being found (ruling 24).
      (table.lines.get(change) ?? []).some(
        (line) => line.branch === branch && line.kind !== "landed" && line.kind !== "guess",
      )
    )
      return [];
    const commits = changeCommitIds(table, change);
    if (commits.length === 0) return [];
    const last = commits.at(-1);
    return [
      {
        change,
        commits,
        last: last === undefined ? undefined : tied.get(last),
        // A guess, or a merge commit whose patch is the base's work it took in, is none of the change's own patches.
        lines: [...tied.values()].filter(
          (line) =>
            line.change === change && line.kind !== "guess" && (line.parents?.length ?? 0) < 2,
        ),
      },
    ];
  });
}

/** Whether a message names a change by its whole id, never as a part of a longer one. */
function namesChange(message: string, change: string): boolean {
  let from = message.indexOf(change);
  while (from !== -1) {
    const before = message[from - 1] ?? " ";
    const after = message[from + change.length] ?? " ";
    if (!/[a-z0-9-]/i.test(before) && !/[a-z0-9-]/i.test(after)) return true;
    from = message.indexOf(change, from + 1);
  }
  return false;
}

/**
 * The landings the default branch's new commits hold (ruling 11): a
 * change's own last commit reached by a fast-forward or a merge, then each
 * commit no line ties, oldest first, read for a change's name in its whole
 * message, a tree equal to the change's last commit's, and a patch equal to
 * one of its commits'; where a change is found in several, the newest
 * names its landing.
 * @param root the code checkout's root
 * @param table the binding lines
 * @param tips the default branch's tips
 * @param read the tips the last reading read
 * @returns the landings, by change
 */
function findLandings(
  root: string,
  table: BindingTable,
  tips: DefaultTips,
  read: readonly string[],
  only?: ReadonlySet<string>,
): readonly LandingFound[] {
  const pending = candidates(table, tips.name).filter(
    (candidate) => only === undefined || only.has(candidate.change),
  );
  if (pending.length === 0 || tips.tips.length === 0) return [];
  const since = read.length === 0 ? [`-n${String(FIRST_READING)}`] : ["--not", ...read];
  const firstParents = listed(root, [
    "--first-parent",
    "--reverse",
    "--ignore-missing",
    ...tips.tips,
    ...since,
    "--",
  ]);
  if (firstParents.length === 0) return [];
  const reached = new Set(listed(root, ["--ignore-missing", ...tips.tips, ...since, "--"]));
  const found = new Map<string, LandingFound>();
  const tied = commitLines(table);
  const fresh = commitsRead(root, firstParents);
  const byHash = new Map(fresh.map((commit) => [commit.hash, commit]));
  // A change whose own last commit the branch now reaches landed by its commits.
  for (const candidate of pending) {
    const last = candidate.commits.at(-1);
    if (last === undefined || !reached.has(last)) continue;
    const at = firstParents.includes(last)
      ? last
      : fresh.find((commit) => commit.parents.length > 1 && codeHolds(root, commit.hash, last))
          ?.hash;
    const landed = at === undefined ? undefined : byHash.get(at);
    if (landed !== undefined)
      found.set(candidate.change, { ...landedOf(landed, candidate.change), how: "commits" });
  }
  // A commit only a guess ties is untied: a guess counts for no change (ruling 24).
  const untied = fresh.filter((commit) => {
    const tie = tied.get(commit.hash);
    return tie === undefined || tie.kind === "guess";
  });
  const rest = pending.filter((candidate) => !found.has(candidate.change));
  if (untied.length === 0 || rest.length === 0) return [...found.values()];
  let patches: ReadonlyMap<string, string> | undefined;
  for (const commit of untied) {
    const named = rest.filter((candidate) => namesChange(commit.message, candidate.change));
    if (named.length > 0) {
      for (const candidate of named)
        found.set(candidate.change, { ...landedOf(commit, candidate.change), how: "name" });
      continue;
    }
    const tree = rest.find((candidate) => candidate.last?.tree === commit.tree);
    if (tree !== undefined) {
      found.set(tree.change, { ...landedOf(commit, tree.change), how: "tree" });
      continue;
    }
    patches ??= commitPatches(
      root,
      untied.map((each) => each.hash),
    );
    const patch = patches.get(commit.hash);
    const by =
      patch === undefined
        ? undefined
        : rest.find((candidate) => candidate.lines.some((line) => line.patch === patch));
    if (by !== undefined) found.set(by.change, { ...landedOf(commit, by.change), how: "patch" });
  }
  return [...found.values()];
}

/** A landed commit's fields for a change, how it was found aside. */
function landedOf(commit: Landed, change: string): Omit<LandingFound, "how"> {
  return { change, commit: commit.hash, tree: commit.tree, parents: commit.parents };
}

/** What a landing's merge did: the line written, nothing as the twins are left unmerged, or why it could not run. */
export type LandingDone =
  | { readonly kind: "landed"; readonly line: BindingLine }
  | { readonly kind: "unmerged"; readonly twin: string; readonly files: readonly string[] }
  | { readonly kind: "failed"; readonly reason: string };

/** The twins that hold a line of a change, `main` among them, each with the ids it holds, as the index notes them. */
function holdersOf(
  store: string,
  ids: ReadonlySet<string>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const holders = new Map<string, Set<string>>();
  for (const [id, on] of lineTwins(store)) {
    if (!ids.has(id)) continue;
    for (const twin of on) holders.set(twin, new Set([...(holders.get(twin) ?? []), id]));
  }
  return holders;
}

/**
 * The twins a change was made on (J-253, ruling 23), in the order a landing
 * merges them, read with no git process: the twin of each code branch its
 * lines name, the default branch's aside; with each, every holding twin
 * that stands in for it, whatever it holds, as a second checkout's saves
 * join when the code lands (Q-17); and the artifacts remote's own twin of
 * the branch, before any twin from another source (J-254, ruling 37).
 * @param store the store's folder
 * @param table the binding lines
 * @param change the change
 * @param branch the code's default branch
 * @returns the twins' names, a fetched twin by its whole ref
 */
function changeTwinsOf(
  store: string,
  table: BindingTable,
  change: string,
  branch: string,
): readonly string[] {
  const branches = [
    ...new Set(
      (table.lines.get(change) ?? []).flatMap((line) =>
        line.kind === "landed" ||
        line.kind === "guess" ||
        line.branch === null ||
        line.branch === branch
          ? []
          : [`twin/${line.branch}`],
      ),
    ),
  ].sort();
  return [
    ...new Set(
      branches.flatMap((twin) => [
        twin,
        ...holdingTwinsFor(store, twin),
        `${FETCHED_PREFIX}${twin}`,
      ]),
    ),
  ];
}

/**
 * Land a change on the artifacts' `main` (rulings 12 and 23), under the lock
 * the caller holds: the twins the change was made on merged into `main`
 * with no working folder, first the twin of each code branch its lines
 * name, each with the holding twins that stand in for it whatever they
 * hold, then any other twin, a released checkout's holding twin among
 * them, while it holds a line of the change `main` still lacks, so a twin
 * that holds its lines only because it was cut from or merged the change's
 * brings no other change's record; then one `landed` line appended there. A twin left unmerged
 * leaves the line unwritten, noted for the status, and the next command
 * tries again.
 * @param held proof that the store's lock is held
 * @param here the records folder, laid at `main`'s tip where it is on it
 * @param table the binding lines
 * @param branch the code's default branch
 * @param landing the landing
 * @param at a test's seam at each point
 * @returns what it did
 */
export function landChange(
  held: Held,
  here: RecordsHere,
  table: BindingTable,
  branch: string,
  landing: LandingFound,
  at?: (point: MergePoint | LandingPoint) => void,
): LandingDone {
  const lines = table.lines.get(landing.change) ?? [];
  const ids = new Set(lines.map((line) => line.id));
  // History a redaction rewrote is never merged in (J-254, ruling 35), read once for the landing.
  let known: readonly Redaction[] | undefined;
  const redacted = (twin: string): Redaction | undefined => {
    const tip = refValueOf(held.store, twinRef(twin));
    if (tip === undefined) return undefined;
    known ??= redactionsKnown(held.store);
    return redactedHistory(held.store, tip, known);
  };
  // A change landed before keeps its newest line's id on the note, so that line never counts as this landing's (J-265, ruling 8).
  const prior = landedLine(table, landing.change)?.id;
  const merge = (twin: string): LandingDone | undefined => {
    const merged = mergeTwin(held, "main", twin, at, here);
    const note = {
      with: twin,
      by: "landing" as const,
      change: landing.change,
      commit: landing.commit,
      prior,
    };
    if (merged.kind === "unmerged") {
      noteUnmerged(held, "main", { ...note, files: merged.files });
      return { kind: "unmerged", twin, files: merged.files };
    }
    if (merged.kind === "failed") return { kind: "failed", reason: merged.reason };
    // This pair's note goes once its merge is made; another landing's stands (ruling 26).
    noteUnmerged(held, "main", { ...note, files: undefined });
    return undefined;
  };
  const own = changeTwinsOf(held.store, table, landing.change, branch);
  for (const twin of own) {
    if (refValueOf(held.store, twinRef(twin)) === undefined) continue;
    // A twin of the change that holds redacted history stops the landing, named with its step, until it is redacted here.
    const rewritten = redacted(twin);
    if (rewritten !== undefined) {
      noteUnmerged(held, "main", {
        with: twin,
        by: "redacted",
        change: landing.change,
        commit: landing.commit,
        files: [rewritten.path],
      });
      return {
        kind: "failed",
        reason: landingHeldLine(twin, rewritten.path, landing.change),
      };
    }
    const stopped = merge(twin);
    if (stopped !== undefined) return stopped;
  }
  // Then any other twin while it holds a line of the change main still lacks, read from the index once main's merges are in it.
  refreshedTable(held.store, held);
  const holders = holdersOf(held.store, ids);
  const onMain = new Set(holders.get("main") ?? []);
  for (const [twin, heldIds] of [...holders].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (twin === "main" || own.includes(twin)) continue;
    if (![...heldIds].some((id) => !onMain.has(id))) continue;
    if (refValueOf(held.store, twinRef(twin)) === undefined) continue;
    if (redacted(twin) !== undefined) continue;
    const stopped = merge(twin);
    if (stopped !== undefined) return stopped;
    for (const id of heldIds) onMain.add(id);
  }
  at?.("landing-merged");
  const event: BindingEvent = {
    kind: "landed",
    change: landing.change,
    at: new Date().toISOString(),
    by: "finder",
    branch,
    tree: landing.tree,
    code: null,
    parents: [...landing.parents],
    patch: null,
    commit: landing.commit,
    of: null,
    from: null,
    how: landing.how,
  };
  const parent = refValueOf(held.store, "refs/heads/main") ?? "";
  const appended = appendBindings(held, "main", [event], { here });
  if (appended._tag === "err") return { kind: "failed", reason: appended.error.message };
  noteAppended(held, parent, appended.value);
  const line = appended.value.lines[0];
  return line === undefined
    ? { kind: "failed", reason: "no line was written" }
    : { kind: "landed", line };
}

/**
 * Whether a landed line written after a landing began names its commit
 * (J-265, ruling 8): any line of the change that names it, or, for a change
 * landed before, one after the line the note keeps as its prior.
 */
function landedSince(
  table: BindingTable,
  change: string,
  commit: string | undefined,
  prior: string | undefined,
): boolean {
  const landings = (table.lines.get(change) ?? []).filter((line) => line.kind === "landed");
  const from = prior === undefined ? 0 : landings.findIndex((line) => line.id === prior) + 1;
  return landings.slice(from).some((line) => commit === undefined || line.commit === commit);
}

/**
 * The twins a landing of a change merges into `main` that hold something
 * `main` lacks (J-253, ruling 23): its own twins whose tips `main` does
 * not hold, then any other twin that holds a line of the change `main`
 * lacks, read from the index; one git process for each own twin that stands.
 */
function twinsAhead(
  store: string,
  table: BindingTable,
  change: string,
  branch: string,
): readonly string[] {
  const main = refValueOf(store, "refs/heads/main");
  if (main === undefined) return [];
  const own = changeTwinsOf(store, table, change, branch).filter((twin) => {
    const tip = refValueOf(store, twinRef(twin));
    return tip !== undefined && !storeHolds(store, main, tip);
  });
  const ids = new Set((table.lines.get(change) ?? []).map((line) => line.id));
  const holders = holdersOf(store, ids);
  const onMain = holders.get("main") ?? new Set();
  const others = [...holders]
    .filter(
      ([twin, held]) =>
        twin !== "main" && !own.includes(twin) && [...held].some((id) => !onMain.has(id)),
    )
    .map(([twin]) => twin)
    .sort();
  return [...own, ...others];
}

/** What the owner's word on a landed change does (J-265, ruling 7): the landing stands, it lands again, or it waits for another change's. */
export type LandAgain =
  | { readonly kind: "stands" }
  | { readonly kind: "again" }
  | { readonly kind: "refused"; readonly message: string };

/**
 * Whether the owner's word lands a landed change again (J-265, ruling 7),
 * under the lock the caller holds: where a twin of it holds saves `main`
 * lacks, where the default branch no longer holds its landed commit, or
 * where the commit named is another; the landing stands where none holds.
 * A landing again that would carry another change's record, one with no
 * landed line, to `main` is refused (ruling 12): that record reaches
 * `main` with its own change's landing.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 * @param table the binding lines
 * @param change the change
 * @param commit the commit named
 * @returns what the word does
 */
export function landAgain(
  held: Held,
  root: string,
  table: BindingTable,
  change: string,
  commit: string,
): LandAgain {
  const tips = defaultTips(root);
  const standing = landedLine(table, change);
  const ahead = twinsAhead(held.store, table, change, tips.name);
  const moved =
    standing === undefined ||
    standing.commit !== commit ||
    ahead.length > 0 ||
    (standing.commit !== null && leftBranch(root, tips, standing.commit));
  if (!moved) return { kind: "stands" };
  for (const twin of ahead) {
    const message = carriesOtherRecord(held, table, change, twin);
    if (message !== undefined) return { kind: "refused", message };
  }
  return { kind: "again" };
}

/**
 * Why a second landing of a change may not merge a twin into `main`
 * (J-265, ruling 12), or none: the twin added since it last met `main` the
 * record of another change that has not landed, which reaches `main` with
 * that change's own landing; a twin git cannot compare with `main` is
 * refused too, so the check never passes on a failure.
 * @param held proof that the store's lock is held
 * @param table the binding lines
 * @param change the change landing again
 * @param twin the twin the landing would merge
 * @returns the refusal's words, or undefined where the merge may be made
 */
export function carriesOtherRecord(
  held: Held,
  table: BindingTable,
  change: string,
  twin: string,
): string | undefined {
  const main = refValueOf(held.store, "refs/heads/main");
  const tip = refValueOf(held.store, twinRef(twin));
  if (main === undefined || tip === undefined) return undefined;
  const other = otherRecordOn(held.store, main, tip, change, table);
  if (other === undefined) return undefined;
  return other.kind === "unread"
    ? `${twinShownOf(twin)} could not be compared with main (${other.reason}), so a second landing of change ${change} merges nothing; run the command again`
    : `${twinShownOf(twin)} holds the record of change ${other.change}, which has not landed, so a second landing of change ${change} would take it to main; it reaches main with that change's own landing, and change ${change} is landed again after it`;
}

/**
 * What moved after a change's landing, as the status command names it
 * (J-265, ruling 6), never at a hook's event: each twin of the change,
 * read from whichever checkout the status runs in, that holds saves the
 * artifacts' `main` lacks, and that
 * the default branch no longer holds the commit the newest landed line
 * names, each one line with its step. A change with no landed line starts
 * no git process; a landed one starts one for each twin of it that stands
 * and those the default branch's reading takes.
 * @param root the code checkout's root
 * @param change the change the status shows
 * @returns the lines, unindented, none where nothing moved
 */
export function afterLandingLines(root: string, change: string): readonly string[] {
  const table = scopedTable(root, { changes: [change] });
  const line = landedLine(table, change);
  if (line?.commit === undefined || line.commit === null) return [];
  const commit = line.commit;
  const tips = defaultTips(root);
  const lines: string[] = [];
  const here = recordsHere(root);
  const main = here === undefined ? undefined : refValueOf(here.store, "refs/heads/main");
  // Every twin of the change, from whichever checkout the status runs in, so a save no checkout is on is named (ruling 6).
  const ahead =
    here === undefined || main === undefined
      ? []
      : changeTwinsOf(here.store, table, change, tips.name).filter((twin) => {
          const tip = refValueOf(here.store, twinRef(twin));
          return tip !== undefined && !storeHolds(here.store, main, tip);
        });
  if (ahead.length > 0) {
    const names = ahead.map(twinShownOf);
    const named =
      names.length === 1
        ? `${names[0] ?? ""} holds`
        : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""} hold`;
    lines.push(
      `landed: ${named} saves main lacks since change ${change} landed at ${commit.slice(0, 7)}; greenline land ${commit.slice(0, 12)} --change ${change}, on the owner's word, merges them into main and writes a new landed line`,
    );
  }
  if (leftBranch(root, tips, commit))
    lines.push(
      `landed: the default branch ${tips.name} no longer holds ${commit.slice(0, 7)}, the commit change ${change} landed at; once the change lands again, greenline land <commit> --change ${change}, on the owner's word, names the new landing`,
    );
  return lines;
}

/** A twin's name as a line shows it. */
function twinShownOf(twin: string): string {
  return twin.replace(/^refs\/remotes\//, "");
}

/**
 * The first change other than the one landing whose record a twin changed
 * since it last met `main`, an addition, an edit and a deletion alike, and
 * that has no landed line, each path's change read by the product's own
 * reader (`recordOfPath`): a change's record, its folder, its plan and its
 * pictures (J-265, ruling 12). One git process; a twin git cannot compare
 * reads as unread, which refuses.
 */
function otherRecordOn(
  store: string,
  main: string,
  tip: string,
  change: string,
  table: BindingTable,
):
  | { readonly kind: "record"; readonly change: string }
  | { readonly kind: "unread"; readonly reason: string }
  | undefined {
  let paths: readonly string[];
  try {
    // A record moved out of another folder is that folder's change here, never a rename git pairs away.
    paths = artifactsAt(store)
      .text(["diff", "--name-only", "--no-renames", "-z", `${main}...${tip}`], {
        stdio: ["pipe", "pipe", "pipe"],
      })
      .split("\0");
  } catch (error) {
    return {
      kind: "unread",
      reason: error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error),
    };
  }
  for (const path of paths) {
    const record = recordOfPath(path);
    if (record?.kind !== "change" || record.id === change) continue;
    if (!landedWithItsCode(table, record.id)) return { kind: "record", change: record.id };
  }
  return undefined;
}

/*
 * The records landing (J-282, ruling 2; N-77, section 16, statement 6): a
 * change that reaches done with no binding line of code, a picture, a map
 * or a decision kept alone, has no code to land, so the save that sets it
 * done lands its twin into the artifacts' `main` itself, a landing of its
 * own kind, and appends a `landed` line there naming no commit, `how`
 * `records`; its pictures, maps and decisions then reach `main`, and the
 * next send carries them. The save notes each such change with its twin
 * (`./records-owed.ts`) before it commits, under the lock, so a kill between
 * the save's commit and the landing is landed by the next command's follow;
 * a note goes once its change is landed, or once it no longer reads done
 * with no code on its twin. A change set done again after its records
 * landed lands again, with a new line. A twin that holds, since it last met
 * `main`, the record of another change that has not landed and is neither
 * dropped nor done with no code waits, and so does a twin whose code
 * branch, or the branch a holding twin stands in for, holds code the
 * default branch lacks: its records reach `main` with that landing, never
 * before, so a change with code commits still lands only with its code
 * (J-253, ruling 23).
 */

/** What a records landing did for one change. */
export type RecordsLanded =
  | { readonly kind: "landed"; readonly change: string; readonly line: BindingLine }
  | {
      readonly kind: "waits";
      readonly change: string;
      readonly twin: string;
      readonly wait: RecordsWait;
    }
  | {
      readonly kind: "unmerged";
      readonly change: string;
      readonly twin: string;
      readonly files: readonly string[];
    }
  | {
      readonly kind: "failed";
      readonly change: string;
      readonly twin: string;
      readonly reason: string;
    };

/** What the records landings of one follow did: each change's outcome, and whether every one finished. */
export interface RecordsLandings {
  readonly whole: boolean;
  readonly outcomes: readonly RecordsLanded[];
}

/**
 * Whether a change reads, on a twin's records, done with no binding line of
 * code, and, unless its save set it done again, with no landed line.
 */
function landsRecords(
  table: BindingTable,
  records: Readonly<Record<string, string>>,
  change: string,
  again: boolean,
): boolean {
  const text = records[change];
  if (text === undefined || recordFacts(text).state !== "done" || !holdsNoCode(table, change))
    return false;
  const landed = landedLine(table, change);
  return landed === undefined || (again && landed.how === "records");
}

/**
 * The paths a twin changed since it last met `main`, by one git process;
 * undefined where git cannot compare them, which waits.
 */
function changedSince(store: string, main: string, tip: string): readonly string[] | undefined {
  try {
    return artifactsAt(store)
      .text(["diff", "--name-only", "--no-renames", "-z", `${main}...${tip}`], {
        stdio: ["pipe", "pipe", "pipe"],
      })
      .split("\0")
      .filter((path) => path !== "");
  } catch {
    return undefined;
  }
}

/** The code branch a twin is of: `<branch>` of `twin/<branch>`, or the branch a holding twin stands in for. */
function codeBranchOf(store: string, twin: string): string | undefined {
  const named = twin.startsWith("detached/")
    ? holdingFor(store, twin.slice("detached/".length))
    : twin;
  return named?.startsWith("twin/") === true ? named.slice("twin/".length) : undefined;
}

/**
 * Whether the code a branch holds has landed: the default branch holds its
 * tip, or every commit of it the default branch lacks is tied to a change
 * that has landed, as after a squash or a rebase of that code.
 */
function codeLanded(
  root: string,
  table: BindingTable,
  tips: DefaultTips,
  codeTip: string,
): boolean {
  if (tips.tips.some((each) => codeHolds(root, each, codeTip))) return true;
  const ahead = listed(root, ["--ignore-missing", codeTip, "--not", ...tips.tips, "--"]);
  const tied = commitLines(table);
  return ahead.every((commit) => {
    const tie = tied.get(commit);
    return tie !== undefined && tie.kind !== "guess" && landedWithItsCode(table, tie.change);
  });
}

/** What a twin's records landing waits on, or "unread" where git cannot compare it with `main`, or none. */
type TwinWait = RecordsWait | "unread" | undefined;

/**
 * What a records landing of a twin waits on (J-282, ruling 2): its code
 * branch's code the default branch lacks, then the first record the twin
 * changed since it last met `main` of a change that has not landed and that
 * is neither one of those landing, dropped, nor done with no code; none
 * where `main` holds the twin. The settle of a records landing's pair asks
 * the same.
 * @param store the store's folder
 * @param root the code checkout's root, whose code refs are read
 * @param table the binding lines
 * @param twin the twin
 * @param landing the changes whose records land
 * @returns what it waits on, "unread", or undefined
 */
export function recordsWaitOf(
  store: string,
  root: string,
  table: BindingTable,
  twin: string,
  landing: readonly string[],
): TwinWait {
  const main = refValueOf(store, "refs/heads/main");
  const tip = refValueOf(store, twinRef(twin));
  if (main === undefined || tip === undefined || storeHolds(store, main, tip)) return undefined;
  const tips = defaultTips(root);
  const code = codeBranchOf(store, twin);
  const codeTip = code === undefined ? undefined : codeRefOf(root, `refs/heads/${code}`);
  if (code !== undefined && codeTip !== undefined && !codeLanded(root, table, tips, codeTip))
    return { on: "code", branch: code };
  const paths = changedSince(store, main, tip);
  if (paths === undefined) return "unread";
  const records = savedGuardLines(store, twin)?.records ?? {};
  for (const path of paths) {
    const record = recordOfPath(path);
    if (record?.kind !== "change" || landing.includes(record.id)) continue;
    // A change landed by its records whose commit a line ties since has code that has not landed (J-282, ruling 3).
    if (landedWithItsCode(table, record.id)) continue;
    // A change dropped, or done with no code, has no code landing to wait for, so its record rides along.
    const text = records[record.id];
    const state = text === undefined ? undefined : recordFacts(text).state;
    if (state === "dropped" || (state === "done" && holdsNoCode(table, record.id))) continue;
    return { on: "record", path };
  }
  return undefined;
}

/**
 * Land the records of the changes noted (J-282, ruling 2), under the lock
 * the caller holds, at the follow every command runs: for each twin a
 * noted change was set done on, the changes that read done there with no
 * code, those its own save noted and any other the twin changed since it
 * last met `main` that has no landed line, land together: the twin merged
 * into `main` with no working folder and one `landed` line appended for
 * each, naming no commit. A note whose twin no longer stands, as after a
 * holding twin's way back, is read on the twin this checkout's folder is on.
 * A twin that waits keeps its notes with what it waits on, and is read
 * again in the same follow once another twin's records land; a twin left
 * unmerged is noted as a landing's pair is, and the next command tries
 * again; a twin that holds history a redaction rewrote waits as a landing
 * does.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 * @param here the records folder
 * @param table the binding lines, read fresh under the lock
 * @param at a test's seam at each point
 * @param fresh the changes this save's own claims noted, landed whether or not the note was written
 * @returns each change's outcome, and whether every one finished
 */
export function landRecords(
  held: Held,
  root: string,
  here: RecordsHere,
  table: BindingTable,
  at?: (point: MergePoint | LandingPoint) => void,
  fresh: readonly RecordsOwed[] = [],
): RecordsLandings {
  const { store } = held;
  const standing = recordsOwed(store);
  const noted = [
    ...standing,
    ...fresh.filter(
      (each) => !standing.some((one) => one.change === each.change && one.twin === each.twin),
    ),
  ];
  if (noted.length === 0) return { whole: true, outcomes: [] };
  // A note's twin gone, as a holding twin after its way back, is read on the twin this folder is on.
  const current = folderTwinOf(store, here.name);
  let pending: RecordsOwed[] = noted.map((each) =>
    refValueOf(store, twinRef(each.twin)) === undefined && current !== undefined
      ? { change: each.change, twin: current }
      : { change: each.change, twin: each.twin },
  );
  const final = new Map<string, RecordsLanded>();
  let read = table;
  // A twin that waits is read again once another twin's records land, as many times as there are twins.
  for (let pass = 0; pass <= noted.length && pending.length > 0; pass++) {
    let landedAny = false;
    const next: RecordsOwed[] = [];
    for (const twin of [...new Set(pending.map((each) => each.twin))].sort()) {
      const changes = pending.filter((each) => each.twin === twin).map((each) => each.change);
      for (const outcome of landTwinRecords(held, root, here, read, twin, changes, at)) {
        final.set(outcome.change, outcome);
        if (outcome.kind === "landed") landedAny = true;
        else if (outcome.kind === "waits") next.push({ change: outcome.change, twin });
      }
      if (landedAny) read = refreshedTable(store, held);
    }
    if (!landedAny) break;
    pending = next;
  }
  const outcomes = [...final.values()];
  // A landed change's note goes; one that waits keeps what it waits on; one unfinished stays to be read again; one no longer owed goes.
  const kept: RecordsOwed[] = outcomes.flatMap((outcome): RecordsOwed[] =>
    outcome.kind === "landed"
      ? []
      : outcome.kind === "waits"
        ? [{ change: outcome.change, twin: outcome.twin, waits: outcome.wait }]
        : [{ change: outcome.change, twin: outcome.twin }],
  );
  if (JSON.stringify(kept) !== JSON.stringify(standing)) writeRecordsOwed(held, kept);
  return {
    whole: !outcomes.some((outcome) => outcome.kind === "unmerged" || outcome.kind === "failed"),
    outcomes,
  };
}

/** The records landing of one twin's changes, under the lock: each noted change's outcome, none for a change that no longer lands its records. */
function landTwinRecords(
  held: Held,
  root: string,
  here: RecordsHere,
  table: BindingTable,
  twin: string,
  noted: readonly string[],
  at?: (point: MergePoint | LandingPoint) => void,
): readonly RecordsLanded[] {
  const { store } = held;
  const records = savedGuardLines(store, twin)?.records;
  const main = refValueOf(store, "refs/heads/main");
  const tip = refValueOf(store, twinRef(twin));
  // A twin gone, or a change that no longer reads done with no code, owes nothing: its code's landing or its next done save lands it.
  if (records === undefined || main === undefined || tip === undefined) return [];
  const own = noted.filter((change) => landsRecords(table, records, change, true));
  if (own.length === 0) return [];
  let landing: readonly string[] = own;
  const each = (outcome: (change: string) => RecordsLanded): readonly RecordsLanded[] =>
    landing.map(outcome);
  if (storeHolds(store, main, tip)) {
    // Main holds the twin, as after a kill between the merge and the line: a change whose records already landed owes no second line.
    landing = own.filter((change) => landedLine(table, change) === undefined);
    if (landing.length === 0) return [];
  } else {
    const wait = recordsWaitOf(store, root, table, twin, own);
    if (wait === "unread")
      return each((change) => ({
        kind: "failed",
        change,
        twin,
        reason: `${twinShownOf(twin)} could not be compared with main`,
      }));
    // Every other change the twin changed that lands its records and has no landed line lands with them.
    const paths = changedSince(store, main, tip) ?? [];
    landing = [
      ...new Set([
        ...own,
        ...paths.flatMap((path) => {
          const record = recordOfPath(path);
          return record?.kind === "change" && landsRecords(table, records, record.id, false)
            ? [record.id]
            : [];
        }),
      ]),
    ].sort();
    const blocking = wait ?? recordsWaitOf(store, root, table, twin, landing);
    if (blocking !== undefined && blocking !== "unread")
      return own.map((change) => ({ kind: "waits", change, twin, wait: blocking }));
    // History a redaction rewrote is never merged in (J-254, ruling 35).
    const rewritten = redactedHistory(store, tip, redactionsKnown(store));
    if (rewritten !== undefined) {
      noteUnmerged(held, "main", {
        with: twin,
        by: "redacted",
        change: own[0],
        files: [rewritten.path],
      });
      return each((change) => ({
        kind: "failed",
        change,
        twin,
        reason: landingHeldLine(twin, rewritten.path, change),
      }));
    }
    const merged = mergeTwin(held, "main", twin, at, here);
    const note = { with: twin, by: "landing" as const, change: landing[0] };
    if (merged.kind === "unmerged") {
      noteUnmerged(held, "main", { ...note, files: merged.files });
      return each((change) => ({ kind: "unmerged", change, twin, files: merged.files }));
    }
    if (merged.kind === "failed")
      return each((change) => ({ kind: "failed", change, twin, reason: merged.reason }));
    noteUnmerged(held, "main", { ...note, files: undefined });
  }
  at?.("landing-merged");
  const stamp = new Date().toISOString();
  const events: BindingEvent[] = landing.map((change) => ({
    kind: "landed",
    change,
    at: stamp,
    by: "command",
    branch: defaultTips(root).name,
    tree: null,
    code: null,
    parents: null,
    patch: null,
    commit: null,
    of: null,
    from: null,
    how: "records",
  }));
  const parent = refValueOf(store, "refs/heads/main") ?? "";
  const appended = appendBindings(held, "main", events, { here });
  if (appended._tag === "err")
    return each((change) => ({ kind: "failed", change, twin, reason: appended.error.message }));
  noteAppended(held, parent, appended.value);
  return appended.value.lines.map((line) => ({ kind: "landed", change: line.change, line }));
}

/** What a command's reading for landings did: whether every landing found was landed, and how many were found. */
export interface LandingsFollowed {
  readonly whole: boolean;
  readonly landings: number;
}

/**
 * Find and land, at a command (rulings 11, 12 and 25): the commits the
 * default branch gained since this checkout's last reading read for
 * landings, each landing's
 * twins merged into the artifacts' `main` and its line written; the
 * reading noted only once every landing found is landed, so a kill or a
 * twin left unmerged is read again by the next command.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 * @param here the records folder
 * @param table the binding lines, read fresh under the lock
 * @param at a test's seam at each point
 * @returns whether every landing found was landed, and how many were found
 */
export function followLandings(
  held: Held,
  root: string,
  here: RecordsHere,
  table: BindingTable,
  at?: (point: MergePoint | LandingPoint) => void,
): LandingsFollowed {
  const tips = defaultTips(root);
  // A landing's note goes once a line names that landing's commit, never because an older line stands, or once its commit has left the default branch here (ruling 26; J-265, ruling 8).
  pruneUnmerged(
    held,
    (twin, note) =>
      twin === "main" &&
      note.by === "landing" &&
      ((note.change !== undefined && landedSince(table, note.change, note.commit, note.prior)) ||
        (note.commit !== undefined && leftBranch(root, tips, note.commit))),
  );
  const last = lastRead(here);
  const looking = candidates(table, tips.name).map((candidate) => candidate.change);
  // A change the index newly holds, as a twin fetched after its code, is looked for from the start of the reading (J-254, ruling 15).
  const fresh =
    last.read.length === 0 || last.changes === undefined
      ? new Set<string>()
      : new Set(looking.filter((change) => !(last.changes ?? []).includes(change)));
  const since = findLandings(root, table, tips, last.read);
  const again = fresh.size === 0 ? [] : findLandings(root, table, tips, [], fresh);
  const found = [
    ...new Map([...since, ...again].map((landing) => [landing.change, landing])).values(),
  ];
  let whole = true;
  for (const landing of found)
    if (landChange(held, here, table, tips.name, landing, at).kind !== "landed") whole = false;
  if (whole) noteRead(here, tips.tips, looking);
  return { whole, landings: found.length };
}
