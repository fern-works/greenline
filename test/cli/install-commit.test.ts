/**
 * The install's commit (J-300, rulings 2 and 3; the run j295t-upgrade, whose
 * change closed with the 190 installed files of `greenline init`
 * uncommitted): on a team install the writer refuses the move to `done`
 * while the installed files GL0115 counts are uncommitted, its line naming
 * the count and the places as `init` names them, `install-commit`; a
 * personal install, a committed install, and a landing's answer saved into
 * a record already done are never held by it; and `greenline status
 * --change` prints GL0115 as the plain status does. Each on a real
 * repository the real `init` installed into.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installCommitVerdict } from "../../src/core/git-hooks.ts";
import { installedPlaces } from "../../src/core/store.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { runStatus } from "../../src/shell/cli/status.ts";
import { changeChecks } from "../../src/shell/inspect/ledger.ts";
import { recordsHere } from "../../src/shell/store.ts";
import { uncommittedInstallation } from "../../src/shell/code-tree.ts";
import { fixtureInstallation, fixtureSkills } from "../fixtures/corpus.ts";
import { local, recordsOf, save, savedRecord, writeRecords } from "../helpers/records.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const VERSION = "0.3.0";
const ID = "2026-12-02-shelf-a1b2";
const RECORD = `ledger/${ID}.md`;
const cleanup: string[] = [];
afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

const git = (root: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** A repository holding the owner's code in one commit. */
function repository(): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-install-commit-"));
  cleanup.push(root);
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "# shelf\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "the code");
  return root;
}

/** One CLI run's exit and its two streams. */
function run(cwd: string, args: readonly string[]) {
  const writer = new RecordingWriter();
  const code = runCli([...args], writer.writer, VERSION, {
    cwd,
    version: VERSION,
    installation: fixtureInstallation({ skills: fixtureSkills }),
  });
  return { code, out: writer.out, err: writer.err };
}

/** A repository the real `init` installed into, the team's or one developer's, its install left uncommitted. */
function installed(layout: "team" | "personal" = "team"): string {
  const root = repository();
  const ran = run(root, ["init", "--yes", ...(layout === "personal" ? ["--personal"] : [])]);
  expect(ran.code, ran.out + ran.err).toBe(0);
  return root;
}

/** The quick record's steps a done record keeps whole (J-271, ruling 2). */
const STEPS = [
  ["plan", "the shelf's index by author"],
  ["anticipate", "none at quick"],
  ["build", "the index and the search"],
  ["review", "none at quick"],
  ["verify", "the search finds the author's books"],
] as const;

/** A quick change record, open or done with every line and section its mode owes. */
function record(state: "open" | "done", extra: readonly string[] = []): string {
  const done = state === "done";
  return [
    "---",
    "mode: quick",
    "choice: owner",
    'why: "the shelf finds books by author"',
    `state: ${state}`,
    "floors: none",
    "ground: branch",
    ...(done
      ? [
          'agent: "claude-code/opus"',
          "skills: [frame, build, verify, close]",
          'outcome: "The shelf finds books by author."',
        ]
      : []),
    ...extra,
    "---",
    "",
    "## frame",
    "",
    "find a book by its author",
    "",
    ...(done ? STEPS.flatMap(([step, line]) => [`## ${step}`, "", line, ""]) : []),
    ...(done ? ["## close", "", "the checks green", ""] : []),
  ].join("\n");
}

/** Write the change's record in the records folder and save it with `greenline save`. */
function saveRecord(root: string, text: string) {
  writeRecords(root, RECORD, text);
  return save(root);
}

/** Commit every file the install wrote, as the change's last code commit carries them. */
function commitInstall(root: string): void {
  git(root, "add", "-A");
  git(root, "commit", "--quiet", "-m", "the shelf finds books by author, with the install");
}

describe("J-300 S1 the writer's install-commit door", () => {
  it("refuses the move to done on a team install while its files are uncommitted, naming the count and the places as init names them", () => {
    const root = installed();
    expect(saveRecord(root, record("open")).code).toBe(0);
    const reading = uncommittedInstallation(root);
    if (reading.kind !== "files") throw new Error("git could not say");
    const files = [...reading.workspace, ...reading.outside];
    expect(files.length).toBeGreaterThan(1);
    const refused = saveRecord(root, record("done"));
    expect(refused.code).toBe(2);
    expect(refused.err.split("\n")[0]).toBe(
      `the change cannot be marked done yet: ${RECORD} sets state: done, and the install's ${files.length} files that differ from HEAD, which GL0115 counts, are uncommitted: .greenline.json, .agents/, .claude/, .codex/hooks.json, .dsh/hooks/greenline.json, AGENTS.md, CLAUDE.md, agents/openai.yaml; commit them with the change's work, in its last code commit before the landing or, where the change has landed, in one commit of their own after it, then save again; greenline commits nothing; install-commit, greenline's writer`,
    );
    // The refused save commits nothing: the twin keeps the record open.
    expect(savedRecord(root, ID)).toContain("state: open");
  });

  it("saves done once the install is committed with the change's work", () => {
    const root = installed();
    expect(saveRecord(root, record("open")).code).toBe(0);
    commitInstall(root);
    const saved = saveRecord(root, record("done"));
    expect(saved.code, saved.err).toBe(0);
    expect(savedRecord(root, ID)).toContain("state: done");
  });

  it("refuses again while one installed file differs from HEAD after the install's commit, as sync or a connector leaves it", () => {
    const root = installed();
    commitInstall(root);
    writeFileSync(join(root, "AGENTS.md"), "# the owner's own\n");
    const refused = saveRecord(root, record("done"));
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      "and the install's 1 file that differs from HEAD, which GL0115 counts, is uncommitted: AGENTS.md; commit it with the change's work, in its last code commit before the landing or, where the change has landed, in one commit of its own after it, then save again;",
    );
    expect(refused.err).toMatch(/; install-commit, greenline's writer\n/);
  });

  it("never holds a personal install, whose files are named in the clone's exclude file", () => {
    const root = installed("personal");
    const saved = saveRecord(root, record("done"));
    expect(saved.code, saved.err).toBe(0);
  });

  it("never holds a personal install even where git lists its files, the exclude file's lines gone, as the personal GL0115 names them", () => {
    const root = installed("personal");
    writeFileSync(join(root, ".git", "info", "exclude"), "");
    const reading = uncommittedInstallation(root);
    if (reading.kind !== "files") throw new Error("git could not say");
    // Git lists the install's files, so the team's door would hold this save.
    expect(reading.workspace.length + reading.outside.length).toBeGreaterThan(1);
    const saved = saveRecord(root, record("done"));
    expect(saved.code, saved.err).toBe(0);
    expect(savedRecord(root, ID)).toContain("state: done");
  });

  /** A worktree on the change's branch whose record is set done unsaved, then its code folder removed. */
  function releasedWorktree(root: string): void {
    const tree = join(mkdtempSync(join(tmpdir(), "greenline-install-commit-tree-")), "tree");
    cleanup.push(join(tree, ".."));
    git(root, "worktree", "add", "--quiet", "-b", `greenline/${ID}`, tree);
    recordsOf(tree);
    writeRecords(tree, RECORD, record("done"));
    rmSync(tree, { recursive: true, force: true });
  }

  /** The record as the change's own twin holds it, read from the store's repository; none where it holds none. */
  function onTwin(root: string): string {
    const here = recordsHere(root);
    if (here === undefined) throw new Error("no records folder");
    try {
      return execFileSync(
        "git",
        [`--git-dir=${join(here.store, "repo.git")}`, "show", `twin/greenline/${ID}:${RECORD}`],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
    } catch {
      return "";
    }
  }

  /** The records a release kept aside as refused. */
  function keptAside(root: string): readonly string[] {
    const released = local(root, "released");
    return existsSync(released)
      ? readdirSync(released, { recursive: true })
          .map(String)
          .filter((path) => path.endsWith(".md"))
      : [];
  }

  it("never holds a released checkout's done record against another twin's install, its own code folder gone", () => {
    const root = installed();
    commitInstall(root);
    releasedWorktree(root);
    // An installed file of the live checkout, on main, differs from HEAD.
    writeFileSync(join(root, "AGENTS.md"), "# the owner's own\n");
    const saved = save(root);
    expect(saved.code, saved.err).toBe(0);
    expect(keptAside(root)).toEqual([]);
    expect(onTwin(root)).toContain("state: done");
  });

  it("holds a released checkout's done record where the live checkout's code stands on its own twin, the change's tree", () => {
    const root = installed();
    commitInstall(root);
    releasedWorktree(root);
    git(root, "worktree", "prune");
    writeFileSync(join(root, "AGENTS.md"), "# the owner's own\n");
    git(root, "checkout", "--quiet", `greenline/${ID}`);
    save(root);
    expect(keptAside(root)).toEqual([expect.stringContaining(`${ID}.md`)]);
    expect(onTwin(root)).not.toContain("state: done");
  });

  it("never holds a landing's answer saved into a record already done, after the install changed (J-271, ruling 5)", () => {
    const root = installed();
    commitInstall(root);
    expect(saveRecord(root, record("done")).code).toBe(0);
    // An installed file the owner changed after the done save, as `init --team` or `sync` would leave it.
    writeFileSync(join(root, "AGENTS.md"), "# the owner's own\n");
    const answered = saveRecord(root, record("done", ['landing: "merge it, the owner"']));
    expect(answered.code, answered.err).toBe(0);
    expect(savedRecord(root, ID)).toContain('landing: "merge it, the owner"');
  });
});

describe("J-300 S1 the resume view names the install's files", () => {
  it("prints GL0115 in greenline status --change as the plain status does, and not once the install is committed", () => {
    const root = installed();
    expect(saveRecord(root, record("open")).code).toBe(0);
    const plain = run(root, ["status"]);
    const resume = run(root, ["status", "--change", ID]);
    const gl0115 = (text: string) => text.split("\n").filter((line) => line.includes("GL0115"));
    expect(gl0115(plain.out + plain.err)).toHaveLength(1);
    expect(gl0115(resume.out + resume.err)).toEqual(gl0115(plain.out + plain.err));
    commitInstall(root);
    const after = run(root, ["status", "--change", ID]);
    expect(gl0115(after.out + after.err)).toEqual([]);
  });

  it("leaves GL0115 out of the inspector's change page, a warning of the workspace's and not the change's", () => {
    const root = installed();
    expect(saveRecord(root, record("open")).code).toBe(0);
    const installation = fixtureInstallation({ skills: fixtureSkills });
    const env = { cwd: root, version: VERSION, installation };
    const codes = (request: Parameters<typeof runStatus>[1]) =>
      runStatus(env, request).diagnostics.map((note) => note.code);
    expect(codes({ view: "resume", change: ID })).toContain("GL0115");
    expect(codes({ view: "resume", change: ID, install: false })).not.toContain("GL0115");
    const page = changeChecks(root, env, ID, () => new Map());
    expect(page?.notes.map((note) => note.code)).not.toContain("GL0115");
  });
});

describe("J-300 S1 installCommitVerdict and installedPlaces", () => {
  it("allows where nothing installed is uncommitted", () => {
    expect(installCommitVerdict(ID, [])).toEqual({ kind: "allow" });
  });

  it("names the settings file first only where it is among the files, a folder of one file by its path", () => {
    expect(installedPlaces([".claude/skills/a/SKILL.md", "AGENTS.md"])).toEqual([
      ".claude/skills/a/SKILL.md",
      "AGENTS.md",
    ]);
    expect(
      installedPlaces([".claude/a.md", ".claude/b.md", ".greenline.json", "AGENTS.md"]),
    ).toEqual([".greenline.json", ".claude/", "AGENTS.md"]);
  });
});
