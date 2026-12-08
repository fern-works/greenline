/**
 * `greenline status` asks git each question once (J-308, rulings 2, 3 and 5):
 * the git processes of one status, counted through a wrapper first on the
 * path as `test/shell/remote/follow-cost.test.ts` counts a follow's, hold no
 * argument list twice, and a further open record in the folder adds at most
 * the read of its committed files. The reading is one status's alone: a file
 * changed or a commit made before a status is in what that status reads. No
 * test here asserts a time, since the machine's load decides it.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/shell/cli/runner.ts";
import { compileInstallation } from "../../src/shell/installation.ts";
import { bindCommitTo } from "../helpers/bindings.ts";
import { at, execGit } from "../helpers/records.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const VERSION = "0.1.0";
// The corpus's own installation, whose trigger rows the owes line reads the touched files against.
const compiled = compileInstallation(join(import.meta.dirname, "..", "..", "corpus"));
if (compiled._tag !== "ok") throw new Error("the corpus does not compile");
const installation = compiled.value;
const OPEN = "2026-12-07-count";
const cleanup: string[] = [];
afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

interface Repository {
  readonly root: string;
  readonly git: (...args: string[]) => string;
  /** Write files, stage everything and commit with this message. */
  readonly commit: (message: string, files: Readonly<Record<string, string>>) => void;
  readonly write: (path: string, text: string) => void;
}

/**
 * A real repository with greenline installed, on the branch of one open
 * change: the install committed, so the pair is anchored at the next
 * command, or left uncommitted as a first session leaves it, each commit
 * then staging its own files alone.
 */
function repository(install: "committed" | "uncommitted" = "committed"): Repository {
  const root = mkdtempSync(join(tmpdir(), "status-cost-"));
  cleanup.push(root);
  const git = (...args: string[]): string =>
    execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  const write = (path: string, text: string): void => {
    const file = at(root, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  };
  const commit = (message: string, files: Readonly<Record<string, string>>): void => {
    for (const [path, text] of Object.entries(files)) write(path, text);
    if (install === "committed") git("add", "--all");
    else git("add", "--", ...Object.keys(files));
    git("commit", "--quiet", "-m", message);
  };
  git("-c", "init.defaultBranch=main", "init", "--quiet");
  commit("the first commit", { "a.txt": "a\n" });
  const rec = new RecordingWriter();
  if (
    runCli(["init", "--yes"], rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installation,
    }) !== 0
  )
    throw new Error(`init failed: ${rec.err}`);
  if (install === "committed") commit("install greenline", {});
  git("checkout", "--quiet", "-b", `greenline/${OPEN}`);
  write(`ledger/${OPEN}.md`, record());
  return { root, git, commit, write };
}

/** An open record at quick, its sections filled. */
function record(): string {
  return [
    "---",
    "mode: quick",
    "choice: accepted",
    'why: "the count"',
    "state: open",
    "---",
    "",
    "## frame",
    "x",
    "## plan",
    "x",
    "## anticipate",
    "none at quick",
    "## build",
    "x",
    "## review",
    "none at quick",
    "## verify",
    "x",
    "## close",
    "x",
    "",
  ].join("\n");
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function status(root: string, ...args: string[]): Run {
  const rec = new RecordingWriter();
  const code = runCli(["status", ...args], rec.writer, VERSION, {
    cwd: root,
    version: VERSION,
    installation,
    environment: {},
  });
  return { code, out: rec.out, err: rec.err };
}

/** The git processes a run starts, by their arguments, through a wrapper first on the path. */
function gitCalls(run: () => void): readonly string[] {
  const bin = mkdtempSync(join(tmpdir(), "greenline-git-count-"));
  cleanup.push(bin);
  const log = join(bin, "calls.log");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> "${log}"\nexec "${real}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  writeFileSync(log, "");
  const path = process.env["PATH"];
  process.env["PATH"] = `${bin}:${path ?? ""}`;
  try {
    run();
  } finally {
    process.env["PATH"] = path;
  }
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "");
}

/** Each argument list a run asked more than once, with how often. */
function repeated(calls: readonly string[]): readonly string[] {
  const asked = new Map<string, number>();
  for (const call of calls) asked.set(call, (asked.get(call) ?? 0) + 1);
  return [...asked].filter(([, count]) => count > 1).map(([call, count]) => `${count} x ${call}`);
}

/** Whether the clone is shallow, which the anchor's check asks before the install is committed. */
const SHALLOW = "rev-parse --is-shallow-repository";

/** The read of a change's committed files, by its bound commits. */
const COMMITTED = /^log --no-walk=unsorted --ignore-missing --format= --name-only /;

/** A repository whose open change has commits bound to it, its status run once so the next writes nothing. */
function settled(commits: number, install: "committed" | "uncommitted" = "committed"): Repository {
  const repo = repository(install);
  for (let n = 1; n <= commits; n += 1) {
    repo.commit(`commit ${n}`, { [`src/file${n}.ts`]: `${n}\n` });
    bindCommitTo(repo.root, OPEN);
  }
  status(repo.root);
  return repo;
}

/** Open one more record in the folder, with one commit of the branch bound to it. */
function further(repo: Repository, id: string): void {
  repo.commit(`the work of ${id}`, { [`src/${id}.ts`]: `${id}\n` });
  bindCommitTo(repo.root, id);
  repo.write(`ledger/${id}.md`, record());
}

describe("J-308 S1 a status asks git each question once", () => {
  it("asks no argument list twice with one change open and commits bound to it", () => {
    const { root } = settled(3);
    const calls = gitCalls(() => status(root));
    expect(calls.filter((call) => COMMITTED.test(call))).toHaveLength(1);
    expect(repeated(calls)).toEqual([]);
  });

  it("repeats nothing of its own before the install is committed, where the anchor's check asks ahead of it", () => {
    // The command looks for the pair's anchor before its own writes and asks whether the clone is shallow;
    // the status's reading begins after those writes (ruling 3), so its history reader asks that one again.
    const { root } = settled(3, "uncommitted");
    const calls = gitCalls(() => status(root));
    // Twice and no more: the anchor's ask, and the status's one.
    expect(calls.filter((call) => call === SHALLOW)).toHaveLength(2);
    expect(repeated(calls.filter((call) => call !== SHALLOW))).toEqual([]);
  });

  it("asks none twice in its other forms, --all, --change and --json", () => {
    const { root } = settled(2);
    for (const args of [["--all"], ["--change", OPEN], ["--json"]]) {
      let run: Run | undefined;
      const calls = gitCalls(() => {
        run = status(root, ...args);
      });
      // The form ran to its end and read the change's committed files, once.
      expect(run?.code, args.join(" ")).toBe(0);
      expect(
        calls.filter((call) => COMMITTED.test(call)),
        args.join(" "),
      ).toHaveLength(1);
      expect(repeated(calls), args.join(" ")).toEqual([]);
    }
  });

  it("starts at most one more process for a further open record, the read of its committed files", () => {
    const repo = settled(2);
    const one = gitCalls(() => status(repo.root));
    const ids = ["2026-12-07-second", "2026-12-07-third", "2026-12-07-fourth"];
    for (const id of ids) further(repo, id);
    status(repo.root);
    const four = gitCalls(() => status(repo.root));
    expect(repeated(four)).toEqual([]);
    expect(four.filter((call) => COMMITTED.test(call))).toHaveLength(1 + ids.length);
    expect(four.length - one.length).toBeLessThanOrEqual(ids.length);
  });
});

describe("J-308 S1 a status reads the working tree and the commits as they stand when it runs", () => {
  it("names what a file changed before it owes, where the status before it named none", () => {
    const repo = settled(1);
    const before = status(repo.root);
    expect(before.out).not.toContain("a readme file touched");
    repo.write("README.md", "# the count\n");
    const after = status(repo.root);
    expect(after.out).toContain("a readme file touched");
  });

  it("reads a commit made before it among the change's committed files", () => {
    const repo = settled(1);
    const before = JSON.parse(status(repo.root, "--json").out);
    expect(before.changes.current[0].commits.files).toEqual(["src/file1.ts"]);
    repo.commit("the docs", { "README.md": "# the count\n" });
    // Bound by hand, as a hook binds a session's commit: late binding ties a commit by its second
    // where no `greenline open` noted the change's start, and this one may fall in the record's.
    bindCommitTo(repo.root, OPEN);
    const after = status(repo.root, "--json");
    expect(JSON.parse(after.out).changes.current[0].commits.files).toEqual([
      "README.md",
      "src/file1.ts",
    ]);
    // The owes line reads the commit's file too, with a clean working tree.
    expect(status(repo.root).out).toContain("a readme file touched");
  });
});
