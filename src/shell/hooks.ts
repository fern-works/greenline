import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isChangeId, parseRecordForm } from "../core/change.ts";
import type { DeclaredCheck, ProjectFiles } from "../core/checks.ts";
import { parseChecksFile } from "../core/facts.ts";
import {
  AGENT_TRAILER_KEY,
  changeOfBranch,
  commitLineFacts,
  GIT_HOOK_NAMES,
  gitHookCommand,
  gitHookScript,
  gitVersionOf,
  GREENLINE_HOOKS_PATH,
  isDefaultBranch,
  manualLine,
  pushOwnerOf,
  recordFacts,
  recordPath,
  registrationFor,
  TRAILER_KEY,
  type BranchChange,
  type BranchCommit,
  type BranchFacts,
  type RecordEntry,
  type RecordedFact,
  type RecordFacts,
  type Registration,
  type WorktreePlace,
} from "../core/git-hooks.ts";
import type { HookSettings, Manifest } from "../core/manifest.ts";
import { SHOWN_PATCH, stopCommitOwed, type ShownEdits } from "../core/mirror.ts";
import {
  CLAUDE_LOCAL_ADAPTER,
  FILE_ADAPTERS,
  HARNESSES,
  JSON_ADAPTERS,
  PRESENCE_MARKERS,
  SYNC_ON_WORD,
  type Harness,
  type HooksReport,
} from "../core/adapters.ts";
import type { DesiredFile } from "../core/render.ts";
import { FixedAnswers, gitExitCode, readGit } from "./code-tree.ts";
import { setLocalConfig, unsetLocalConfig } from "./git.ts";
import { onLastingPath } from "./process.ts";
import { STORE, RECORDS, twinOf } from "../core/store.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { storedLock, workspaceSettings } from "./settings.ts";
import {
  codeDefaultBranch,
  codeHeadOf,
  checkoutPaths,
  codeTwinOf,
  folderTwinOf,
  gitDirsOf,
  homePath,
  localPath,
  recordsHere,
  recordsRoot,
  settingsPath,
  signatureOf,
  storeFolderOf,
  storeFolderPath,
  storeRefsUnder,
  worktreeTwins,
  type RecordsHere,
} from "./store.ts";
import {
  checkoutTwin,
  holdsTwinLive,
  liveHolders,
  recordsReadAsSaved,
  savedHere,
  twinOfBranch,
  type LiveHolder,
} from "./records.ts";
import { indexedGuardLines, savedGuardLines, type GuardLines } from "./writer.ts";
import { codeCommitOfLine, CODE_COMMIT_FORMAT, commitsTable, scopedTable } from "./bindings.ts";
import { commitState, holdsNoCode, landedLine, landedWithItsCode } from "../core/binding.ts";
import type { DoneElsewhere, OpenOnTwin } from "../core/situation.ts";
import { recordsOwed } from "./records-owed.ts";

/**
 * What the git hooks and `greenline event` read on the disk and from git,
 * and the hooks' registration (`workshop/components/installation-payload.md`,
 * "The git hooks"). Both run on every commit or every tool call, so nothing
 * here loads the installation: a record is read for the front-matter lines
 * the hooks need, never judged against the modes, and every git command is
 * read-only but the registration's local configuration.
 */

const LEDGER = RECORDS.ledger;
const MANAGED_GUIDE = "README.md";

/**
 * The branch HEAD names, undefined when it is detached or git cannot say.
 * @param root the repository root
 * @returns the branch's short name
 */
export function currentBranch(root: string): string | undefined {
  const read = readGit(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (read._tag === "err") return undefined;
  const branch = read.value.trim();
  return branch === "" ? undefined : branch;
}

/**
 * Whether a merge is under way: git's `MERGE_HEAD` stands, as it does while
 * a commit concludes a merge that stopped on a conflict, the landing's
 * merge among them.
 * @param root the repository root
 * @returns true while git holds a merge to conclude
 */
export function merging(root: string): boolean {
  return gitExitCode(root, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]) === 0;
}

/**
 * The records this checkout's records folder holds, each with its lines,
 * sorted by id (J-249): the files the agent wrote, saved or not.
 * @param root the repository root
 * @returns the records; none when the ledger is absent or unreadable
 */
export function workingRecords(root: string): readonly RecordEntry[] {
  const saved = savedWithNoFolder(root);
  if (saved !== undefined)
    return Object.entries(saved)
      .filter(([id]) => isChangeId(id))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, text]) => ({ id, facts: recordFacts(text) }));
  let names: readonly string[];
  try {
    names = readdirSync(join(recordsRoot(root), LEDGER)).filter(
      (name) => name.endsWith(".md") && name !== MANAGED_GUIDE,
    );
  } catch {
    return [];
  }
  return names
    .map((name) => name.slice(0, -".md".length))
    .filter((id) => isChangeId(id))
    .sort()
    .flatMap((id) => {
      const facts = workingRecord(root, id);
      return facts === undefined ? [] : [{ id, facts }];
    });
}

/** `init.defaultBranch` as git answered it, kept for the process while the repository's own configuration is unchanged. */
const configuredDefaults = new FixedAnswers<{ readonly branch: string | undefined }>();

/**
 * The remote's HEAD, read from git's file of the symbolic ref with no git
 * process; git is asked only where the repository keeps its refs in a
 * reftable, which has no such file.
 */
function originHead(root: string): string | undefined {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) return undefined;
  try {
    const text = readFileSync(join(dirs.commonDir, "refs", "remotes", "origin", "HEAD"), "utf8");
    return /^ref:\s*refs\/remotes\/origin\/(.+)$/m.exec(text)?.[1]?.trim();
  } catch {
    if (!existsSync(join(dirs.commonDir, "reftable"))) return undefined;
    const remote = readGit(root, [
      "symbolic-ref",
      "--quiet",
      "--short",
      "refs/remotes/origin/HEAD",
    ]);
    return remote._tag === "ok" && remote.value.trim().startsWith("origin/")
      ? remote.value.trim().slice("origin/".length)
      : undefined;
  }
}

/**
 * The repository's default branch, as its remote's HEAD or git's
 * `init.defaultBranch` names it; undefined when nothing names one. The
 * remote's HEAD is read from git's files, and the configuration is asked of
 * git once in a process while the repository's own configuration file is
 * unchanged (J-253, ruling 28).
 * @param root the repository root
 * @returns the branch's short name
 */
export function defaultBranch(root: string): string | undefined {
  const remote = originHead(root);
  if (remote !== undefined) return remote;
  const dirs = gitDirsOf(root);
  let stamp = "";
  try {
    stamp = dirs === undefined ? "" : String(statSync(join(dirs.commonDir, "config")).mtimeMs);
  } catch {
    // A configuration that cannot be read is asked again each time.
  }
  return configuredDefaults.answer(
    root,
    `init.defaultBranch\0${stamp}`,
    () => {
      const configured = readGit(root, ["config", "--get", "init.defaultBranch"]);
      return {
        branch:
          configured._tag === "ok" && configured.value.trim() !== ""
            ? configured.value.trim()
            : undefined,
      };
    },
    () => stamp !== "",
  ).branch;
}

/**
 * Whether the repository names a remote, read from its configuration alone,
 * never by contacting one. Where git cannot say, it is taken as having one,
 * so the default branch is held for no change on a fact git did not give.
 * @param root the repository root
 * @returns true when `git remote` lists one, or git cannot say
 */
function hasRemote(root: string): boolean {
  const read = readGit(root, ["remote"]);
  return read._tag === "err" || read.value.trim() !== "";
}

/**
 * The records a commit is judged by (J-249, ruling 17): no record rides in a
 * code commit, so a commit's doors read the records folder, saved or not.
 * @param root the repository root
 * @returns the records, sorted by id
 */
function indexedRecords(root: string): readonly RecordEntry[] {
  return workingRecords(root);
}

/**
 * The changes a code commit made now concludes (J-249, rulings 15 and 17):
 * each whose record the twin holds saved `open` while the records folder
 * has moved it on, done, stopped or dropped and not yet saved, so the code
 * commit made before the save is still that change's.
 * @param root the repository root
 * @returns their ids, sorted
 */
function finishingChanges(root: string): readonly string[] {
  return workingRecords(root)
    .filter(
      (entry) =>
        entry.facts.state !== "open" && committedRecord(root, "HEAD", entry.id)?.state === "open",
    )
    .map((entry) => entry.id);
}

/** The change a `greenline/<id>` branch names, read from its name alone. */
function namedScope(branch: string | undefined): readonly string[] {
  const named =
    branch?.startsWith("greenline/") === true ? branch.slice("greenline/".length) : undefined;
  return named !== undefined && isChangeId(named) ? [named] : [];
}

/**
 * The changes whose branch a code branch is (rulings 20 and 32): the change
 * open on it with its plan's tickets, and the change a `greenline/<id>`
 * branch names; none where no change is the branch's.
 * @param root the code checkout's root
 * @param branch the branch, undefined where HEAD is detached
 * @returns the changes' ids
 */
export function branchScope(root: string, branch: string | undefined): ReadonlySet<string> {
  if (branch === undefined) return new Set();
  const open = changeOfBranch(branch, branchFacts(root));
  return new Set([
    ...(open?.trailers ?? []),
    ...(open === undefined ? [] : [open.id]),
    ...namedScope(branch),
  ]);
}

/** The branch an object pushed or held stands for: the local branch it names, else the branch HEAD names. */
function branchOfObject(root: string, object: string): string | undefined {
  if (
    object !== "HEAD" &&
    gitExitCode(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${object}`]) === 0
  )
    return object;
  return currentBranch(root);
}

/**
 * The changes the commits of a range belong to, each a change's id (J-252,
 * rulings 27, 32 and 34): the change lines they carry, and the change each
 * one's binding ties it to, as the index answers it with no git process and
 * reading only the changes of those commits: by the line that names the
 * commit, the note the hooks made of it or its carried record, and by an
 * open prepared line's tree and parents only for the changes the scope
 * names, those open on the commits' branch. A guess's change is apart: it
 * counts at a door for a hold and never for a lift (ruling 32).
 */
function changeLinesOf(
  root: string,
  range: readonly string[],
  scope: ReadonlySet<string>,
): ChangeLines {
  const carried = readGit(root, [
    "log",
    `--format=${CODE_COMMIT_FORMAT}%x00%(trailers:key=${TRAILER_KEY},valueonly,separator=%x1f)`,
    ...range,
  ]);
  if (carried._tag === "err") return { firm: [], guessed: [] };
  const read = carried.value.split("\n").flatMap((line) => {
    const commit = codeCommitOfLine(line);
    return commit === undefined ? [] : [{ line, commit }];
  });
  const table = commitsTable(
    root,
    scope,
    read.map(({ commit }) => commit),
  );
  const guessed = new Set<string>();
  const ids = read.flatMap(({ line, commit }) => {
    const typed = (line.split("\0")[4] ?? "")
      .split("\x1f")
      .map((value) => value.trim())
      .filter((value) => isChangeId(value));
    const state = commitState(table, commit, () => false, { open: scope });
    if (state.state === "guess") guessed.add(state.change);
    return state.state === "bound" || state.state === "late" ? [...typed, state.change] : typed;
  });
  return { firm: [...new Set(ids)].sort(), guessed: [...guessed].sort() };
}

/** The changes a range's commits belong to: those their lines or bindings tie, and those a guess ties apart. */
interface ChangeLines {
  readonly firm: readonly string[];
  readonly guessed: readonly string[];
}

/** Whether a change's record this checkout's twin holds is saved open or stopped. */
function unfinished(root: string, id: string): boolean {
  const state = committedRecord(root, "HEAD", id)?.state;
  return state === "open" || state === "stopped";
}

/**
 * The changes a commit names in its change line whose record this
 * checkout's twin holds saved `open` or `stopped` (J-139 S1; J-249, ruling
 * 23): what a push of that commit to the default branch would land
 * unfinished.
 * @param root the repository root
 * @param object the commit
 * @returns each record's id and state, sorted by id; none when git cannot say
 */
export function unfinishedRecordsAt(
  root: string,
  object: string,
): readonly { readonly id: string; readonly state: string }[] {
  const lines = changeLinesOf(
    root,
    ["-1", object],
    branchScope(root, branchOfObject(root, object)),
  );
  // A guess of an unfinished change holds as that change's own commit does (ruling 32).
  return [...new Set([...lines.firm, ...lines.guessed])].sort().flatMap((id) => {
    const state = committedRecord(root, "HEAD", id)?.state;
    return state === "open" || state === "stopped" ? [{ id, state }] : [];
  });
}

/**
 * The change a commit pushed from a branch other than the default one
 * carries (J-139 S1; J-249, ruling 23): the one change the branch's commits
 * since the default branch name in their change lines whose record the
 * twin holds saved `open`, `stopped` or `done`, a plan's tickets read as
 * their planning change (J-272, ruling 2, {@link pushOwnerOf}). None where
 * the repository has no remote, HEAD names the default branch, no default
 * branch is found, the commits name no such change in their lines and
 * bindings, or a guess of an unfinished change stands beside the one they
 * name; null where the changes they name belong to no one change, which the
 * doors refuse as a push no change was found for (J-272, ruling 2).
 * @param root the repository root
 * @param object the commit pushed
 * @returns the change's id, null where the commits' changes are not one, or undefined
 */
export function pushedChange(root: string, object: string): string | null | undefined {
  if (!hasRemote(root)) return undefined;
  const named = defaultBranch(root);
  const current = currentBranch(root);
  if (current !== undefined && isDefaultBranch(current, named)) return undefined;
  const base = (named === undefined ? ["main", "master"] : [named])
    .flatMap((branch) => [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`])
    .find((ref) => gitExitCode(root, ["rev-parse", "--verify", "--quiet", ref]) === 0);
  if (base === undefined) return undefined;
  const lines = changeLinesOf(
    root,
    [`${base}..${object}`],
    branchScope(root, branchOfObject(root, object)),
  );
  const firm = lines.firm.filter((id) => {
    const state = committedRecord(root, "HEAD", id)?.state;
    return state === "open" || state === "stopped" || state === "done";
  });
  // A guess counts for a hold and never for a lift (ruling 32): a guess of an unfinished change is one more
  // change the push carries, so no one change's words lift it; a guess of a done change counts for nothing.
  const held = [...new Set([...firm, ...lines.guessed.filter((id) => unfinished(root, id))])];
  if (firm.length === 0) return undefined;
  // A plan's tickets are read as their planning change, whose branch they share (J-272, ruling 2);
  // lines that name changes belonging to no one change are no change's push, a guess beside one change none.
  const records = headRecords(root);
  const owner = pushOwnerOf(firm, records);
  if (owner === undefined) return null;
  return pushOwnerOf(held, records) === owner ? owner : undefined;
}

/**
 * The changes a merge of a commit lands by its commits (J-283, ruling 6;
 * N-81, reading (c)): each change the commits HEAD lacks carry in their
 * change lines and bindings, as the push door reads a pushed branch's
 * ({@link pushedChange}), a ticket read as its planning change, however the
 * merge names the commit, a branch of any name, a remote-tracking branch,
 * a commit or an expression; so a merge of a change worked on a branch of
 * another name than `greenline/<id>` is held to its landing words with no
 * trailer typed, and a branch holding two changes is held to each one's.
 * None where the default branch, local or any remote's, holds the commit,
 * since that merge updates a branch from its base, none for a change HEAD's
 * own commits since the base carry, which the merge updates, a pull of its
 * own branch among them, and none for a change whose landing greenline
 * found already.
 * @param root the repository root
 * @param object the commit merged
 * @returns the changes' ids
 */
export function mergedCommitChanges(root: string, object: string): readonly string[] {
  const named = defaultBranch(root);
  const defaults = named === undefined ? ["main", "master"] : [named];
  const remotes = readGit(root, ["for-each-ref", "--format=%(refname)", "refs/remotes/"]);
  const bases = [
    ...defaults.map((branch) => `refs/heads/${branch}`),
    // The default branch of every remote, origin's, upstream's and any other's.
    ...(remotes._tag === "ok" ? remotes.value.split("\n") : [])
      .map((line) => line.trim())
      .filter((ref) => defaults.some((branch) => ref.endsWith(`/${branch}`))),
  ].filter((ref) => gitExitCode(root, ["rev-parse", "--verify", "--quiet", ref]) === 0);
  if (bases.some((ref) => gitExitCode(root, ["merge-base", "--is-ancestor", object, ref]) === 0))
    return [];
  const current = currentBranch(root);
  const holding = readGit(root, [
    "for-each-ref",
    "--contains",
    object,
    "--format=%(refname:short)",
    "refs/heads/",
  ]);
  const branch = (holding._tag === "ok" ? holding.value.split("\n") : [])
    .map((line) => line.trim())
    .find((line) => line !== "" && line !== current);
  const lines = changeLinesOf(root, [`HEAD..${object}`], branchScope(root, branch));
  if (lines.firm.length === 0) return [];
  const here = recordsHere(root);
  const saved =
    here === undefined
      ? undefined
      : branch === undefined
        ? savedHere(root)
        : savedGuardLines(here.store, twinOfBranch(root, here, branch));
  const records = Object.entries(saved?.records ?? {})
    .filter(([id]) => isChangeId(id))
    .map(([id, text]) => ({ id, facts: recordFacts(text) }));
  // A change HEAD's own commits since the base carry is updated by this merge, a pull of its branch among them.
  const base = bases.find((ref) => ref.startsWith("refs/heads/")) ?? bases[0];
  const own =
    base === undefined || current === undefined
      ? new Set<string>()
      : new Set(changeLinesOf(root, [`${base}..HEAD`], branchScope(root, current)).firm);
  const owners = lines.firm
    .filter((id) => !own.has(id))
    .filter((id) => landedLine(scopedTable(root, { changes: [id] }), id) === undefined)
    .map((id) => pushOwnerOf([id], records) ?? id);
  return [...new Set(owners)];
}

/**
 * The paths the index holds changed from HEAD, added, modified, deleted or
 * renamed, a rename's old path and its new one both, from the root (J-118
 * S1): what tells a discussion's commit apart.
 * @param root the repository root
 * @returns the paths, sorted; none when git cannot say
 */
export function stagedPaths(root: string): readonly string[] {
  const staged = readGit(root, ["diff", "--cached", "--name-only", "--no-renames", "-z"]);
  if (staged._tag === "err") return [];
  return staged.value
    .split("\0")
    .filter((path) => path !== "")
    .sort();
}

/** A path with its links resolved, or as given where it stands nowhere. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The linked worktree a root is, read from git (J-193 S1): its own root and
 * the main checkout's, where its git directory is not the one every
 * worktree shares; undefined in the main checkout, a bare or a submodule's
 * own git directory, and where git cannot say.
 * @param root the repository root
 * @returns the worktree's place, or undefined
 */
function worktreePlace(root: string): WorktreePlace | undefined {
  const read = readGit(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir",
    "--git-common-dir",
  ]);
  if (read._tag === "err") return undefined;
  const [own, common] = read.value.split("\n").map((line) => line.trim());
  if (own === undefined || common === undefined || own === "" || common === "") return undefined;
  if (realPath(own) === realPath(common) || basename(common) !== ".git") return undefined;
  return { roots: [...new Set([realPath(root), resolve(root)])], main: realPath(dirname(common)) };
}

/**
 * The linked worktree's place and the change trailers HEAD's commit
 * carries, which the ground line's reading takes (J-193 S1); nothing in the
 * main checkout, where no git command beyond one is run.
 */
function groundFacts(root: string): Pick<BranchFacts, "worktree" | "tip"> {
  const worktree = worktreePlace(root);
  if (worktree === undefined) return {};
  // HEAD's change lines, and the change its binding ties it to (J-252, rulings 27 and 32); the branch's facts are
  // being read here, so an open prepared line is matched only for the change a `greenline/<id>` branch names.
  const tip = changeLinesOf(root, ["-1", "HEAD"], new Set(namedScope(currentBranch(root)))).firm;
  return { worktree, tip };
}

/**
 * What decides the change of a branch, read from the repository as it stands.
 * @param root the repository root
 * @returns the branch HEAD names, the default branch, whether a remote exists, the working tree's records and the changes the commit being made concludes
 */
export function branchFacts(root: string): BranchFacts {
  return factsOver(root, workingRecords(root));
}

/** The branch's facts over the records given, the working tree's or the index's, for the reader given. */
function factsOver(root: string, records: readonly RecordEntry[]): BranchFacts {
  return {
    current: currentBranch(root),
    defaultBranch: defaultBranch(root),
    hasRemote: hasRemote(root),
    records,
    // Only a record the facts no longer hold open can be one a commit concludes.
    finishing: records.every((entry) => entry.facts.state === "open") ? [] : finishingChanges(root),
    ...groundFacts(root),
  };
}

/**
 * The records this checkout's twin holds as last saved, each with its
 * lines, sorted by id (J-249, ruling 16): what the harness hook's guardrails
 * read the change and its state from, so a record whose state the folder
 * alone moves lifts nothing.
 * @param root the repository root
 * @returns the records; none where the twin holds none
 */
function headRecords(root: string): readonly RecordEntry[] {
  const saved = savedHere(root);
  return Object.entries(saved?.records ?? {})
    .filter(([id]) => isChangeId(id))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, text]) => ({ id, facts: recordFacts(text) }));
}

/**
 * The branch's facts over the records as HEAD's commit holds them (J-144
 * S4): the change the guardrails judge an act under and the state it
 * stands in are the committed record's, never the working tree's.
 * @param root the repository root
 * @returns the branch's facts, no commit being made
 */
export function committedFacts(root: string): BranchFacts {
  return {
    current: currentBranch(root),
    defaultBranch: defaultBranch(root),
    hasRemote: hasRemote(root),
    records: headRecords(root),
    finishing: [],
    ...groundFacts(root),
  };
}

/**
 * What decides the change of the commit being made, read by the commit's
 * own hooks alone, pre-commit, prepare-commit-msg and commit-msg: the
 * branch's facts over the records as the index carries them (J-135 S1),
 * with the change whose local landing's merge HEAD is (J-130 S1) and the
 * change whose record and folder alone the commit stages (J-143 S1). Every
 * other reader, the harness's guards, a push's hook, status and the mirror,
 * takes {@link branchFacts}, the working tree's, so the landing's last
 * commit lifts nothing but itself.
 * @param root the repository root
 * @returns the branch's facts and the landed change, if any
 */
export function commitFacts(root: string): BranchFacts {
  return factsOver(root, indexedRecords(root));
}

/**
 * Whether a change's record stands `done` or `dropped` in the working tree:
 * its working folder is the tidy's to remove, so no hook writes an event
 * there after it (J-143 S2). A record not yet written is still to open.
 * @param root the repository root
 * @param id the change
 * @returns true for a finished change
 */
function recordFinished(root: string, id: string): boolean {
  const state = workingRecord(root, id)?.state;
  return state === "done" || state === "dropped";
}

/**
 * Whether an event writer writes nothing into a change's working folder
 * (J-143 S2; J-289, ruling 5): its record stands done or dropped in the
 * records folder, or its working folder stands nowhere, as after its tidy,
 * and the change's twin as last saved reads it done or dropped, where this
 * checkout's records are on another twin, as a second clone's holding twin
 * cut before the first clone's done save. Read by file reads and no git
 * process: the twin of the code's branch and the change's own
 * `twin/greenline/<id>` by their derived indexes, the first that holds the
 * record deciding; a folder on the code's twin reads its own copy alone, so
 * an edit there that opens the change again logs, and so does a folder on
 * another twin whose copy differs from that twin's as last saved.
 * @param root the repository root
 * @param id the change
 * @returns true where no event is written for the change
 */
export function eventsClosed(root: string, id: string): boolean {
  if (recordFinished(root, id)) return true;
  if (existsSync(localPath(root, "work", id))) return false;
  const here = recordsHere(root);
  const signature = here === undefined ? signatureOf(root) : undefined;
  const store =
    here?.store ?? (signature === undefined ? undefined : storeFolderOf(root, signature));
  if (store === undefined) return false;
  const twin = codeTwinOf(root, here?.name ?? "");
  if (
    here !== undefined &&
    existsSync(join(here.folder, ".git")) &&
    checkoutTwin(root, here) === twin
  )
    return false;
  // A folder whose copy differs from its own twin's as last saved holds an unsaved edit, which decides, as one that opens the change again.
  if (here !== undefined && existsSync(join(here.folder, ".git"))) {
    const own = folderTwinOf(here.store, here.name);
    const saved = own === undefined ? undefined : indexedGuardLines(store, own)?.records[id];
    if (saved !== undefined && workingRecordText(root, id) !== saved) return false;
  }
  for (const on of [...new Set([twin, `twin/greenline/${id}`])]) {
    const text = indexedGuardLines(store, on)?.records[id];
    if (text === undefined) continue;
    const state = recordFacts(text).state;
    return state === "done" || state === "dropped";
  }
  return false;
}

/** A record's two texts, the working tree's and HEAD's commit's, each undefined where it stands nowhere. */
export interface RecordTexts {
  readonly working: string | undefined;
  readonly head: string | undefined;
}

/**
 * A record's text as the records folder holds it, and as the twin holds it
 * saved (J-208 S1; J-249, ruling 16).
 * @param root the repository root
 * @param id the change
 * @returns the folder's text and the saved one, each undefined where it stands nowhere
 */
export function recordTexts(root: string, id: string): RecordTexts {
  return { working: workingRecordText(root, id), head: savedRecordText(root, "HEAD", id) };
}

/**
 * The records this checkout's twin holds as last saved, where its records
 * folder is not built yet (J-249, rulings 12 and 16; J-262, ruling 5): a
 * hook builds no folder and reads the saved lines instead; undefined where
 * the folder stands, or where no twin can be named.
 * @param root the code checkout's root
 * @returns each record's text by its id, or undefined
 */
function savedWithNoFolder(root: string): Readonly<Record<string, string>> | undefined {
  const here = recordsHere(root);
  // An event whose start laid the folder or started its follow reads the records as last saved (J-274, ruling 4).
  if (
    here !== undefined &&
    existsSync(join(here.folder, ".git")) &&
    recordsReadAsSaved(root) === undefined
  )
    return undefined;
  const signature = signatureOf(root);
  const head = codeHeadOf(root);
  if (signature === undefined || (head.kind !== "branch" && here === undefined)) return undefined;
  const store = here?.store ?? storeFolderOf(root, signature);
  const twin =
    here === undefined
      ? twinOf(head, head.kind === "branch" && codeDefaultBranch(root, head.branch), "")
      : checkoutTwin(root, here);
  return savedGuardLines(store, twin)?.records ?? {};
}

/**
 * The records the twin of the code's HEAD holds as last saved, for a clone
 * not named yet, before its records folder's first build: the store its
 * pair names and the twin its branch takes; undefined where no pair or no
 * branch names one.
 */
function unnamedSaved(root: string): Readonly<Record<string, string>> | undefined {
  const signature = signatureOf(root);
  const head = codeHeadOf(root);
  if (signature === undefined || head.kind !== "branch") return undefined;
  return savedGuardLines(
    storeFolderOf(root, signature),
    twinOf(head, codeDefaultBranch(root, head.branch), ""),
  )?.records;
}

/** A record's text as the records folder holds it, or as last saved where no folder stands yet; undefined when it stands nowhere there. */
function workingRecordText(root: string, id: string): string | undefined {
  const saved = savedWithNoFolder(root);
  if (saved !== undefined) return saved[id];
  try {
    return readFileSync(join(recordsRoot(root), recordPath(id)), "utf8");
  } catch {
    return undefined;
  }
}

/** A record's lines as the records folder holds it; undefined when it stands nowhere there. */
export function workingRecord(root: string, id: string): RecordFacts | undefined {
  const text = workingRecordText(root, id);
  return text === undefined ? undefined : recordFacts(text);
}

/**
 * A record's lines as a code commit's doors read it (J-249, ruling 17): the
 * records folder's, since no record rides in the commit.
 * @param root the repository root
 * @param id the change
 * @returns the lines, or undefined when it stands nowhere
 */
export function stagedRecord(root: string, id: string): RecordFacts | undefined {
  return workingRecord(root, id);
}

/**
 * A record's text as a code commit's doors read it, the records folder's.
 * @param root the repository root
 * @param id the change
 * @returns the text, or undefined when it stands nowhere
 */
export function stagedRecordText(root: string, id: string): string | undefined {
  return workingRecordText(root, id);
}

/**
 * The one change whose record stands `stopped` in the working tree and in
 * HEAD's commit (J-149 S3): the change a resume on a branch that names no
 * change of its own reopens, as on a default branch with no remote. None
 * where no record or several stand so, since a write then names no one
 * change.
 * @param root the repository root
 * @returns the change's id, or undefined
 */
export function stoppedHere(root: string): string | undefined {
  const stopped = workingRecords(root).filter(
    (entry) =>
      entry.facts.state === "stopped" &&
      committedRecord(root, "HEAD", entry.id)?.state === "stopped",
  );
  return stopped.length === 1 ? stopped[0]?.id : undefined;
}

/** The store a checkout's records are in, the twin they are on, and the twins whose records are this checkout's. */
interface TwinsHere {
  readonly store: string;
  readonly twin: string;
  readonly own: ReadonlySet<string>;
  /** This checkout's name, undefined for a clone not named yet. */
  readonly name: string | undefined;
  /** The code checkout's root. */
  readonly root: string;
}

/**
 * The store of a checkout's records and its own twins, read with no git
 * process: the twin its records are on and the twin the code's HEAD names,
 * or, for a clone not named yet, before its records folder's first build,
 * the store its pair names and the twin of the code's HEAD.
 */
function twinsHere(root: string): TwinsHere | undefined {
  const here = recordsHere(root);
  if (here !== undefined) {
    const twin = checkoutTwin(root, here);
    return {
      store: here.store,
      twin,
      own: new Set([twin, codeTwinOf(root, here.name)]),
      name: here.name,
      root,
    };
  }
  const signature = signatureOf(root);
  if (signature === undefined) return undefined;
  const twin = codeTwinOf(root, "");
  return {
    store: storeFolderOf(root, signature),
    twin,
    own: new Set([twin]),
    name: undefined,
    root,
  };
}

/** The store's own twins of the change branches, by their whole refs. */
const CHANGE_TWINS = "refs/heads/twin/greenline/";

/**
 * A change stopped on another branch: its id, the branch whose twin holds
 * its record, the record's text as last saved there, and, where a linked
 * worktree of this clone has that branch checked out, the worktree's path,
 * where the change resumes.
 */
export interface StoppedOnTwin {
  readonly id: string;
  readonly branch: string;
  readonly text: string;
  readonly worktree?: string | undefined;
  /** The folder of another live clone whose holding twin holds the change, where it resumes (J-303, ruling 3). */
  readonly clone?: string | undefined;
}

/**
 * The changes stopped on the store's other twins of `greenline/*` branches
 * (J-274, rulings 2 and 3; the runs j258c-states-stop-1 and -2, whose
 * first turn on main and whose second clone found no stop the store held):
 * every record a twin of a change branch holds as last saved, read for its
 * form alone and named where it reads stopped, whatever branches this clone
 * holds, local, remote-tracking or none. The change's own twin decides its
 * state where it holds the record, and any other twin where it does not, as
 * a ticket's record rides its plan's; where the own twin stands and the
 * reader cannot read it, as a hook's with a stale derived index, the change
 * is not named. Where another checkout's records folder holds the twin, its
 * own copy of the record decides too, so a change that checkout set open
 * and has not saved yet is open there, never stopped (J-143 S2), and a
 * linked worktree of this clone that holds it is named as where it resumes.
 * Where another live clone holds the branch by its holding twin, the record
 * as that clone holds it decides, its own copy first, so a change it set
 * open or done is not named stopped, and one stopped there is named with
 * that clone's folder (J-303, ruling 3). The twin this checkout's records are on and the twin the code's HEAD names
 * are left out, since their records are this checkout's, and so is each id
 * given. Everything but the reader's twin reading is read by file reads.
 * @param root the code checkout's root
 * @param exclude the ids this checkout's records already hold
 * @param read a twin's records as last saved: the derived index alone at a hook's event, through git at a command
 * @returns the stopped changes, by id
 */
export function stoppedOnTwins(
  root: string,
  exclude: ReadonlySet<string>,
  read: (store: string, twin: string) => GuardLines | undefined,
): readonly StoppedOnTwin[] {
  const place = twinsHere(root);
  if (place === undefined) return [];
  const found = new Map<
    string,
    {
      readonly twin: string;
      readonly text: string;
      readonly own: boolean;
      readonly clone: string | undefined;
      readonly worktree: string | undefined;
      /** Whether a live clone's stand-in decided the text (J-303, ruling 3). */
      readonly standIn: boolean;
    }
  >();
  const unread = new Set<string>();
  const holders = worktreeTwins(place.store);
  const clone = gitDirsOf(root)?.commonDir;
  const live = liveHoldersHere(place, holders, clone);
  for (const ref of storeRefsUnder(place.store, CHANGE_TWINS).keys()) {
    const twin = ref.slice("refs/heads/".length);
    if (place.own.has(twin)) continue;
    const lines = read(place.store, twin);
    if (lines === undefined) unread.add(twin);
    const branch = twin.slice("twin/".length);
    for (const [id, saved] of Object.entries(lines?.records ?? {})) {
      if (exclude.has(id) || !isChangeId(id)) continue;
      const mine = branch === `greenline/${id}`;
      // The change's own twin says what its record reads; another twin only where the own one holds none.
      if (found.get(id)?.own === true || (found.has(id) && !mine)) continue;
      // A live clone's holding twin for this twin holds the record as that clone left it (J-303, ruling 3).
      const held = heldByClone(place.store, live.get(twin), id, saved, read);
      found.set(id, {
        twin,
        text: held?.text ?? saved,
        own: mine,
        clone: held?.worktree === false ? held.folder : undefined,
        worktree: held?.worktree === true ? held.folder : undefined,
        standIn: held !== undefined,
      });
    }
  }
  const paths = checkoutPaths(place.store);
  return [...found]
    .flatMap(([id, entry]): readonly StoppedOnTwin[] => {
      // An own twin that stands and could not be read leaves the change unnamed, never decided by a copy.
      if (!entry.own && unread.has(`twin/greenline/${id}`)) return [];
      if (!readsStopped(id, entry.text)) return [];
      // This checkout's own folder, left on the twin until its follow, is no other checkout's;
      // where a stand-in decided, the folder on the twin is a gone checkout's, which decides nothing (J-306, ruling 6).
      const holder =
        entry.standIn || holders.get(entry.twin) === place.name
          ? undefined
          : holders.get(entry.twin);
      const held = holder === undefined ? undefined : heldCopy(place.store, holder, id);
      // The holding checkout's own copy reads open, unsaved: the change is open there.
      if (held !== undefined && !readsStopped(id, held)) return [];
      const path = holder === undefined ? undefined : paths[holder];
      const worktree =
        path !== undefined && sameFolder(gitDirsOf(path)?.commonDir, clone) ? path : entry.worktree;
      return [
        {
          id,
          branch: entry.twin.slice("twin/".length),
          text: entry.text,
          worktree,
          clone: entry.clone,
        },
      ];
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Whether two folders are one, their links resolved; false where either is missing. */
function sameFolder(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

/** Whether a record's text reads stopped, read for its form alone. */
function readsStopped(id: string, text: string): boolean {
  const form = parseRecordForm(`${id}.md`, text);
  return form._tag === "ok" && form.value.position.state === "stopped";
}

/** The store's twins of the code's branches, by their whole refs. */
const BRANCH_TWINS = "refs/heads/twin/";

/**
 * The done changes on the store's other twins whose records have not
 * landed (J-289, ruling 3; the run j287c-others-claimsb, whose base named
 * no done change waiting elsewhere), read while the code's HEAD is on the
 * default branch, and none on any other: every record a twin of a code
 * branch holds as last saved, named where it reads
 * done by its state line and the binding lines hold no landing that stands for its code,
 * each with why its records stay off the artifacts' `main`: its landing
 * declined on the owner's words, its code not landed, or, for a change
 * with no code, its records waiting on another change's landing, or on the
 * code its branch holds where the store's note of records landings owed
 * says so. The change's own twin, `twin/greenline/<id>`, decides where it
 * holds the record, a change whose own twin stands unread left unnamed,
 * and otherwise the first twin that holds it done; another
 * checkout's own copy that no longer reads done leaves it unnamed, and so
 * does each id given. Everything but the reader's twin reading is read by
 * file reads, the binding lines by their derived index.
 * @param root the code checkout's root
 * @param exclude the ids this checkout's records already hold
 * @param read a twin's records as last saved: the derived index alone at a hook's event, through git at a command
 * @returns the done changes, by id
 */
export function doneOnTwins(
  root: string,
  exclude: ReadonlySet<string>,
  read: (store: string, twin: string) => GuardLines | undefined,
): readonly DoneElsewhere[] {
  const place = twinsHere(root);
  if (place === undefined || codeTwinOf(root, place.name ?? "") !== "main") return [];
  const named = recordsOnTwins(place, exclude, read, readsDone);
  if (named.length === 0) return [];
  const table = scopedTable(root, { changes: named.map((entry) => entry.id) });
  const owed = new Map(recordsOwed(place.store).map((each) => [each.change, each.waits]));
  return named
    .flatMap((entry): readonly DoneElsewhere[] => {
      if (landedWithItsCode(table, entry.id)) return [];
      const waits =
        recordFacts(entry.text).declined !== undefined
          ? "declined"
          : holdsNoCode(table, entry.id) && owed.get(entry.id)?.on !== "code"
            ? "records"
            : "code";
      return [
        {
          id: entry.id,
          branch: entry.branch,
          waits,
          clone: entry.clone,
        },
      ];
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The open changes whose records stand on the store's other twins (J-296,
 * ruling 4; the run j294c-two-clones, whose first clone on main read no
 * change a removed clone's saves had joined to the branch's twin), read
 * while the code's HEAD is on the default branch, and none on any other:
 * every record a twin of a code branch holds as last saved, named where it
 * reads open by its state line, each with its branch. The change's own
 * twin, `twin/greenline/<id>`, decides where it holds the record, a change
 * whose own twin stands unread left unnamed, and otherwise the first twin
 * that holds it open; another checkout's own copy that no longer reads open
 * leaves it unnamed, and so does each id given. A record another live clone
 * holds open by its holding twin is named with that clone's folder, and so
 * is a done one at `doneOnTwins` (J-303, ruling 3). Everything but the reader's
 * twin reading is read by file reads.
 * @param root the code checkout's root
 * @param exclude the ids this checkout's records already hold, and those open in another worktree
 * @param read a twin's records as last saved: the derived index alone at a hook's event, through git at a command
 * @returns the open changes, by id
 */
export function openOnTwins(
  root: string,
  exclude: ReadonlySet<string>,
  read: (store: string, twin: string) => GuardLines | undefined,
): readonly OpenOnTwin[] {
  const place = twinsHere(root);
  if (place === undefined || codeTwinOf(root, place.name ?? "") !== "main") return [];
  return recordsOnTwins(place, exclude, read, readsOpen)
    .map((entry) => ({
      id: entry.id,
      branch: entry.branch,
      clone: entry.clone,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The change records the store's other twins of code branches hold as last
 * saved in a state a reading names (J-289, ruling 3; J-296, ruling 4): the
 * change's own twin decides where it holds the record, and otherwise the
 * first twin that holds it so; a change whose own twin stands unread is
 * left unnamed, and so is one another checkout's own copy no longer reads
 * so, set otherwise and unsaved, and each id given. Where another live
 * clone's holding twin stands in for the twin, the record as that clone
 * holds it stands for the twin's, with the clone's folder (J-303, ruling 3).
 */
function recordsOnTwins(
  place: TwinsHere,
  exclude: ReadonlySet<string>,
  read: (store: string, twin: string) => GuardLines | undefined,
  reads: (text: string) => boolean,
): readonly {
  readonly id: string;
  readonly branch: string;
  readonly text: string;
  readonly clone: string | undefined;
}[] {
  const found = new Map<
    string,
    {
      readonly twin: string;
      readonly text: string;
      readonly own: boolean;
      readonly clone: string | undefined;
      /** Whether a live clone's stand-in decided the text (J-303, ruling 3). */
      readonly standIn: boolean;
    }
  >();
  const unread = new Set<string>();
  const holders = worktreeTwins(place.store);
  const live = liveHoldersHere(place, holders, gitDirsOf(place.root)?.commonDir);
  for (const ref of storeRefsUnder(place.store, BRANCH_TWINS).keys()) {
    const twin = ref.slice("refs/heads/".length);
    if (place.own.has(twin)) continue;
    const branch = twin.slice("twin/".length);
    const lines = read(place.store, twin);
    if (lines === undefined) unread.add(twin);
    for (const [id, saved] of Object.entries(lines?.records ?? {})) {
      if (exclude.has(id) || !isChangeId(id)) continue;
      const mine = branch === `greenline/${id}`;
      const prior = found.get(id);
      // The change's own twin says what its record reads; another twin only where none holds it so yet.
      if (prior?.own === true || (prior !== undefined && !mine && reads(prior.text))) continue;
      // A live clone's holding twin for this twin holds the record as that clone left it (J-303, ruling 3).
      const held = heldByClone(place.store, live.get(twin), id, saved, read);
      found.set(id, {
        twin,
        text: held?.text ?? saved,
        own: mine,
        clone: held?.worktree === false ? held.folder : undefined,
        standIn: held !== undefined,
      });
    }
  }
  return [...found].flatMap(([id, entry]) => {
    if (!reads(entry.text)) return [];
    // An own twin that stands and could not be read leaves the change unnamed, never decided by a copy.
    if (!entry.own && unread.has(`twin/greenline/${id}`)) return [];
    // Another checkout's own copy that reads otherwise, set again and unsaved, is that checkout's;
    // where a stand-in decided, the folder on the twin is a gone checkout's, which decides nothing (J-306, ruling 6).
    const holder = entry.standIn ? undefined : holders.get(entry.twin);
    const held =
      holder === undefined || holder === place.name ? undefined : heldCopy(place.store, holder, id);
    if (held !== undefined && !reads(held)) return [];
    return [{ id, branch: entry.twin.slice("twin/".length), text: entry.text, clone: entry.clone }];
  });
}

/** A live checkout's holding twin, and whether it is a worktree of the reader's own clone. */
interface StandIn extends LiveHolder {
  readonly worktree: boolean;
}

/**
 * The live checkouts whose holding twins stand in for each branch's twin
 * (J-303, ruling 3), by the branch's twin: only for a twin no other live
 * checkout's records folder is on, since a checkout on the twin itself
 * holds its live state (J-143 S2), and this checkout's own left out. A
 * checkout on the twin counts only while it is live, by the test
 * `liveHolders` applies, so one removed and waiting for its release
 * (J-296) hides no live clone's stand-in (J-306, ruling 6).
 */
function liveHoldersHere(
  place: TwinsHere,
  holders: ReadonlyMap<string, string>,
  clone: string | undefined,
): ReadonlyMap<string, readonly StandIn[]> {
  const by = new Map<string, StandIn[]>();
  for (const holder of liveHolders(place.store, holders)) {
    if (holder.checkout === place.name) continue;
    const direct = holders.get(holder.twin);
    if (
      direct !== undefined &&
      direct !== place.name &&
      holdsTwinLive(place.store, direct, holder.twin)
    )
      continue;
    const worktree = sameFolder(gitDirsOf(holder.folder)?.commonDir, clone);
    by.set(holder.twin, [...(by.get(holder.twin) ?? []), { ...holder, worktree }]);
  }
  return by;
}

/**
 * A change's record as a live checkout holding the branch's twin by its
 * holding twin left it (J-303, ruling 3): that checkout's own copy, saved
 * or not, by a file read, or else its holding twin as last saved, with its
 * folder. The first, by checkout name, that holds it open or done decides,
 * and else the first that holds it in any state but stopped, dropped or one
 * that does not parse, as a checkout on the twin itself does (J-143 S2); a
 * stop it holds decides only where the branch's twin reads stopped too,
 * where the twin's own text stands and the stand-in's folder is named as
 * where it resumes, and never stands over a twin that reads otherwise.
 * Undefined where no live checkout holds the record so.
 */
function heldByClone(
  store: string,
  holders: readonly StandIn[] | undefined,
  id: string,
  saved: string,
  read: (store: string, twin: string) => GuardLines | undefined,
): { readonly text: string; readonly folder: string; readonly worktree: boolean } | undefined {
  let other:
    | { readonly text: string; readonly folder: string; readonly worktree: boolean }
    | undefined;
  let stopped:
    | { readonly text: string; readonly folder: string; readonly worktree: boolean }
    | undefined;
  for (const holder of holders ?? []) {
    const text = heldCopy(store, holder.checkout, id) ?? read(store, holder.holding)?.records[id];
    if (text === undefined) continue;
    const state = recordFacts(text).state;
    if (state === "open" || state === "done")
      return { text, folder: holder.folder, worktree: holder.worktree };
    if (readsStopped(id, text))
      stopped ??= { text: saved, folder: holder.folder, worktree: holder.worktree };
    else other ??= { text, folder: holder.folder, worktree: holder.worktree };
  }
  return other ?? (stopped !== undefined && readsStopped(id, saved) ? stopped : undefined);
}

/** Whether a record's text reads open, by its state line. */
function readsOpen(text: string): boolean {
  return recordFacts(text).state === "open";
}

/** Whether a record's text reads done, by its state line. */
function readsDone(text: string): boolean {
  return recordFacts(text).state === "done";
}

/** A record's text as another checkout's records folder holds it, saved or not, by a file read; undefined where it holds none. */
function heldCopy(store: string, checkout: string, id: string): string | undefined {
  try {
    return readFileSync(storeFolderPath(store, "records", checkout, recordPath(id)), "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The ids this checkout's records hold, read with no git process (J-274,
 * ruling 5): the records folder's ledger where it stands and is read, else
 * the derived index of the twin this checkout's records are on, or of the
 * code's HEAD's twin for a clone not named yet.
 * @param root the code checkout's root
 * @returns the ids
 */
export function recordIdsHere(root: string): ReadonlySet<string> {
  const here = recordsHere(root);
  const place = twinsHere(root);
  if (place === undefined) return new Set();
  if (
    here !== undefined &&
    existsSync(join(here.folder, ".git")) &&
    recordsReadAsSaved(root) === undefined
  )
    try {
      return new Set(
        readdirSync(join(here.folder, LEDGER))
          .filter((name) => name.endsWith(".md"))
          .map((name) => name.slice(0, -".md".length)),
      );
    } catch {
      return new Set();
    }
  return new Set(Object.keys(indexedGuardLines(place.store, place.twin)?.records ?? {}));
}

/**
 * The changes whose records read stopped in the working tree while no
 * commit holds the stop (J-210 S1, `stopCommitOwed`): the record untracked,
 * or HEAD's commit holding it in another state or on another stopped line.
 * @param root the repository root
 * @param ids the changes to read, every record the working tree holds where none are given
 * @returns the ids, sorted
 */
export function stopsUncommitted(root: string, ids?: readonly string[]): readonly string[] {
  const entries =
    ids === undefined
      ? workingRecords(root)
      : ids.flatMap((id) => {
          const facts = workingRecord(root, id);
          return facts === undefined ? [] : [{ id, facts }];
        });
  return entries
    .filter((entry) => stopCommitOwed(entry.facts, committedRecord(root, "HEAD", entry.id)))
    .map((entry) => entry.id)
    .sort();
}

/**
 * The uncommitted edits outside `.greenline.json` the working tree holds beside
 * a change's record (J-214 S1, the run j196t-states-stop-2d F2, whose stop
 * left the shown test file uncommitted and the clone without it): every
 * tracked file git reports changed, staged or not, and each untracked file
 * whose path the record's text names, so a scratch file the record never
 * names stays out. Read-only.
 * @param root the repository root
 * @param id the change
 * @returns the paths from the root, each list sorted, empty where git cannot say
 */
function uncommittedEdits(root: string, id: string): ShownEdits {
  // No optional lock: a hook's read never refreshes the index under the agent's own git.
  const read = readGit(root, [
    "--no-optional-locks",
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
  ]);
  if (read._tag === "err") return { tracked: [], untracked: [] };
  const text = workingRecordText(root, id) ?? "";
  const tracked: string[] = [];
  const untracked: string[] = [];
  const fields = read.value.split("\0");
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? "";
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    const path = field.slice(3);
    // A rename or a copy names its source in the next field, which no edit of its own is.
    if (code.includes("R") || code.includes("C")) index += 1;
    if (code === "??") {
      if (text.includes(path)) untracked.push(path);
    } else tracked.push(path);
  }
  return { tracked: tracked.sort(), untracked: untracked.sort() };
}

/**
 * The shown patch a change's folder holds while the working tree lacks the
 * edits it keeps (J-214 S1): the folder's `shown.patch` stands and the tree
 * holds none of the edits `uncommittedEdits` reads, as a clone of the stop's
 * commit stands, so the waiting line names it to apply before the wait's
 * act; in the checkout that stopped, whose tree still holds the edits, and
 * once the patch is applied, none is owed.
 * @param root the repository root
 * @param id the change
 * @returns the patch's whole path, or undefined where none is owed
 */
export function shownPatchOwed(root: string, id: string): string | undefined {
  // The whole path, in the records folder outside the project, which `git apply` in the project reads (J-249).
  const path = join(recordsRoot(root), LEDGER, id, SHOWN_PATCH);
  if (!existsSync(path)) return undefined;
  const edits = uncommittedEdits(root, id);
  return edits.tracked.length + edits.untracked.length === 0 ? path : undefined;
}

/**
 * The uncommitted edits a stop keeps as the folder's shown patch (J-214
 * S1): none where the folder already holds the patch.
 * @param root the repository root
 * @param id the change
 * @returns the edits, or undefined where the folder holds the patch
 */
export function editsToKeep(root: string, id: string): ShownEdits | undefined {
  return existsSync(join(recordsRoot(root), LEDGER, id, SHOWN_PATCH))
    ? undefined
    : uncommittedEdits(root, id);
}

/**
 * The twin a code commit-ish names (J-262, ruling 5): this checkout's own
 * twin for HEAD, a commit or the ref of the branch its code is on, and a
 * branch's own twin for any other branch's ref.
 */
function twinOfCommit(root: string, here: RecordsHere, commit: string): string {
  return commit.startsWith("refs/heads/")
    ? twinOfBranch(root, here, commit.slice("refs/heads/".length))
    : checkoutTwin(root, here);
}

/**
 * A record's text as last saved on the twin a code commit-ish names (J-249,
 * rulings 16 and 23; J-262, ruling 5): HEAD and the ref of the branch the
 * code is on read this checkout's own twin, and another branch's ref that
 * branch's twin. A commit named by its id, as a merge or a push names one,
 * is read on the twin of the branch concerned: each local branch that holds
 * the commit, then the change's own branch, and this checkout's twin last.
 * @param root the repository root
 * @param commit `HEAD`, a commit, or a branch's whole ref
 * @param id the change
 * @returns the text, or undefined where the twin holds no record of it
 */
function savedRecordText(root: string, commit: string, id: string): string | undefined {
  const here = recordsHere(root);
  // A clone not named yet reads HEAD's record on the twin its records are read on as last saved, as `savedWithNoFolder` does (J-274, ruling 4).
  if (here === undefined) return commit === "HEAD" ? unnamedSaved(root)?.[id] : undefined;
  const on = (twin: string): string | undefined => savedGuardLines(here.store, twin)?.records[id];
  if (commit === "HEAD" || commit.startsWith("refs/heads/"))
    return on(twinOfCommit(root, here, commit));
  const holding = readGit(root, [
    "for-each-ref",
    "--contains",
    commit,
    "--format=%(refname:short)",
    "refs/heads/",
  ]);
  const branches = [
    ...(holding._tag === "ok" ? holding.value.split("\n").filter((line) => line !== "") : []),
    `greenline/${id}`,
  ];
  for (const branch of branches) {
    const text = on(twinOfBranch(root, here, branch));
    if (text !== undefined) return text;
  }
  return on(twinOfCommit(root, here, commit));
}

/**
 * A record's text as the artifacts' `main` last saved it (J-253, ruling 16):
 * where a landed change's record stands once the landing's merge put it
 * there, read for the check on the merge commit and the landing's fact; no
 * reader reads a record on any branch's twin.
 * @param root the repository root
 * @param id the change
 * @returns the text, or undefined where main holds none
 */
export function savedOnMain(root: string, id: string): string | undefined {
  const here = recordsHere(root);
  return here === undefined ? undefined : savedGuardLines(here.store, "main")?.records[id];
}

/**
 * A record's lines as last saved on the twin a code commit-ish names.
 * @param root the repository root
 * @param commit `HEAD`, a commit, or a branch's whole ref
 * @param id the change
 * @returns the lines, or undefined when the twin holds no record of it
 */
export function committedRecord(root: string, commit: string, id: string): RecordFacts | undefined {
  const text = savedRecordText(root, commit, id);
  return text === undefined ? undefined : recordFacts(text);
}

/**
 * A record's lines as they lift an act (J-129 S4; J-249, ruling 15): the
 * record as last saved on this checkout's twin, with each owner-words line
 * the twin of its change's branch holds where this one lacks it, never the
 * records folder's; where the code is on the change's branch both are this
 * checkout's own twin, so a line another checkout saved on the branch's
 * twin lifts nothing here (J-262, ruling 5).
 * @param root the repository root
 * @param id the change
 * @returns the lines, or undefined where no commit holds the record
 */
export function liftingRecord(root: string, id: string): RecordFacts | undefined {
  const head = committedRecord(root, "HEAD", id);
  const tip = committedRecord(root, `refs/heads/greenline/${id}`, id);
  if (head === undefined || tip === undefined) return head ?? tip;
  return {
    ...head,
    discard: head.discard ?? tip.discard,
    rebase: head.rebase ?? tip.rebase,
    landing: head.landing ?? tip.landing,
  };
}

/**
 * The change a branch belongs to, read from the repository as it stands.
 * @param root the repository root
 * @returns a reader from a branch to its change
 */
export function changeReader(root: string): (branch: string) => BranchChange | undefined {
  const facts = branchFacts(root);
  return (branch) => changeOfBranch(branch, facts);
}

/**
 * The change a branch belongs to for the commit being made, the landing's
 * last commit included ({@link commitFacts}); read by the message hooks alone.
 * @param root the repository root
 * @returns a reader of the change of each branch
 */
export function commitChangeReader(root: string): (branch: string) => BranchChange | undefined {
  const facts = commitFacts(root);
  return (branch) => changeOfBranch(branch, facts);
}

/**
 * Whether git holds the first commit as an ancestor of the second.
 * @param root the repository root
 * @returns a reader that answers true, false, or undefined when git cannot say
 */
export function ancestry(root: string): (old: string, next: string) => boolean | undefined {
  return (old, next) => {
    const code = gitExitCode(root, ["merge-base", "--is-ancestor", old, next]);
    return code === 0 ? true : code === 1 ? false : undefined;
  };
}

/**
 * The workspace's settings, `.greenline.json` with the person's choices
 * beside it, read without the installation; undefined when there are none
 * or they do not read, so a hook that needs them lets git go on.
 * @param root the repository root
 * @returns the settings
 */
export function workspaceManifest(root: string): Manifest | undefined {
  return workspaceSettings(root);
}

/**
 * The installation's revision the lock names, which a hook-recorded run carries.
 * @param root the repository root
 * @returns the revision, or null when the lock cannot be read
 */
export function lockedRevision(root: string): string | null {
  return storedLock(root)?.installationRevision ?? null;
}

/** A change's `checks/` folder from the root. */
export function checksFolder(id: string): string {
  return `${LEDGER}/${id}/checks`;
}

/**
 * The facts `greenline check` recorded for a change, each with its file;
 * a hook-recorded run and a file that does not parse are left out, since
 * neither is a run `check` vouches for.
 * @param root the repository root
 * @param id the change
 * @returns the facts
 */
export function recordedFacts(root: string, id: string): readonly RecordedFact[] {
  const folder = join(recordsRoot(root), checksFolder(id));
  let names: readonly string[];
  try {
    names = readdirSync(folder).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const read = parseChecksFile(readFileSync(join(folder, name), "utf8"), name);
      return read.kind === "check" && read.parsed._tag === "ok"
        ? [{ file: `checks/${name}`, facts: read.parsed.value }]
        : [];
    } catch {
      return [];
    }
  });
}

/** The keys of greenline's config-based registration of one hook. */
interface ConfigKeys {
  readonly event: string;
  readonly command: string;
}

function configKeys(name: string): ConfigKeys {
  return { event: `hook.greenline-${name}.event`, command: `hook.greenline-${name}.command` };
}

/**
 * The greenline home's folder of the hooks' scripts, by its absolute path,
 * for a git that reads hooks from one folder (J-248, ruling 12): the scripts
 * name no project, so one folder serves every codebase on the machine.
 * @returns the folder's path
 */
function homeHooksFolder(): string {
  return homePath("hooks");
}

/**
 * Write the hooks' scripts into the home's folder, each executable, as an
 * older git runs them; a script already holding its bytes is left.
 * @returns why a write failed, or undefined
 */
function writeHomeScripts(): string | undefined {
  for (const name of GIT_HOOK_NAMES) {
    const path = join(homeHooksFolder(), name);
    const script = gitHookScript(name);
    let current: string | undefined;
    try {
      current = readFileSync(path, "utf8");
    } catch {
      current = undefined;
    }
    if (current === script && (statSync(path).mode & 0o111) !== 0) continue;
    const written = atomicWriteFile(path, script, true);
    if (written._tag === "err") return written.error.message;
  }
  return undefined;
}

/** Whether `core.hooksPath` names greenline's folder of scripts in the home. */
function greenlinePath(value: string | undefined): boolean {
  return value !== undefined && value === homeHooksFolder();
}

/** A configuration key as git lists it: its section and its name in lower case, a subsection as written. */
function listedKey(key: string): string {
  const first = key.indexOf(".");
  const last = key.lastIndexOf(".");
  if (first === -1) return key.toLowerCase();
  return `${key.slice(0, first).toLowerCase()}${key.slice(first, last)}${key.slice(last).toLowerCase()}`;
}

/**
 * The repository's local configuration, read by one git process, each key
 * as git lists it; none where git cannot read it.
 * @param root the repository root
 * @returns each key's last value
 */
function localConfig(root: string): ReadonlyMap<string, string> {
  const read = readGit(root, ["config", "--local", "--list", "-z"]);
  const values = new Map<string, string>();
  if (read._tag === "err") return values;
  for (const entry of read.value.split("\0")) {
    const newline = entry.indexOf("\n");
    if (newline === -1) continue;
    values.set(entry.slice(0, newline), entry.slice(newline + 1));
  }
  return values;
}

function configValue(root: string, key: string): string | undefined {
  const read = readGit(root, ["config", "--local", "--get", key]);
  if (read._tag === "err") return undefined;
  const value = read.value.trim();
  return value === "" ? undefined : value;
}

/**
 * The hooks in the repository's hook directory that are not git's samples,
 * the owner's or a manager's.
 * @param root the repository root
 * @returns their names, sorted
 */
function ownerHooks(root: string): readonly string[] {
  const read = readGit(root, ["rev-parse", "--git-path", "hooks"]);
  if (read._tag === "err") return [];
  // git gives the path from the root, or whole in a linked worktree.
  const directory = resolve(root, read.value.trim());
  try {
    return readdirSync(directory)
      .filter((name) => !name.endsWith(".sample") && statSync(join(directory, name)).isFile())
      .sort();
  } catch {
    return [];
  }
}

/**
 * The registration this repository's git calls for.
 * @param root the repository root
 * @returns the registration, read from git's version, `core.hooksPath` and the hook directory
 */
function registrationHere(root: string): Registration {
  const version = readGit(root, ["--version"]);
  const hooksPath = configValue(root, "core.hooksPath");
  return registrationFor(
    version._tag === "ok" ? gitVersionOf(version.value) : undefined,
    // greenline's own folder in the home is its registration to refresh.
    greenlinePath(hooksPath) ? GREENLINE_HOOKS_PATH : hooksPath,
    ownerHooks(root),
  );
}

/**
 * How the git hooks stand in this repository: registered as config-based
 * hooks, through `core.hooksPath`, absent, or off by the manifest's setting.
 * Given the environment greenline runs with, a registration also says when
 * greenline is not on the `PATH` the hooks run under, where every hook lets
 * git go on without reading a fact (J-98 S1).
 * @param root the repository root
 * @param settings the manifest's hooks settings
 * @param environment the environment whose `PATH` is read; left out, the `PATH` is not read
 * @returns the state, with the line to add when they are absent
 */
export function gitHooksState(
  root: string,
  settings: HookSettings,
  environment?: NodeJS.ProcessEnv,
): HooksReport["git"] {
  if (!settings.git) return { state: "off" };
  const missing =
    environment !== undefined && !onLastingPath("greenline", environment)
      ? { greenline: "missing" as const }
      : {};
  // One read of the local configuration for every hook's key, so a hook added costs no git process (J-249).
  const config = localConfig(root);
  const value = (key: string): string | undefined => {
    const found = config.get(listedKey(key))?.trim();
    return found === "" ? undefined : found;
  };
  const registered = GIT_HOOK_NAMES.every(
    (name) => value(configKeys(name).command) === gitHookCommand(name),
  );
  if (registered) return { state: "config", ...missing };
  if (greenlinePath(value("core.hooksPath"))) return { state: "hooks-path", ...missing };
  const registration = registrationHere(root);
  return {
    state: "absent",
    reason:
      registration.kind === "manual"
        ? registration.reason
        : `they are not registered in this clone's local configuration; ${SYNC_ON_WORD}`,
    line: manualLine(),
  };
}

/**
 * The commits on a change's own branch, merges aside, newest first, each
 * with the change its binding ties it to, as the store's index answers it
 * with no git process, and the agent lines its message carries (J-247 S2;
 * J-252, ruling 14): those the branch holds and its base does not, the base
 * the default branch as the remote names it and as the clone does, read in
 * one git process, a base that stands nowhere passed over. A typed change
 * line ties nothing. None where no base stands, the branch shares no
 * history with one, or git cannot say.
 * @param root the repository root
 * @param branch the change's branch
 * @param named the default branch the repository names, undefined where none does
 * @param scope the changes whose branch it is
 * @returns the commits
 */
function branchCommits(
  root: string,
  branch: string,
  named: string | undefined,
  scope: ReadonlySet<string>,
): readonly BranchCommit[] {
  const bases = (named === undefined ? ["main", "master"] : [named]).flatMap((each) => [
    `refs/remotes/origin/${each}`,
    `refs/heads/${each}`,
  ]);
  const read = readGit(root, [
    "log",
    "--ignore-missing",
    "--no-merges",
    "--boundary",
    `--format=%m${CODE_COMMIT_FORMAT}%x00%(trailers:key=${TRAILER_KEY},valueonly,separator=%x1f)%x00%(trailers:key=${AGENT_TRAILER_KEY},valueonly,separator=%x1f)`,
    `refs/heads/${branch}`,
    "--not",
    ...bases,
    "--",
  ]);
  if (read._tag === "err") return [];
  const values = (field: string | undefined): readonly string[] =>
    (field ?? "")
      .split("\x1f")
      .map((value) => value.trim())
      .filter((value) => value !== "");
  const lines = read.value.split("\n").filter((line) => line !== "");
  // A branch's own commits stand above a boundary its base marks; with none, no base stood, and none is the branch's.
  if (!lines.some((line) => line.startsWith("-"))) return [];
  const commits = lines.flatMap((line) => {
    const commit = line.startsWith("-") ? undefined : codeCommitOfLine(line.slice(1));
    return commit === undefined ? [] : [commit];
  });
  const table = commitsTable(root, scope, commits);
  return lines.flatMap((line) => {
    if (line.startsWith("-")) return [];
    const commit = codeCommitOfLine(line.slice(1));
    if (commit === undefined) return [];
    const [, , , , typed, agents] = line.slice(1).split("\0");
    // A record commit the index does not hold reads as loose here, with no git process asked.
    const state = commitState(table, commit, () => false, { open: scope, carried: scope });
    return [
      {
        commit: commit.hash,
        // A guess ties no commit until greenline bind binds it.
        changes: state.state === "bound" || state.state === "late" ? [state.change] : [],
        lines: values(typed),
        agents: values(agents),
      },
    ];
  });
}

/**
 * The commit facts of a change's branch (J-247 S2): the lines
 * `commitLineFacts` gives the status and the mirror, read from the branch's
 * facts the caller already holds and one git process more; none, and no
 * git process, where no change is open, HEAD is detached or HEAD names the
 * default branch, a change built in place.
 * @param root the repository root
 * @param branch the branch HEAD names, undefined when it is detached
 * @param change the change open on it, undefined where none is
 * @param named the default branch the repository names, undefined where none does
 * @returns the lines, unindented
 */
export function commitFactLines(
  root: string,
  branch: string | undefined,
  change: BranchChange | undefined,
  named: string | undefined,
): readonly string[] {
  if (branch === undefined || change === undefined || isDefaultBranch(branch, named)) return [];
  // A match by record or by tree and parents is taken among the branch's own changes' lines (ruling 20).
  return commitLineFacts(
    branch,
    change,
    branchCommits(root, branch, named, new Set([change.id, change.owner, ...change.trailers])),
  );
}

/** The git configuration key that makes a clone strict (J-247 S2): set with git config, never tracked. */
const STRICT_KEY = "greenline.strict";

/**
 * Whether the clone is strict (J-247 S2; `docs/VOCABULARY.md`, "Strict"):
 * its own git configuration, the local one, holds `greenline.strict` as
 * true, so its git hooks refuse every act they refused before; in any
 * other clone they bind and stamp and refuse nothing, a record's claims
 * the writer's at `greenline save` and an agent's acts the harness hook's.
 * A value git cannot read as a boolean, and a key set only for the user or
 * the system, leave the clone as any other.
 * @param root the repository root
 * @returns true for a strict clone
 */
export function strictClone(root: string): boolean {
  const read = readGit(root, ["config", "--local", "--type=bool", "--get", STRICT_KEY]);
  return read._tag === "ok" && read.value.trim() === "true";
}

/**
 * Whether the checkout's git configuration registers none of greenline's
 * hooks where nothing else holds them (J-193 S1): the hooks are on in the
 * manifest, neither the config-based registration nor greenline's
 * `core.hooksPath` stands, and the registration git calls for here is one
 * sync makes, a clone before its first sync above all. A registration the
 * owner's hooks or a manager's leave to a manual line is named by the hooks'
 * own line instead.
 * @param root the repository root
 * @param settings the manifest's hooks settings
 * @returns true where `greenline sync` would install them
 */
export function hooksNotInstalled(root: string, settings: HookSettings): boolean {
  const state = gitHooksState(root, settings);
  return state.state === "absent" && registrationHere(root).kind !== "manual";
}

/**
 * The branch HEAD names and the default branch, where the branch predates
 * the practice (J-193 S1): the checkout holds no manifest, HEAD is not the
 * default branch, and the default branch, local or the remote's, holds
 * `.greenline.json` in its commit. Undefined elsewhere, a
 * repository that never held the install among them.
 * @param root the repository root
 * @returns the branch, `HEAD` when detached, and the default branch
 */
export function predatingBranch(
  root: string,
): { readonly branch: string; readonly base: string } | undefined {
  if (existsSync(settingsPath(root))) return undefined;
  const current = currentBranch(root);
  for (const base of baseCandidates(root)) {
    if (current === base) return undefined;
    if (baseHoldsManifest(root, base)) return { branch: current ?? "HEAD", base };
  }
  return undefined;
}

/** The default branch as git names it, else `main` and `master`, the names a base is looked for under. */
function baseCandidates(root: string): readonly string[] {
  const named = defaultBranch(root);
  return named === undefined ? ["main", "master"] : [named];
}

/** Whether a base's commit, local or the remote's, holds `.greenline.json`. */
function baseHoldsManifest(root: string, base: string): boolean {
  return [`refs/heads/${base}`, `refs/remotes/origin/${base}`].some(
    (ref) => holdsManifest(root, ref) === true,
  );
}

/**
 * Whether a ref's commit holds `.greenline.json`, by one
 * read-only `git cat-file -e`.
 * @param root the repository root
 * @param ref the ref, such as `refs/heads/main`
 * @returns true where it does, false where it does not, undefined where git could not run
 */
export function holdsManifest(root: string, ref: string): boolean | undefined {
  const code = gitExitCode(root, ["cat-file", "-e", `${ref}:${STORE.settings}`]);
  return code === undefined ? undefined : code === 0;
}

/**
 * The default branch that holds the install (J-213 S1): the first base
 * {@link predatingBranch} looks for whose commit, local or the remote's,
 * holds `.greenline.json`; undefined where none does.
 * @param root the repository root
 * @returns the base's short name
 */
export function practiceBase(root: string): string | undefined {
  return baseCandidates(root).find((base) => baseHoldsManifest(root, base));
}

/**
 * Register the git hooks, or take greenline's registration out when the
 * settings turn them off: config-based hooks on git 2.54 or later, each
 * command calling `greenline hook <name>` behind the PATH check, which also
 * lets go of a `core.hooksPath` greenline set before; `core.hooksPath` on an
 * older git where nothing else holds the hooks, naming the greenline home's
 * one folder of scripts, written here executable; nothing where the owner's
 * hooks or a manager's stand. The local configuration is the one git write
 * here, and it reaches no remote.
 * @param root the repository root
 * @param settings the manifest's hooks settings
 * @returns the state afterwards, or why a write failed
 */
export function registerGitHooks(root: string, settings: HookSettings): HooksReport["git"] {
  const failed = (message: string): HooksReport["git"] => ({
    state: "absent",
    reason: `git could not record the registration: ${message}`,
    line: manualLine(),
  });
  if (!settings.git) {
    for (const name of GIT_HOOK_NAMES)
      for (const key of Object.values(configKeys(name))) {
        const removed = unsetLocalConfig(root, key);
        if (removed._tag === "err") return failed(removed.error.message);
      }
    if (greenlinePath(configValue(root, "core.hooksPath"))) {
      const removed = unsetLocalConfig(root, "core.hooksPath");
      if (removed._tag === "err") return failed(removed.error.message);
    }
    return { state: "off" };
  }
  const registration = registrationHere(root);
  if (registration.kind === "manual")
    return { state: "absent", reason: registration.reason, line: manualLine() };
  if (registration.kind === "config") {
    // Both ways at once would run each hook twice: the configured one and the hookdir's.
    if (greenlinePath(configValue(root, "core.hooksPath"))) {
      const removed = unsetLocalConfig(root, "core.hooksPath");
      if (removed._tag === "err") return failed(removed.error.message);
    }
    for (const name of GIT_HOOK_NAMES) {
      const keys = configKeys(name);
      if (configValue(root, keys.event) !== name) {
        const set = setLocalConfig(root, keys.event, name);
        if (set._tag === "err") return failed(set.error.message);
      }
      if (configValue(root, keys.command) !== gitHookCommand(name)) {
        const set = setLocalConfig(root, keys.command, gitHookCommand(name));
        if (set._tag === "err") return failed(set.error.message);
      }
    }
    return { state: "config" };
  }
  const scripts = writeHomeScripts();
  if (scripts !== undefined) return failed(scripts);
  if (!greenlinePath(configValue(root, "core.hooksPath"))) {
    const set = setLocalConfig(root, "core.hooksPath", homeHooksFolder());
    if (set._tag === "err") return failed(set.error.message);
  }
  return { state: "hooks-path" };
}

/**
 * The harnesses the repository shows besides the installation's targets, by
 * the files their configuration keeps at the root.
 * @param root the repository root
 * @returns the harnesses found
 */
export function presentHarnesses(root: string): ReadonlySet<Harness> {
  return new Set(
    HARNESSES.filter((harness) =>
      PRESENCE_MARKERS[harness].some((marker) => existsSync(join(root, marker))),
    ),
  );
}

/**
 * The project files `init` reads for its proposal of the checks.
 * @param root the repository root
 * @returns each file's text where it stands, and the lock files at the root
 */
export function projectFiles(root: string): ProjectFiles {
  const text = (name: string): string | undefined => {
    try {
      return readFileSync(join(root, name), "utf8");
    } catch {
      return undefined;
    }
  };
  return {
    packageJson: text("package.json"),
    makefile: text("Makefile"),
    cargoToml: text("Cargo.toml"),
    pyprojectToml: text("pyproject.toml"),
    goMod: text("go.mod"),
    lockFiles: ["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json"].filter(
      (name) => existsSync(join(root, name)),
    ),
  };
}

/**
 * What init, sync and status report of the hooks.
 * @param manifest the workspace's settings
 * @param desired the files the projection holds, whose adapters are named
 * @param git the git hooks' state
 * @returns the report
 */
export function hooksReport(
  manifest: Manifest,
  desired: readonly DesiredFile[],
  git: HooksReport["git"],
): HooksReport {
  const paths = new Set(desired.map((file) => file.path));
  const adapters = HARNESSES.filter((harness) =>
    [...JSON_ADAPTERS, CLAUDE_LOCAL_ADAPTER, ...FILE_ADAPTERS].some(
      (adapter) => adapter.harness === harness && paths.has(adapter.path),
    ),
  );
  return { git, checks: manifest.checks, adapters };
}

/** The checks a manifest declares, none without one. */
export function declaredChecks(manifest: Manifest | undefined): readonly DeclaredCheck[] {
  return manifest?.checks ?? [];
}
