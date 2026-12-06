import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { err, ok, type Result } from "../commons/result.ts";
import {
  bindingFaults,
  changeCommitIds,
  changesOwning,
  commitLines,
  commitState,
  landedLine,
  recordLine,
  recordOfLine,
  type CommitState,
  sameParents,
  type BindingEvent,
  type BindingFault,
  type BindingLine,
  chainFaults,
  RECORD_TRAILER_KEY,
  type BindingTable,
  type CodeCommit,
} from "../core/binding.ts";
import {
  changeOfBranch,
  isDefaultBranch,
  recordPath,
  type BranchChange,
} from "../core/git-hooks.ts";
import { authorTime, parseCommit, type CommitHeaders } from "../core/git-objects.ts";
import { isChangeId } from "../core/change.ts";
import { replaceFile } from "./fs/io.ts";
import {
  bindingTable,
  codeCommits,
  indexStands,
  noteAppended,
  rebuiltBindingTable,
  noteMade,
  recordHeld,
  recordIndexed,
  refreshedTable,
  storeScopedTable,
} from "./bindings.ts";
import { commitTreeIds, readGit } from "./code-tree.ts";
import { branchFacts, branchScope, currentBranch, defaultBranch } from "./hooks.ts";
import { readLoose } from "./loose-objects.ts";
import { processLine } from "./processes.ts";
import { checkoutTwin, twinOfBranch } from "./records.ts";
import {
  artifactsAt,
  codeRefOf,
  folderTwinOf,
  gitAt,
  gitDirsOf,
  recordsHere,
  refValueOf,
  storeFolderPath,
  type GitRun,
  type RecordsHere,
} from "./store.ts";
import {
  appendBindings,
  withWriterLock,
  type BindingWrite,
  type BindingsAppended,
  type CommitOptions,
  type WriterBusy,
} from "./writer.ts";
import type { StoreWriteFailed } from "./store.ts";

/*
 * The binder (J-252; N-77, section 10): in prepare-commit-msg, which runs
 * for every commit even under `--no-verify`, the record's commit is made
 * first, by the writer's leanest path under the store's lock with a short
 * wait, with a prepared line naming the tree and the parents the code
 * commit will have and its patch, and the code commit's message names that
 * record commit. The binder never fails and never stops a commit (ruling
 * 10): where the lock is busy or anything fails, git goes on and the commit
 * is bound late at the next command. The reference-transaction hook notes
 * each code commit made, with no git process; the post-rewrite hook's
 * repairer appends a rebound line for each rewritten commit (ruling 17);
 * and at each command but a hook's event, late binding finishes what the
 * hooks left (ruling 16).
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** How long the binder waits for the store's lock before the commit goes on unbound (ruling 10). */
const BINDER_LOCK_MS = 150;

/** git's empty tree, the parent a root commit's patch is read against. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** How far back from HEAD late binding reads the branch's commits. */
const SCAN_DEPTH = 200;

/** How long the binder's reading of a commit's patch may take, diff and id each, before the line leaves the patch out (ruling 25). */
const PATCH_MS = 250;

/** How long one `ps` of the amend's reading may take (ruling 25). */
const PS_MS = 200;

/** The most diff the binder reads for a commit's patch; a larger one leaves the patch out (ruling 25). */
const PATCH_BYTES = 8 * 1024 * 1024;

/** The last prepared binding of a checkout, as the binder noted it (rulings 3 and 12). */
interface Pending {
  readonly v: 1;
  /** The prepared line's id. */
  readonly id: string;
  readonly change: string;
  readonly twin: string;
  /** The record commit, null while the binder had not yet seen the twin's ref move. */
  readonly record: string | null;
  readonly tree: string;
  readonly parents: readonly string[];
  /** The code's HEAD when the binding was prepared, null in a repository with no commit. */
  readonly head: string | null;
  /** The code commit the reference-transaction hook saw made from it, null until one is. */
  readonly made: string | null;
  /** The code branch it was prepared on, null where HEAD was detached. */
  readonly branch: string | null;
}

const PENDING = z.object({
  v: z.literal(1),
  id: z.string(),
  change: z.string(),
  twin: z.string(),
  record: z.string().nullable(),
  tree: z.string(),
  parents: z.array(z.string()),
  head: z.string().nullable(),
  made: z.string().nullable(),
  branch: z.string().nullable().default(null),
});

/** A checkout's binder note of a kind. */
function notePath(store: string, checkout: string, kind: "pending" | "scanned" | "opened"): string {
  return storeFolderPath(store, "binder", `${checkout}.${kind}`);
}

/** The checkout's pending binding, or undefined where none is noted. */
function readPending(here: RecordsHere): Pending | undefined {
  try {
    const parsed = PENDING.safeParse(
      JSON.parse(readFileSync(notePath(here.store, here.name, "pending"), "utf8")),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Note the checkout's pending binding, or clear it. */
function writePending(here: RecordsHere, pending: Pending | undefined): void {
  const path = notePath(here.store, here.name, "pending");
  if (pending === undefined) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(storeFolderPath(here.store, "binder"), { recursive: true });
  void replaceFile(path, `${JSON.stringify(pending)}\n`);
}

const OPENED = z.record(z.string(), z.string());

/** The code's HEAD each change opened at in a checkout, by the change. */
function readOpened(here: Pick<RecordsHere, "store" | "name">): Readonly<Record<string, string>> {
  try {
    const parsed = OPENED.safeParse(
      JSON.parse(readFileSync(notePath(here.store, here.name, "opened"), "utf8")),
    );
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/**
 * The changes a save in any checkout of this store opened (J-299, ruling 3):
 * a record its twin did not hold, saved open here, as the notes of each
 * checkout's openings hold them, read with no git process. A change saved
 * first on another machine and carried here is none.
 * @param store the store's folder
 * @returns the changes
 */
export function openedInStore(store: string): ReadonlySet<string> {
  const opened = new Set<string>();
  let names: readonly string[];
  try {
    names = readdirSync(storeFolderPath(store, "binder")).filter((name) =>
      name.endsWith(".opened"),
    );
  } catch {
    return opened;
  }
  for (const name of names)
    for (const change of Object.keys(readOpened({ store, name: name.slice(0, -".opened".length) })))
      opened.add(change);
  return opened;
}

/**
 * Note the code's HEAD at which a save opened changes (J-252, ruling 3), with
 * no git process: a commit late binding guesses for a change is one made
 * after it, never one HEAD held when the change opened.
 * @param root the code checkout's root
 * @param here the records folder
 * @param opened the changes the save opened
 */
export function noteOpened(root: string, here: RecordsHere, opened: readonly string[]): void {
  if (opened.length === 0) return;
  try {
    const head = codeRefOf(root, "HEAD");
    if (head === undefined) return;
    const next = { ...readOpened(here) };
    for (const change of opened) next[change] = head;
    mkdirSync(storeFolderPath(here.store, "binder"), { recursive: true });
    void replaceFile(notePath(here.store, here.name, "opened"), `${JSON.stringify(next)}\n`);
  } catch {
    // A note not written leaves the guess bound by the change's time alone.
  }
}

/** The branch a rebase under way rewrites, read from git's files, undefined where none is under way. */
function rebasedBranch(root: string): string | undefined {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) return undefined;
  for (const folder of ["rebase-merge", "rebase-apply"])
    try {
      const named = readFileSync(join(dirs.gitDir, folder, "head-name"), "utf8").trim();
      if (named.startsWith("refs/heads/")) return named.slice("refs/heads/".length);
    } catch {
      // No rebase of that kind under way.
    }
  return undefined;
}

/**
 * The twin a binding is written on (J-262, ruling 5): this checkout's, as
 * `checkoutTwin` answers; while a rebase holds HEAD detached, the twin of the
 * branch it rewrites; else the twin the records folder is on. Undefined
 * where none of them stands, and the commit is bound late.
 */
function bindingTwin(root: string, here: RecordsHere): string | undefined {
  const stands = (twin: string | undefined): boolean =>
    twin !== undefined && refValueOf(here.store, `refs/heads/${twin}`) !== undefined;
  const own = checkoutTwin(root, here);
  if (stands(own)) return own;
  const rebased = rebasedBranch(root);
  const branch = rebased === undefined ? undefined : twinOfBranch(root, here, rebased);
  if (stands(branch)) return branch;
  const folder = folderTwinOf(here.store, here.name);
  return stands(folder) ? folder : undefined;
}

/** The commits a merge under way names beside HEAD, read from git's file, none where no merge is under way. */
function mergeHeads(root: string): readonly string[] {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) return [];
  try {
    return readFileSync(join(dirs.gitDir, "MERGE_HEAD"), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^[0-9a-f]{40,64}$/.test(line));
  } catch {
    return [];
  }
}

/** A code commit's headers, read loose with no git process, else by one. */
function codeCommitHeaders(root: string, commit: string): CommitHeaders | undefined {
  const dirs = gitDirsOf(root);
  const object =
    dirs === undefined ? undefined : readLoose(join(dirs.commonDir, "objects"), commit);
  if (object?.type === "commit") return parseCommit(object.body);
  try {
    return parseCommit(gitAt(root).bytes(["cat-file", "commit", commit], QUIET));
  } catch {
    return undefined;
  }
}

/**
 * Whether the commit being made replaces HEAD, an amend (the claim to
 * read): git names it in no hook's argument, so a commit whose author's
 * time, as git exports it to the hook, is HEAD's is told apart by the
 * command line of the git that runs the hook. A message reused with
 * `-c` or `-C` comes with its own source.
 */
function amending(
  head: CommitHeaders | undefined,
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  const exported = environment["GIT_AUTHOR_DATE"];
  const time = authorTime(head?.author);
  if (exported === undefined || time === undefined || exported.replace(/^@/, "") !== time)
    return false;
  let pid = process.ppid;
  // Two levels at most, each `ps` bounded, so an amend's reading never waits seconds (ruling 25).
  for (let step = 0; step < 2; step++) {
    const line = processLine(pid, PS_MS);
    if (line === undefined) return false;
    if (/(^|[\s/])git(\s|$)/.test(line.command) && /\scommit(\s|$)/.test(line.command))
      return /\s--amend(\s|=|$)/.test(line.command);
    pid = line.parent;
  }
  return false;
}

/**
 * The patch's id of a tree against a parent, as `git patch-id --stable`
 * gives it, read by two git processes, each bounded in time and the diff in
 * size (ruling 25); null where git cannot say within the bound, and the line
 * then holds no patch, so only the repairer's pairs, never a match by patch,
 * can rebind its commit after a rewrite.
 */
function treePatch(root: string, parent: string | undefined, tree: string): string | null {
  try {
    const diff = gitAt(root).bytes(
      [
        "diff-tree",
        "-p",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        parent ?? EMPTY_TREE,
        tree,
      ],
      { ...QUIET, maxBuffer: PATCH_BYTES, timeout: PATCH_MS },
    );
    if (diff.length === 0) return null;
    const id = gitAt(root)
      .text(["patch-id", "--stable"], { ...QUIET, input: diff, timeout: PATCH_MS })
      .trim()
      .split(" ")[0];
    return id !== undefined && /^[0-9a-f]{40,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Each commit's patch id against its first parent, read by two git
 * processes for all of them, under the binder's bounds (rulings 25 and 33):
 * the diff read within the binder's time for each commit, a commit whose
 * diff passes the binder's size left out, and every commit left out where
 * git cannot say within the time; a commit git cannot read is left out.
 */
export function commitPatches(
  root: string,
  commits: readonly string[],
): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  if (commits.length === 0) return found;
  try {
    const diff = gitAt(root).text(
      [
        "diff-tree",
        "--stdin",
        "-p",
        "--root",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--first-parent",
        "-m",
      ],
      {
        ...QUIET,
        input: `${commits.join("\n")}\n`,
        maxBuffer: PATCH_BYTES * commits.length,
        timeout: PATCH_MS * commits.length,
      },
    );
    // The diff-tree output names each commit on a line of its own before its diff, which no diff line can be.
    const sections = diff.split(/^(?=[0-9a-f]{40,64}$)/m);
    const kept = sections.filter((section) => Buffer.byteLength(section) <= PATCH_BYTES).join("");
    if (kept === "") return found;
    const out = gitAt(root).text(["patch-id", "--stable"], {
      ...QUIET,
      input: kept,
      timeout: PATCH_MS * commits.length,
    });
    for (const line of out.split("\n")) {
      const [patch, commit] = line.trim().split(" ");
      if (patch !== undefined && commit !== undefined && !found.has(commit))
        found.set(commit, patch);
    }
  } catch {
    // No patch is known within the bounds; the line says so.
  }
  return found;
}

/** The code's tree of each commit, null where it cannot be read (N-77, section 18, statement 1). */
function codeTrees(root: string, commits: readonly string[]): ReadonlyMap<string, string | null> {
  const read = commitTreeIds(root, commits);
  return new Map(
    commits.map((commit) => {
      const tree = read.get(commit);
      return [commit, tree?.kind === "tree" ? tree.id : null] as const;
    }),
  );
}

/** Now, as a binding line's time. */
function now(): string {
  return new Date().toISOString();
}

/** The facts of the commit being made: git's tree, its parents, HEAD, and its patch. */
interface MadeFacts {
  readonly tree: string;
  readonly parents: readonly string[];
  readonly head: string | undefined;
  readonly headers: CommitHeaders | undefined;
}

/**
 * The tree and the parents the commit being made will have (the claim to
 * read): the tree written from the index git names to the hook, which is a
 * temporary one under `git commit -a` and a commit of named paths; HEAD and
 * the commits a merge under way names; and an amend's, HEAD's own parents.
 */
function madeFacts(
  root: string,
  environment: Readonly<Record<string, string | undefined>>,
): MadeFacts | undefined {
  const written = readGit(root, ["write-tree"]);
  if (written._tag === "err") return undefined;
  const tree = written.value.trim();
  if (!/^[0-9a-f]{40,64}$/.test(tree)) return undefined;
  const head = codeRefOf(root, "HEAD");
  const headers = head === undefined ? undefined : codeCommitHeaders(root, head);
  if (head !== undefined && headers !== undefined && amending(headers, environment))
    return { tree, parents: headers.parents, head, headers };
  return {
    tree,
    parents: head === undefined ? [] : [head, ...mergeHeads(root)],
    head,
    headers,
  };
}

/** The record commit of a pending binding whose note had none yet: the twin commit whose message names its line, read loose from the tip back. */
function recoveredRecord(here: RecordsHere, pending: Pending): string | undefined {
  let commit = refValueOf(here.store, `refs/heads/${pending.twin}`);
  for (let step = 0; step < 20 && commit !== undefined; step++) {
    const object = readLoose(storeFolderPath(here.store, "repository", "objects"), commit);
    const headers = object?.type === "commit" ? parseCommit(object.body) : undefined;
    if (headers === undefined) return undefined;
    if (headers.message.includes(pending.id)) return commit;
    commit = headers.parents[0];
  }
  return undefined;
}

/** Whether a pending binding's code commit was made: the hooks saw it, or HEAD is one with its tree and parents. */
function pendingMade(pending: Pending, facts: MadeFacts): boolean {
  if (pending.made !== null) return true;
  return (
    facts.head !== undefined &&
    facts.head !== pending.head &&
    facts.headers?.tree === pending.tree &&
    sameParents(facts.headers.parents, pending.parents)
  );
}

/** Seams a test stops the binder at: the writer's points, and the point between the pending note and the record commit. */
export interface BinderSeams {
  readonly options?: CommitOptions;
  /** Called once the pending note is written and before the record commit. */
  readonly noted?: () => void;
}

/** What the binder made for a commit: the record commit its message names. */
export interface Binding {
  readonly record: string;
  readonly change: string;
}

/**
 * Bind the commit being made (rulings 2, 10, 11 and 12), in
 * prepare-commit-msg: the checkout's last pending binding finished where
 * this commit has its tree and parents, as after a commit stopped between
 * its two commits, or voided where it was never made; otherwise a prepared
 * line written on this checkout's twin by the writer's leanest path, under
 * the store's lock with a short wait. Never throws and never stops a commit:
 * where the lock is busy or anything fails, nothing is written and the
 * commit is bound late.
 * @param root the code checkout's root
 * @param change the change the commit is made under
 * @param branch the branch HEAD names, undefined where it is detached
 * @param environment the hook's environment
 * @param seams a test's seams
 * @returns the record commit to name in the message, or undefined where the commit goes unbound
 */
export function bindCommit(
  root: string,
  change: BranchChange,
  branch: string | undefined,
  environment: Readonly<Record<string, string | undefined>>,
  seams: BinderSeams = {},
): Binding | undefined {
  try {
    const here = recordsHere(root);
    if (here === undefined) return undefined;
    // A rebase's replays are the repairer's, so a rewritten guess stays a guess and a bound commit keeps its tie (ruling 24).
    if (rebasedBranch(root) !== undefined) return undefined;
    const twin = bindingTwin(root, here);
    if (twin === undefined) return undefined;
    const facts = madeFacts(root, environment);
    if (facts === undefined) return undefined;
    let pending = readPending(here);
    if (pending !== undefined && pending.record === null) {
      const record = recoveredRecord(here, pending);
      pending = record === undefined ? undefined : { ...pending, record };
    }
    const events: BindingEvent[] = [];
    // A pending binding of another twin is voided by no commit here; its line stays open on its own twin (the review's F4).
    if (
      pending?.record !== null &&
      pending !== undefined &&
      pending.twin === twin &&
      !pendingMade(pending, facts)
    ) {
      // The last prepared commit was never made: the same tree and parents finish it, any other voids it.
      if (
        pending.change === change.id &&
        pending.tree === facts.tree &&
        sameParents(pending.parents, facts.parents)
      ) {
        const record = pending.record;
        // The note is written under the lock, and an index that lost the record after a kill reads the twin again (ruling 29).
        withWriterLock(
          here.store,
          (held) => {
            writePending(here, { ...pending, head: facts.head ?? null });
            if (!recordIndexed(here.store, record)) refreshedTable(here.store, held);
          },
          BINDER_LOCK_MS,
        );
        return { record, change: change.id };
      }
      events.push({
        kind: "void",
        change: pending.change,
        at: now(),
        by: "binder",
        branch: branch ?? null,
        tree: pending.tree,
        code: null,
        parents: [...pending.parents],
        patch: null,
        commit: null,
        of: pending.id,
        from: null,
      });
    }
    events.push({
      kind: "prepared",
      change: change.id,
      at: now(),
      by: "binder",
      branch: branch ?? null,
      tree: facts.tree,
      // The code's tree is read where the commit is known, at the command that names it (ruling 10).
      code: null,
      parents: [...facts.parents],
      patch: treePatch(root, facts.parents[0], facts.tree),
      commit: null,
      of: null,
      from: null,
    });
    return writeBinding(here, twin, events, facts, seams);
  } catch {
    return undefined;
  }
}

/** The binder's write under the lock: the pending note first, the record commit, then the note again with its record. */
function writeBinding(
  here: RecordsHere,
  twin: string,
  events: readonly BindingEvent[],
  facts: MadeFacts,
  seams: BinderSeams,
): Binding | undefined {
  const prepared = events.at(-1);
  if (prepared === undefined) return undefined;
  const done = withWriterLock(
    here.store,
    (held): Result<{ appended: BindingsAppended; parent: string }, StoreWriteFailed> => {
      const parent = refValueOf(here.store, `refs/heads/${twin}`) ?? "";
      const write: BindingWrite = {
        here,
        // The note names the prepared line before the twin's ref moves, so a stop between the two is repaired.
        onLines: (lines) => {
          const line = lines.at(-1);
          if (line === undefined) return;
          writePending(here, {
            v: 1,
            id: line.id,
            change: line.change,
            twin,
            record: null,
            tree: facts.tree,
            parents: [...facts.parents],
            head: facts.head ?? null,
            made: null,
            branch: line.branch,
          });
          seams.noted?.();
        },
      };
      const appended = appendBindings(
        held,
        twin,
        events,
        seams.options === undefined ? write : { ...write, options: seams.options },
      );
      if (appended._tag === "err") return appended;
      // The pending note and the index follow under the lock (ruling 29).
      const line = appended.value.lines.at(-1);
      if (line !== undefined)
        writePending(here, {
          v: 1,
          id: line.id,
          change: line.change,
          twin,
          record: appended.value.record,
          tree: facts.tree,
          parents: [...facts.parents],
          head: facts.head ?? null,
          made: null,
          branch: line.branch,
        });
      noteAppended(held, parent, appended.value);
      return ok({ appended: appended.value, parent });
    },
    BINDER_LOCK_MS,
  );
  if (done._tag === "err" || done.value._tag === "err") return undefined;
  const { appended } = done.value.value;
  const line = appended.lines.at(-1);
  if (line === undefined) return undefined;
  return { record: appended.record, change: line.change };
}

/**
 * The record commit of the binding prepared for the commit being made, for
 * commit-msg (ruling 2): a message written in the editor had no text when
 * prepare-commit-msg bound it, so its trailers are written here, where the
 * checkout's pending binding was prepared on this HEAD for the tree the
 * index now holds and no commit was made from it yet.
 * @param root the code checkout's root
 * @param change the change the commit is made under
 * @returns the record commit, or undefined
 */
export function preparedRecord(root: string, change: BranchChange): string | undefined {
  try {
    const here = recordsHere(root);
    const pending = here === undefined ? undefined : readPending(here);
    if (pending?.record === null || pending === undefined || pending.made !== null)
      return undefined;
    if (pending.change !== change.id || (codeRefOf(root, "HEAD") ?? null) !== pending.head)
      return undefined;
    const written = readGit(root, ["write-tree"]);
    return written._tag === "ok" && written.value.trim() === pending.tree
      ? pending.record
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Note the checkout's pending binding as made (rulings 3, 12 and 29), in the
 * reference-transaction hook: the new commit of the branch it was prepared
 * on, read loose with no git process, that has its tree and parents. The
 * note and the index are written under the store's lock with a short wait;
 * where it is busy nothing is noted, and the next command binds the commit
 * by its trailer or by git's log of the branch.
 * @param root the code checkout's root
 * @param updates the updates git is about to make
 */
export function noteCommitsMade(
  root: string,
  updates: readonly { readonly old: string; readonly next: string; readonly ref: string }[],
): void {
  try {
    const here = recordsHere(root);
    if (here === undefined) return;
    const dirs = gitDirsOf(root);
    if (dirs === undefined) return;
    const pending = readPending(here);
    if (pending === undefined || pending.made !== null) return;
    const made = updates.find((update) => {
      // A commit is the pending binding's only on the branch it was prepared on (the review's F3).
      if (!update.ref.startsWith("refs/heads/")) return false;
      if (pending.branch !== null && update.ref !== `refs/heads/${pending.branch}`) return false;
      const object = readLoose(join(dirs.commonDir, "objects"), update.next);
      const headers = object?.type === "commit" ? parseCommit(object.body) : undefined;
      return headers?.tree === pending.tree && sameParents(headers.parents, pending.parents);
    });
    if (made === undefined) return;
    withWriterLock(
      here.store,
      (held) => {
        writePending(here, { ...pending, made: made.next });
        noteMade(held, pending.change, pending.id, made.next);
      },
      BINDER_LOCK_MS,
    );
  } catch {
    // A note not written leaves the commit to the next command.
  }
}

/** The binding lines appended by a command or the repairer, under the writer's lock, and the index moved on. */
function appendUnder(
  here: RecordsHere,
  twin: string,
  events: readonly BindingEvent[],
  wait?: number,
): Result<BindingsAppended, StoreWriteFailed | WriterBusy> {
  const done = withWriterLock(
    here.store,
    (held) => {
      const parent = refValueOf(here.store, `refs/heads/${twin}`) ?? "";
      const appended = appendBindings(held, twin, events, { here });
      if (appended._tag === "ok") noteAppended(held, parent, appended.value);
      return appended;
    },
    wait,
  );
  return done._tag === "err" ? done : done.value;
}

/** A line's fields for a code commit a command or the repairer ties, its trees and patch read. */
function tieEvent(
  kind: "bound" | "late" | "guess" | "rebound",
  by: "command" | "hand" | "repairer",
  change: string,
  commit: CodeCommit,
  facts: {
    readonly code: ReadonlyMap<string, string | null>;
    readonly patches: ReadonlyMap<string, string>;
  },
  tie: { readonly of: string | null; readonly from: string | null },
  branch: string | null,
): BindingEvent {
  return {
    kind,
    change,
    at: now(),
    by,
    branch,
    tree: commit.tree,
    code: facts.code.get(commit.hash) ?? null,
    parents: [...commit.parents],
    patch: facts.patches.get(commit.hash) ?? null,
    commit: commit.hash,
    of: tie.of,
    from: tie.from,
  };
}

/**
 * Repair the bindings after a rewrite (rulings 17, 20, 24 and 29), in the
 * post-rewrite hook, under the store's lock with a short wait: each new
 * commit an amend, a rebase or a squash made gets one rebound line, tied to
 * the change of the first of its old commits that a binding ties, where
 * that change is the rewritten branch's; a rewritten guess stays a guess.
 * An old commit nothing ties leaves its new one to late binding, which
 * matches it by its record or its patch. Never throws.
 * @param root the code checkout's root
 * @param pairs the old and new commits git hands the hook
 */
export function repairRewrite(
  root: string,
  pairs: readonly { readonly old: string; readonly next: string }[],
): void {
  try {
    const here = recordsHere(root);
    if (here === undefined || pairs.length === 0) return;
    const twin = bindingTwin(root, here);
    if (twin === undefined) return;
    const news = [...new Set(pairs.map((pair) => pair.next))];
    const olds = [...new Set(pairs.map((pair) => pair.old))];
    const branch = rebasedBranch(root) ?? currentBranch(root) ?? branchAtOld(root, olds);
    const scope = branchScope(root, branch);
    // The old commits' changes read from the index alone, with no git process (ruling 34).
    const table = storeScopedTable(here.store, { commits: olds, changes: scope });
    // A rewrite keeps each commit its change's on that change's own branch, done or open (ruling 30).
    const rebind = new Set([...scope, ...changesOwning(table, branch)]);
    const known = new Map(
      codeCommits(root, ["--no-walk=unsorted", "--ignore-missing", ...olds, ...news]).map(
        (commit) => [commit.hash, commit],
      ),
    );
    const held = recordHeld(root);
    const ties = news.flatMap((next) => {
      for (const { old } of pairs.filter((pair) => pair.next === next)) {
        const oldCommit = known.get(old);
        const commit = known.get(next);
        if (oldCommit === undefined || commit === undefined) continue;
        // The old commit's change as its own lines and its record say, whichever change that is.
        const state = commitState(table, oldCommit, held, { open: scope });
        if (state.state === "raw" || state.state === "loose") continue;
        // A copy of another branch's change is a guess of that change (ruling 31); a rewritten guess stays one (ruling 24).
        const own = rebind.has(state.change) && state.state !== "guess";
        return [
          {
            kind: own ? ("rebound" as const) : ("guess" as const),
            change: state.change,
            commit,
            old,
            of: state.line.id,
          },
        ];
      }
      return [];
    });
    if (ties.length === 0) return;
    // Trees and patches are read before the lock, each patch under the binder's bounds (ruling 33).
    const commits = ties.map((tie) => tie.commit.hash);
    const facts = { code: codeTrees(root, commits), patches: commitPatches(root, commits) };
    withWriterLock(
      here.store,
      (lock) => {
        // A commit another writer's line names, written while the lock was free, is left as it stands (ruling 29).
        const indexed = storeScopedTable(here.store, { commits });
        const tied = commitLines({ lines: indexed.lines, records: indexed.records });
        const owed = ties.filter((tie) => !tied.has(tie.commit.hash));
        if (owed.length === 0) return;
        const parent = refValueOf(here.store, `refs/heads/${twin}`) ?? "";
        const appended = appendBindings(
          lock,
          twin,
          owed.map((tie) =>
            tieEvent(
              tie.kind,
              "repairer",
              tie.change,
              tie.commit,
              facts,
              { of: tie.of, from: tie.old },
              branch ?? null,
            ),
          ),
          { here },
        );
        if (appended._tag === "ok") noteAppended(lock, parent, appended.value);
      },
      BINDER_LOCK_MS,
    );
  } catch {
    // A repair not written is late binding's, by the commit's record or its patch.
  }
}

/**
 * The branch a rewrite rewrites where HEAD is detached and git left no note
 * of it, as a rebase with `--apply` does at post-rewrite: the local branch
 * whose ref still names one of the old commits, the newest first, since git
 * moves the branch only after the hook.
 */
function branchAtOld(root: string, olds: readonly string[]): string | undefined {
  for (const old of olds.toReversed())
    try {
      const [named] = gitAt(root)
        .text(
          ["for-each-ref", "--format=%(refname:short)", "--points-at", old, "refs/heads"],
          QUIET,
        )
        .split("\n")
        .filter((line) => line !== "");
      if (named !== undefined) return named;
    } catch {
      // The old commit read no branch; the next is tried.
    }
  return undefined;
}

/**
 * A reflog's message for a commit this checkout made (ruling 23): a commit,
 * an amend, a cherry-pick or a merge, a pull's own merge among them; never a
 * fast-forward in either spelling git writes, nor any entry of a rebase,
 * which copies whatever the branch held.
 */
const MADE_HERE = /^(?:commit|cherry-pick|merge|pull)\b/;
const NOT_MADE = /fast-forward|^(?:rebase|pull --rebase)\b/i;

/**
 * The code commits this checkout made, as git's own logs of the branch and
 * of HEAD say, read with no git process (ruling 23): each new commit whose
 * entry names a commit, an amend, a cherry-pick or a merge made here; a
 * commit that arrived by a pull's fast-forward, a reset, a moved branch or a
 * rebase's copy is none. A repository whose logs are off names none.
 * @param root the code checkout's root
 * @param branch the branch, undefined where HEAD is detached
 * @returns the commits
 */
function madeHere(root: string, branch: string | undefined): ReadonlySet<string> {
  const dirs = gitDirsOf(root);
  const made = new Set<string>();
  if (dirs === undefined) return made;
  const logs = [
    join(dirs.gitDir, "logs", "HEAD"),
    ...(branch === undefined ? [] : [join(dirs.commonDir, "logs", "refs", "heads", branch)]),
  ];
  for (const log of logs) {
    let text: string;
    try {
      text = readFileSync(log, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      const tab = line.indexOf("\t");
      if (tab === -1) continue;
      const next = line.split(" ")[1] ?? "";
      const message = line.slice(tab + 1);
      if (/^[0-9a-f]{40,64}$/.test(next) && MADE_HERE.test(message) && !NOT_MADE.test(message))
        made.add(next);
    }
  }
  return made;
}

/** When a change's record was first saved on a twin, in seconds, read by one git process; undefined where it cannot be read. */
function openedAt(store: string, twin: string, change: string): number | undefined {
  try {
    const out = artifactsAt(store)
      .text(
        ["log", "--diff-filter=A", "--format=%ct", `refs/heads/${twin}`, "--", recordPath(change)],
        QUIET,
      )
      .trim()
      .split("\n")
      .at(-1);
    const seconds = Number.parseInt(out ?? "", 10);
    return Number.isInteger(seconds) ? seconds : undefined;
  } catch {
    return undefined;
  }
}

/** The commits of the branch HEAD names, newest first, with their committer times: the branch's own where it is no default branch. */
function branchCandidates(
  root: string,
  branch: string | undefined,
): readonly (CodeCommit & { readonly time: number })[] {
  return candidatesNot(root, branch, []);
}

/** The branch's commits as {@link branchCandidates} reads them, those the commits given reach left out. */
function candidatesNot(
  root: string,
  branch: string | undefined,
  also: readonly string[],
): readonly (CodeCommit & { readonly time: number })[] {
  const named = defaultBranch(root);
  const own = branch !== undefined && !isDefaultBranch(branch, named);
  const bases = own
    ? (named === undefined ? ["main", "master"] : [named]).flatMap((each) => [
        `refs/remotes/origin/${each}`,
        `refs/heads/${each}`,
      ])
    : [];
  const times = new Map<string, number>();
  const timed = readGit(root, [
    "log",
    "--ignore-missing",
    "--first-parent",
    `-n${String(SCAN_DEPTH)}`,
    "--format=%H %ct",
    "HEAD",
    ...(bases.length === 0 && also.length === 0 ? [] : ["--not", ...bases, ...also]),
    "--",
  ]);
  if (timed._tag === "ok")
    for (const line of timed.value.split("\n")) {
      const [hash, seconds] = line.trim().split(" ");
      if (hash !== undefined && seconds !== undefined) times.set(hash, Number(seconds));
    }
  if (times.size === 0) return [];
  return codeCommits(root, ["--no-walk=unsorted", ...times.keys()]).map((commit) => ({
    ...commit,
    time: times.get(commit.hash) ?? 0,
  }));
}

/**
 * Bind late what the hooks left (rulings 3, 12, 16, 20, 22, 23, 24 and 29),
 * at a command and never at a hook's event, reading the lines and writing
 * its own under the store's lock: each commit of the branch HEAD names that
 * no line ties, matched only among the lines of the changes whose branch it
 * is, is bound where its record commit's prepared line or an open prepared
 * line holds its tree and parents; rebound where its record's line names
 * another tree, as after an amend whose repair did not run, or where its
 * patch is a commit's of the change that the branch no longer holds; bound
 * late where git's log of the branch says this checkout made it; and tied
 * by branch and time as a guess where nothing says so. A commit whose
 * trailer names a record commit the store does not hold is loose and waits
 * for it. Starts no git process where HEAD did not move since and the index
 * stands; never throws.
 * @param root the code checkout's root
 */
export function bindLate(root: string): void {
  try {
    const here = recordsHere(root);
    if (here === undefined) return;
    const head = codeRefOf(root, "HEAD");
    if (head === undefined) return;
    let scanned: string | undefined;
    try {
      scanned = readFileSync(notePath(here.store, here.name, "scanned"), "utf8").trim();
    } catch {
      scanned = undefined;
    }
    // The index is derived, and one deleted is read again from the twins (the review's F5).
    if (scanned === head && indexStands(here.store)) return;
    const twin = bindingTwin(root, here);
    if (twin === undefined) return;
    const branch = currentBranch(root);
    withWriterLock(here.store, (held) => {
      const table = refreshedTable(here.store, held);
      const candidates = branchCandidates(root, branch);
      const events = lateEvents(root, here, twin, table, candidates, branch);
      if (events.length > 0) {
        const parent = refValueOf(here.store, `refs/heads/${twin}`) ?? "";
        const appended = appendBindings(held, twin, events, { here });
        if (appended._tag === "err") return;
        noteAppended(held, parent, appended.value);
      }
      mkdirSync(storeFolderPath(here.store, "binder"), { recursive: true });
      void replaceFile(notePath(here.store, here.name, "scanned"), `${head}\n`);
    });
  } catch {
    // Late binding that could not run runs at the next command.
  }
}

/** What late binding chose for one commit: the line's kind, its change and what it finishes or rebinds. */
interface Chosen {
  readonly kind: "bound" | "late" | "guess" | "rebound";
  readonly change: string;
  readonly commit: CodeCommit;
  readonly of: string | null;
  readonly from: string | null;
}

/** The lines late binding appends for the branch's commits, oldest first. */
function lateEvents(
  root: string,
  here: RecordsHere,
  twin: string,
  table: BindingTable,
  candidates: readonly (CodeCommit & { readonly time: number })[],
  branch: string | undefined,
): readonly BindingEvent[] {
  const scope = branchScope(root, branch);
  // A rewritten commit is rebound to its change on that change's own branch, done or open (ruling 30).
  const rebind = new Set([...scope, ...changesOwning(table, branch)]);
  if (rebind.size === 0) return [];
  const held = recordHeld(root);
  // A commit the hooks saw made is tied in this checkout's index alone, so its bound line is still owed.
  const tied = commitLines({ lines: table.lines, records: table.records });
  const open = branch === undefined ? undefined : changeOfBranch(branch, branchFacts(root));
  const onBranch = new Set(candidates.map((commit) => commit.hash));
  const untied = [...candidates].reverse().filter((commit) => !tied.has(commit.hash));
  if (untied.length === 0) return [];
  const states = untied.map((commit) => ({
    commit,
    state: commitState(table, commit, held, { open: scope, carried: rebind }),
  }));
  const byPatch = patchMatches(table, rebind, onBranch, states);
  // The tied commits of every other change, which a copy's patch makes it a guess of (ruling 31).
  const others = new Set([...table.lines.keys()].filter((change) => !rebind.has(change)));
  const otherPatch = patchMatches(table, others, onBranch, states);
  const raw = states.filter(({ state }) => state.state === "raw").map(({ commit }) => commit.hash);
  const rawPatches =
    byPatch.size === 0 && otherPatch.size === 0
      ? new Map<string, string>()
      : commitPatches(root, raw);
  const made = madeHere(root, branch);
  // A guess is a commit made after the change opened: after the HEAD it opened at, else after its record's first save.
  const since = open === undefined ? undefined : readOpened(here)[open.id];
  const after =
    since === undefined
      ? undefined
      : new Set(candidatesNot(root, branch, [since]).map((commit) => commit.hash));
  const opened =
    open === undefined || after !== undefined ? undefined : openedAt(here.store, twin, open.id);
  const chosen: Chosen[] = [];
  for (const { commit, state } of states) {
    if (state.state === "bound") {
      chosen.push({ kind: "bound", change: state.change, commit, of: state.line.id, from: null });
      continue;
    }
    if (state.state !== "raw") continue;
    // A carried record whose line is a change's of this branch, with another tree, is that change's commit rewritten (rulings 22 and 30).
    const carried = commit.record === undefined ? undefined : recordLine(table, commit.record);
    if (carried !== undefined && rebind.has(carried.change)) {
      chosen.push({ kind: "rebound", change: carried.change, commit, of: carried.id, from: null });
      continue;
    }
    const patch = rawPatches.get(commit.hash);
    const earlier = patch === undefined ? undefined : byPatch.get(patch);
    if (earlier !== undefined) {
      // A rewritten guess stays a guess (ruling 24).
      chosen.push({
        kind: earlier.guess ? "guess" : "rebound",
        change: earlier.change,
        commit,
        of: earlier.id,
        from: earlier.commit,
      });
      continue;
    }
    const sinceOpened =
      open !== undefined &&
      (after !== undefined ? after.has(commit.hash) : opened !== undefined && commit.time > opened);
    // Bound late only where this checkout made the commit, before any match to another change (ruling 31).
    if (open !== undefined && sinceOpened && made.has(commit.hash)) {
      chosen.push({ kind: "late", change: open.id, commit, of: null, from: null });
      continue;
    }
    // A copy of another change's commit, by the record it carries or its patch, is a guess of that change (ruling 31).
    if (carried !== undefined) {
      chosen.push({ kind: "guess", change: carried.change, commit, of: carried.id, from: null });
      continue;
    }
    const copied = patch === undefined ? undefined : otherPatch.get(patch);
    if (copied !== undefined) {
      chosen.push({
        kind: "guess",
        change: copied.change,
        commit,
        of: copied.id,
        from: copied.commit,
      });
      continue;
    }
    // One that arrived by a pull, a reset or a rebase's copy that nothing names is a guess of the open change (ruling 23).
    if (open !== undefined && sinceOpened)
      chosen.push({ kind: "guess", change: open.id, commit, of: null, from: null });
  }
  if (chosen.length === 0) return [];
  const hashes = chosen.map((each) => each.commit.hash);
  const known = {
    code: codeTrees(root, hashes),
    patches: new Map([
      ...rawPatches,
      ...commitPatches(
        root,
        hashes.filter((hash) => !rawPatches.has(hash)),
      ),
    ]),
  };
  const name = branch ?? null;
  return chosen.map((each) =>
    tieEvent(
      each.kind,
      "command",
      each.change,
      each.commit,
      known,
      { of: each.of, from: each.from },
      name,
    ),
  );
}

/** A line a rewritten commit's patch may match: its change, its id, the commit it named and whether it was a guess. */
interface PatchMatch {
  readonly change: string;
  readonly id: string;
  readonly commit: string | null;
  readonly guess: boolean;
}

/** Whether a line is a merge's, whose patch against its first parent is the work it merged in, never its own (ruling 31). */
function merged(line: BindingLine): boolean {
  return line.parents !== null && line.parents.length > 1;
}

/**
 * The lines of the branch's changes a commit's patch is matched against
 * (rulings 20, 24 and 30): each tied commit the branch no longer holds, and
 * each prepared line no commit of the branch is bound to, of those changes
 * alone; a guess's line keeps its label.
 */
function patchMatches(
  table: BindingTable,
  scope: ReadonlySet<string>,
  onBranch: ReadonlySet<string>,
  states: readonly { readonly state: ReturnType<typeof commitState> }[],
): ReadonlyMap<string, PatchMatch> {
  const byPatch = new Map<string, PatchMatch>();
  for (const [commit, line] of commitLines({ lines: table.lines, records: table.records }))
    if (line.patch !== null && scope.has(line.change) && !merged(line) && !onBranch.has(commit))
      byPatch.set(line.patch, {
        change: line.change,
        id: line.id,
        commit,
        guess: line.kind === "guess",
      });
  // A prepared line holds its commit's patch, so a commit tied by its trailer alone, rewritten before any
  // command named it, is matched as well, where no commit of the branch is bound to it (the review's F1).
  const boundHere = new Set(
    states.flatMap(({ state }) => (state.state === "bound" ? [state.line.id] : [])),
  );
  for (const [commit, line] of commitLines(table)) if (onBranch.has(commit)) boundHere.add(line.id);
  for (const line of [...table.lines.values()].flat())
    if (
      line.kind === "prepared" &&
      line.patch !== null &&
      scope.has(line.change) &&
      !merged(line) &&
      !boundHere.has(line.id) &&
      !byPatch.has(line.patch)
    )
      byPatch.set(line.patch, {
        change: line.change,
        id: line.id,
        commit: table.made?.get(line.id) ?? null,
        guess: false,
      });
  return byPatch;
}

/** Why `greenline bind` could not bind a commit. */
class BindRefused extends Error {
  readonly _tag = "BindRefused" as const;
}

/** One commit a person binds by hand, as they name it, to the change named or, where none is, the branch's open change. */
export interface HandTie {
  readonly commit: string;
  readonly change?: string | undefined;
}

/**
 * Bind commits by hand (ruling 5): `greenline bind <commit>...`, each to the
 * change named or the one open on the branch HEAD names, a late line
 * written by the person's word, which ties the commit over a guess; every
 * line in one record commit.
 * @param root the code checkout's root
 * @param ties the commits as the person names them, each with its change
 * @returns each line's change and commit, or why it was refused, nothing written
 */
export function bindByHand(
  root: string,
  ties: readonly HandTie[],
): Result<
  readonly { readonly change: string; readonly commit: string }[],
  BindRefused | StoreWriteFailed | WriterBusy
> {
  const here = recordsHere(root);
  if (here === undefined)
    return err(
      new BindRefused("the workspace has no records folder; run greenline init or greenline sync"),
    );
  const branch = currentBranch(root);
  let open: string | undefined | null = null;
  const resolved: { readonly hash: string; readonly change: string }[] = [];
  for (const tie of ties) {
    const read = readGit(root, ["rev-parse", "--verify", "--quiet", `${tie.commit}^{commit}`]);
    const hash = read._tag === "ok" ? read.value.trim() : "";
    if (!/^[0-9a-f]{40,64}$/.test(hash))
      return err(new BindRefused(`git knows no commit '${tie.commit}'`));
    if (tie.change === undefined && open === null)
      open = branch === undefined ? undefined : changeOfBranch(branch, branchFacts(root))?.id;
    const id = tie.change ?? open ?? undefined;
    if (id === undefined)
      return err(
        new BindRefused(
          "no change is open on the branch HEAD names; name the change: greenline bind <commit> --change <id>",
        ),
      );
    if (!isChangeId(id)) return err(new BindRefused(`'${id}' is no change's id`));
    resolved.push({ hash, change: id });
  }
  const hashes = [...new Set(resolved.map((each) => each.hash))];
  const commits = new Map(
    codeCommits(root, ["--no-walk=unsorted", ...hashes]).map((commit) => [commit.hash, commit]),
  );
  const missing = hashes.find((hash) => !commits.has(hash));
  if (missing !== undefined) return err(new BindRefused(`git cannot read the commit ${missing}`));
  const facts = { code: codeTrees(root, hashes), patches: commitPatches(root, hashes) };
  const twin = bindingTwin(root, here);
  if (twin === undefined)
    return err(
      new BindRefused("this checkout's twin does not stand yet; run greenline status first"),
    );
  const events = resolved.flatMap((each) => {
    const commit = commits.get(each.hash);
    return commit === undefined
      ? []
      : [
          tieEvent(
            "late",
            "hand",
            each.change,
            commit,
            facts,
            { of: null, from: null },
            branch ?? null,
          ),
        ];
  });
  const appended = appendUnder(here, twin, events);
  return appended._tag === "err"
    ? appended
    : ok(resolved.map((each) => ({ change: each.change, commit: each.hash })));
}

/** What `greenline bindings --check` found: how many bindings it read, and the faults. */
export interface BindingsChecked {
  readonly bindings: number;
  readonly faults: readonly BindingFault[];
}

/**
 * Prove every binding (rulings 15 and 28), writing nothing first: for each
 * code commit a line ties, git's tree of the commit against the tree the
 * binding named; for every commit on every local branch whose trailer names
 * a record commit, that record's line against the commit's tree, where no
 * later line repaired it; and every line's chain, the line before it named
 * where the twins hold it. A commit git no longer holds proves nothing.
 * @param root the code checkout's root
 * @returns the count and the faults
 */
export function checkBindings(root: string): BindingsChecked {
  // The lines read from the twins themselves, the index laid again from them (ruling 35).
  const table = rebuiltBindingTable(root);
  const tied = commitLines(table);
  const trailed = new Map(
    codeCommits(root, ["--branches", `--grep=^${RECORD_TRAILER_KEY}:`]).flatMap((commit) =>
      commit.record === undefined ? [] : [[commit.hash, commit.record] as const],
    ),
  );
  const asked = [...new Set([...tied.keys(), ...trailed.keys()])];
  const trees = new Map<string, string | undefined>(asked.map((commit) => [commit, undefined]));
  if (asked.length > 0)
    for (const commit of codeCommits(root, ["--no-walk=unsorted", "--ignore-missing", ...asked]))
      trees.set(commit.hash, commit.tree);
  return {
    bindings: tied.size,
    faults: [...bindingFaults(table, trees, trailed), ...chainFaults(table)],
  };
}

/** The words for one commit's state in the status. */
function stateWords(state: ReturnType<typeof commitState>, change: string): string {
  switch (state.state) {
    case "bound":
      return state.change === change ? "bound" : `bound to change ${state.change}`;
    case "late":
      return state.change === change ? "bound late" : `bound late to change ${state.change}`;
    case "guess":
      // A copy of another change's commit names what it was copied from (ruling 31).
      return state.line.of !== null
        ? `a guess, a copy of change ${state.change}'s work; greenline bind confirms it`
        : `a guess, tied to change ${state.change} by branch and time; greenline bind confirms it`;
    case "loose":
      return `loose: it names the record's commit ${state.record.slice(0, 12)}, which this store does not hold yet`;
    case "raw":
      return "raw: no binding ties it; greenline bind ties it";
  }
}

/**
 * The lines `greenline status --change` names each of a change's commits'
 * state with (ruling 15): the commits its own branch holds beyond the
 * default branch, or the branch HEAD names where the change is open there,
 * and each commit a binding ties to the change that a local branch holds,
 * newest first.
 * @param root the code checkout's root
 * @param change the change
 * @returns the lines, or undefined where the change has no commit
 */
export function commitStatesText(root: string, change: string): string | undefined {
  try {
    const reading = statesReading(root);
    const own = `greenline/${change}`;
    const owned =
      readGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${own}`])._tag === "ok";
    const states = statesOfChange(root, reading, change, owned);
    if (states.length === 0) return undefined;
    return [
      `commits: ${String(states.length)} of change ${change}, each with its binding`,
      ...states.map(
        (each) => `  ${each.commit.hash.slice(0, 7)} ${stateWords(each.state, change)}`,
      ),
    ].join("\n");
  } catch {
    return undefined;
  }
}

/** One of a change's commits with its state and the record commit it is tied to (J-256, ruling 12). */
export interface CommitBinding {
  readonly commit: CodeCommit;
  readonly state: CommitState;
  /** The record commit that appended the line tying it, or the one its trailer names; null for a raw commit. */
  readonly record: string | null;
}

/** What the readers of a change's commits read once: the table, the branch HEAD names and its open change, and the commits the local branches hold. */
interface StatesReading {
  readonly table: BindingTable;
  readonly branch: string | undefined;
  readonly open: BranchChange | undefined;
  readonly held: ReadonlySet<string>;
  readonly known: (record: string) => boolean;
}

/** The reading every change's commits are read against, each process once. */
function statesReading(root: string): StatesReading {
  const table = bindingTable(root, true);
  const branch = currentBranch(root);
  const open = branch === undefined ? undefined : changeOfBranch(branch, branchFacts(root));
  // A bound commit a rewrite replaced, which no local branch holds any more, is no commit of the change's now.
  const reached = readGit(root, ["rev-list", "--branches"]);
  const held = new Set(
    reached._tag === "ok" ? reached.value.split("\n").map((line) => line.trim()) : [],
  );
  return { table, branch, open, held, known: recordHeld(root) };
}

/**
 * A change's commits with their states, as `greenline status --change`
 * names them (ruling 15): the commits its own branch holds beyond the
 * default branch, or the branch HEAD names where the change is open there,
 * then each commit a binding ties to the change that a local branch holds.
 */
function statesOfChange(
  root: string,
  reading: StatesReading,
  change: string,
  owned: boolean,
  described?: ReadonlyMap<string, CodeCommit>,
): readonly CommitBinding[] {
  const { table, branch, open, held, known } = reading;
  const listed = owned
    ? ownCommits(root, `greenline/${change}`)
    : open?.id === change
      ? sinceOpened(root, branch, change)
      : [];
  const bound = changeCommitIds(table, change).filter(
    (hash) => held.has(hash) && !listed.some((commit) => commit.hash === hash),
  );
  // A reader of many changes reads every change's bound commits at once, and hands them in.
  const boundCommits =
    described === undefined
      ? bound.length === 0
        ? []
        : codeCommits(root, ["--no-walk", "--ignore-missing", ...bound])
      : bound.flatMap((hash) => {
          const commit = described.get(hash);
          return commit === undefined ? [] : [commit];
        });
  const commits = [...listed, ...boundCommits];
  // A match is taken among the change's own lines and its branch's (ruling 20).
  const scope = new Set([change, ...(open?.id === change ? open.trailers : [])]);
  return commits.map((commit) => {
    const state = commitState(table, commit, known, { open: scope, carried: scope });
    const record =
      state.state === "raw"
        ? null
        : state.state === "loose"
          ? state.record
          : (commit.record ?? recordOfLine(table, state.line.id) ?? null);
    return { commit, state, record };
  });
}

/**
 * The commits of the branch HEAD names that are a change's (J-276, ruling
 * 5): on a branch of its own, those beyond the default branch, as before;
 * on the default branch only those made since the change opened, as late
 * binding bounds a guess: after the HEAD this
 * checkout noted it opened at, else after its record's first save on the
 * twin, and none where neither is known.
 */
function sinceOpened(
  root: string,
  branch: string | undefined,
  change: string,
): readonly CodeCommit[] {
  if (branch !== undefined && !isDefaultBranch(branch, defaultBranch(root)))
    return branchCandidates(root, branch);
  const here = recordsHere(root);
  if (here === undefined) return [];
  const since = readOpened(here)[change];
  if (since !== undefined) return candidatesNot(root, branch, [since]);
  const twin = bindingTwin(root, here);
  const opened = twin === undefined ? undefined : openedAt(here.store, twin, change);
  if (opened === undefined) return [];
  return branchCandidates(root, branch).filter((commit) => commit.time > opened);
}

/** A change's commits with their states, and its landing (J-256, ruling 11). */
export interface ChangeBindings {
  readonly commits: readonly CommitBinding[];
  /** The newest landed line, where the change landed (J-253, ruling 11). */
  readonly landed: BindingLine | undefined;
}

/**
 * Each change's commits with their states and the record commit each is
 * tied to, and its landing (J-256, rulings 11 and 12), for a reader of many
 * changes, such as the viewer: the table, the branch and the local branches
 * read once, and each change's commits as {@link commitStatesText} names
 * them.
 * @param root the code checkout's root
 * @param changes the changes
 * @returns each change's commits, newest first, and its landing, by the change; none where the reading fails
 */
export function changeBindings(
  root: string,
  changes: readonly string[],
): ReadonlyMap<string, ChangeBindings> {
  const found = new Map<string, ChangeBindings>();
  if (changes.length === 0) return found;
  try {
    const reading = statesReading(root);
    const listed = readGit(root, [
      "for-each-ref",
      "--format=%(refname:short)",
      "refs/heads/greenline/",
    ]);
    const owned = new Set(
      listed._tag === "ok" ? listed.value.split("\n").map((line) => line.trim()) : [],
    );
    // Every change's bound commits a local branch holds, described by one git process.
    const bound = [
      ...new Set(
        changes.flatMap((change) =>
          changeCommitIds(reading.table, change).filter((hash) => reading.held.has(hash)),
        ),
      ),
    ];
    const described = new Map(
      (bound.length === 0
        ? []
        : codeCommits(root, ["--no-walk", "--ignore-missing", ...bound])
      ).map((commit) => [commit.hash, commit] as const),
    );
    for (const change of changes)
      found.set(change, {
        commits: statesOfChange(root, reading, change, owned.has(`greenline/${change}`), described),
        landed: landedLine(reading.table, change),
      });
  } catch {
    // A reading that fails leaves every change's commits unread.
  }
  return found;
}

/** A branch's own commits beyond the default branch, newest first. */
function ownCommits(root: string, branch: string): readonly CodeCommit[] {
  const named = defaultBranch(root);
  const bases = (named === undefined ? ["main", "master"] : [named]).flatMap((each) => [
    `refs/remotes/origin/${each}`,
    `refs/heads/${each}`,
  ]);
  return codeCommits(root, [
    "--ignore-missing",
    "--first-parent",
    `-n${String(SCAN_DEPTH)}`,
    `refs/heads/${branch}`,
    "--not",
    ...bases,
    "--",
  ]);
}
