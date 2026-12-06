/**
 * The tests' fixture of the remote (J-254): one code remote and one
 * artifacts remote, each a bare repository on disk, and machines, each a
 * clone of the code with a greenline home of its own, so no test reaches a
 * network and none writes the person's own home. A machine's work runs with
 * its home named in the process's environment while it runs, as a command
 * run there would find it. After a test the scan reads every blob each
 * artifacts remote holds and finds none of a store's local files.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  rmSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { recordsHere, storeFolderOf, pairOf } from "../../src/shell/store.ts";
import { ok } from "../../src/commons/result.ts";
import { runAttachCli, runFetchCli, runSendCli } from "../../src/shell/cli/remote.ts";
import { recordAnchor } from "../../src/shell/pairing.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import { suiteHome } from "./cli.ts";
import { recordsOf } from "./records.ts";

/** One machine: its greenline home and its code clone. */
export interface Machine {
  readonly name: string;
  readonly home: string;
  readonly root: string;
}

/** The world a test runs in: its folder, the code's bare remote and the artifacts' derived one. */
export interface World {
  readonly dir: string;
  readonly code: string;
  readonly artifacts: string;
}

/**
 * What every test of the slice made, which its teardown scans (the
 * overseer's read: one assertion every test runs): the machines, each
 * artifacts remote and each bundle.
 */
interface Made {
  readonly machines: Machine[];
  readonly remotes: Set<string>;
  readonly bundles: Set<string>;
}
const made: Made = { machines: [], remotes: new Set(), bundles: new Set() };

/**
 * Note a remote or a bundle a test made outside the fixture, for the scan.
 * @param path the bare remote's folder or the bundle's file
 * @param kind which it is
 */
export function scanned(path: string, kind: "remote" | "bundle" = "remote"): void {
  (kind === "remote" ? made.remotes : made.bundles).add(path);
}

/**
 * The scan every test of the slice runs at its end (the claim): each local
 * file of every machine's store found in any blob of any commit of every
 * artifacts remote and bundle the test made, none where the claim holds.
 * It forgets what it scanned.
 * @returns the local files found, by machine and path
 */
export function localLeaks(): readonly string[] {
  const machines = made.machines.splice(0);
  const remotes = [...made.remotes];
  const bundles = [...made.bundles];
  made.remotes.clear();
  made.bundles.clear();
  const found: string[] = [];
  for (const remote of remotes) found.push(...localFilesOnRemote(remote, machines));
  for (const bundle of bundles.filter((file) => existsSync(file))) {
    const unpacked = mkdtempSync(join(tmpdir(), "greenline-bundle-scan-"));
    try {
      execFileSync("git", ["init", "--quiet", "--bare", unpacked]);
      execFileSync("git", ["--git-dir", unpacked, "fetch", "--quiet", bundle, "+refs/*:refs/*"]);
      found.push(...localFilesOnRemote(unpacked, machines).map((leak) => `${bundle}: ${leak}`));
    } finally {
      rmSync(unpacked, { recursive: true, force: true });
    }
  }
  return found;
}

/** The settings a machine's workspace takes: one harness, its hooks off. */
const SETTINGS = { format: 1, targets: ["claude-code"], hooks: { git: false, adapters: false } };

/**
 * Run git in a folder, its author fixed, and return its output.
 * @param cwd where it runs
 * @param args its arguments
 * @returns its standard output
 */
export function git(cwd: string, ...args: readonly string[]): string {
  const ran = spawnSync(
    "git",
    ["-c", "user.name=Owner", "-c", "user.email=owner@example.com", ...args],
    { cwd, encoding: "utf8" },
  );
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
  return ran.stdout;
}

/**
 * Run a function on a machine: its greenline home named while it runs.
 * @param machine the machine
 * @param run the function
 * @returns what it returns
 */
export function on<T>(machine: Machine, run: () => T): T {
  const before = process.env["GREENLINE_HOME"];
  process.env["GREENLINE_HOME"] = machine.home;
  try {
    return run();
  } finally {
    process.env["GREENLINE_HOME"] = before;
  }
}

/**
 * A new world under the system's temporary folder: the code's bare remote,
 * whose derived artifacts address is `code-greenline.git` beside it.
 * @param dirs the test's folders, which its teardown removes
 * @returns the world
 */
export function world(dirs: string[]): World {
  const dir = mkdtempSync(join(tmpdir(), "greenline-remote-"));
  dirs.push(dir);
  const code = join(dir, "code.git");
  execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", code]);
  // A file remote filters as a forge does, so the partial clone's filter is used.
  git(code, "config", "uploadpack.allowFilter", "true");
  made.remotes.add(join(dir, "code-greenline.git"));
  return { dir, code, artifacts: join(dir, "code-greenline.git") };
}

/** A fresh home for a machine, below the test file's. */
function homeFor(name: string): string {
  const home = mkdtempSync(join(suiteHome(), `${name}-`));
  return home;
}

/**
 * The first machine: a repository whose settings are committed with their
 * pair and pushed to the code's remote, its records folder built.
 * @param at the world
 * @param name the machine's name
 * @returns the machine
 */
export function firstMachine(at: World, name = "a"): Machine {
  const root = join(at.dir, name);
  mkdirSync(root);
  const machine: Machine = { name, home: homeFor(name), root };
  made.machines.push(machine);
  git(root, "init", "--quiet", "-b", "main");
  git(root, "config", "user.name", "Owner");
  git(root, "config", "user.email", "owner@example.com");
  writeFileSync(join(root, ".greenline.json"), `${JSON.stringify(SETTINGS, null, 2)}\n`);
  writeFileSync(join(root, "README.md"), "# shelf\n");
  on(machine, () => recordsOf(root));
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  git(root, "remote", "add", "origin", at.code);
  git(root, "push", "--quiet", "-u", "origin", "main");
  // The next command records the anchor, as the owner's first command after the install does.
  anchored(machine);
  return machine;
}

/**
 * Another machine: a clone of the code's remote with a home of its own and
 * its records folder built there.
 * @param at the world
 * @param name the machine's name
 * @param options a shallow clone where asked
 * @returns the machine
 */
export function otherMachine(
  at: World,
  name: string,
  options: { readonly shallow?: boolean } = {},
): Machine {
  const root = join(at.dir, name);
  execFileSync("git", [
    "clone",
    "--quiet",
    ...(options.shallow === true ? ["--depth", "1", `file://${at.code}`] : [at.code]),
    root,
  ]);
  const machine: Machine = { name, home: homeFor(name), root };
  made.machines.push(machine);
  git(root, "config", "user.name", "Owner");
  git(root, "config", "user.email", "owner@example.com");
  on(machine, () => recordsOf(root));
  anchored(machine);
  return machine;
}

/** Record a machine's anchor, as the first command after the install's commit does. */
function anchored(machine: Machine): void {
  on(machine, () => {
    const settings = workspaceSettings(machine.root);
    if (settings !== undefined) recordAnchor(machine.root, settings);
  });
}

/**
 * The artifacts remote made by hand from a machine's store, as a forge's
 * repository the owner created and pushed the store's main to.
 * @param at the world
 * @param from the machine whose store's main is pushed
 */
export function artifactsFrom(at: World, from: Machine): void {
  if (!existsSync(at.artifacts))
    execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", at.artifacts]);
  git(at.artifacts, "config", "uploadpack.allowFilter", "true");
  const repository = on(from, () => join(storeOf(from), "repo.git"));
  execFileSync("git", ["--git-dir", repository, "push", "--quiet", at.artifacts, "main"], {
    env: { ...process.env, GREENLINE_WRITER: "1" },
  });
}

/**
 * A machine's store.
 * @param machine the machine
 * @returns the store's folder
 */
export function storeOf(machine: Machine): string {
  return on(machine, () => {
    const here = recordsHere(machine.root);
    if (here !== undefined) return here.store;
    const pair = pairOf(machine.root);
    if (pair === undefined) throw new Error(`${machine.root} is unpaired`);
    return storeFolderOf(machine.root, pair.signature);
  });
}

/**
 * Git in a machine's store's repository.
 * @param machine the machine
 * @param args the arguments
 * @returns the output
 */
export function storeGit(machine: Machine, ...args: readonly string[]): string {
  return execFileSync("git", ["--git-dir", join(storeOf(machine), "repo.git"), ...args], {
    encoding: "utf8",
    env: { ...process.env, GREENLINE_WRITER: "1" },
  });
}

/**
 * The branches a bare remote holds, each with its commit.
 * @param remote the remote's folder
 * @returns each branch's commit, by its name under `refs/heads/`
 */
export function branchesOf(remote: string): ReadonlyMap<string, string> {
  if (!existsSync(remote)) return new Map();
  const listed = git(
    remote,
    "for-each-ref",
    "--format=%(refname:short) %(objectname)",
    "refs/heads/",
  );
  return new Map(
    listed.split("\n").flatMap((line): [string, string][] => {
      const [name, commit] = line.trim().split(" ");
      return name === undefined || commit === undefined || name === "" ? [] : [[name, commit]];
    }),
  );
}

/**
 * Every path a bare remote's history holds, on every ref, with every blob
 * id each path ever held there (the overseer's read: an earlier version of
 * a file is never dropped from the scan).
 * @param remote the remote's folder
 * @returns each path's blob ids
 */
export function remoteHistory(remote: string): ReadonlyMap<string, ReadonlySet<string>> {
  const files = new Map<string, Set<string>>();
  if (!existsSync(remote)) return files;
  const commits = git(remote, "rev-list", "--all")
    .split("\n")
    .filter((line) => line !== "");
  for (const commit of commits)
    for (const entry of git(remote, "ls-tree", "-r", commit).split("\n")) {
      const match = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(entry);
      if (match?.[1] !== undefined && match[2] !== undefined)
        files.set(match[2], new Set([...(files.get(match[2]) ?? []), match[1]]));
    }
  return files;
}

/**
 * Every ref a bare remote holds, by its whole name.
 * @param remote the remote's folder
 * @returns the refs, sorted
 */
export function remoteRefs(remote: string): readonly string[] {
  if (!existsSync(remote)) return [];
  return git(remote, "for-each-ref", "--format=%(refname)")
    .split("\n")
    .filter((line) => line !== "")
    .sort();
}

/**
 * Every path a bare remote's history holds on any ref, each with one blob id.
 * @param remote the remote's folder
 * @returns a blob id by each path
 */
export function remoteFiles(remote: string): ReadonlyMap<string, string> {
  return new Map([...remoteHistory(remote)].map(([path, ids]) => [path, [...ids][0] ?? ""]));
}

/** A file's id as git would store it. */
function blobId(bytes: Buffer): string {
  return createHash("sha1")
    .update(Buffer.concat([Buffer.from(`blob ${String(bytes.length)}\0`), bytes]))
    .digest("hex");
}

/** Every file under a folder, by its path from the folder. */
function filesUnder(folder: string): readonly string[] {
  if (!existsSync(folder)) return [];
  const found: string[] = [];
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(folder, path));
    }
  };
  walk(folder);
  return found;
}

/**
 * The files of a store's local folder no remote may hold (N-77, section 5,
 * statement 3), by their ids: every file but the copies of the artifacts'
 * own files a hook reads, the pairing file and the lock bodies, and an
 * empty file, which names nothing.
 * @param store the store's folder
 * @returns each local file's id by its path from the local folder
 */
export function localFiles(store: string): ReadonlyMap<string, string> {
  const local = join(store, "local");
  const found = new Map<string, string>();
  for (const path of filesUnder(local)) {
    if (path === "pairing.json" || path.startsWith("locks/")) continue;
    const bytes = readFileSync(join(local, path));
    if (bytes.length === 0) continue;
    found.set(path, blobId(bytes));
  }
  return found;
}

/**
 * The scan of an artifacts remote against the machines' stores (J-254, the
 * claim): each local file a remote holds, by its path or its bytes.
 * @param remote the remote's folder
 * @param machines the machines whose stores are read
 * @returns the local files found there, none where the claim holds
 */
export function localFilesOnRemote(
  remote: string,
  machines: readonly Machine[],
): readonly string[] {
  const files = remoteHistory(remote);
  const ids = new Set([...files.values()].flatMap((each) => [...each]));
  const found: string[] = [];
  for (const machine of machines) {
    const store = storeOf(machine);
    for (const [path, id] of localFiles(store))
      if (ids.has(id) || files.has(`local/${path}`)) found.push(`${machine.name}: local/${path}`);
  }
  for (const path of files.keys()) if (path.startsWith("local/")) found.push(path);
  return found;
}

/** The forge's tool a test stands in: the folder to put first on the PATH, and the file of its calls. */
export interface ForgeTool {
  readonly bin: string;
  readonly calls: string;
}

/**
 * A stand-in for the forge's own tool on the PATH (ruling 27): a `gh` that
 * creates a repository as a bare one on disk under the folder given, reads
 * its visibility from a file beside it, and notes each call.
 * @param folder the folder the tool and its notes stand in
 * @param bare the folder a repository `owner/name` is made in as `<owner>/<name>.git`
 * @returns the folder to put first on the PATH, and the file of its calls
 */
export function forgeTool(folder: string, bare: string): ForgeTool {
  const bin = join(folder, "forge-bin");
  mkdirSync(bin, { recursive: true });
  const calls = join(folder, "forge-calls.txt");
  writeFileSync(
    join(bin, "gh"),
    [
      "#!/bin/sh",
      `echo "$*" >> "${calls}"`,
      'if [ "$1" = repo ] && [ "$2" = create ]; then',
      `  target="${bare}/$3.git"`,
      '  mkdir -p "$(dirname "$target")"',
      '  git init --quiet --bare -b main "$target" || exit 1',
      '  git --git-dir="$target" config uploadpack.allowFilter true',
      '  case " $* " in *" --private "*) echo "${GH_FIXTURE_CREATES:-PRIVATE}" > "$target.visibility" ;; *) echo PUBLIC > "$target.visibility" ;; esac',
      "  exit 0",
      "fi",
      'if [ "$1" = repo ] && [ "$2" = view ]; then',
      `  file="${bare}/$3.git.visibility"`,
      '  [ -f "$file" ] || { echo "no repository $3" >&2; exit 1; }',
      '  cat "$file"',
      "  exit 0",
      "fi",
      'echo "unknown call: $*" >&2',
      "exit 1",
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "gh"), 0o755);
  return { bin, calls };
}

/**
 * A checkout's change resumed on another machine (J-254; the tests J-249
 * left for this job): the checkout's code pushed to a code remote on disk,
 * which becomes its origin where it names none; its store attached to the
 * artifacts remote derived from it and sent; and another machine, a clone
 * of the code on the branch with a greenline home of its own, attached and
 * fetched, so its records folder holds the change as the first saved it.
 * The first machine's home is the one the process names.
 * @param root the first checkout's root, its change saved on the branch's twin
 * @param branch the branch the other machine works on
 * @param dirs the test's folders, which its teardown removes
 * @returns the other machine
 */
export function resumedElsewhere(root: string, branch: string, dirs: string[]): Machine {
  const dir = mkdtempSync(join(tmpdir(), "greenline-elsewhere-"));
  dirs.push(dir);
  const code = join(dir, "code.git");
  execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", code]);
  const origin = spawnSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" });
  if (origin.status === 0) git(root, "remote", "set-url", "origin", code);
  else git(root, "remote", "add", "origin", code);
  // The owner's own push of the code, which a strict clone's pre-push would hold for the landing's words.
  git(root, "push", "--quiet", "--no-verify", "origin", "--all");
  const first: Machine = {
    name: "first",
    home: process.env["GREENLINE_HOME"] ?? suiteHome(),
    root,
  };
  const at: World = { dir, code, artifacts: join(dir, "code-greenline.git") };
  made.remotes.add(at.artifacts);
  artifactsFrom(at, first);
  const quiet = { stdout: { write: () => undefined }, stderr: { write: () => undefined } };
  on(first, () => {
    if (runAttachCli(["--same-readers"], quiet, { cwd: root }) !== 0)
      throw new Error("the first machine did not attach");
    if (runSendCli([], quiet, { cwd: root }) !== 0)
      throw new Error("the first machine did not send");
  });
  const clone = join(dir, "elsewhere");
  execFileSync("git", ["clone", "--quiet", "-b", branch, code, clone]);
  git(clone, "config", "user.name", "Owner");
  git(clone, "config", "user.email", "owner@example.com");
  const other: Machine = { name: "elsewhere", home: homeFor("elsewhere"), root: clone };
  made.machines.push(other);
  on(other, () => {
    if (runAttachCli(["--same-readers"], quiet, { cwd: clone }) !== 0)
      throw new Error("the other machine did not attach");
    const fetched = runFetchCli([], quiet, {
      cwd: clone,
      installation: () => ok(fixtureInstallation()),
    });
    if (fetched !== 0) throw new Error("the other machine did not fetch");
  });
  return other;
}
