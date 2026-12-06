/**
 * A store with twins left unmerged and a change landed, for the settle and
 * the second landing (J-265): a workspace, the record two twins change
 * apart, the commands as a test runs them, and readers of the store's twins.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { ok } from "../../src/commons/result.ts";
import { runLandCli } from "../../src/shell/cli/land.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { runSettleCli } from "../../src/shell/cli/settle.ts";
import { readyRecords } from "../../src/shell/save.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import { recordsHere, refValueOf } from "../../src/shell/store.ts";
import { treeFiles } from "../../src/shell/writer.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { bindCommitTo } from "./bindings.ts";
import { recordsOf, save, writeRecords } from "./records.ts";
import { RecordingWriter } from "./writer.ts";

/** The record two twins change apart. */
export const SHARED = "2026-11-24-shared";
/** Its path in the records folder. */
export const FILE: string = `ledger/${SHARED}.md`;
/** A change made on its own branch. */
export const ID = "2026-11-24-loans";
/** A change on the branch merged in. */
export const ALPHA = "2026-11-24-alpha";

/**
 * Run git in a folder as the owner.
 * @param root the folder
 * @param args git's arguments
 * @returns its output, trimmed
 */
export function git(root: string, ...args: string[]): string {
  const ran = spawnSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
  return ran.stdout.trim();
}

/**
 * A workspace with one commit on main and its records folder built.
 * @param dirs the folders the test removes, the workspace added
 * @returns its root
 */
export function workspace(dirs: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-settle-"));
  dirs.push(root);
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(
    join(root, ".greenline.json"),
    `${JSON.stringify({ format: 1, targets: ["claude-code"] })}\n`,
  );
  recordsOf(root);
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  return root;
}

/**
 * A change record, its frame's line ending in the words given.
 * @param id the change
 * @param words the frame's last words
 * @param state the record's state
 * @returns its text
 */
export function record(id: string, words = "", state = "open"): string {
  return [
    "---",
    "mode: quick",
    `state: ${state}`,
    `why: "the change ${id}"`,
    "choice: owner",
    "---",
    "",
    "## frame",
    "",
    `lend a book${words}`,
    "",
  ].join("\n");
}

/**
 * The follow every command runs.
 * @param root the workspace's root
 */
export function ready(root: string): void {
  const manifest = workspaceSettings(root);
  if (manifest === undefined) throw new Error("no settings");
  const done = readyRecords({
    root,
    manifest,
    line: () => fixtureInstallation().modes,
    installation: () => fixtureInstallation(),
  });
  if (done._tag === "err") throw done.error;
}

/** A command's exit and its two streams. */
export interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/**
 * `greenline settle` in a workspace.
 * @param root the workspace's root
 * @param args its arguments
 * @returns its exit and streams
 */
export function settle(root: string, args: readonly string[]): Run {
  const writer = new RecordingWriter();
  const code = runSettleCli(args, writer.writer, {
    cwd: root,
    installation: () => ok(fixtureInstallation()),
  });
  return { code, out: writer.out, err: writer.err };
}

/**
 * `greenline land` in a workspace.
 * @param root the workspace's root
 * @param args its arguments
 * @returns its exit and streams
 */
export function land(root: string, args: readonly string[]): Run {
  const writer = new RecordingWriter();
  const code = runLandCli(args, writer.writer, {
    cwd: root,
    installation: () => ok(fixtureInstallation()),
  });
  return { code, out: writer.out, err: writer.err };
}

/**
 * `greenline status`, or `greenline status --change <id>`, as the CLI prints it.
 * @param root the workspace's root
 * @param change the change, where the status is asked for one
 * @returns its text
 */
export function statusText(root: string, change?: string): string {
  const writer = new RecordingWriter();
  runCli(
    ["status", ...(change === undefined ? [] : ["--change", change])],
    writer.writer,
    "0.0.0",
    {
      cwd: root,
      version: "0.0.0",
      installation: fixtureInstallation(),
    },
  );
  return writer.out;
}

/**
 * The store a workspace's records folder is in.
 * @param root the workspace's root
 * @returns the store's folder
 */
export function storeOfRoot(root: string): string {
  const here = recordsHere(root);
  if (here === undefined) throw new Error(`${root} has no records folder`);
  return here.store;
}

/**
 * A twin's tip.
 * @param root the workspace's root
 * @param twin the twin
 * @returns its commit, none where it does not stand
 */
export function tip(root: string, twin: string): string | undefined {
  return refValueOf(storeOfRoot(root), `refs/heads/${twin}`);
}

/**
 * A twin's tip's parents, in order.
 * @param root the workspace's root
 * @param twin the twin
 * @returns the parents
 */
export function parentsOf(root: string, twin: string): readonly string[] {
  const listed = spawnSync(
    "git",
    ["--git-dir", join(storeOfRoot(root), "repo.git"), "rev-list", "--parents", "-n", "1", twin],
    { encoding: "utf8" },
  ).stdout.trim();
  return listed.split(" ").slice(1);
}

/**
 * A file's text on a twin, read from the store.
 * @param root the workspace's root
 * @param twin the twin
 * @param path the file's path in the tree
 * @returns its text, none where the twin holds none
 */
export function onTwin(root: string, twin: string, path: string): string | undefined {
  const at = tip(root, twin);
  const blob = at === undefined ? undefined : treeFiles(storeOfRoot(root), at).get(path);
  if (blob === undefined) return undefined;
  return spawnSync(
    "git",
    ["--git-dir", join(storeOfRoot(root), "repo.git"), "cat-file", "-p", blob],
    { encoding: "utf8" },
  ).stdout;
}

/**
 * The text a `git --git-dir ... show <rev>:<file> prints` step names, run as printed.
 * @param out the output that names the step
 * @returns what git printed
 */
export function shownBy(out: string): string {
  const step = /git --git-dir "([^"]+)" show (\S+?):(\S+) prints/.exec(out);
  if (step === null) throw new Error(`no command is named: ${out}`);
  const [, repository = "", commit = "", file = ""] = step;
  const shown = spawnSync("git", ["--git-dir", repository, "show", `${commit}:${file}`], {
    encoding: "utf8",
  });
  if (shown.status !== 0) throw new Error(shown.stderr);
  return shown.stdout;
}

/**
 * Two branches that changed records apart, merged by the code: `other`
 * writes each file by its title, `feature` by its year, and the follow on
 * `feature` leaves the twins unmerged.
 * @param root the workspace's root
 * @param files the records both change
 */
export function followLeft(root: string, files: readonly string[] = [FILE]): void {
  for (const file of files) writeRecords(root, file, record(SHARED));
  expect(save(root).code).toBe(0);
  git(root, "switch", "--quiet", "-c", "other");
  ready(root);
  for (const file of files) writeRecords(root, file, record(SHARED, " by its title"));
  writeRecords(root, `ledger/${ALPHA}.md`, record(ALPHA));
  expect(save(root).code).toBe(0);
  writeFileSync(join(root, "o.txt"), "o\n");
  git(root, "add", "o.txt");
  git(root, "commit", "--quiet", "-m", "other");
  bindCommitTo(root, ALPHA);
  git(root, "switch", "--quiet", "main");
  ready(root);
  git(root, "switch", "--quiet", "-c", "feature");
  ready(root);
  for (const file of files) writeRecords(root, file, record(SHARED, " by its year"));
  expect(save(root).code).toBe(0);
  git(root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
  ready(root);
}
