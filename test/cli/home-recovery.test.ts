/**
 * The claim of durable recovery (J-248, ruling 8): an install that dies part
 * way leaves a state the next `greenline init` or `greenline sync` repairs.
 * The install is stopped after each of its writes in turn, the project's
 * files, the store's first commit, the commit of the lock and the pairing
 * file, and the registration, and for each stop three things hold: the next
 * command finishes the install, the result equals an install that was never
 * stopped, and no file the owner edited is lost.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { InstallWrite } from "../../src/shell/cli/command-environment.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { fixtureInstallation, fixtureSkills } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const VERSION = "0.3.0";
const cleanup: string[] = [];
const originalHome = process.env["GREENLINE_HOME"];
afterEach(() => {
  process.env["GREENLINE_HOME"] = originalHome;
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

function scratch(prefix: string): string {
  const path = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(path);
  return path;
}

const git = (root: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** The owner's repository, its own lines in AGENTS.md, on a home of its own. */
function repository(): string {
  process.env["GREENLINE_HOME"] = scratch("greenline-recovery-home-");
  const root = scratch("greenline-recovery-");
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "# shelf\n");
  writeFileSync(join(root, "AGENTS.md"), "# The owner's rules\n\nKeep the shelf sorted.\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "the code");
  return root;
}

/** What stops an install: the write it stops after. */
class Stopped extends Error {
  readonly _tag = "Stopped" as const;
}

/** One CLI run's exit code and its output. */
interface Ran {
  readonly code: number;
  readonly out: string;
}

function run(cwd: string, args: readonly string[], stopAfter?: InstallWrite): Ran {
  const writer = new RecordingWriter();
  const code = runCli([...args, "--json"], writer.writer, VERSION, {
    cwd,
    version: VERSION,
    installation: fixtureInstallation({ skills: fixtureSkills }),
    afterInstallWrite: (write) => {
      if (write === stopAfter) throw new Stopped(write);
    },
  });
  return { code, out: writer.out };
}

/** Every file of the project but git's own, by its path, the pair's id and signature read apart. */
function projectFiles(root: string): ReadonlyMap<string, string> {
  const files = new Map<string, string>();
  const walk = (folder: string, prefix: string): void => {
    for (const name of readdirSync(folder)) {
      if (prefix === "" && name === ".git") continue;
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path, `${prefix}${name}/`);
      else files.set(`${prefix}${name}`, readFileSync(path, "utf8"));
    }
  };
  walk(root, "");
  const settings = files.get(".greenline.json");
  if (settings !== undefined)
    files.set(".greenline.json", settings.replace(/"pair": \{[^}]*\}/, '"pair": "<pair>"'));
  return files;
}

/** The store's main as files and the clone's registration. */
interface StoreAndRegistration {
  readonly tree: ReadonlyMap<string, string>;
  readonly registration: string;
}

/** The store's main as files, the pairing file read by its anchor alone, and the registration. */
function storeAndRegistration(root: string): StoreAndRegistration {
  const stores = join(process.env["GREENLINE_HOME"] ?? "", "stores");
  const [store] = readdirSync(stores);
  const artifacts = (...args: string[]): string =>
    execFileSync("git", [`--git-dir=${join(stores, store ?? "", "repo.git")}`, ...args], {
      encoding: "utf8",
    });
  const tree = new Map<string, string>();
  for (const path of artifacts("ls-tree", "-r", "--name-only", "refs/heads/main")
    .split("\n")
    .filter((line) => line !== "")) {
    const body = artifacts("cat-file", "blob", `refs/heads/main:${path}`);
    tree.set(path, path === "pairing.json" ? JSON.parse(body).anchor : body);
  }
  return { tree, registration: git(root, "config", "--local", "--get-regexp", "^hook\\.") };
}

const STOPS: readonly InstallWrite[] = ["files", "store", "lock", "registration"];

/** An install never stopped: its project's files and its store. */
interface Whole {
  readonly files: ReadonlyMap<string, string>;
  readonly store: StoreAndRegistration;
}

describe("J-248 the claim: an install stopped after each of its writes is repaired by the next command", () => {
  const whole = (() => {
    let cached: Whole | undefined;
    return () => {
      if (cached !== undefined) return cached;
      const root = repository();
      expect(run(root, ["init", "--yes"]).code).toBe(0);
      cached = { files: projectFiles(root), store: storeAndRegistration(root) };
      return cached;
    };
  })();

  for (const stop of STOPS)
    it(`finishes an install stopped after ${stop}, equal to one never stopped, the owner's edits kept`, () => {
      const never = whole();
      const root = repository();
      const stopped = run(root, ["init", "--yes"], stop);
      expect(stopped.code, stopped.out).toBe(1);
      // The owner goes on working while the install stands half done.
      writeFileSync(join(root, "README.md"), "# shelf\n\nThe owner's new line.\n");
      // A second init on what the stop left names sync, the repair.
      const again = run(root, ["init", "--yes"]);
      expect(again.code).toBe(1);
      expect(again.out).toContain("greenline sync");
      const repaired = run(root, ["sync"]);
      expect(repaired.code, repaired.out).toBe(0);
      const files = projectFiles(root);
      expect(files.get("README.md")).toBe("# shelf\n\nThe owner's new line.\n");
      expect(files.get("AGENTS.md")).toContain("Keep the shelf sorted.");
      const expected = new Map(never.files);
      expected.set("README.md", "# shelf\n\nThe owner's new line.\n");
      expect(files).toEqual(expected);
      expect(storeAndRegistration(root)).toEqual(never.store);
    });
});
