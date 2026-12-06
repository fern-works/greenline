/**
 * The tests' one helper for the records folder (J-249, ruling 19): it pairs
 * a workspace under the test file's greenline home where it is unpaired,
 * builds its records folder through the product's own store, and gives the
 * folder's path, a write into it, a save through `greenline save` and a
 * record as the twin last saved it. No test writes a ledger path of the
 * project; a test writes a record here.
 */
import { randomBytes } from "node:crypto";
import { execFileSync, spawnSync, type ExecFileSyncOptions } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { ok } from "../../src/commons/result.ts";
import { makePair, type Pair } from "../../src/core/pair.ts";
import { ensureRecordsFolder, savedHere } from "../../src/shell/records.ts";
import { commitFolder, withWriterLock } from "../../src/shell/writer.ts";
import { runFollowCli, runSaveCli } from "../../src/shell/cli/save.ts";
import { gitDirsOf, localPath, pairOf, recordsHere, settingsPath } from "../../src/shell/store.ts";
import type { StoreFolderPlace } from "../../src/core/store.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import { addressFilePath } from "../../src/shell/inspect/address-file.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "./writer.ts";
import { suiteHome } from "./cli.ts";
import { bindTyped } from "./bindings.ts";

/** A workspace's settings read loose, every field kept as it stands. */
const loose = z.looseObject({});

/** Give a workspace whose settings stand a pair, as init or sync leaves one, its other fields kept. */
function pairWorkspace(root: string): void {
  const path = settingsPath(root);
  if (!existsSync(path)) throw new Error(`${root} holds no .greenline.json to pair`);
  const fields = loose.parse(JSON.parse(readFileSync(path, "utf8")));
  const standing = pairFields.safeParse(fields["pair"]);
  // The worktrees of one clone share its pair, as a committed `.greenline.json` gives them one.
  const clone = gitDirsOf(root)?.commonDir ?? root;
  if (standing.success) {
    pairs.set(clone, standing.data);
    return;
  }
  // A test that wrote its settings again takes back the pair its records folder was built under.
  const pair = pairs.get(clone) ?? makePair(randomBytes(16));
  pairs.set(clone, pair);
  writeFileSync(path, `${JSON.stringify({ ...fields, pair: { ...pair } }, null, 2)}\n`);
}

/** A pair as `.greenline.json` writes it. */
const pairFields = z.object({ id: z.string(), signature: z.string() });

/** The pair each workspace this file paired took, by its clone's common git directory. */
const pairs = new Map<string, Pair>();

/**
 * The records folder of a workspace, paired and built where it is not yet.
 * @param root the workspace's root, whose `.greenline.json` stands
 * @returns the folder's whole path
 */
export function recordsOf(root: string): string {
  // The store stands in this test file's greenline home, which importing the CLI's helper set.
  void suiteHome();
  pairWorkspace(root);
  const ready = ensureRecordsFolder(root);
  if (ready._tag === "err") throw ready.error;
  return ready.value.folder;
}

/**
 * A path in a workspace's records folder.
 * @param root the workspace's root
 * @param path the path in the folder, such as `ledger/<id>.md`
 * @returns the whole path
 */
export function recordsFile(root: string, path: string): string {
  return join(recordsOf(root), path);
}

/**
 * Write a file into a workspace's records folder, unsaved.
 * @param root the workspace's root
 * @param path the path in the folder
 * @param text the file's text
 */
export function writeRecords(root: string, path: string, text: string): void {
  const file = recordsFile(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * A file of a workspace's records folder, read.
 * @param root the workspace's root
 * @param path the path in the folder
 * @returns its text
 */
export function readRecords(root: string, path: string): string {
  return readFileSync(recordsFile(root, path), "utf8");
}

/** A save's exit and its two streams. */
export interface SaveRun {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/**
 * Save a workspace's records folder through `greenline save`.
 * @param root the workspace's root
 * @param args the save's arguments
 * @returns its exit and its streams
 */
export function save(root: string, args: readonly string[] = []): SaveRun {
  recordsOf(root);
  const writer = new RecordingWriter();
  const code = runSaveCli(args, writer.writer, {
    cwd: root,
    installation: () => ok(fixtureInstallation()),
  });
  return { code, out: writer.out, err: writer.err };
}

/**
 * Save a workspace's records folder and fail the test where the save refused.
 * @param root the workspace's root
 * @returns the save's streams
 */
export function saved(root: string): SaveRun {
  const run = save(root);
  if (run.code !== 0) throw new Error(`greenline save refused: ${run.err}`);
  return run;
}

/**
 * A second clone of a workspace on this machine, under the test file's one
 * greenline home (J-262, ruling 11): git's clone of the first, so its
 * settings and its pair are the committed ones and it shares the first's
 * store, on the branch given, its remote's default branch main and its
 * records folder built. The caller removes
 * the clone's parent folder.
 * @param root the first clone's root, its settings committed
 * @param branch the branch the clone works on, the clone's default where none is given
 * @returns the second clone's root
 */
export function secondClone(root: string, branch?: string): string {
  const clone = join(mkdtempSync(join(tmpdir(), "greenline-second-")), "second");
  execFileSync("git", ["clone", "--quiet", root, clone], { stdio: "ignore" });
  // The remote's default branch is main, whichever branch the first clone stood on.
  execFileSync("git", ["remote", "set-head", "origin", "main"], { cwd: clone, stdio: "ignore" });
  if (branch !== undefined)
    execFileSync("git", ["switch", "--quiet", branch], { cwd: clone, stdio: "ignore" });
  recordsOf(clone);
  return clone;
}

/**
 * A change record as this checkout's twin last saved it (J-262, ruling 5).
 * @param root the workspace's root
 * @param id the change
 * @returns its text, or undefined where the twin holds none
 */
export function savedRecord(root: string, id: string): string | undefined {
  return savedHere(root)?.records[id];
}

/**
 * The settings of a workspace a test made for its records alone: one
 * harness, its hooks off, so the workspace reads as one and holds nothing.
 */
const QUIET_SETTINGS = `${JSON.stringify({ format: 1, targets: ["claude-code"], hooks: { git: false, adapters: false } }, null, 2)}\n`;

/**
 * A new git repository under the system's temporary folder, a workspace of
 * one harness with its hooks off, for a test that wrote a ledger into a bare folder
 * before J-249: its records are written in the records folder the product
 * builds for it, paired and built here (ruling 19).
 * @param prefix the folder's name before its random tail
 * @returns the repository's root, which the test removes
 */
export function gitWorkspace(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  execFileSync("git", ["-c", "init.defaultBranch=main", "init", "--quiet"], { cwd: root });
  writeFileSync(settingsPath(root), QUIET_SETTINGS);
  recordsOf(root);
  return root;
}

/**
 * A path in a workspace's records folder, its folder made (J-250, ruling
 * 23): a repository a test gave records and no settings is made a quiet
 * workspace, paired and its folder built, as `recordsOf` does; a folder
 * that is no repository takes the path in a records folder of nothing, a
 * test's own folder under it.
 * @param root the workspace's root
 * @param parts the path's parts in the folder, such as `ledger` and `<id>.md`
 * @returns the whole path
 */
export function recordsAt(root: string, ...parts: readonly string[]): string {
  if (!existsSync(join(root, ".git"))) return join(root, "records-of-no-repository", ...parts);
  // A repository a test gave records and no settings is a workspace whose hooks are off.
  if (!existsSync(settingsPath(root))) writeFileSync(settingsPath(root), QUIET_SETTINGS);
  const inFolder = join(recordsOf(root), ...parts);
  // The folder a test writes into stands, as the project's ledger folder stood for it before.
  mkdirSync(dirname(inFolder), { recursive: true });
  return inFolder;
}

/** The prefixes `at` reads as places of the store's local folder. */
const LOCAL_PREFIXES: ReadonlyMap<string, StoreFolderPlace> = new Map([
  ["work", "work"],
  ["sessions", "sessions"],
  ["skill-loads", "skillLoads"],
  ["calls", "calls"],
]);

/**
 * A path a test names, where the product keeps it (J-250, ruling 23): a
 * record's by its path in the records folder, `ledger/`, `plans/`,
 * `visuals/`, `DECISIONS.md` or `policy-changes.json`; a working file's by
 * `work/<id>/`, a session's fact by `sessions/` and its skill loads by
 * `skill-loads/`, in the store's local folder, and the viewer's address
 * file by `inspect.json`; any other path in the repository.
 * @param root the workspace's root
 * @param path the path, `/`-separated
 * @returns the whole path
 */
export function at(root: string, path: string): string {
  if (path === "inspect.json") {
    local(root, "inspectAddress");
    const address = addressFilePath(root);
    mkdirSync(dirname(address), { recursive: true });
    return address;
  }
  if (/^(?:ledger|plans|visuals)(?:\/|$)|^(?:DECISIONS\.md|policy-changes\.json)$/.test(path))
    return recordsAt(root, path);
  const named = /^(work|sessions|skill-loads|calls)(?:\/(.*))?$/.exec(path);
  const place = LOCAL_PREFIXES.get(named?.[1] ?? "");
  if (place === undefined) return join(root, path);
  const rest = named?.[2];
  return local(root, place, ...(rest === undefined || rest === "" ? [] : [rest]));
}

/**
 * A path in the store's local folder for a workspace (J-250, ruling 21):
 * the working files, the sessions, the calls, the skill loads of no change
 * and the write lock. A workspace whose settings stand is paired first, so
 * the path is the one its commands and hooks read; the path's folder is
 * made.
 * @param root the workspace's root
 * @param place the place of the store's folder
 * @param parts the parts below it
 * @returns the whole path
 */
export function local(root: string, place: StoreFolderPlace, ...parts: readonly string[]): string {
  void suiteHome();
  if (existsSync(settingsPath(root)) && existsSync(join(root, ".git"))) pairWorkspace(root);
  const path = localPath(root, place, ...parts);
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

/**
 * Make a repository a quiet workspace of its own, its settings out of its
 * commits, and build its records folder: for a test whose repository
 * writes no settings but reads records saved from another checkout of it.
 * @param root the repository's root
 * @returns the records folder's whole path
 */
export function quietWorkspace(root: string): string {
  if (!existsSync(settingsPath(root))) {
    writeFileSync(settingsPath(root), QUIET_SETTINGS);
    excludeSettings(root);
  }
  return recordsOf(root);
}

/** Keep a test's own settings out of git, as a file of the clone alone, so a branch switch leaves them. */
function excludeSettings(root: string): void {
  const exclude = spawnSync("git", ["rev-parse", "--git-path", "info/exclude"], {
    cwd: root,
    encoding: "utf8",
  });
  if (exclude.status !== 0) return;
  const path = resolve(root, exclude.stdout.trim());
  mkdirSync(dirname(path), { recursive: true });
  const kept = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (!kept.split("\n").includes("/.greenline.json"))
    writeFileSync(
      path,
      `${kept}${kept === "" || kept.endsWith("\n") ? "" : "\n"}/.greenline.json\n`,
    );
}

/** Whether a repository runs greenline's git hooks: a hooks path set, or a pre-commit script of greenline's. */
function hooked(root: string): boolean {
  const path = spawnSync("git", ["config", "--get", "core.hooksPath"], {
    cwd: root,
    encoding: "utf8",
  });
  if (path.status === 0 && path.stdout.trim() !== "") return true;
  const dir = spawnSync("git", ["rev-parse", "--git-path", "hooks/pre-commit"], {
    cwd: root,
    encoding: "utf8",
  });
  const script = resolve(root, dir.stdout.trim());
  return (
    dir.status === 0 && existsSync(script) && readFileSync(script, "utf8").includes("greenline")
  );
}

/**
 * Follow the code's branch with the records folder, as the code's
 * `post-checkout` starts the follower in an installed clone (J-249, ruling
 * 13): only in a paired workspace, whose folder the follower builds where it is missing.
 * @param root the workspace's root
 */
export function follow(root: string): void {
  if (workspaceSettings(root) === undefined || pairOf(root) === undefined) return;
  runFollowCli({ cwd: root, installation: () => ok(fixtureInstallation()) });
}

/** What a failed git process left on its streams. */
const gitStreams = z
  .object({
    stderr: z.union([z.string(), z.instanceof(Buffer)]).optional(),
    stdout: z.union([z.string(), z.instanceof(Buffer)]).optional(),
  })
  .catch({});

/** The git verbs whose pathspecs a test may name a records folder's path in. */
const PATHSPEC_VERBS = new Set(["add", "commit", "stash", "rm", "restore", "checkout", "reset"]);

/**
 * `execFileSync` for a test's git, records-aware (J-249, ruling 19): a
 * record no longer rides in a code commit, so a commit that stages nothing
 * is not made where a record alone was meant, and every commit in a workspace saves its
 * records folder after it, as the commit that carried the record settled it
 * before: where greenline's git hooks run, a save the writer refuses throws
 * as a refused commit did, and where none run, the save is a snapshot. A
 * command that names no record's place runs as it would.
 * @param file the program, git
 * @param args its arguments
 * @param options its options, the workspace's root as its directory
 * @returns git's output
 */
export function execGit(
  file: string,
  args: readonly string[],
  options: ExecFileSyncOptions & { readonly cwd?: string | URL | undefined } = {},
): string {
  const at = args.indexOf("-C");
  const named = at === -1 ? undefined : args[at + 1];
  const cwd = options.cwd === undefined ? process.cwd() : String(options.cwd);
  const root = named === undefined ? cwd : resolve(cwd, named);
  const verbAt = args.findIndex(
    (arg, index) => !arg.startsWith("-") && args[index - 1] !== "-c" && args[index - 1] !== "-C",
  );
  const verb = args[verbAt] ?? "";
  // A record rides in no code commit since J-249: a path of the records folder a git command names, which stands nowhere in the project, is taken out of its paths (ruling 19).
  const recordsArg = (arg: string): boolean =>
    /^(?:\.\/)?(?:ledger|plans|visuals)(?:\/|$)/.test(arg) && !existsSync(resolve(root, arg));
  const names = PATHSPEC_VERBS.has(verb) && args.slice(verbAt + 1).some(recordsArg);
  const kept = names ? args.filter((arg, index) => index <= verbAt || !recordsArg(arg)) : [...args];
  const pathless = kept.slice(verbAt + 1).filter((arg) => !arg.startsWith("-") && arg !== "--");
  if (names && verb === "add" && pathless.length === 0) return "";
  const run = (given: readonly string[]): string =>
    String(execFileSync(file, given, { ...options, encoding: "utf8" }));
  // A workspace is paired before its settings are staged, so the pair is committed with them, as init commits it.
  if (verb === "add" && existsSync(settingsPath(root)) && workspaceSettings(root) !== undefined)
    recordsOf(root);
  if (verb === "worktree" && kept[verbAt + 1] === "add") {
    const out = run(kept);
    // The new worktree's post-checkout starts the follower, which builds its records folder (J-249, ruling 12).
    const rest = kept.slice(verbAt + 2);
    const path = rest.find(
      (arg, index) => !arg.startsWith("-") && !["-b", "-B"].includes(rest[index - 1] ?? ""),
    );
    if (path !== undefined) follow(resolve(root, path));
    return out;
  }
  if (verb === "checkout" || verb === "switch") {
    const out = run(kept);
    follow(root);
    return out;
  }
  if (verb !== "commit") return run(kept);
  const staged = spawnSync("git", ["diff", "--cached", "--quiet"], { cwd: root });
  const all = kept.some((arg) => /^-[a-zA-Z]*a[a-zA-Z]*$/.test(arg) || arg === "--all");
  const empty = kept.includes("--allow-empty");
  let out = "";
  const after = kept.slice(kept.indexOf("--") + 1);
  const paths = kept.includes("--") ? after : [];
  let committed = false;
  if (staged.status !== 0 || all || empty || paths.length > 0)
    try {
      out = run(kept);
      committed = true;
    } catch (error) {
      // A commit -a of a record alone has nothing of the code's to commit; its record is saved below.
      const streams = gitStreams.parse(error);
      const said = `${error instanceof Error ? error.message : ""}${String(streams.stderr ?? "")}${String(streams.stdout ?? "")}`;
      if (!/nothing to commit|no changes added/.test(said) || !existsSync(settingsPath(root)))
        throw error;
    }
  if (workspaceSettings(root) === undefined) return out;
  // A repository with greenline's git hooks checked the record at its commit, so its save checks the claims; one without took any record, unchecked.
  if (!hooked(root)) {
    saveUnchecked(root);
    // No binder ran: a typed change line ties nothing, so the commit is bound to the change it names, as the binder would bind it (J-252, ruling 14).
    if (committed) bindTyped(root);
    return out;
  }
  const ran = save(root);
  if (ran.code !== 0) throw new Error(`Command failed: greenline save\n${ran.err}`);
  return out;
}

/**
 * Commit a workspace's records folder on its twin with no claim checked,
 * after the follow of the code's branch: a test's stand-in for a commit made
 * where no hook of greenline's ran, which took any record as it stood.
 * @param root the workspace's root
 */
export function saveUnchecked(root: string): void {
  follow(root);
  const here = recordsHere(root);
  if (here === undefined) return;
  const done = withWriterLock(here.store, (held) =>
    commitFolder(held, here, {
      mode: "save",
      message: "greenline: a test's save",
      claims: () => [],
    }),
  );
  if (done._tag === "err") throw done.error;
  if (done.value._tag === "err") throw done.value.error;
}
