import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { gitObjectId } from "../commons/hash.ts";
import { err, ok, type Result } from "../commons/result.ts";
import { discussionOfPath, discussionPath } from "../core/discussion.ts";
import {
  bindingIdsOfMessage,
  bindingLineText,
  bindingMessage,
  bindingsPath,
  isBindingsPath,
  BINDINGS_FILE,
  type BindingEvent,
  type BindingLine,
} from "../core/binding.ts";
import {
  commitBody,
  FILE_MODE,
  parseCommit,
  parseTree,
  treeBody,
  TREE_MODE,
  withEntry,
  type TreeEntry,
} from "../core/git-objects.ts";
import { FETCHED_ROOT } from "../core/remote.ts";
import { withAuthorship } from "../core/others.ts";
import { writerAuthorship } from "./authorship.ts";
import { RECORDS, twinRef, twinShown } from "../core/store.ts";
import { markedText } from "../core/pages.ts";
import { unionPairing } from "../core/pair.ts";
import {
  keepSide,
  mergeKindOf,
  planMerge,
  unionBindings,
  type KeptSide,
} from "../core/twin-merge.ts";
import { atomicWriteFile, replaceFile } from "./fs/io.ts";
import { readLoose, writeLoose } from "./loose-objects.ts";
import {
  artifactsAt,
  folderTwinOf,
  recordsGitAt,
  refValueOf,
  storeFailure,
  storeFolderPath,
  StoreWriteFailed,
  worktreeTwins,
  type GitRun,
  type RecordsHere,
} from "./store.ts";

/*
 * The writer (J-249, rulings 3, 14 and 21; N-77, section 9): the one thing
 * that commits in the artifacts. It holds one lock per store, in the store's
 * local files, from the reading of the parent's tree to the move of the ref
 * and the refresh of the records folder's own index; each commit takes a git
 * index of its own; and the ref moves only where it still names the parent
 * the commit was built on, retried a bounded number of times, each retry
 * laying only this writer's changed and deleted paths onto the new parent,
 * so a retry never undoes another writer's files nor deletes what a sparse
 * folder does not hold. After each move it writes the twin's guard lines,
 * the derived index a hook reads (ruling 16), and it runs git's housekeeping
 * under the lock, since the store turns git's own off.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** How long a writer waits for the lock before it refuses. */
const LOCK_WAIT_MS = 20_000;
/** How often a waiting writer looks at the lock again. */
const LOCK_POLL_MS = 5;
/** How old a lock whose holder never wrote its id must be before it is broken. */
const UNNAMED_LOCK_MS = 2_000;
/** How many times the writer builds its commit again on a ref that moved under it. */
export const WRITER_TRIES = 5;

/** The writer, author and committer of every artifacts commit. */
const WRITER_PERSON = {
  GIT_AUTHOR_NAME: "greenline",
  GIT_AUTHOR_EMAIL: "writer@greenline.invalid",
  GIT_COMMITTER_NAME: "greenline",
  GIT_COMMITTER_EMAIL: "writer@greenline.invalid",
};

/** The writer could not take the store's lock within its bound. */
export class WriterBusy extends Error {
  readonly _tag = "WriterBusy" as const;
  readonly store: string;
  constructor(store: string, holder: string, wait: number = LOCK_WAIT_MS) {
    super(
      `another greenline writer has held the store's lock for ${wait >= 1000 ? `${String(wait / 1000)} seconds` : `${String(wait)} ms`} (${holder}); run the command again once it ends`,
    );
    this.store = store;
  }
}

/** Proof, passed to what needs it, that this process holds a store's lock. */
export interface Held {
  readonly store: string;
}

const block = new Int32Array(new SharedArrayBuffer(4));

/** Wait in place, the writer being synchronous end to end. */
function pause(ms: number): void {
  Atomics.wait(block, 0, 0, ms);
}

/** Whether the process a lock names still runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** Whether the lock file stands broken: its holder is dead, or it never wrote its id and is old. */
function brokenLock(path: string): boolean {
  try {
    const text = readFileSync(path, "utf8").trim();
    const pid = Number.parseInt(text, 10);
    if (Number.isInteger(pid) && pid > 0) return !alive(pid);
    return Date.now() - statSync(path).mtimeMs > UNNAMED_LOCK_MS;
  } catch {
    return false;
  }
}

/**
 * Whether a live writer holds the store's lock (J-274, ruling 4), read with
 * no git process: a save, a build or a follow under way, which may move the
 * records folder's files while a hook's event reads them.
 * @param store the store's folder
 * @returns true where the lock stands and its holder lives
 */
export function writerHeld(store: string): boolean {
  const path = storeFolderPath(store, "lock");
  return existsSync(path) && !brokenLock(path);
}

/**
 * Break a dead holder's lock: the file is moved aside under a name of this
 * process's own, a rename only one waiter wins, and removed only where what
 * was moved still names a dead holder; a live lock moved by a waiter that
 * read the dead one a moment before goes back where it stood.
 * @param path the lock's path
 */
function breakLock(path: string): void {
  const aside = `${path}.${String(process.pid)}-${randomBytes(4).toString("hex")}`;
  try {
    renameSync(path, aside);
  } catch {
    // Another waiter moved it first.
    return;
  }
  if (brokenLock(aside)) {
    rmSync(aside, { force: true });
    return;
  }
  try {
    // Back where it stood, unless a lock stands there again, whose holder then holds it alone.
    linkSync(aside, path);
  } catch {
    // A lock stands at the path again.
  }
  rmSync(aside, { force: true });
}

/**
 * Run a function under the store's lock (J-249, ruling 21): the lock is a
 * file made exclusively in the store's local folder holding the holder's
 * process id; a writer waits for it with a bound, and a lock whose holder is
 * dead is broken.
 * @template T what the function returns
 * @param store the store's folder
 * @param run the function, handed proof that the lock is held
 * @param wait how long to wait for the lock, the writer's bound where not given; the binder waits briefly (J-252, ruling 10)
 * @returns its value, or the refusal when the lock stayed held
 */
export function withWriterLock<T>(
  store: string,
  run: (held: Held) => T,
  wait: number = LOCK_WAIT_MS,
): Result<T, WriterBusy> {
  const path = storeFolderPath(store, "lock");
  mkdirSync(storeFolderPath(store, "local"), { recursive: true });
  const deadline = Date.now() + wait;
  for (;;) {
    try {
      const fd = openSync(path, "wx");
      writeSync(fd, `${String(process.pid)}\n`);
      closeSync(fd);
      break;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      if (brokenLock(path)) {
        breakLock(path);
        continue;
      }
      if (Date.now() >= deadline) {
        let holder = "unknown";
        try {
          holder = `process ${readFileSync(path, "utf8").trim()}`;
        } catch {
          // The lock went as the wait ended.
        }
        return err(new WriterBusy(store, holder, wait));
      }
      pause(LOCK_POLL_MS);
    }
  }
  try {
    return ok(run({ store }));
  } finally {
    try {
      if (readFileSync(path, "utf8").trim() === String(process.pid)) rmSync(path, { force: true });
    } catch {
      // Gone already: broken by a writer that judged this one dead.
    }
  }
}

/** One path a commit changes: its new bytes, a folder file to read them from, or nothing for a deletion. */
export type PathChange =
  | { readonly path: string; readonly kind: "content"; readonly content: string | Buffer }
  | { readonly path: string; readonly kind: "file"; readonly file: string }
  | { readonly path: string; readonly kind: "delete" };

/** A point of the writer's work, where a test may stop it. */
export type WriterPoint = "locked" | "indexed" | "built" | "moved" | "refreshed";

/** What a commit's caller may add: a message, and seams for a test. */
export interface CommitOptions {
  /** Called after the commit is built and before the ref moves, with the attempt's number. */
  readonly beforeMove?: (attempt: number) => void;
  /** Called at each point of the work. */
  readonly at?: (point: WriterPoint) => void;
}

/** A ref's commit, read through git, or undefined where it does not stand. */
function refThroughGit(store: string, ref: string): string | undefined {
  try {
    const value = artifactsAt(store)
      .text(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], QUIET)
      .trim();
    return value === "" ? undefined : value;
  } catch {
    return undefined;
  }
}

/** A ref's commit and its tree, read by one git process. */
interface RefAt {
  readonly parent: string;
  readonly tree: string;
}

/** A ref's commit and its tree through git, or undefined where the ref does not stand. */
function refAt(store: string, ref: string): RefAt | undefined {
  try {
    const [parent = "", tree = ""] = artifactsAt(store)
      .text(["rev-parse", `${ref}^{commit}`, `${ref}^{tree}`], QUIET)
      .trim()
      .split("\n");
    return /^[0-9a-f]{40,64}$/.test(parent) && /^[0-9a-f]{40,64}$/.test(tree)
      ? { parent, tree }
      : undefined;
  } catch {
    return undefined;
  }
}

/** The blobs for a commit's changes, each written once and reused by every retry. */
function blobsOf(store: string, changes: readonly PathChange[]): ReadonlyMap<string, string> {
  const git = artifactsAt(store);
  const blobs = new Map<string, string>();
  const files = changes.flatMap((change) => (change.kind === "file" ? [change] : []));
  if (files.length > 0) {
    const written = git
      .text(["hash-object", "-w", "--stdin-paths"], {
        ...QUIET,
        input: `${files.map((change) => change.file).join("\n")}\n`,
      })
      .trim()
      .split("\n");
    files.forEach((change, at) => blobs.set(change.path, written[at] ?? ""));
  }
  for (const change of changes)
    if (change.kind === "content")
      blobs.set(
        change.path,
        git
          .bytes(["hash-object", "-w", "--stdin"], { ...QUIET, input: change.content })
          .toString("utf8")
          .trim(),
      );
  return blobs;
}

/**
 * Commit changes onto a ref (J-249, ruling 21; J-248's commit on `main`
 * grown to any ref): through an index of this commit's own, and a guarded
 * move of the ref, which git makes only while the ref still names the
 * parent the commit was built on. Where the ref moved under it, the writer
 * builds again on the new parent with only its own paths, up to
 * {@link WRITER_TRIES} times, and past that refuses and moves nothing.
 * Changes the parent already holds make no commit.
 * @param held proof that the store's lock is held
 * @param ref the ref's whole name
 * @param changes the paths to write or delete
 * @param message the commit's message
 * @param options the test's seams
 * @returns the commit the ref names afterwards, or why git refused
 */
function commitOnRef(
  held: Held,
  ref: string,
  lines: readonly string[],
  message: string,
  options: CommitOptions = {},
  known?: RefAt,
): Result<{ readonly commit: string; readonly parent: string }, StoreWriteFailed> {
  const { store } = held;
  const git = artifactsAt(store);
  // Every artifacts commit says who wrote it, in four trailers (J-255, ruling 20).
  const signed = withAuthorship(
    message,
    writerAuthorship(store, ref.replace(/^refs\/heads\//, "")),
  );
  try {
    for (let attempt = 0; attempt < WRITER_TRIES; attempt++) {
      // The first attempt builds on the parent its caller read; a retry reads the ref again.
      const at = attempt === 0 && known !== undefined ? known : refAt(store, ref);
      if (at === undefined) return err(new StoreWriteFailed(store, `${ref} does not stand`));
      const { parent } = at;
      const index = `${storeFolderPath(store, "index")}-${String(process.pid)}-${randomBytes(4).toString("hex")}`;
      try {
        const indexed = artifactsAt(store, index);
        indexed.text(["read-tree", parent], QUIET);
        if (lines.length > 0)
          indexed.text(["update-index", "--index-info"], {
            ...QUIET,
            input: `${lines.join("\n")}\n`,
          });
        options.at?.("indexed");
        const tree = indexed.text(["write-tree"], QUIET).trim();
        if (tree === at.tree) return ok({ commit: parent, parent });
        const commit = git
          .text(["commit-tree", tree, "-p", parent, "-m", signed], {
            ...QUIET,
            env: { ...process.env, ...WRITER_PERSON },
          })
          .trim();
        options.at?.("built");
        options.beforeMove?.(attempt);
        try {
          git.text(["update-ref", ref, commit, parent], QUIET);
        } catch (error) {
          // The ref moved under the writer: build again on its new parent with this writer's paths alone.
          if (refThroughGit(store, ref) !== parent) continue;
          throw error;
        }
        options.at?.("moved");
        return ok({ commit, parent });
      } finally {
        rmSync(index, { force: true });
      }
    }
    return err(
      new StoreWriteFailed(
        store,
        `${ref} moved under the writer ${String(WRITER_TRIES)} times, so nothing was saved and the records folder's files stand as they were; save again`,
      ),
    );
  } catch (error) {
    return err(storeFailure(store, error instanceof Error ? error : String(error)));
  }
}

/**
 * The index lines of a commit's changes, each written path's blob hashed
 * into the store by one git process and each deleted path's removal, which
 * the writer lays on a parent's tree and on the folder's own index.
 * @param store the store's folder
 * @param changes the paths to write or delete
 * @returns the lines `update-index --index-info` takes, or why git refused
 */
function indexLines(
  store: string,
  changes: readonly PathChange[],
): Result<readonly string[], StoreWriteFailed> {
  try {
    const blobs = blobsOf(
      store,
      changes.filter((change) => change.kind !== "delete"),
    );
    return ok(
      changes.map((change) =>
        change.kind === "delete"
          ? `0 ${"0".repeat(40)}\t${change.path}`
          : `100644 ${blobs.get(change.path) ?? ""}\t${change.path}`,
      ),
    );
  } catch (error) {
    return err(storeFailure(store, error instanceof Error ? error : String(error)));
  }
}

/** One file the artifacts' `main` is to hold: its path in the tree and its bytes. */
export interface ArtifactFile {
  readonly path: string;
  readonly content: string;
}

/**
 * Commit named files on the artifacts' `main` under the store's lock
 * (J-248, ruling 11), as the writer commits on any ref.
 * @param store the store's folder, made by `openStore`
 * @param files the files, each by its path in the tree
 * @param message the commit's message
 * @returns the commit `main` names afterwards, or why it could not be made
 */
export function commitOnMain(
  store: string,
  files: readonly ArtifactFile[],
  message: string,
): Result<string, StoreWriteFailed | WriterBusy> {
  const done = withWriterLock(store, (held) => {
    const lines = indexLines(
      store,
      files.map((file) => ({ path: file.path, kind: "content", content: file.content })),
    );
    if (lines._tag === "err") return lines;
    const committed = commitOnRef(held, "refs/heads/main", lines.value, message);
    return committed._tag === "err" ? committed : ok(committed.value.commit);
  });
  return done._tag === "err" ? done : done.value;
}

/** A file of a tree: its blob, by its path. */
type TreeFiles = ReadonlyMap<string, string>;

/** One path a commit of blobs the store holds writes: its blob, or null to delete it. */
export interface BlobChange {
  readonly path: string;
  readonly blob: string | null;
}

/**
 * Commit blobs the store already holds onto a twin, under the lock the
 * caller holds (J-253, ruling 14: a page taken from another twin), by the
 * writer's guarded move, and lay them in the records folder on that twin
 * where one stands.
 * @param held proof that the store's lock is held
 * @param twin the twin
 * @param files the paths and their blobs
 * @param message the commit's message
 * @param here the records folder on the twin, where one stands
 * @returns the commit the twin names afterwards, or why git refused
 */
export function commitBlobs(
  held: Held,
  twin: string,
  files: readonly BlobChange[],
  message: string,
  here?: RecordsHere,
): Result<string, StoreWriteFailed> {
  const lines = files.map((file) =>
    file.blob === null ? `0 ${"0".repeat(40)}\t${file.path}` : `100644 ${file.blob}\t${file.path}`,
  );
  const committed = commitOnRef(held, `refs/heads/${twin}`, lines, message);
  if (committed._tag === "err") return committed;
  if (here !== undefined && folderTwinOf(here.store, here.name) === twin) catchUpFolder(here);
  refreshGuardLines(held, twin);
  return ok(committed.value.commit);
}

/** A point of a merge of twins, where a test may stop it as a kill would (J-253, ruling 19). */
export type MergePoint = "merge-built" | "merge-moved";

/** What a merge of twins did: nothing, the receiver holding the other already; a commit with two parents; nothing, an authored file both changed apart keeping it; or nothing, as git refused. */
export type TwinMerge =
  | { readonly kind: "contained" }
  | { readonly kind: "merged"; readonly commit: string }
  | {
      readonly kind: "unmerged";
      readonly files: readonly string[];
      /** Of the files, those a records folder on the receiving twin holds unsaved, which the merge would take. */
      readonly unsaved?: readonly string[];
    }
  | { readonly kind: "failed"; readonly reason: string };

/** Whether one commit of the store holds another, read by one git process; a failure reads as no. */
function holdsCommit(store: string, tip: string, commit: string): boolean {
  if (tip === commit) return true;
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", commit, tip], QUIET);
    return true;
  } catch {
    return false;
  }
}

/** The merge base of two commits of the store, undefined where they share none. */
function mergeBase(store: string, one: string, other: string): string | undefined {
  try {
    const base = artifactsAt(store).text(["merge-base", one, other], QUIET).trim();
    return /^[0-9a-f]{40,64}$/.test(base) ? base : undefined;
  } catch {
    return undefined;
  }
}

/** A text written as a blob of the store, its id. */
function blobOfText(store: string, text: string): string {
  return artifactsAt(store)
    .text(["hash-object", "-w", "--stdin"], { ...QUIET, input: text })
    .trim();
}

/**
 * The files a records folder on a twin holds unsaved, its changed, added and
 * deleted paths, read with no git process; none where no folder is on it,
 * nor where the worktree git still lists stands no more, as a dead
 * checkout's folder its release moved aside (J-296, the falsifier's C1),
 * whose files its release keeps.
 */
function unsavedOn(store: string, twin: string): ReadonlySet<string> {
  const holder = worktreeTwins(store).get(twin);
  if (holder === undefined) return new Set();
  const folder = storeFolderPath(store, "records", holder);
  if (!existsSync(join(folder, ".git"))) return new Set();
  const difference = folderDifference({ store, name: holder, folder });
  return new Set([
    ...(difference?.changed ?? []),
    ...(difference?.added ?? []),
    ...(difference?.deleted ?? []),
  ]);
}

/**
 * Merge one twin into another, under the lock the caller holds (J-253,
 * rulings 10, 12 and 19; N-77, sections 11 and 12): a commit with two
 * parents on the receiving twin, the receiver's tip first, built through an
 * index of its own with no working folder, by the rule of
 * `src/core/twin-merge.ts`. The ref moves only while it still names the tip
 * the merge was built on, built again on a tip that moved up to
 * {@link WRITER_TRIES} times, so a writer that lost a race finds the other
 * already held and does nothing. A merge that cannot be made whole is not
 * made: an authored file both twins changed apart, or one the merge would
 * take that a records folder on the receiving twin holds unsaved, is named,
 * and nothing of either twin moves. The receiver's derived index and a records folder on
 * it follow after the move, and a kill before them is finished by the next
 * command's catch-up.
 * @param held proof that the store's lock is held
 * @param receiving the twin that takes the merge
 * @param other the twin merged in, the lander
 * @param at a test's seam at each point of the merge
 * @param here the records folder on the receiving twin, where one stands
 * @param kept the files a settle names and the side whose text stands for each (J-265, ruling 2)
 * @returns what the merge did
 */
export function mergeTwin(
  held: Held,
  receiving: string,
  other: string,
  at?: (point: MergePoint) => void,
  here?: RecordsHere,
  kept?: KeptSide,
): TwinMerge {
  const { store } = held;
  const ref = twinRef(receiving);
  const git = artifactsAt(store);
  // This machine's twin takes its own fetched twin by a fast-forward where it holds nothing the other lacks (J-254, ruling 14).
  const fetched =
    other.startsWith(FETCHED_ROOT) && /^refs\/remotes\/[^/]+\/(.+)$/.exec(other)?.[1] === receiving;
  try {
    for (let attempt = 0; attempt < WRITER_TRIES; attempt++) {
      const ours = refThroughGit(store, ref);
      const theirs = refThroughGit(store, twinRef(other));
      if (ours === undefined || theirs === undefined)
        return {
          kind: "failed",
          reason: `${ours === undefined ? receiving : twinShown(other)} does not stand`,
        };
      if (holdsCommit(store, ours, theirs)) return { kind: "contained" };
      const forward = fetched && holdsCommit(store, theirs, ours);
      const base = forward ? ours : mergeBase(store, ours, theirs);
      const oursFiles = treeFiles(store, ours);
      const theirsFiles = treeFiles(store, theirs);
      const planned = planMerge(
        base === undefined ? new Map() : treeFiles(store, base),
        oursFiles,
        theirsFiles,
      );
      // A settle's named files stand as the side it keeps holds them (J-265, ruling 2).
      const plan = kept === undefined ? planned : keepSide(planned, oursFiles, theirsFiles, kept);
      // An authored file the merge would take that a folder on the receiving twin holds unsaved, this checkout's or another's, is one both changed: laid over, the folder's next save would undo it.
      const unsaved = unsavedOn(store, receiving);
      const laidOver = plan.take
        .map((file) => file.path)
        .filter((path) => unsaved.has(path) && mergeKindOf(path).kind === "authored");
      if (plan.conflicts.length > 0 || laidOver.length > 0)
        return {
          kind: "unmerged",
          files: [...new Set([...plan.conflicts, ...laidOver])].sort((a, b) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
          unsaved: laidOver,
        };
      if (forward && kept === undefined) {
        try {
          git.text(["update-ref", ref, theirs, ours], QUIET);
        } catch (error) {
          if (refThroughGit(store, ref) !== ours) continue;
          throw error;
        }
        at?.("merge-moved");
        refreshGuardLines(held, receiving);
        if (here !== undefined && folderTwinOf(store, here.name) === receiving) catchUpFolder(here);
        return { kind: "merged", commit: theirs };
      }
      const taken = new Map(plan.take.map((file) => [file.path, file.blob]));
      const lines = plan.take.map((file) =>
        file.blob === null
          ? `0 ${"0".repeat(40)}\t${file.path}`
          : `100644 ${file.blob}\t${file.path}`,
      );
      const texts = blobTexts(
        store,
        [
          ...plan.unions.flatMap((path) => [
            oursFiles.get(path) ?? "",
            theirsFiles.get(path) ?? "",
          ]),
          ...plan.marks.flatMap((path) => {
            const blob = taken.has(path) ? taken.get(path) : oursFiles.get(path);
            return blob === null || blob === undefined ? [] : [blob];
          }),
        ].filter((blob) => blob !== ""),
      );
      for (const path of plan.unions) {
        const unite = mergeKindOf(path).kind === "pairing" ? unionPairing : unionBindings;
        const united = unite(
          texts.get(oursFiles.get(path) ?? "") ?? "",
          texts.get(theirsFiles.get(path) ?? "") ?? "",
        );
        lines.push(`100644 ${blobOfText(store, united)}\t${path}`);
      }
      for (const path of plan.marks) {
        const blob = taken.has(path) ? taken.get(path) : oursFiles.get(path);
        const marked =
          blob === null || blob === undefined ? undefined : markedText(texts.get(blob) ?? "");
        if (marked !== undefined) lines.push(`100644 ${blobOfText(store, marked)}\t${path}`);
      }
      const index = `${storeFolderPath(store, "index")}-${String(process.pid)}-${randomBytes(4).toString("hex")}`;
      let commit: string;
      try {
        const indexed = artifactsAt(store, index);
        indexed.text(["read-tree", ours], QUIET);
        if (lines.length > 0)
          indexed.text(["update-index", "--index-info"], {
            ...QUIET,
            input: `${lines.join("\n")}\n`,
          });
        const tree = indexed.text(["write-tree"], QUIET).trim();
        commit = git
          .text(
            [
              "commit-tree",
              tree,
              "-p",
              ours,
              "-p",
              theirs,
              "-m",
              withAuthorship(
                kept === undefined
                  ? `greenline: merge ${twinShown(other)} into ${receiving}`
                  : `greenline: merge ${twinShown(other)} into ${receiving}, settled keeping ${kept.side === "ours" ? receiving : twinShown(other)}'s ${[...kept.files].sort().join(", ")}`,
                writerAuthorship(store, receiving),
              ),
            ],
            { ...QUIET, env: { ...process.env, ...WRITER_PERSON } },
          )
          .trim();
      } finally {
        rmSync(index, { force: true });
      }
      at?.("merge-built");
      try {
        git.text(["update-ref", ref, commit, ours], QUIET);
      } catch (error) {
        // The receiver moved under the writer: read it again, and find the other held where another writer merged it.
        if (refThroughGit(store, ref) !== ours) continue;
        throw error;
      }
      at?.("merge-moved");
      refreshGuardLines(held, receiving);
      if (here !== undefined && folderTwinOf(store, here.name) === receiving) catchUpFolder(here);
      housekeep(held);
      return { kind: "merged", commit };
    }
    return {
      kind: "failed",
      reason: `${receiving} moved under the writer ${String(WRITER_TRIES)} times, so ${other} is not merged yet`,
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: storeFailure(store, error instanceof Error ? error : String(error)).message,
    };
  }
}

/**
 * Bring a records folder to its twin's tip after another writer moved the
 * twin, a merge of twins among them (J-253, ruling 10): each file the tip
 * changed since the folder's base laid in the folder, but a path the folder
 * itself changed since, which it keeps for its next save; then the base
 * moved to the tip. A folder whose base is the tip, or that keeps none, is
 * left as it is. Run again after a kill, it finishes what it began.
 * @param here the records folder
 */
export function catchUpFolder(here: RecordsHere): void {
  if (!existsSync(join(here.folder, ".git"))) return;
  const twin = folderTwinOf(here.store, here.name);
  const tip = twin === undefined ? undefined : refValueOf(here.store, `refs/heads/${twin}`);
  const base = folderBase(here);
  if (tip === undefined || base === undefined || base === tip) return;
  try {
    layFolder(here, base, tip);
  } catch {
    // A folder left behind its twin keeps its base, and its next save or catch-up lays the rest.
  }
}

/** Lay a records folder from its base at another commit, its own changed files kept as they are, and its own deletions where they are carried, laid again where they are not. */
function layFolder(here: RecordsHere, base: string, commit: string, deletions = true): void {
  const baseTree = treeFiles(here.store, base);
  const changes = folderChanges(here, baseTree);
  const kept = (change: PathChange): boolean => deletions || change.kind !== "delete";
  const own = new Set(changes.filter(kept).map((change) => change.path));
  // A deletion not carried is laid again as the commit holds it, whether or not the commit moved it.
  const restore = new Set(changes.filter((change) => !kept(change)).map((change) => change.path));
  const synced = syncFolder(here, baseTree, commit, own, restore);
  refreshFolderIndex(here, synced);
  writeFolderBase(here, commit);
}

/**
 * Lay a records folder at another commit than the one its files stand at
 * (J-289, ruling 2), under the lock, as a twin cut from the artifacts'
 * `main` takes the folder: each file the commit holds otherwise than the
 * folder's base is laid as the commit holds it, or removed where it holds
 * none, and the folder's own unsaved files are kept as they are, so they
 * stand unsaved over the commit's files, as the build lays them back; a
 * file the folder deleted unsaved is laid as the commit holds it, since the
 * build lays back files alone and deletes none. A
 * kill between its files leaves the base, so the next catch-up lays the
 * rest. Throws where git or the files refuse.
 * @param here the records folder, its HEAD on the twin of the commit
 * @param commit the commit the folder now stands at
 * @param tip the commit its files stand at where no base is kept, the tip of the twin it left
 */
export function layFolderAt(here: RecordsHere, commit: string, tip: string): void {
  const base = folderBase(here) ?? tip;
  if (base !== commit) layFolder(here, base, commit, false);
}

/**
 * The files of a commit's tree, by path, read by one git process.
 * @param store the store's folder
 * @param commit the commit
 * @returns each file's blob by its path
 */
export function treeFiles(store: string, commit: string): TreeFiles {
  const listed = artifactsAt(store).text(["ls-tree", "-r", "-z", commit], QUIET);
  const files = new Map<string, string>();
  for (const entry of listed.split("\0")) {
    const match = /^\d+ blob ([0-9a-f]+)\t(.+)$/s.exec(entry);
    if (match?.[1] !== undefined && match[2] !== undefined) files.set(match[2], match[1]);
  }
  return files;
}

/**
 * Blobs' texts, read by one git process.
 * @param store the store's folder
 * @param blobs the blobs
 * @returns each blob's text by its id
 */
function blobTexts(store: string, blobs: readonly string[]): ReadonlyMap<string, string> {
  return new Map([...blobBytes(store, blobs)].map(([id, bytes]) => [id, bytes.toString("utf8")]));
}

/**
 * Blobs' bytes, read by one git process.
 * @param store the store's folder
 * @param blobs the blobs
 * @returns each blob's bytes by its id
 */
function blobBytes(store: string, blobs: readonly string[]): ReadonlyMap<string, Buffer> {
  const texts = new Map<string, Buffer>();
  if (blobs.length === 0) return texts;
  const out = artifactsAt(store).bytes(["cat-file", "--batch"], {
    ...QUIET,
    input: `${blobs.join("\n")}\n`,
    maxBuffer: 256 * 1024 * 1024,
  });
  let at = 0;
  while (at < out.length) {
    const newline = out.indexOf(10, at);
    if (newline === -1) break;
    const [id, , size] = out.subarray(at, newline).toString("utf8").split(" ");
    const length = Number.parseInt(size ?? "", 10);
    if (id === undefined || !Number.isInteger(length)) break;
    texts.set(id, Buffer.from(out.subarray(newline + 1, newline + 1 + length)));
    at = newline + 1 + length + 1;
  }
  return texts;
}

/**
 * The paths a records folder's sparse checkout leaves out (J-249, ruling 12),
 * read from its patterns: each `!/<prefix>` line.
 * @param here the records folder
 * @returns the prefixes, each ending with a slash
 */
function leftOut(here: RecordsHere): readonly string[] {
  try {
    return readFileSync(
      storeFolderPath(here.store, "repository", "worktrees", here.name, "info", "sparse-checkout"),
      "utf8",
    )
      .split("\n")
      .flatMap((line) => (line.startsWith("!/") ? [line.slice(2)] : []));
  } catch {
    return [];
  }
}

/** Every file of a records folder, by its path in the folder, its worktree's link aside. */
function folderFiles(folder: string): readonly string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (prefix === "" && name === ".git") continue;
      const full = join(dir, name);
      const stat = statSync(full, { throwIfNoEntry: false });
      if (stat === undefined) continue;
      if (stat.isDirectory()) walk(full, `${prefix}${name}/`);
      else if (stat.isFile()) out.push(`${prefix}${name}`);
    }
  };
  walk(folder, "");
  return out;
}

/** What a records folder holds that its twin's tip does not: the files changed or added, and those deleted. */
export interface FolderChanges {
  readonly changes: readonly PathChange[];
}

/**
 * A records folder's changes against a tree (J-249, ruling 21): each file
 * whose bytes differ from the tree's, each file the tree lacks, and each of
 * the tree's files the folder lacks, a path the sparse checkout leaves out
 * aside, so a folder that does not hold a file never deletes it.
 * @param here the records folder
 * @param tree the tree's files
 * @returns the changes, sorted by path
 */
export function folderChanges(here: RecordsHere, tree: TreeFiles): readonly PathChange[] {
  const out = leftOut(here);
  const kept = (path: string): boolean => !out.some((prefix) => path.startsWith(prefix));
  const files = folderFiles(here.folder);
  const present = new Set(files);
  const changes: PathChange[] = [];
  for (const path of files) {
    const file = join(here.folder, path);
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
    } catch {
      continue;
    }
    if (tree.get(path) !== gitObjectId("blob", bytes)) changes.push({ path, kind: "file", file });
  }
  for (const path of tree.keys())
    if (!present.has(path) && kept(path)) changes.push({ path, kind: "delete" });
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A change record's id from its path in a records folder, or undefined for any other file. */
function recordIdOfPath(path: string): string | undefined {
  const match = new RegExp(`^${RECORDS.ledger}/([^/]+)\\.md$`).exec(path);
  return match?.[1] === "README" ? undefined : match?.[1];
}

/** A discussion record's id from its path in a records folder, or undefined for any other file. */
function discussionRecordOf(path: string): string | undefined {
  const id = discussionOfPath(path);
  return id !== undefined && path === discussionPath(id) ? id : undefined;
}

/** The derived index of one twin: its commit and each change record's text there (J-249, ruling 16). */
export interface GuardLines {
  readonly twin: string;
  readonly commit: string;
  readonly records: Readonly<Record<string, string>>;
}

const guardLines = z.object({
  twin: z.string(),
  commit: z.string(),
  records: z.record(z.string(), z.string()),
});

/** The derived index file of a twin. */
function guardLinesPath(store: string, twin: string): string {
  return storeFolderPath(store, "derived", `${encodeURIComponent(twin)}.json`);
}

/**
 * A twin's derived index as the writer last wrote it, read with no git process.
 * @param store the store's folder
 * @param twin the twin
 * @returns the lines, or undefined where none reads
 */
function storedGuardLines(store: string, twin: string): GuardLines | undefined {
  try {
    const parsed = guardLines.safeParse(
      JSON.parse(readFileSync(guardLinesPath(store, twin), "utf8")),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A twin's change records at a commit, read through git by two processes.
 * @param store the store's folder
 * @param twin the twin
 * @param commit the commit
 * @returns the lines
 */
function guardLinesAt(store: string, twin: string, commit: string): GuardLines {
  const tree = treeFiles(store, commit);
  const records = [...tree].flatMap(([path, blob]) => {
    const id = recordIdOfPath(path);
    return id === undefined ? [] : [[id, blob] as const];
  });
  const texts = blobTexts(
    store,
    records.map(([, blob]) => blob),
  );
  return {
    twin,
    commit,
    records: Object.fromEntries(records.map(([id, blob]) => [id, texts.get(blob) ?? ""])),
  };
}

/**
 * The records a twin holds as last saved (J-249, ruling 16): the derived
 * index where its stamp is the twin's commit, read with no git process, and
 * on a mismatch or a missing index the twin read once through git.
 * @param store the store's folder
 * @param twin the twin
 * @returns the lines, or undefined where the twin does not stand
 */
export function savedGuardLines(store: string, twin: string): GuardLines | undefined {
  const commit = refValueOf(store, `refs/heads/${twin}`);
  if (commit === undefined) return undefined;
  const stored = storedGuardLines(store, twin);
  if (stored?.commit === commit) return stored;
  try {
    return guardLinesAt(store, twin, commit);
  } catch {
    return undefined;
  }
}

/**
 * The records a twin holds as last saved, read from its derived index alone
 * with no git process (J-274, ruling 5): what a hook's event reads of a twin
 * another checkout saved; none where the index is missing or its stamp is
 * not the twin's commit, which a command reads through git instead.
 * @param store the store's folder
 * @param twin the twin
 * @returns the lines, or undefined
 */
export function indexedGuardLines(store: string, twin: string): GuardLines | undefined {
  const commit = refValueOf(store, `refs/heads/${twin}`);
  if (commit === undefined) return undefined;
  const stored = storedGuardLines(store, twin);
  return stored?.commit === commit ? stored : undefined;
}

/** Write a twin's derived index after the writer moved its ref, under the lock. */
function writeGuardLines(held: Held, lines: GuardLines): void {
  mkdirSync(storeFolderPath(held.store, "derived"), { recursive: true });
  // A derived file that could not be written is read through git next time, so its failure is no one's.
  void atomicWriteFile(guardLinesPath(held.store, lines.twin), `${JSON.stringify(lines)}\n`);
}

/** Refresh a twin's derived index from its commit, under the lock. */
export function refreshGuardLines(held: Held, twin: string): void {
  const commit = refThroughGit(held.store, `refs/heads/${twin}`);
  if (commit === undefined) return;
  if (storedGuardLines(held.store, twin)?.commit === commit) return;
  writeGuardLines(held, guardLinesAt(held.store, twin, commit));
}

/**
 * Run git's housekeeping under the lock (J-249, ruling 22): the store turns
 * git's automatic housekeeping off, so the writer asks for it here, where
 * no other writer can move a ref while it packs.
 * @param held proof that the store's lock is held
 */
function housekeep(held: Held): void {
  // git's own estimate of loose objects, one folder of 256: past 27 there, about 6,700 stand.
  try {
    if (readdirSync(storeFolderPath(held.store, "repository", "objects", "17")).length < 27) return;
  } catch {
    return;
  }
  try {
    artifactsAt(held.store).text(["-c", "gc.auto=6700", "gc", "--auto", "--quiet"], QUIET);
  } catch {
    // Housekeeping that failed is asked for again at the next commit.
  }
}

/**
 * Bring a records folder's whole index to its twin's tip, its files left as
 * they are, before git switches the folder to another twin, so git reads
 * the saved files as unchanged.
 * @param here the records folder
 */
export function resetFolderIndex(here: RecordsHere): void {
  if (!existsSync(join(here.folder, ".git"))) return;
  try {
    recordsGitAt(here.folder).text(["reset", "--quiet"], QUIET);
  } catch {
    // An index left stale shows in git status alone; the switch refuses where it matters.
  }
}

/**
 * Lay a commit's own paths on a records folder's index, its files left as
 * they are, so `git status` in the folder agrees with the twin for what the
 * writer saved: one git process over those paths alone, never a refresh of
 * the whole folder.
 * @param here the records folder
 * @param lines the commit's index lines
 */
function refreshFolderIndex(here: RecordsHere, lines: readonly string[]): void {
  if (lines.length === 0 || !existsSync(join(here.folder, ".git"))) return;
  try {
    recordsGitAt(here.folder).text(["update-index", "--index-info"], {
      ...QUIET,
      input: `${lines.join("\n")}\n`,
    });
  } catch {
    // An index left stale shows in git status alone; the writer reads files, never that index.
  }
}

/** A record's claims as the writer reads them: one changed record's text before and after. */
export interface RecordClaim {
  /** The change's or the discussion's id. */
  readonly id: string;
  readonly path: string;
  /** The text the twin holds, undefined for a record it does not hold yet. */
  readonly before: string | undefined;
  /** The folder's text, undefined for a record the folder deleted. */
  readonly after: string | undefined;
  /**
   * Set where the record is unchanged and the save adds or changes its check
   * facts, so a done record is held to them again (J-253, owed from J-249).
   */
  readonly checks?: true | undefined;
  /**
   * Set where the record comes from a checkout whose code folder is gone,
   * released into the store while the live checkout's code stands on
   * another twin: no tree of its own stands to read its install against,
   * so the install-commit door does not read the live checkout's (J-300,
   * ruling 2); where the live code stands on the record's own twin, that
   * tree is the change's, and the door reads it.
   */
  readonly released?: true | undefined;
}

/** A record's claims refused: the record's path and the refusal's line, its rule last. */
export interface ClaimRefusal {
  readonly path: string;
  readonly reason: string;
}

/** How a folder's changes are committed: a save refuses on a claim, a snapshot keeps that record's last save. */
export type SaveMode = "save" | "snapshot";

/** What a folder's commit made: the commit the twin names, the twin and the paths it took. */
export interface FolderCommit {
  readonly commit: string;
  readonly twin: string;
  readonly paths: readonly string[];
  /** The records a snapshot left at their last save, with why. */
  readonly kept: readonly ClaimRefusal[];
}

/** A save the writer refused on a record's claims. */
export class SaveRefused extends Error {
  readonly _tag = "SaveRefused" as const;
  readonly refusal: ClaimRefusal;
  constructor(refusal: ClaimRefusal) {
    super(refusal.reason);
    this.refusal = refusal;
  }
}

/** What a folder's commit is given beyond the folder: its mode, its message, the claims' check and extra files. */
export interface FolderCommitRequest {
  readonly mode: SaveMode;
  readonly message: string;
  /** Each changed record's claims checked; the refusals, none where all hold. */
  readonly claims: (claims: readonly RecordClaim[]) => readonly ClaimRefusal[];
  /** Files the commit writes beside the folder's, such as a stop's patch, each also laid in the folder. */
  readonly extra?: (claims: readonly RecordClaim[]) => readonly ArtifactFile[];
  readonly options?: CommitOptions;
}

/**
 * Commit a records folder's changes on its twin (J-249, rulings 3, 4, 14
 * and 21), under the lock the caller holds: each file the folder changed
 * against the twin's tip, the changed records' claims checked first, then
 * the folder's own index refreshed, the twin's derived index written and
 * git's housekeeping run.
 * @param held proof that the store's lock is held
 * @param here the records folder
 * @param request the mode, the message and the claims' check
 * @returns what the commit made, or the refusal
 */
export function commitFolder(
  held: Held,
  here: RecordsHere,
  request: FolderCommitRequest,
): Result<FolderCommit, SaveRefused | StoreWriteFailed> {
  const twin = folderTwinOf(here.store, here.name);
  if (twin === undefined)
    return err(new StoreWriteFailed(here.store, `the records folder ${here.folder} holds no twin`));
  request.options?.at?.("locked");
  const ref = `refs/heads/${twin}`;
  const at = refAt(here.store, ref);
  if (at === undefined) return err(new StoreWriteFailed(here.store, `${ref} does not stand`));
  const { parent } = at;
  let tree: TreeFiles;
  try {
    tree = treeFiles(here.store, parent);
  } catch (error) {
    return err(storeFailure(here.store, error instanceof Error ? error : String(error)));
  }
  // The folder's base, the commit its files were last laid at: a change is what the folder changed since, never a file another writer moved on the twin (J-249, ruling 21).
  const base = folderBase(here);
  let baseTree = tree;
  if (base !== undefined && base !== parent)
    try {
      baseTree = treeFiles(here.store, base);
    } catch {
      baseTree = tree;
    }
  // A change's bindings are the binder's alone, appended and never edited (J-252, ruling 9): the folder's
  // edit of one is never committed, and the twin's file is laid back over it.
  const changed = folderChanges(here, baseTree);
  const restore = new Set(
    changed.filter((change) => isBindingsPath(change.path)).map((change) => change.path),
  );
  // A record's bytes are read once, so the claims check the bytes the commit carries.
  const found = changed.flatMap((change): PathChange[] => {
    if (restore.has(change.path)) return [];
    if (change.kind !== "file") return [change];
    if ((recordIdOfPath(change.path) ?? discussionRecordOf(change.path)) === undefined)
      return [change];
    try {
      return [{ path: change.path, kind: "content", content: readFileSync(change.file) }];
    } catch {
      return [];
    }
  });
  const own = new Set(found.map((change) => change.path));
  let changes = found;
  const claims: RecordClaim[] = [];
  const before = new Map<string, string>();
  const changedRecords = changes.flatMap((change) => {
    const id = recordIdOfPath(change.path) ?? discussionRecordOf(change.path);
    return id === undefined ? [] : [{ id, change }];
  });
  // A change record's text as the twin holds it is the derived index's where its stamp is the parent, read with no git process.
  const stored = storedGuardLines(here.store, twin);
  const known = stored?.commit === parent ? stored.records : {};
  for (const { change } of changedRecords) {
    const id = recordIdOfPath(change.path);
    const blob = tree.get(change.path);
    const text = id === undefined ? undefined : known[id];
    if (blob !== undefined && text !== undefined) before.set(blob, text);
  }
  const priorBlobs = changedRecords.flatMap(({ change }) => {
    const blob = tree.get(change.path);
    return blob === undefined || before.has(blob) ? [] : [blob];
  });
  try {
    for (const [blob, text] of blobTexts(here.store, priorBlobs)) before.set(blob, text);
  } catch (error) {
    return err(storeFailure(here.store, error instanceof Error ? error : String(error)));
  }
  for (const { id, change } of changedRecords) {
    const blob = tree.get(change.path);
    claims.push({
      id,
      path: change.path,
      before: blob === undefined ? undefined : before.get(blob),
      after:
        change.kind === "delete"
          ? undefined
          : change.kind === "file"
            ? readFileSync(change.file, "utf8")
            : change.content.toString("utf8"),
    });
  }
  // A record the save leaves as it stands, whose check facts it adds or changes, is claimed again against them (J-253, owed from J-249).
  const claimed = new Set(claims.map((claim) => claim.id));
  const checked = new Set(
    changes.flatMap((change) => {
      const match = new RegExp(`^${RECORDS.ledger}/([^/]+)/checks/[^/]+$`).exec(change.path);
      const id = match?.[1];
      return id === undefined || claimed.has(id) ? [] : [id];
    }),
  );
  for (const id of checked) {
    const path = `${RECORDS.ledger}/${id}.md`;
    let text: string;
    try {
      text = readFileSync(join(here.folder, path), "utf8");
    } catch {
      continue;
    }
    claims.push({ id, path, before: text, after: text, checks: true });
  }
  const refusals = request.claims(claims);
  const first = refusals[0];
  if (request.mode === "save" && first !== undefined) return err(new SaveRefused(first));
  if (refusals.length > 0) {
    const refused = new Set(refusals.map((refusal) => refusal.path));
    changes = changes.filter((change) => !refused.has(change.path));
  }
  const kept = new Set(refusals.map((refusal) => refusal.path));
  const extra = request.extra?.(claims.filter((claim) => !kept.has(claim.path))) ?? [];
  const all: PathChange[] = [
    ...changes.filter((change) => !extra.some((file) => file.path === change.path)),
    ...extra.map((file) => ({ path: file.path, kind: "content" as const, content: file.content })),
  ];
  const lines = indexLines(here.store, all);
  if (lines._tag === "err") return lines;
  const committed = commitOnRef(held, ref, lines.value, request.message, request.options, at);
  if (committed._tag === "err") return committed;
  const { commit, parent: builtOn } = committed.value;
  for (const file of extra) {
    const path = join(here.folder, file.path);
    mkdirSync(join(path, ".."), { recursive: true });
    void atomicWriteFile(path, file.content);
  }
  // The files other writers moved on the twin since the folder's base are laid in the folder, so it holds the twin's tip.
  let synced: readonly string[] | undefined = [];
  try {
    synced =
      builtOn === (base ?? parent) && restore.size === 0
        ? []
        : syncFolder(here, baseTree, commit, own, restore);
  } catch {
    // A folder left behind its twin keeps its base, so its next save lays nothing of another writer's back.
    synced = undefined;
  }
  // The folder's own index follows the twin under the lock (J-249, ruling 21), so git's own reading of the folder holds.
  refreshFolderIndex(here, [...lines.value, ...(synced ?? [])]);
  // The base's files follow from the base's and the lines laid, so the list costs no git process (J-250, ruling 14).
  if (synced !== undefined)
    writeFolderBase(here, commit, withLines(baseTree, [...lines.value, ...synced]));
  request.options?.at?.("refreshed");
  if (commit !== parent) {
    const prior = storedGuardLines(here.store, twin);
    try {
      writeGuardLines(
        held,
        prior?.commit === parent && builtOn === parent
          ? withRecords(prior, commit, claims, kept)
          : guardLinesAt(here.store, twin, commit),
      );
    } catch {
      // A derived index left stale is read through git by its stamp.
    }
    housekeep(held);
  } else refreshGuardLines(held, twin);
  return ok({
    commit,
    twin,
    paths: all.map((change) => change.path),
    kept: refusals,
  });
}

/** The base file of a records folder. */
function basePath(here: RecordsHere): string {
  return storeFolderPath(here.store, "bases", here.name);
}

/**
 * A records folder's base: the commit of its twin its files were last laid
 * at, or undefined where none is kept, which reads as the twin's tip.
 * @param here the records folder
 * @returns the commit, or undefined
 */
function folderBase(here: RecordsHere): string | undefined {
  try {
    const text = readFileSync(basePath(here), "utf8").trim();
    return /^[0-9a-f]{40,64}$/.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keep a records folder's base, under the lock: the commit its files now
 * stand at (J-249, ruling 21), and beside it the base's files with their
 * blobs, each with the size and the time its file had once laid, which a
 * hook compares the folder with and starts no git process (J-250, ruling
 * 14). Where the files are not given they are read from the commit by one
 * git process; a list that cannot be read is removed, so no hook reads a
 * stale one.
 * @param here the records folder
 * @param commit the commit
 * @param files the commit's files by their paths, where the caller knows them
 */
export function writeFolderBase(here: RecordsHere, commit: string, files?: TreeFiles): void {
  mkdirSync(storeFolderPath(here.store, "bases"), { recursive: true });
  // A base that could not be kept reads as the tip next time, which lays nothing of the folder's own back.
  void atomicWriteFile(basePath(here), `${commit}\n`);
  let tree = files;
  if (tree === undefined)
    try {
      tree = treeFiles(here.store, commit);
    } catch {
      rmSync(baseListPath(here), { force: true });
      return;
    }
  const out = leftOut(here);
  const listed: Record<string, BaseEntry> = {};
  for (const [path, blob] of [...tree].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (out.some((prefix) => path.startsWith(prefix))) continue;
    const file = join(here.folder, path);
    const stat = statSync(file, { throwIfNoEntry: false });
    const size = stat?.isFile() === true ? stat.size : -1;
    const time = stat?.isFile() === true ? Math.trunc(stat.mtimeMs) : -1;
    // The size and the time stand for the blob only where the file's bytes are the blob's: a
    // file a snapshot left unsaved, or one edited since its changes were read, keeps none, so the
    // next reading hashes it (the review's F1).
    let same = false;
    if (size >= 0)
      try {
        same = gitObjectId("blob", readFileSync(file)) === blob;
      } catch {
        same = false;
      }
    listed[path] = same ? [blob, size, time] : [blob, -1, -1];
  }
  // A list that could not be written is no list: the hook says nothing rather than read a stale one.
  if (
    atomicWriteFile(baseListPath(here), `${JSON.stringify({ commit, files: listed })}\n`)._tag ===
    "err"
  )
    rmSync(baseListPath(here), { force: true });
}

/** One file of a base's list: its blob, and the size and the time in whole milliseconds its file had once laid, -1 where none stood. */
type BaseEntry = readonly [string, number, number];

/** The list of a records folder's base files, beside its base. */
function baseListPath(here: RecordsHere): string {
  return storeFolderPath(here.store, "bases", `${here.name}.files.json`);
}

const baseList = z.object({
  commit: z.string(),
  files: z.record(z.string(), z.tuple([z.string(), z.number(), z.number()])),
});

/**
 * A tree's files with index lines laid over them: a line of zeros deletes
 * its path, any other names its blob.
 * @param tree the files before
 * @param lines the index lines, `<mode> <blob>\t<path>`
 * @returns the files after
 */
function withLines(tree: TreeFiles, lines: readonly string[]): TreeFiles {
  const files = new Map(tree);
  for (const line of lines) {
    const match = /^(\d+) ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (match?.[2] === undefined || match[3] === undefined) continue;
    if (/^0+$/.test(match[2])) files.delete(match[3]);
    else files.set(match[3], match[2]);
  }
  return files;
}

/** How a records folder differs from its last save: the files changed, added and deleted, each by its path in the folder. */
export interface FolderDifference {
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly deleted: readonly string[];
}

/** The list the writer keeps beside a records folder's base, or undefined where none reads. */
function baseListOf(here: RecordsHere): z.infer<typeof baseList> | undefined {
  try {
    const parsed = baseList.safeParse(JSON.parse(readFileSync(baseListPath(here), "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How a records folder differs from its last save (J-250, ruling 14), read
 * from the list the writer keeps beside the folder's base with no git
 * process: a file whose size and time are the list's is taken as laid, any
 * other is hashed and compared with its blob, a file the list lacks is added
 * and a listed file the folder lacks is deleted.
 * @param here the records folder
 * @returns the difference, or undefined where no list reads
 */
export function folderDifference(here: RecordsHere): FolderDifference | undefined {
  const listed = baseListOf(here);
  if (listed === undefined) return undefined;
  const changed: string[] = [];
  const added: string[] = [];
  const files = folderFiles(here.folder);
  for (const path of files) {
    const entry = listed.files[path];
    if (entry === undefined) {
      added.push(path);
      continue;
    }
    const file = join(here.folder, path);
    const stat = statSync(file, { throwIfNoEntry: false });
    if (stat === undefined) continue;
    if (stat.size === entry[1] && Math.trunc(stat.mtimeMs) === entry[2]) continue;
    try {
      if (gitObjectId("blob", readFileSync(file)) !== entry[0]) changed.push(path);
    } catch {
      changed.push(path);
    }
  }
  const present = new Set(files);
  const deleted = Object.keys(listed.files).filter((path) => !present.has(path));
  return { changed, added, deleted };
}

/**
 * Lay in a records folder the files other writers moved on its twin since
 * the folder's base, its own changed paths and the paths its sparse
 * checkout leaves out aside: each written as the commit holds it, or
 * removed where the commit holds none.
 * @param here the records folder
 * @param baseTree the base's files
 * @param commit the twin's commit the folder now stands at
 * @param own the paths the folder itself changed, which it keeps as they are
 * @param restore the paths the folder changed that are laid back as the commit holds them, a change's bindings
 * @returns the index lines of the paths laid
 */
function syncFolder(
  here: RecordsHere,
  baseTree: TreeFiles,
  commit: string,
  own: ReadonlySet<string>,
  restore: ReadonlySet<string> = new Set(),
): readonly string[] {
  const tip = treeFiles(here.store, commit);
  const out = leftOut(here);
  const moved = [...new Set([...baseTree.keys(), ...tip.keys(), ...restore])].filter(
    (path) =>
      !own.has(path) &&
      !out.some((prefix) => path.startsWith(prefix)) &&
      (restore.has(path) || baseTree.get(path) !== tip.get(path)),
  );
  const blobs = blobBytes(
    here.store,
    moved.flatMap((path) => tip.get(path) ?? []),
  );
  return moved.map((path) => {
    const file = join(here.folder, path);
    const blob = tip.get(path);
    if (blob === undefined) {
      rmSync(file, { force: true });
      return `0 ${"0".repeat(40)}\t${path}`;
    }
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, blobs.get(blob) ?? Buffer.alloc(0));
    return `100644 ${blob}\t${path}`;
  });
}

/** A derived index moved on by a commit's own records. */
function withRecords(
  prior: GuardLines,
  commit: string,
  claims: readonly RecordClaim[],
  kept: ReadonlySet<string>,
): GuardLines {
  const moved = new Map(Object.entries(prior.records));
  for (const claim of claims) {
    if (kept.has(claim.path)) continue;
    if (claim.after === undefined) moved.delete(claim.id);
    else moved.set(claim.id, claim.after);
  }
  return { twin: prior.twin, commit, records: Object.fromEntries(moved) };
}

/*
 * The writer's leanest path (J-252, rulings 9 and 10): one or more binding
 * lines appended to the changes' bindings files on a twin, with no claim
 * check, since a binding line changes no state a door reads. The twin's
 * tip is read from its loose objects in place, git asked only where one
 * stands packed; the new blobs, trees and commit are hashed and laid as
 * loose objects here; and git moves the ref, only while it still names the
 * parent the commit was built on. The derived index and a records folder
 * that stands at the tip follow with no git process.
 */

/** What a binding write appended: the record commit, the twin it moved and the lines with their ids. */
export interface BindingsAppended {
  readonly record: string;
  readonly twin: string;
  readonly lines: readonly BindingLine[];
}

/** A twin's tip as a binding write reads it: the root tree's entries, the ledger's, each change's folder's and each change's bindings text. */
interface TipFiles {
  readonly root: readonly TreeEntry[];
  readonly ledger: readonly TreeEntry[];
  readonly folders: ReadonlyMap<string, readonly TreeEntry[]>;
  readonly texts: ReadonlyMap<string, string>;
}

/** The store repository's objects folder. */
function objectsOf(store: string): string {
  return storeFolderPath(store, "repository", "objects");
}

/** An entry's object, read loose; undefined where the entry stands nowhere, null where it stands packed. */
function looseEntry(
  store: string,
  entries: readonly TreeEntry[],
  name: string,
): { readonly entry: TreeEntry; readonly body: Buffer } | undefined | null {
  const entry = entries.find((each) => each.name === name);
  if (entry === undefined) return undefined;
  const object = readLoose(objectsOf(store), entry.id);
  return object === undefined ? null : { entry, body: object.body };
}

/** A twin's tip read from its loose objects, or undefined where one of them stands packed. */
function looseTip(store: string, commit: string, changes: readonly string[]): TipFiles | undefined {
  const objects = objectsOf(store);
  const head = readLoose(objects, commit);
  const headers = head?.type === "commit" ? parseCommit(head.body) : undefined;
  const top = headers === undefined ? undefined : readLoose(objects, headers.tree);
  const root = top?.type === "tree" ? parseTree(top.body) : undefined;
  if (root === undefined) return undefined;
  const ledgerObject = looseEntry(store, root, RECORDS.ledger);
  if (ledgerObject === null) return undefined;
  const ledger = ledgerObject === undefined ? [] : parseTree(ledgerObject.body);
  if (ledger === undefined) return undefined;
  const folders = new Map<string, readonly TreeEntry[]>();
  const texts = new Map<string, string>();
  for (const change of changes) {
    const folderObject = looseEntry(store, ledger, change);
    if (folderObject === null) return undefined;
    const folder = folderObject === undefined ? [] : parseTree(folderObject.body);
    if (folder === undefined) return undefined;
    folders.set(change, folder);
    const file = looseEntry(store, folder, BINDINGS_FILE);
    if (file === null) return undefined;
    texts.set(change, file === undefined ? "" : file.body.toString("utf8"));
  }
  return { root, ledger, folders, texts };
}

/** Objects read by name through one `git cat-file --batch`, a name git does not hold left out. */
function batchByName(store: string, names: readonly string[]): ReadonlyMap<string, Buffer> {
  const found = new Map<string, Buffer>();
  const out = artifactsAt(store).bytes(["cat-file", "--batch"], {
    ...QUIET,
    input: `${names.join("\n")}\n`,
    maxBuffer: 256 * 1024 * 1024,
  });
  let at = 0;
  for (const name of names) {
    const newline = out.indexOf(10, at);
    if (newline === -1) break;
    const header = out.subarray(at, newline).toString("utf8").split(" ");
    at = newline + 1;
    if (header.length !== 3) continue;
    const length = Number.parseInt(header[2] ?? "", 10);
    if (!Number.isInteger(length)) break;
    found.set(name, Buffer.from(out.subarray(at, at + length)));
    at += length + 1;
  }
  return found;
}

/** A twin's tip read through git, for objects that stand packed. */
function gitTip(store: string, commit: string, changes: readonly string[]): TipFiles {
  const names = [
    `${commit}^{tree}`,
    `${commit}:${RECORDS.ledger}`,
    ...changes.flatMap((change) => [
      `${commit}:${RECORDS.ledger}/${change}`,
      `${commit}:${bindingsPath(change)}`,
    ]),
  ];
  const read = batchByName(store, names);
  // A tip whose own tree does not read is never laid over, so no file of it is lost.
  const top = read.get(`${commit}^{tree}`);
  if (top === undefined || parseTree(top) === undefined)
    throw new Error(`the twin's commit ${commit} has no tree git reads`);
  const tree = (name: string): readonly TreeEntry[] => {
    const body = read.get(name);
    if (body === undefined) return [];
    const entries = parseTree(body);
    if (entries === undefined) throw new Error(`the tree ${name} does not read`);
    return entries;
  };
  return {
    root: tree(`${commit}^{tree}`),
    ledger: tree(`${commit}:${RECORDS.ledger}`),
    folders: new Map(
      changes.map((change) => [change, tree(`${commit}:${RECORDS.ledger}/${change}`)]),
    ),
    texts: new Map(
      changes.map((change) => [
        change,
        read.get(`${commit}:${bindingsPath(change)}`)?.toString("utf8") ?? "",
      ]),
    ),
  };
}

/** The local file that names the last binding line written on a twin. */
function lastBindingPath(store: string, twin: string): string {
  return storeFolderPath(store, "derived", `${encodeURIComponent(twin)}.binding`);
}

/**
 * The last binding line written on a twin: the latest record commit's
 * message on the twin's first parents, read loose, up to a bound, since the
 * twin is the truth; the local file's where a commit on the way stands
 * packed (the review's F12); null where none is found.
 */
function lastBinding(store: string, twin: string, tip: string): string | null {
  let commit: string | undefined = tip;
  for (let step = 0; step < 200 && commit !== undefined; step++) {
    const object = readLoose(objectsOf(store), commit);
    const headers = object?.type === "commit" ? parseCommit(object.body) : undefined;
    if (headers === undefined) break;
    const last = bindingIdsOfMessage(headers.message).at(-1);
    if (last !== undefined) return last;
    commit = headers.parents[0];
    if (commit === undefined) return null;
  }
  try {
    const kept = readFileSync(lastBindingPath(store, twin), "utf8").trim();
    if (/^[0-9a-f]{16}$/.test(kept)) return kept;
  } catch {
    // No local file either.
  }
  return null;
}

/** A binding line's id: sixteen random hex characters. */
function lineId(): string {
  return randomBytes(8).toString("hex");
}

/** The lines a write appends, each given its id and the previous binding's. */
function linesOf(events: readonly BindingEvent[], previous: string | null): BindingLine[] {
  let before = previous;
  return events.map((event) => {
    const line: BindingLine = { v: 1, id: lineId(), previous: before, ...event };
    before = line.id;
    return line;
  });
}

/** What a binding write is given beyond its lines: the records folder to lay them in, a reader of the lines before the ref moves, and a test's seams. */
export interface BindingWrite {
  /** The records folder on the twin, whose files and base follow where it stands at the tip. */
  readonly here?: RecordsHere;
  /** Called with each attempt's lines, their ids given, before the commit is built. */
  readonly onLines?: (lines: readonly BindingLine[]) => void;
  readonly options?: CommitOptions;
}

/**
 * Append binding lines on a twin by the writer's leanest path (J-252,
 * ruling 10), under the lock the caller holds: each change's bindings file
 * as the tip holds it with its lines after, one commit whose message names
 * each line, and the ref moved only while it still names its parent,
 * built again on a parent that moved up to {@link WRITER_TRIES} times.
 * @param held proof that the store's lock is held
 * @param twin the twin
 * @param events the lines' fields, in order
 * @param write the records folder and the test's seams
 * @returns the record commit and the lines, or why git refused
 */
export function appendBindings(
  held: Held,
  twin: string,
  events: readonly BindingEvent[],
  write: BindingWrite = {},
): Result<BindingsAppended, StoreWriteFailed> {
  const { store } = held;
  const ref = `refs/heads/${twin}`;
  const options = write.options ?? {};
  const changes = [...new Set(events.map((event) => event.change))];
  const authorship = writerAuthorship(store, twin);
  try {
    for (let attempt = 0; attempt < WRITER_TRIES; attempt++) {
      options.at?.("locked");
      const parent = refValueOf(store, ref);
      if (parent === undefined) return err(new StoreWriteFailed(store, `${ref} does not stand`));
      const tip = looseTip(store, parent, changes) ?? gitTip(store, parent, changes);
      const lines = linesOf(events, lastBinding(store, twin, parent));
      write.onLines?.(lines);
      const objects = objectsOf(store);
      let ledger = tip.ledger;
      const laid = new Map<string, { readonly blob: string; readonly text: string }>();
      for (const change of changes) {
        const text = `${tip.texts.get(change) ?? ""}${lines
          .filter((line) => line.change === change)
          .map(bindingLineText)
          .join("")}`;
        const blob = writeLoose(objects, "blob", Buffer.from(text, "utf8"));
        laid.set(bindingsPath(change), { blob, text });
        const folder = withEntry(tip.folders.get(change) ?? [], {
          mode: FILE_MODE,
          name: BINDINGS_FILE,
          id: blob,
        });
        ledger = withEntry(ledger, {
          mode: TREE_MODE,
          name: change,
          id: writeLoose(objects, "tree", treeBody(folder)),
        });
      }
      options.at?.("indexed");
      const root = withEntry(tip.root, {
        mode: TREE_MODE,
        name: RECORDS.ledger,
        id: writeLoose(objects, "tree", treeBody(ledger)),
      });
      const tree = writeLoose(objects, "tree", treeBody(root));
      const commit = writeLoose(
        objects,
        "commit",
        commitBody(
          tree,
          [parent],
          `${WRITER_PERSON.GIT_AUTHOR_NAME} <${WRITER_PERSON.GIT_AUTHOR_EMAIL}>`,
          `${String(Math.floor(Date.now() / 1000))} +0000`,
          withAuthorship(bindingMessage(lines), authorship),
        ),
      );
      options.at?.("built");
      options.beforeMove?.(attempt);
      try {
        artifactsAt(store).text(["update-ref", ref, commit, parent], QUIET);
      } catch (error) {
        // The ref moved under the writer: build again on its new parent.
        if (refValueOf(store, ref) !== parent) continue;
        throw error;
      }
      options.at?.("moved");
      afterBindings(held, twin, parent, commit, lines, laid, write.here);
      options.at?.("refreshed");
      return ok({ record: commit, twin, lines });
    }
    return err(
      new StoreWriteFailed(
        store,
        `${ref} moved under the writer ${String(WRITER_TRIES)} times, so no binding was written`,
      ),
    );
  } catch (error) {
    return err(storeFailure(store, error instanceof Error ? error : String(error)));
  }
}

/**
 * What follows a binding write's move, with no git process: the twin's
 * last binding noted, its derived index moved to the new commit where it
 * stood at the parent, and the records folder's files and base where the
 * folder is on the twin and stood at the parent; anything that cannot be
 * written is read again by the next command.
 */
function afterBindings(
  held: Held,
  twin: string,
  parent: string,
  commit: string,
  lines: readonly BindingLine[],
  laid: ReadonlyMap<string, { readonly blob: string; readonly text: string }>,
  here: RecordsHere | undefined,
): void {
  const { store } = held;
  mkdirSync(storeFolderPath(store, "derived"), { recursive: true });
  const last = lines.at(-1);
  // A derived note, read after the twin's own messages, so it is written with no fsync (ruling 10).
  if (last !== undefined) void replaceFile(lastBindingPath(store, twin), `${last.id}\n`);
  const prior = storedGuardLines(store, twin);
  if (prior?.commit === parent) writeGuardLines(held, { ...prior, commit });
  if (here === undefined || folderTwinOf(store, here.name) !== twin) return;
  if (folderBase(here) !== parent) return;
  const listed = baseListOf(here);
  if (listed?.commit !== parent) return;
  const files = { ...listed.files };
  for (const [path, { blob, text }] of laid) {
    const file = join(here.folder, path);
    try {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
      const stat = statSync(file);
      files[path] = [blob, stat.size, Math.trunc(stat.mtimeMs)];
    } catch {
      // A file not laid is laid by the next save, which reads the folder behind its twin.
      return;
    }
  }
  void atomicWriteFile(basePath(here), `${commit}\n`);
  if (atomicWriteFile(baseListPath(here), `${JSON.stringify({ commit, files })}\n`)._tag === "err")
    rmSync(baseListPath(here), { force: true });
}
