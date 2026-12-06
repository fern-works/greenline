import type {
  CodeTarget,
  FilesReading,
  GitHistory,
  LoggedCommit,
  PathStatus,
} from "../core/change-history.ts";
import type { CommitsSince } from "../core/status.ts";
import {
  commitTreeId,
  FixedAnswers,
  isPracticeFile,
  OBJECT_ID,
  practiceFiles,
  readGit,
  readRecordsGit,
  workingTreeChanges,
} from "./code-tree.ts";
import { PROJECT_FOLDER, RECORDS, STORE } from "../core/store.ts";
import { boundChanges } from "./bindings.ts";

/**
 * The history reader (`workshop/components/artifact-system.md`): the commits
 * reachable from HEAD since the first commit a binding ties to a change, in
 * one `git log` pass, with their parents, the change each one's binding
 * names and the paths they touched, for `src/core/change-history.ts` to
 * derive from. A commit's change is its binding's, as the store's index
 * answers it, and never its `Greenline-Change:` line alone (J-252, ruling
 * 14). One read before it finds that bound: the oldest commit HEAD reaches
 * that a binding ties. It runs git read-only, through the runner of
 * `src/shell/code-tree.ts`, and writes nothing in the owner's repository. A
 * shallow clone, a git that cannot run, a directory that is not a
 * repository and a log git could not finish are answers, not errors:
 * history cannot say there.
 */

// Each commit opens with a record separator; its fields and, with -z, the
// status and path of each change are separated by NUL.
const FORMAT = "--format=%x1e%H%x00%P%x00";

function statusOf(letter: string): PathStatus {
  // --no-renames and no copy detection leave A, M, D and T; anything else reads as a modification.
  return letter === "A" || letter === "D" || letter === "T" ? letter : "M";
}

/** One commit's record: hash and parents, then status and path pairs, its change the binding's. */
function parseCommit(
  record: string,
  changes: ReadonlyMap<string, string>,
): LoggedCommit | undefined {
  const [hash, parents, ...rest] = record.split("\0");
  if (hash === undefined || !/^[0-9a-f]{40,64}$/.test(hash)) return undefined;
  const paths: { status: PathStatus; path: string }[] = [];
  const tokens = rest.filter((token) => token !== "");
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    // git ends the header with a newline before the first status letter.
    const letter = (tokens[index] ?? "").replace(/^\n/, "");
    const path = tokens[index + 1] ?? "";
    paths.push({ status: statusOf(letter), path });
  }
  return {
    hash,
    parents: (parents ?? "").split(" ").filter((parent) => parent !== ""),
    changes: [changes.get(hash)].filter((change): change is string => change !== undefined),
    paths,
  };
}

/**
 * Read the history reachable from HEAD since the first commit a binding
 * ties to a change: no commit when none ever was.
 * @param root the repository root
 * @returns the commits, newest first, or why history cannot say
 */
export function readGitHistory(root: string): GitHistory {
  const shallow = readGit(root, ["rev-parse", "--is-shallow-repository"]);
  if (shallow._tag === "err")
    return {
      kind: "unknown",
      why: shallow.error.kind === "missing" ? "no-git" : "not-a-repository",
      detail: shallow.error.message,
    };
  if (shallow.value.trim() === "true")
    return { kind: "unknown", why: "shallow", detail: "the clone is shallow" };
  const head = readGit(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  if (head._tag === "err") return { kind: "read", head: undefined, commits: [] };
  // Each tied commit's change, as the store's index answers it with no git process.
  const changes = boundChanges(root, false);
  if (changes.size === 0) return { kind: "read", head: head.value.trim(), commits: [] };
  // The bound: the oldest commit a binding ties, on any line HEAD reaches.
  const reached = readGit(root, ["rev-list", "--topo-order", "HEAD"]);
  if (reached._tag === "err")
    return { kind: "unknown", why: "unreadable", detail: reached.error.message };
  const first =
    reached.value
      .split("\n")
      .map((line) => line.trim())
      .filter((hash) => changes.has(hash))
      .at(-1) ?? "";
  if (first === "") return { kind: "read", head: head.value.trim(), commits: [] };
  const log = readGit(root, [
    "log",
    "-z",
    "--topo-order",
    "--no-renames",
    // The root commit's paths are listed whatever the owner's log.showRoot says.
    "--root",
    "--name-status",
    FORMAT,
    "HEAD",
    // Nothing older than the first record: what its parents reach is left out.
    "--not",
    `${first}^@`,
  ]);
  // git answered before and refused the log: a missing object, or more history than one read holds.
  if (log._tag === "err") return { kind: "unknown", why: "unreadable", detail: log.error.message };
  return {
    kind: "read",
    head: head.value.trim(),
    commits: log.value
      .split("\x1e")
      .map((record) => parseCommit(record, changes))
      .filter((commit): commit is LoggedCommit => commit !== undefined),
  };
}

/**
 * The twin's history of the change records in the artifacts (J-249, ruling
 * 20): each commit of this checkout's twin that touched a record directly
 * under the ledger, newest first, its paths as the records folder names
 * them, read by one git process through the records folder's handle; for
 * `deletedRecords`, the one place the owner hears of a record a snapshot
 * deleted.
 * @param root the code checkout's root
 * @returns the commits, or why history cannot say
 */
export function readRecordsHistory(root: string): GitHistory {
  const log = readRecordsGit(root, [
    "log",
    "-z",
    "--topo-order",
    "--no-renames",
    "--root",
    "--name-status",
    FORMAT,
    "HEAD",
    "--",
    `:(glob)${RECORDS.ledger}/*.md`,
  ]);
  if (log._tag === "err") return { kind: "unknown", why: "unreadable", detail: log.error.message };
  return {
    kind: "read",
    head: undefined,
    commits: log.value
      .split("\x1e")
      .map((record) => parseCommit(record, new Map()))
      .filter((commit): commit is LoggedCommit => commit !== undefined),
  };
}

/**
 * The files that differ between a commit and a later commit, or the working
 * tree by the rule of its tree id (`workingTreeChanges` in
 * `src/shell/code-tree.ts`), with the practice's own files left out:
 * `.greenline.json` and every file the payload renders now. Neither reads or writes
 * the owner's index: two commits compare tree to tree.
 * @param root the repository root
 * @param from the commit a check ran on
 * @param to a later commit, or the working tree
 * @returns the paths, sorted, or why git cannot say
 */
export function changedFiles(root: string, from: string, to: CodeTarget): FilesReading {
  if (to.kind === "working-tree") return workingTreeChanges(root, from);
  const hash = to.hash;
  const practice = practiceFiles(root);
  const read = (): FilesReading => {
    const files = commitsDiffer(root, from, hash);
    return files.kind === "files"
      ? { kind: "files", files: files.files.filter((path) => !isPracticeFile(practice, path)) }
      : files;
  };
  // Two commits named by their whole ids differ in the same files for good, for the same paths left out.
  return OBJECT_ID.test(from) && OBJECT_ID.test(hash)
    ? betweenCommits.answer(
        root,
        `${from}\0${hash}\0${practice.key}`,
        read,
        (files) => files.kind === "files",
      )
    : read();
}

const betweenCommits = new FixedAnswers<FilesReading>();

function commitsDiffer(root: string, from: string, to: string): FilesReading {
  const diff = readGit(root, [
    "diff-tree",
    "-r",
    "--name-only",
    "-z",
    "--no-renames",
    from,
    to,
    "--",
    ".",
    `:(exclude)${PROJECT_FOLDER}`,
    `:(exclude)${STORE.settings}`,
  ]);
  return diff._tag === "ok"
    ? {
        kind: "files",
        files: diff.value
          .split("\0")
          .filter((path) => path !== "")
          .sort(),
      }
    : { kind: "unknown", reason: diff.error.message };
}

/**
 * The commits of code on the branch after the commit a check's last run
 * started on: those HEAD reaches and it does not, that change a path of the
 * code, the practice's own files left out, newest first, with the tree id of the oldest by the code's
 * rule, so the commit made of the code the run saw can be told apart; every
 * such commit when the run recorded none. A commit HEAD no longer reaches,
 * such as one a rebase replaced, is unknown, since nothing on the branch
 * counts from it; whether the run is current is read from its tree, never
 * from this (J-250, ruling 20).
 * @param root the repository root
 * @param from the commit the run started on, or null when it recorded none
 * @returns the commits, or why git cannot say
 */
export function codeCommitsSince(root: string, from: string | null): CommitsSince {
  const head = readGit(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  if (head._tag === "err")
    return from === null
      ? { kind: "commits", hashes: [], oldestTree: undefined }
      : { kind: "unknown", reason: "the repository has no commit checked out" };
  if (from !== null) {
    const base = readGit(root, ["merge-base", from, "HEAD"]);
    if (base._tag === "err" || base.value.trim() !== from)
      return {
        kind: "unknown",
        reason: `the commit ${from.slice(0, 12)} the last recorded check started on is not on the branch`,
      };
  }
  // The commits that change a path of the code, as git's walk simplifies them, each
  // with the paths it changed; a short command, whatever the payload renders (J-229 S1).
  const listed = readGit(root, [
    "log",
    "--topo-order",
    "-z",
    "--no-renames",
    "--name-only",
    // The root commit's paths are listed whatever the owner's log.showRoot says.
    "--root",
    "--format=%x1e%H%x00%P%x00",
    from === null ? "HEAD" : `${from}..HEAD`,
    "--",
    ".",
    `:(exclude)${PROJECT_FOLDER}`,
    `:(exclude)${STORE.settings}`,
  ]);
  if (listed._tag === "err") return { kind: "unknown", reason: listed.error.message };
  const practice = practiceFiles(root);
  // A commit of the practice's own files alone is no commit of code; a merge git lists keeps its place, as before.
  const hashes = listed.value.split("\x1e").flatMap((record): string[] => {
    // git ends the header with a newline before the first path.
    const [hash = "", parents = "", ...paths] = record
      .split("\0")
      .map((part) => part.replace(/^\n/, ""));
    if (!/^[0-9a-f]{40,64}$/.test(hash)) return [];
    const merge = parents.split(" ").filter((parent) => parent !== "").length > 1;
    return merge || paths.some((path) => path !== "" && !isPracticeFile(practice, path))
      ? [hash]
      : [];
  });
  const oldest = hashes.at(-1);
  return {
    kind: "commits",
    hashes,
    oldestTree: oldest === undefined ? undefined : commitTreeId(root, oldest),
  };
}
