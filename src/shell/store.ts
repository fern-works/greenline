import { execFile, execFileSync } from "node:child_process";
import type { ExecFileException, StdioOptions } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { z } from "zod";
import { err, ok, type Result } from "../commons/result.ts";
import { sha256Hex } from "../commons/hash.ts";
import { pairCommit, type Pair } from "../core/pair.ts";
import {
  CHANGE_ID,
  CHECKOUT_FILE,
  GUIDES,
  HOME,
  SKILL_ROOTS,
  HOME_FOLDER,
  lockPlace,
  RECORDS,
  STORE,
  STORE_FOLDER,
  storeName,
  STORE_SIGNATURE_CHARACTERS,
  twinOf,
  WRITER_MARK,
  type CodeHead,
  type Guide,
  type HomePlace,
  type RecordsPlace,
  type StoreFolderPlace,
  type StorePlace,
} from "../core/store.ts";
import { atomicWriteFile } from "./fs/io.ts";

/*
 * The store, its shell half (J-246, J-248; `docs/SPEC.md`, "The store"): the
 * root found, a place of the pure half (`src/core/store.ts`) joined to its
 * root, the greenline home and a codebase's store in it, and both git
 * handles: the code's, made for the repository it is given, and the
 * artifacts', made for a store's bare repository. Every git process the
 * product starts starts here, and the one function that commits in the
 * artifacts is here too; the gate's `store-paths` row refuses a git process
 * started anywhere else and a place built outside the two halves.
 */

/**
 * Repository-root detection by filesystem walk only: no `git` child
 * process, no network, works in worktrees and bare markers alike.
 * `start` must be an absolute directory path.
 * @param start the directory the walk starts in
 * @returns the nearest directory at or above it holding `.git`, or undefined
 */
export function findGitRoot(start: string): string | undefined {
  let current: string = start;
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent: string = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * A place under the practice's folder at a root, with any parts below it,
 * joined as the path module joins.
 * @param root the workspace's root
 * @param place the place the pure half names
 * @param parts the parts below the place
 * @returns the joined path
 */
export function storePath(root: string, place: StorePlace, ...parts: readonly string[]): string {
  return join(root, STORE[place], ...parts);
}

/** How one git process runs: what it reads and where its streams go, as the caller asked. */
export interface GitRun {
  readonly stdio?: StdioOptions;
  readonly env?: NodeJS.ProcessEnv;
  readonly input?: string | Buffer;
  readonly maxBuffer?: number;
  /** How long the process may run, in milliseconds, before it is killed and its call throws. */
  readonly timeout?: number;
}

/** How a git process in the background runs. */
export interface GitBackground {
  readonly env?: NodeJS.ProcessEnv;
  readonly maxBuffer?: number;
}

/** The one handle git runs through, for one repository. */
export interface Git {
  /** The repository's root, where every process starts. */
  readonly root: string;
  /**
   * Run git to its end and return its standard output as text; a git that
   * cannot start or exits non-zero throws as `execFileSync` throws.
   */
  text(args: readonly string[], run?: GitRun): string;
  /** Run git to its end and return its standard output as bytes, thrown as `text` throws. */
  bytes(args: readonly string[], run?: GitRun): Buffer;
  /** Run git in the background and hand its error, or null, and its output as text to `done`. */
  answer(
    args: readonly string[],
    run: GitBackground,
    done: (error: ExecFileException | null, stdout: string) => void,
  ): void;
}

/**
 * The git handle for a repository: every process it starts runs at the
 * root with the options its caller gave, the root as its working directory
 * added and, for `text`, the UTF-8 encoding.
 * @param root the repository's root, or the directory `git init` makes one of
 * @returns the handle
 */
export function gitAt(root: string): Git {
  return {
    root,
    text: (args, run = {}) =>
      execFileSync("git", [...args], { ...run, cwd: root, encoding: "utf8" }),
    bytes: (args, run = {}) => execFileSync("git", [...args], { ...run, cwd: root }),
    answer: (args, run, done) => {
      execFile("git", [...args], { ...run, cwd: root }, (error, stdout) => {
        done(error, stdout);
      });
    },
  };
}

/** The variables a git hook sets that would point an artifacts process at the code's repository. */
const CODE_REPOSITORY_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
  "GIT_NAMESPACE",
  "GIT_QUARANTINE_PATH",
];

/** The greenline home, where `GREENLINE_HOME` names it, else `~/.greenline/` (N-77, section 5, statement 1). */
export function greenlineHome(): string {
  const named = process.env["GREENLINE_HOME"];
  return named === undefined || named === "" ? join(homedir(), HOME_FOLDER) : named;
}

/**
 * A place of the greenline home, with any parts below it.
 * @param place the place the pure half names
 * @param parts the parts below the place
 * @returns the joined path
 */
export function homePath(place: HomePlace, ...parts: readonly string[]): string {
  return join(greenlineHome(), HOME[place], ...parts);
}

/**
 * A place of a store, with any parts below it.
 * @param store the store's folder
 * @param place the place the pure half names
 * @param parts the parts below the place
 * @returns the joined path
 */
export function storeFolderPath(
  store: string,
  place: StoreFolderPlace,
  ...parts: readonly string[]
): string {
  return join(store, STORE_FOLDER[place], ...parts);
}

/**
 * A codebase's store in the home: the folder under `stores/` whose name ends
 * with the signature's first characters where one stands, so every checkout
 * of the codebase on this machine shares it, else the folder named from the
 * project's folder and the signature (N-77, section 5, statement 2). Read
 * with one directory listing and no git process.
 * @param root the code checkout's root
 * @param signature the pair's signature
 * @returns the store's folder, standing or not
 */
export function storeFolderOf(root: string, signature: string): string {
  const stores = homePath("stores");
  const suffix = `-${signature.slice(0, STORE_SIGNATURE_CHARACTERS)}`;
  // A store found once stands while its folder does: a hook names it again with one stat, never a listing.
  const known = foundStores.get(`${stores}\0${suffix}`);
  if (known !== undefined && existsSync(known)) return known;
  try {
    const found = readdirSync(stores)
      .filter((name) => name.endsWith(suffix))
      .sort()[0];
    if (found !== undefined) {
      foundStores.set(`${stores}\0${suffix}`, join(stores, found));
      return join(stores, found);
    }
  } catch {
    // No stores folder yet: the store is named below.
  }
  return join(stores, storeName(basename(root), signature));
}

/** The stores found in this process, by their home's stores folder and the signature's suffix. */
const foundStores = new Map<string, string>();

/**
 * The store whose local folder holds a workspace's local files (J-250,
 * ruling 21): the codebase's store where its settings name a pair, shared by
 * the codebase's checkouts, else a folder in the home named for the
 * checkout's real path, so an unpaired workspace's local files stand outside
 * the project too. Read with no git process.
 * @param root the workspace's root
 * @returns the store's folder, standing or not
 */
export function localStoreOf(root: string): string {
  const signature = signatureOf(root);
  if (signature !== undefined) return storeFolderOf(root, signature);
  let real = root;
  try {
    real = realpathSync(root);
  } catch {
    // A root that does not resolve is named as given.
  }
  return homePath("stores", `unpaired-${sha256Hex(real).slice(0, STORE_SIGNATURE_CHARACTERS)}`);
}

/**
 * A place of the store's local folder for a workspace, with any parts below
 * it (J-250, ruling 21): the working files, the sessions, the calls, the
 * inspector's address and the write lock, which never stand in the project.
 * @param root the workspace's root
 * @param place the place the pure half names
 * @param parts the parts below the place
 * @returns the joined path
 */
export function localPath(
  root: string,
  place: StoreFolderPlace,
  ...parts: readonly string[]
): string {
  return storeFolderPath(localStoreOf(root), place, ...parts);
}

/**
 * Whether the greenline home resolves inside a code repository (J-248,
 * ruling 6, the confinement checks turned around): a store inside the code
 * would be committed with it, and nothing of greenline's is stored in the
 * code's repository (N-77, section 2, principle 8). A home that does not
 * stand yet is read by the folder it would be made in.
 * @param root the code repository's root
 * @returns true where the home stands inside the repository
 */
export function homeInsideRepository(root: string): boolean {
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      const parent = dirname(path);
      return parent === path ? path : join(real(parent), basename(path));
    }
  };
  const home = real(greenlineHome());
  const repository = real(root);
  return home === repository || home.startsWith(repository + sep);
}

/**
 * The process environment for a git process in the artifacts: no variable
 * that names the code's repository, and the store's own index where one is
 * given.
 */
function artifactsEnvironment(base: NodeJS.ProcessEnv, index?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(base).filter(([name]) => !CODE_REPOSITORY_VARIABLES.includes(name)),
  );
  if (index !== undefined) env["GIT_INDEX_FILE"] = index;
  // Every artifacts process greenline starts is its writer's, so the store's own hook lets its ref changes through (J-249, ruling 22).
  env[WRITER_MARK] = "1";
  return env;
}

/**
 * The second git handle (J-248, ruling 15): every process it starts runs on
 * a store's bare repository by `--git-dir`, from the store's folder, with no
 * variable a code hook set that names the code's repository, so a command
 * run inside a git hook never writes into the code.
 * @param store the store's folder
 * @param index the index file its processes use, the store's own; absent, git's default
 * @returns the handle
 */
export function artifactsAt(store: string, index?: string): Git {
  const repository = storeFolderPath(store, "repository");
  const args = (given: readonly string[]): string[] => [`--git-dir=${repository}`, ...given];
  const env = (run: GitRun | GitBackground): NodeJS.ProcessEnv =>
    artifactsEnvironment(run.env ?? process.env, index);
  return {
    root: repository,
    text: (given, run = {}) =>
      execFileSync("git", args(given), { ...run, cwd: store, env: env(run), encoding: "utf8" }),
    bytes: (given, run = {}) =>
      execFileSync("git", args(given), { ...run, cwd: store, env: env(run) }),
    answer: (given, run, done) => {
      execFile("git", args(given), { ...run, cwd: store, env: env(run) }, (error, stdout) => {
        done(error, stdout);
      });
    },
  };
}

/**
 * The git handle for a records folder (J-249, ruling 12): every process runs
 * in the folder, a worktree of the store's repository, with the artifacts'
 * environment, so a command run inside a code hook never reaches the code.
 * @param folder the records folder
 * @returns the handle
 */
export function recordsGitAt(folder: string): Git {
  const env = (run: GitRun | GitBackground): NodeJS.ProcessEnv =>
    artifactsEnvironment(run.env ?? process.env);
  return {
    root: folder,
    text: (args, run = {}) =>
      execFileSync("git", [...args], { ...run, cwd: folder, env: env(run), encoding: "utf8" }),
    bytes: (args, run = {}) =>
      execFileSync("git", [...args], { ...run, cwd: folder, env: env(run) }),
    answer: (args, run, done) => {
      execFile("git", [...args], { ...run, cwd: folder, env: env(run) }, (error, stdout) => {
        done(error, stdout);
      });
    },
  };
}

/**
 * Add a worktree of a store's repository on a branch, its files not yet laid
 * (J-249, ruling 12): git itself refuses a second checkout of one branch.
 * @param store the store's folder
 * @param folder the worktree's folder
 * @param branch the branch it holds
 */
export function addRecordsWorktree(store: string, folder: string, branch: string): void {
  artifactsAt(store).text(["worktree", "add", "--quiet", "--no-checkout", folder, branch], QUIET);
}

/** A write in the artifacts that git refused, with git's own words. */
export class StoreWriteFailed extends Error {
  readonly _tag = "StoreWriteFailed" as const;
  readonly store: string;
  constructor(store: string, message: string, cause?: unknown) {
    super(message, { cause });
    this.store = store;
  }
}

/** What a git process that failed leaves: its standard output and error, and the error's message. */
const gitFailure = z
  .object({
    stdout: z.union([z.string(), z.instanceof(Buffer)]).optional(),
    stderr: z.union([z.string(), z.instanceof(Buffer)]).optional(),
    message: z.string().optional(),
  })
  .catch({});

/**
 * Everything a failed git process said, its standard output, its standard
 * error and the error's message, one after the other (J-254): a push's
 * refusal is on its output under `--porcelain`.
 * @param error what the process threw
 * @returns the words
 */
export function gitSaid(error: Error | string): string {
  const failure = gitFailure.parse(error);
  return [failure.stdout, failure.stderr, failure.message]
    .map((part) => (part === undefined ? "" : String(part)))
    .join("\n");
}

/**
 * The first line of what a failed git process said on its standard error,
 * or its message (J-254).
 * @param error what the process threw
 * @returns the line
 */
export function gitFirstLine(error: Error | string): string {
  return gitWords(gitFailure.parse(error)).split("\n")[0] ?? "";
}

/** The words git gave on its standard error, or the error's message. */
function gitWords(failure: z.infer<typeof gitFailure>): string {
  const words = String(failure.stderr ?? "").trim();
  return words !== "" ? words : (failure.message ?? "git failed");
}

/**
 * A git process's failure as the store's refusal, with git's own words.
 * @param store the store's folder
 * @param error what the process threw
 * @returns the refusal
 */
export function storeFailure(store: string, error: Error | string): StoreWriteFailed {
  return new StoreWriteFailed(store, gitWords(gitFailure.parse(error)), error);
}

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** A ref's commit, or undefined where the ref does not stand. */
function refAt(git: Git, ref: string): string | undefined {
  try {
    const value = git.text(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], QUIET).trim();
    return value === "" ? undefined : value;
  } catch {
    return undefined;
  }
}

/**
 * Make the codebase's store, or find it whole, idempotently (J-248, ruling
 * 11): the folder, its bare repository with git's automatic housekeeping off
 * (N-77, section 5, statement 10), and the first commit built from the
 * pair's id alone on `main`. A store whose `main` does not start from the
 * pair's first commit holds another pair and is refused.
 * @param root the code checkout's root
 * @param pair the pair `.greenline.json` carries
 * @returns the store's folder, or why it could not be made
 */
export function openStore(root: string, pair: Pair): Result<string, StoreWriteFailed> {
  const store = storeFolderOf(root, pair.signature);
  const repository = storeFolderPath(store, "repository");
  const git = artifactsAt(store);
  try {
    mkdirSync(storeFolderPath(store, "local"), { recursive: true });
    if (!existsSync(join(repository, "HEAD")))
      // SHA-1, the format the signature is computed in, whatever the person's git defaults to.
      execFileSync("git", ["init", "--quiet", "--bare", "--object-format=sha1", repository], {
        ...QUIET,
        cwd: store,
        env: artifactsEnvironment(process.env),
      });
    // Set on every call, so a store a stop left between `git init` and these is repaired.
    git.text(["symbolic-ref", "HEAD", "refs/heads/main"], QUIET);
    git.text(["config", "gc.auto", "0"], QUIET);
    git.text(["config", "maintenance.auto", "false"], QUIET);
    writeStoreHooks(store, git);
    // The empty tree the first commit names, written, so the store checks clean under git fsck.
    git.text(["hash-object", "-t", "tree", "-w", "--stdin"], { ...QUIET, input: "" });
    const written = git
      .text(["hash-object", "-t", "commit", "-w", "--stdin"], {
        ...QUIET,
        input: pairCommit(pair.id),
      })
      .trim();
    if (written !== pair.signature)
      return err(
        new StoreWriteFailed(
          store,
          `git built ${written} from the pair's id, not ${pair.signature}`,
        ),
      );
    const main = refAt(git, "refs/heads/main");
    if (main === undefined) {
      git.text(["update-ref", "refs/heads/main", pair.signature, ""], QUIET);
      return ok(store);
    }
    const roots = git.text(["rev-list", "--max-parents=0", main], QUIET).split("\n");
    return roots.includes(pair.signature)
      ? ok(store)
      : err(new StoreWriteFailed(store, `the store's main does not start from ${pair.signature}`));
  } catch (error) {
    return err(new StoreWriteFailed(store, gitWords(gitFailure.parse(error)), error));
  }
}

/**
 * The store's own hooks (J-249, ruling 22; N-77, section 5, statement 8):
 * a ref change whose environment lacks the writer's mark is refused, and no
 * commit is made in a records folder, each by a small script that starts no
 * node process; the repository reads its hooks from its own folder, so a
 * person's `core.hooksPath` never replaces them.
 */
function writeStoreHooks(store: string, git: Git): void {
  const hooks = storeFolderPath(store, "repository", "hooks");
  mkdirSync(hooks, { recursive: true });
  const write = (name: string, lines: readonly string[]): void => {
    const path = join(hooks, name);
    writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"));
    chmodSync(path, 0o755);
  };
  write("reference-transaction", [
    "# greenline's store hook: only greenline's writer moves a ref here (J-249, ruling 22).",
    'if [ "$1" != prepared ]; then cat >/dev/null; exit 0; fi',
    "cat >/dev/null",
    `[ "$${WRITER_MARK}" = 1 ] && exit 0`,
    `echo "greenline: the store's history moves only through greenline's writer, never git run in it: write the files in the records folder and run greenline save; writer-only, greenline's store hook" >&2`,
    "exit 1",
  ]);
  write("pre-commit", [
    "# greenline's store hook: no commit is made in a records folder (J-249, ruling 22).",
    `echo "greenline: no commit is made in a records folder: greenline save commits what it holds; writer-only, greenline's store hook" >&2`,
    "exit 1",
  ]);
  git.text(["config", "core.hooksPath", hooks], QUIET);
}

/**
 * A file `main` holds in the artifacts, read by one git process.
 * @param store the store's folder
 * @param path the file's path in the tree
 * @returns its bytes, or undefined where `main` or the file does not stand
 */
export function readOnMain(store: string, path: string): string | undefined {
  if (!existsSync(storeFolderPath(store, "repository"))) return undefined;
  try {
    return artifactsAt(store).text(["cat-file", "blob", `refs/heads/main:${path}`], QUIET);
  } catch {
    return undefined;
  }
}

/**
 * A local copy of an artifacts file, written with its flush, so a hook reads
 * it with no git process; deleting it loses nothing (N-77, section 5,
 * statement 7).
 * @param path the copy's path in the store's local folder
 * @param content the bytes
 */
export function writeLocalCopy(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  // A copy that could not be written is read from the artifacts next time, so its failure is no one's.
  void atomicWriteFile(path, content);
}

/**
 * A local copy's bytes, or undefined where none stands.
 * @param path the copy's path
 * @returns the bytes
 */
export function readLocalCopy(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The lock's body for a digest: the local copy where it hashes to the digest,
 * else `main`'s file under the digest, copied locally; undefined where the
 * artifacts hold none, which `sync` rebuilds (N-77, section 8, statement 2).
 * @param store the store's folder
 * @param digest the digest `.greenline.json` names
 * @returns the lock's text
 */
export function lockBody(store: string, digest: string): string | undefined {
  const local = storeFolderPath(store, "locks", `${digest}.json`);
  const copy = readLocalCopy(local);
  if (copy !== undefined && sha256Hex(copy) === digest) return copy;
  const held = readOnMain(store, lockPlace(digest));
  if (held === undefined || sha256Hex(held) !== digest) return undefined;
  writeLocalCopy(local, held);
  return held;
}

/**
 * A guide's path from a workspace's root (J-250, ruling 21): in the roster's
 * folder of the first harness tree that holds it, Claude Code's before
 * Codex's, else Claude Code's, where `init` writes it first.
 * @param root the workspace's root
 * @param guide the guide
 * @returns the path from the root
 */
export function guidePath(root: string, guide: Guide): string {
  const places = Object.values(SKILL_ROOTS).map((folder) => `${folder}/${GUIDES[guide]}`);
  return places.find((place) => existsSync(join(root, place))) ?? places[0] ?? GUIDES[guide];
}

/** The project's settings file at a root, `.greenline.json`. */
export function settingsPath(root: string): string {
  return join(root, STORE.settings);
}

/** A code checkout's own git directory and the one its worktrees share. */
export interface GitDirs {
  readonly gitDir: string;
  readonly commonDir: string;
}

/**
 * A code checkout's git directories, read from its `.git` with no git
 * process: the folder itself, or the `gitdir:` a linked worktree's file
 * names, with the common directory its `commondir` file names.
 * @param root the code checkout's root
 * @returns the directories, or undefined where `.git` names none
 */
export function gitDirsOf(root: string): GitDirs | undefined {
  const dotGit = join(root, ".git");
  let gitDir = dotGit;
  try {
    const text = readFileSync(dotGit, "utf8");
    const named = /^gitdir:\s*(.+)$/m.exec(text)?.[1]?.trim();
    if (named === undefined) return undefined;
    gitDir = isAbsolute(named) ? named : resolve(root, named);
  } catch (error) {
    // A folder reads as EISDIR; anything else names no git directory.
    if (!(error instanceof Error && "code" in error && error.code === "EISDIR")) return undefined;
  }
  try {
    const common = readFileSync(join(gitDir, "commondir"), "utf8").trim();
    return { gitDir, commonDir: isAbsolute(common) ? common : resolve(gitDir, common) };
  } catch {
    return { gitDir, commonDir: gitDir };
  }
}

/**
 * Where the code's HEAD is, read from its HEAD file with no git process; a
 * repository whose HEAD cannot be read is taken as on `main`, not yet born.
 * @param root the code checkout's root
 * @returns where HEAD is
 */
export function codeHeadOf(root: string): CodeHead {
  const dirs = gitDirsOf(root);
  try {
    const text = dirs === undefined ? "" : readFileSync(join(dirs.gitDir, "HEAD"), "utf8").trim();
    const branch = /^ref:\s*refs\/heads\/(.+)$/.exec(text)?.[1];
    if (branch !== undefined) return { kind: "branch", branch };
    if (/^[0-9a-f]{40,64}$/.test(text)) return { kind: "detached", commit: text };
  } catch {
    // No HEAD to read: the branch git init would make.
  }
  return { kind: "branch", branch: "main" };
}

/**
 * Whether a branch is the code's default, read from files alone: the branch
 * the remote's HEAD names where it is recorded, else `main` or `master`. A
 * change's own branch, `greenline/<id>`, is never the default, whatever the
 * remote's HEAD names, as it is no base (J-228 S1): its records stay on its
 * own twin.
 * @param root the code checkout's root
 * @param branch the branch
 * @returns true for the default branch
 */
export function codeDefaultBranch(root: string, branch: string): boolean {
  if (branch.startsWith("greenline/") && CHANGE_ID.test(branch.slice("greenline/".length)))
    return false;
  const dirs = gitDirsOf(root);
  try {
    const text =
      dirs === undefined
        ? ""
        : readFileSync(join(dirs.commonDir, "refs", "remotes", "origin", "HEAD"), "utf8");
    const named = /^ref:\s*refs\/remotes\/origin\/(.+)$/.exec(text.trim())?.[1];
    if (named !== undefined) return branch === named;
  } catch {
    // No remote HEAD recorded.
  }
  return branch === "main" || branch === "master";
}

/**
 * The commits of the code's default branch, as {@link codeDefaultBranch}
 * names it, here and at the remote, read from files alone (J-289, ruling
 * 2): the branch the remote's HEAD names, else `main` and `master`.
 * @param root the code checkout's root
 * @returns the commits, each once
 */
export function codeDefaultTips(root: string): readonly string[] {
  const names = ["main", "master"];
  const dirs = gitDirsOf(root);
  try {
    const text =
      dirs === undefined
        ? ""
        : readFileSync(join(dirs.commonDir, "refs", "remotes", "origin", "HEAD"), "utf8");
    const named = /^ref:\s*refs\/remotes\/origin\/(.+)$/.exec(text.trim())?.[1];
    if (named !== undefined) names.splice(0, names.length, named);
  } catch {
    // No remote HEAD recorded.
  }
  const tips = names.flatMap((name) =>
    [`refs/heads/${name}`, `refs/remotes/origin/${name}`].flatMap(
      (ref) => codeRefOf(root, ref) ?? [],
    ),
  );
  return [...new Set(tips)];
}

/**
 * Whether the code's repository names a remote, read from its configuration
 * file with no git process.
 * @param root the code checkout's root
 * @returns true where a remote section stands
 */
export function codeHasRemote(root: string): boolean {
  const dirs = gitDirsOf(root);
  try {
    return (
      dirs !== undefined &&
      /^\s*\[remote\s+"/m.test(readFileSync(join(dirs.commonDir, "config"), "utf8"))
    );
  } catch {
    return false;
  }
}

/**
 * This checkout's name, as its own git directory keeps it (J-249, ruling 11).
 * @param root the code checkout's root
 * @returns the name, or undefined where none was drawn yet
 */
export function checkoutNameOf(root: string): string | undefined {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) return undefined;
  try {
    const name = readFileSync(join(dirs.gitDir, CHECKOUT_FILE), "utf8").trim();
    return /^[a-z0-9._-]+$/.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/** The pair `.greenline.json` names, read loose. */
const pairOnly = z
  .object({
    pair: z.object({
      id: z.string().regex(/^[0-9a-f]{32}$/),
      signature: z.string().regex(/^[0-9a-f]{40}$/),
    }),
  })
  .transform((settings) => settings.pair);

/**
 * The pair a workspace's settings name, read loose with no git process, so a
 * settings file another field of which does not read still names its store.
 * @param root the workspace's root
 * @returns the pair, or undefined for an unpaired or unreadable workspace
 */
export function pairOf(root: string): Pair | undefined {
  try {
    const parsed = pairOnly.safeParse(JSON.parse(readFileSync(settingsPath(root), "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The pair's signature a workspace's settings name, read with no git process.
 * @param root the workspace's root
 * @returns the signature, or undefined for an unpaired or unreadable workspace
 */
export function signatureOf(root: string): string | undefined {
  return pairOf(root)?.signature;
}

/** A checkout's records folder: its store, its name and its folder, built or not. */
export interface RecordsHere {
  readonly store: string;
  readonly name: string;
  readonly folder: string;
}

/**
 * This checkout's records folder, named by its store and its name, with no
 * git process (J-249, rulings 11 and 12); the folder may not be built yet.
 * @param root the code checkout's root
 * @returns the place, or undefined for an unpaired workspace or a checkout with no name yet
 */
export function recordsHere(root: string): RecordsHere | undefined {
  const signature = signatureOf(root);
  const name = checkoutNameOf(root);
  if (signature === undefined || name === undefined) return undefined;
  const store = storeFolderOf(root, signature);
  return { store, name, folder: storeFolderPath(store, "records", name) };
}

/**
 * This checkout's records folder, built or not.
 * @param root the code checkout's root
 * @returns the folder, or undefined where none is named
 */
export function recordsFolderOf(root: string): string | undefined {
  return recordsHere(root)?.folder;
}

/**
 * A place of this checkout's records folder, with any parts below it. Where
 * no folder is named yet the path stands in the checkout's own git
 * directory, where nothing is ever read as a record.
 * @param root the code checkout's root
 * @param place the place the pure half names
 * @param parts the parts below the place
 * @returns the joined path
 */
export function recordsPath(
  root: string,
  place: RecordsPlace,
  ...parts: readonly string[]
): string {
  return join(recordsRoot(root), RECORDS[place], ...parts);
}

/**
 * The folder a path in the records folder is read from: this checkout's
 * records folder, or, where none is named yet, a place in the checkout's own
 * git directory where nothing is ever read as a record.
 * @param root the code checkout's root
 * @returns the folder
 */
export function recordsRoot(root: string): string {
  return (
    recordsFolderOf(root) ??
    join(gitDirsOf(root)?.gitDir ?? join(root, ".git"), "greenline-unnamed")
  );
}

/** The folders of a records folder a path from its root names, each with its slash. */
const RECORDS_FOLDERS = [RECORDS.ledger, RECORDS.plans, RECORDS.visuals].map(
  (place) => `${place}/`,
);

/**
 * A path of the practice joined to the root it lives under (J-249): a path
 * in the records folder, under its ledger, its plans or its visuals, or its
 * policy changes or its decisions book, to this checkout's records folder, and any other to the
 * code checkout's root.
 * @param root the code checkout's root
 * @param path the path, `/`-separated, from the records folder or the root
 * @returns the joined path
 */
export function placeOf(root: string, path: string): string {
  return RECORDS_FOLDERS.some((folder) => path.startsWith(folder)) ||
    path === RECORDS.policyChanges ||
    path === RECORDS.decisions
    ? join(recordsRoot(root), path)
    : join(root, path);
}

/**
 * A ref's commit in a store's repository, read from its loose file or the
 * packed refs with no git process.
 * @param store the store's folder
 * @param ref the ref's whole name, such as `refs/heads/main`
 * @returns the commit, or undefined where the ref does not stand
 */
export function refValueOf(store: string, ref: string): string | undefined {
  const repository = storeFolderPath(store, "repository");
  try {
    const loose = readFileSync(join(repository, ref), "utf8").trim();
    if (/^[0-9a-f]{40,64}$/.test(loose)) return loose;
  } catch {
    // Not loose: read the packed refs.
  }
  try {
    const packed = readFileSync(join(repository, "packed-refs"), "utf8");
    for (const line of packed.split("\n")) {
      const [commit, name] = line.split(" ");
      if (name === ref && commit !== undefined && /^[0-9a-f]{40,64}$/.test(commit)) return commit;
    }
  } catch {
    // No packed refs.
  }
  return undefined;
}

/**
 * The twin a records folder holds, read from its worktree's HEAD file with
 * no git process.
 * @param store the store's folder
 * @param name the checkout's name
 * @returns the twin's branch name, or undefined where the folder holds none
 */
export function folderTwinOf(store: string, name: string): string | undefined {
  try {
    const text = readFileSync(
      storeFolderPath(store, "repository", "worktrees", name, "HEAD"),
      "utf8",
    ).trim();
    return /^ref:\s*refs\/heads\/(.+)$/.exec(text)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Which records folder holds each twin, read from the store repository's
 * list of worktrees with no git process (J-262, ruling 6): each worktree's
 * HEAD file names its twin and its `gitdir` file its folder, whose name is
 * the checkout's.
 * @param store the store's folder
 * @returns each twin's holding checkout by the twin's branch name
 */
export function worktreeTwins(store: string): ReadonlyMap<string, string> {
  const worktrees = storeFolderPath(store, "repository", "worktrees");
  const held = new Map<string, string>();
  let names: readonly string[];
  try {
    names = readdirSync(worktrees).sort();
  } catch {
    return held;
  }
  for (const entry of names)
    try {
      const head = readFileSync(join(worktrees, entry, "HEAD"), "utf8").trim();
      const twin = /^ref:\s*refs\/heads\/(.+)$/.exec(head)?.[1];
      const link = readFileSync(join(worktrees, entry, "gitdir"), "utf8").trim();
      if (twin !== undefined && link !== "") held.set(twin, basename(dirname(link)));
    } catch {
      // A worktree git is still writing, or one half removed, holds no twin.
    }
  return held;
}

/**
 * The twin the code's HEAD names for this checkout, read from files alone.
 * @param root the code checkout's root
 * @param name the checkout's name
 * @returns the twin's branch name
 */
export function codeTwinOf(root: string, name: string): string {
  const head = codeHeadOf(root);
  return twinOf(head, head.kind === "branch" && codeDefaultBranch(root, head.branch), name);
}

/**
 * The code's commit a ref names, read from the code repository's files with
 * no git process: a ref's own file in the checkout's or the common git
 * folder, a symbolic ref followed, or the packed refs.
 * @param root the code checkout's root
 * @param ref the ref's whole name, or `HEAD`
 * @returns the commit, or undefined where none is read
 */
export function codeRefOf(root: string, ref: string): string | undefined {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) return undefined;
  for (const folder of [dirs.gitDir, dirs.commonDir])
    try {
      const value = readFileSync(join(folder, ref), "utf8").trim();
      if (/^[0-9a-f]{40,64}$/.test(value)) return value;
      const named = /^ref:\s*(\S+)$/.exec(value)?.[1];
      if (named !== undefined) return codeRefOf(root, named);
    } catch {
      // Not in this folder.
    }
  try {
    for (const line of readFileSync(join(dirs.commonDir, "packed-refs"), "utf8").split("\n")) {
      const [commit, name] = line.split(" ");
      if (name === ref && commit !== undefined && /^[0-9a-f]{40,64}$/.test(commit)) return commit;
    }
  } catch {
    // No packed refs.
  }
  return undefined;
}

/**
 * A value of a git configuration file, read with no git process (J-254): the
 * last value of a key in a section and its subsection, as git reads it, its
 * quotes and a trailing comment taken off; undefined where none stands.
 * @param file the configuration file
 * @param section the section, such as `remote` or `greenline`
 * @param subsection the subsection, such as `origin`, or undefined for none
 * @param key the key
 * @returns the value, or undefined
 */
function configValue(
  file: string,
  section: string,
  subsection: string | undefined,
  key: string,
): string | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  let here = false;
  let found: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const header = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]\s*(.*)$/.exec(line);
    if (header !== null) {
      here =
        (header[1] ?? "").toLowerCase() === section.toLowerCase() &&
        (subsection === undefined ? header[2] === undefined : header[2] === subsection);
      const rest = header[3] ?? "";
      if (!here || rest === "") continue;
      const inline = /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/.exec(rest);
      if (inline?.[1]?.toLowerCase() === key.toLowerCase()) found = configWord(inline[2] ?? "");
      continue;
    }
    if (!here) continue;
    const entry = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=\s*(.*))?$/.exec(line);
    if (entry?.[1]?.toLowerCase() === key.toLowerCase()) found = configWord(entry[2] ?? "true");
  }
  return found;
}

/** A configuration value as git reads it: a trailing comment and the quotes taken off. */
function configWord(value: string): string {
  const quoted = /^"((?:[^"\\]|\\.)*)"\s*(?:[#;].*)?$/.exec(value.trim());
  if (quoted !== null) return (quoted[1] ?? "").replace(/\\(.)/g, "$1");
  return value.replace(/\s[#;].*$/, "").trim();
}

/**
 * A key of the code clone's own git configuration, read from its file with
 * no git process (J-254, rulings 11 and 16): the sharing level and the
 * address override, which are never committed.
 * @param root the code checkout's root
 * @param name the key, `section.key`
 * @returns the value, or undefined
 */
export function codeConfigValue(root: string, name: string): string | undefined {
  const dirs = gitDirsOf(root);
  const dot = name.indexOf(".");
  if (dirs === undefined || dot === -1) return undefined;
  return configValue(
    join(dirs.commonDir, "config"),
    name.slice(0, dot),
    undefined,
    name.slice(dot + 1),
  );
}

/**
 * The store's checkouts, each name with the code folder that last used it,
 * read with no git process.
 * @param store the store's folder
 * @returns each checkout's code folder by its name
 */
export function checkoutPaths(store: string): Readonly<Record<string, string>> {
  try {
    const parsed = z
      .record(z.string(), z.string())
      .safeParse(JSON.parse(readFileSync(storeFolderPath(store, "checkouts"), "utf8")));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/**
 * A key of the person's own git configuration, read from its files with no
 * git process (J-255, ruling 20), as git reads the global level: the file
 * `GIT_CONFIG_GLOBAL` names, or else git's file under the configuration
 * home and then `~/.gitconfig`, the later winning.
 * @param name the key, `section.key`
 * @returns the value, or undefined
 */
export function globalConfigValue(name: string): string | undefined {
  const dot = name.indexOf(".");
  if (dot === -1) return undefined;
  const read = (file: string): string | undefined =>
    configValue(file, name.slice(0, dot), undefined, name.slice(dot + 1));
  const named = process.env["GIT_CONFIG_GLOBAL"];
  if (named !== undefined && named !== "") return read(named);
  const home = homedir();
  const xdg = process.env["XDG_CONFIG_HOME"];
  const configHome = xdg !== undefined && xdg !== "" ? xdg : join(home, ".config");
  return read(join(home, ".gitconfig")) ?? read(join(configHome, "git", "config"));
}

/**
 * The code's origin, as its configuration file names it, with no git process.
 * @param root the code checkout's root
 * @returns the origin's address, or undefined where none is named
 */
export function codeOriginOf(root: string): string | undefined {
  const dirs = gitDirsOf(root);
  return dirs === undefined
    ? undefined
    : configValue(join(dirs.commonDir, "config"), "remote", "origin", "url");
}

/**
 * Whether the code clone is shallow, read from its files with no git process.
 * @param root the code checkout's root
 * @returns true where git's `shallow` file stands
 */
export function codeShallow(root: string): boolean {
  const dirs = gitDirsOf(root);
  return dirs !== undefined && existsSync(join(dirs.commonDir, "shallow"));
}

/**
 * The artifacts remote a store names, read from its repository's
 * configuration file with no git process (J-254, ruling 12).
 * @param store the store's folder
 * @param remote the remote's name in the store
 * @returns its address, or undefined where the store names none
 */
export function storeRemoteOf(store: string, remote: string): string | undefined {
  return configValue(storeFolderPath(store, "repository", "config"), "remote", remote, "url");
}

/**
 * The refs a store holds under a prefix, each with its commit, read from the
 * loose refs and the packed ones with no git process (J-254, ruling 15): what
 * a fetch moved, which the follow reads to know its work is owed.
 * @param store the store's folder
 * @param prefix the prefix, such as `refs/remotes/`
 * @returns each ref's whole name and commit, sorted by name
 */
export function storeRefsUnder(store: string, prefix: string): ReadonlyMap<string, string> {
  const repository = storeFolderPath(store, "repository");
  const found = new Map<string, string>();
  try {
    for (const line of readFileSync(join(repository, "packed-refs"), "utf8").split("\n")) {
      const [commit, name] = line.trim().split(" ");
      if (
        name?.startsWith(prefix) === true &&
        commit !== undefined &&
        /^[0-9a-f]{40,64}$/.test(commit)
      )
        found.set(name, commit);
    }
  } catch {
    // No packed refs.
  }
  const walk = (folder: string, ref: string): void => {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(folder, name);
      const whole = `${ref}${name}`;
      try {
        const value = readFileSync(path, "utf8").trim();
        if (/^[0-9a-f]{40,64}$/.test(value)) found.set(whole, value);
      } catch {
        walk(path, `${whole}/`);
      }
    }
  };
  walk(join(repository, ...prefix.split("/").filter((part) => part !== "")), prefix);
  return new Map([...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * A bare repository of its own made at a path, SHA-1 as the store's, and
 * the handle that runs git there with the artifacts' environment (J-254):
 * the empty repository a remote is proven in, since git asks a remote
 * nothing for an object the store already holds.
 * @param path the repository's folder
 * @returns the handle
 */
export function bareRepository(path: string): Git {
  execFileSync("git", ["init", "--quiet", "--bare", "--object-format=sha1", path], {
    ...QUIET,
    env: artifactsEnvironment(process.env),
  });
  const args = (given: readonly string[]): string[] => [`--git-dir=${path}`, ...given];
  const env = (run: GitRun | GitBackground): NodeJS.ProcessEnv =>
    artifactsEnvironment(run.env ?? process.env);
  return {
    root: path,
    text: (given, run = {}) =>
      execFileSync("git", args(given), {
        ...run,
        cwd: dirname(path),
        env: env(run),
        encoding: "utf8",
      }),
    bytes: (given, run = {}) =>
      execFileSync("git", args(given), { ...run, cwd: dirname(path), env: env(run) }),
    answer: (given, run, done) => {
      execFile(
        "git",
        args(given),
        { ...run, cwd: dirname(path), env: env(run) },
        (error, stdout) => {
          done(error, stdout);
        },
      );
    },
  };
}

/**
 * The twins a store holds, read by one git process (J-254, ruling 14): its
 * own branches by their names, and every fetched twin, from the remote, a
 * typed address or a bundle, by the whole ref it was fetched under; a twin
 * claim's branch and a remote's `HEAD` are no twins.
 * @param store the store's folder
 * @returns the twins' names, the store's own first, each list sorted
 */
export function storeTwinNames(store: string): readonly string[] {
  try {
    const listed = artifactsAt(store)
      .text(["for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/"], QUIET)
      .split("\n")
      .map((name) => name.trim())
      .filter((name) => name !== "");
    const own = listed.flatMap((ref) =>
      ref.startsWith("refs/heads/") ? [ref.slice("refs/heads/".length)] : [],
    );
    const fetched = listed.filter(
      (ref) =>
        ref.startsWith("refs/remotes/") && !/^refs\/remotes\/[^/]+\/(?:claim\/|HEAD$)/.test(ref),
    );
    return [...own.sort(), ...fetched.sort()];
  } catch {
    return [];
  }
}

/**
 * The artifacts remote's own fetched twin of one of the store's twins (J-254,
 * rulings 14 and 33): the one ref a fetch of the remote laid that branch
 * under, which the follow takes; a twin fetched from a typed address or a
 * bundle is read and never taken. Read with no git process.
 * @param store the store's folder
 * @param twin the twin's name, such as `main` or `twin/<branch>`
 * @returns the fetched ref with its commit, none where the remote has none
 */
export function fetchedTwinsOf(
  store: string,
  twin: string,
): readonly (readonly [string, string])[] {
  const ref = `refs/remotes/origin/${twin}`;
  const tip = refValueOf(store, ref);
  return tip === undefined ? [] : [[ref, tip]];
}
