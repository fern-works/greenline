import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { commitsOfChanges, type GitHistory } from "../../src/core/change-history.ts";
import { commitTreeId } from "../../src/shell/code-tree.ts";
import { changedFiles, codeCommitsSince, readGitHistory } from "../../src/shell/git-history.ts";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { bindCommitTo } from "../helpers/bindings.ts";
import { gitWorkspace } from "../helpers/records.ts";

const cleanup: string[] = [];

interface Repository {
  readonly root: string;
  readonly git: (...args: string[]) => string;
  /**
   * Write files, stage everything and commit with this message, bound to the
   * change named, as a binder binds it (J-252, ruling 14); returns the new commit.
   */
  readonly commit: (
    message: string,
    files: Readonly<Record<string, string | null>>,
    change?: string,
  ) => string;
}

/** A workspace of its own, paired and its records folder built, so a commit can be bound to a change. */
function repository(): Repository {
  const root = gitWorkspace("git-history-");
  cleanup.push(root);
  const git = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  const commit = (
    message: string,
    files: Readonly<Record<string, string | null>>,
    change?: string,
  ): string => {
    for (const [path, content] of Object.entries(files)) {
      const full = join(root, path);
      if (content === null) rmSync(full);
      else {
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, content);
      }
    }
    git("add", "--all");
    git("commit", "--quiet", "--allow-empty", "-m", message);
    return change === undefined ? git("rev-parse", "HEAD") : bindCommitTo(root, change);
  };
  return { root, git, commit };
}

function read(root: string): Extract<GitHistory, { kind: "read" }> {
  const history = readGitHistory(root);
  if (history.kind !== "read") throw new Error(`history is ${history.why}: ${history.detail}`);
  return history;
}

/** The settings file, the one file of greenline's own standing in every project, which no change's files count (J-250). */
const GUIDE = ".greenline.json";

/** The settings file's text with a note of the test's beside its fields, its pair kept, so a commit changes it. */
function guide(root: string, note: string): string {
  const settings = z.looseObject({}).parse(JSON.parse(readFileSync(join(root, GUIDE), "utf8")));
  return `${JSON.stringify({ ...settings, note }, null, 2)}\n`;
}

afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("the history reader", () => {
  it("S5 one pass gives each commit's hash, parents, the change its binding names and the paths it touched, newest first", () => {
    const { root, git, commit } = repository();
    const first = commit(
      "one",
      { "a.txt": "a\n", "gone.txt": "g\n", [GUIDE]: guide(root, "w") },
      "2026-10-04-w",
    );
    const second = commit("two", { [GUIDE]: guide(root, "r"), "b c.txt": "b\n" }, "2026-10-04-x");
    const third = commit("three", { "gone.txt": null, "a.txt": "a2\n" });
    expect(read(root)).toEqual({
      kind: "read",
      head: third,
      commits: [
        {
          hash: third,
          parents: [second],
          changes: [],
          paths: [
            { status: "M", path: "a.txt" },
            { status: "D", path: "gone.txt" },
          ],
        },
        {
          hash: second,
          parents: [first],
          changes: ["2026-10-04-x"],
          paths: [
            { status: "M", path: GUIDE },
            { status: "A", path: "b c.txt" },
          ],
        },
        {
          hash: first,
          parents: [],
          changes: ["2026-10-04-w"],
          paths: [
            { status: "A", path: GUIDE },
            { status: "A", path: "a.txt" },
            { status: "A", path: "gone.txt" },
          ],
        },
      ],
    });
    expect(git("rev-parse", "HEAD")).toBe(third);
  });

  it("J-252 a commit whose message types a change's line and that no binding ties names no change", () => {
    const { root, commit } = repository();
    const bound = commit("bound", { "a.txt": "a\n" }, "2026-10-04-w");
    const typed = commit("typed\n\nGreenline-Change: 2026-10-04-x", { "b.txt": "b\n" });
    expect(read(root).commits.map((each) => [each.hash, each.changes])).toEqual([
      [typed, []],
      [bound, ["2026-10-04-w"]],
    ]);
  });

  it("S5 a rename reads as the old path deleted and the new one added", () => {
    const { root, git, commit } = repository();
    commit("one", { "old/name.txt": "the same content\n" }, "2026-10-04-w");
    mkdirSync(join(root, "new"));
    git("mv", "old/name.txt", "new/name.txt");
    git("commit", "--quiet", "-m", "move");
    expect(read(root).commits[0]?.paths).toEqual([
      { status: "A", path: "new/name.txt" },
      { status: "D", path: "old/name.txt" },
    ]);
  });

  it("S5 the root commit's paths are read whatever the owner's log.showRoot says", () => {
    const { root, git, commit } = repository();
    git("config", "log.showRoot", "false");
    commit("one", { "a.txt": "a\n", [GUIDE]: guide(root, "w") }, "2026-10-04-w");
    expect(read(root).commits[0]?.paths).toEqual([
      { status: "A", path: GUIDE },
      { status: "A", path: "a.txt" },
    ]);
  });

  it("S5 a merge lists its parents and no paths", () => {
    const { root, git, commit } = repository();
    commit("one", { "a.txt": "a\n" }, "2026-10-04-w");
    git("checkout", "--quiet", "-b", "side");
    const side = commit("side", { "s.txt": "s\n" });
    git("checkout", "--quiet", "-");
    const main = commit("main", { "m.txt": "m\n" });
    git("merge", "--quiet", "--no-edit", "side");
    const [merge] = read(root).commits;
    expect(merge).toMatchObject({ parents: [main, side], paths: [] });
  });

  it("S5 reading history writes nothing in the owner's repository", () => {
    const { root, git, commit } = repository();
    commit("one", { "a.txt": "a\n" });
    writeFileSync(join(root, "untracked.txt"), "u\n");
    const index = readFileSync(join(root, ".git", "index"));
    const objects = git("count-objects", "-v");
    const status = git("status", "--porcelain");
    read(root);
    expect(readFileSync(join(root, ".git", "index")).equals(index)).toBe(true);
    expect(git("count-objects", "-v")).toBe(objects);
    expect(git("status", "--porcelain")).toBe(status);
  });

  it("J-249 history is read only from the first commit a binding ties to a change", () => {
    const { root, commit } = repository();
    commit("before", { "a.txt": "a\n" });
    commit("also before", { "b.txt": "b\n" });
    const opens = commit("opens", { "x.txt": "x\n" }, "2026-10-04-x");
    const after = commit("after", { "a.txt": "a2\n" });
    expect(read(root).commits.map((each) => each.hash)).toEqual([after, opens]);
  });

  it("J-249 a first bound commit on a branch bounds the history from there, the merge included", () => {
    const { root, git, commit } = repository();
    commit("base", { "a.txt": "a\n" });
    git("checkout", "--quiet", "-b", "side");
    const opens = commit("opens", { "x.txt": "x\n" }, "2026-10-04-x");
    git("checkout", "--quiet", "-");
    const main = commit("main", { "m.txt": "m\n" });
    git("merge", "--quiet", "--no-edit", "side");
    const merge = git("rev-parse", "HEAD");
    expect(new Set(read(root).commits.map((each) => each.hash))).toEqual(
      new Set([merge, main, opens]),
    );
  });

  it("J-249 a history no binding ties to a change reads no commit", () => {
    const { root, commit } = repository();
    commit("one", { "a.txt": "a\n" });
    const head = commit("two", { [GUIDE]: guide(root, "guide") });
    expect(readGitHistory(root)).toEqual({ kind: "read", head, commits: [] });
  });

  it("S5 a repository with no commit has a readable, empty history", () => {
    const { root } = repository();
    expect(readGitHistory(root)).toEqual({ kind: "read", head: undefined, commits: [] });
  });
});

describe("the files that changed after a commit", () => {
  it("J-250 S1 between two commits: every path that differs, the settings file left out", () => {
    const { root, commit } = repository();
    const from = commit("one", { "a.txt": "a\n", "gone.txt": "g\n" });
    const to = commit("two", {
      "a.txt": "a2\n",
      "b c.txt": "b\n",
      "gone.txt": null,
      [GUIDE]: guide(root, "x"),
    });
    expect(changedFiles(root, from, { kind: "commit", hash: to })).toEqual({
      kind: "files",
      files: ["a.txt", "b c.txt", "gone.txt"],
    });
  });

  it("J-250 S1 between two commits and against the working tree, the project's old greenline folder left out (ruling 26, N-78)", () => {
    const { root, commit } = repository();
    const from = commit("one", { "a.txt": "a\n", ".greenline/ledger/2026-10-04-a.md": "one\n" });
    const to = commit("two", {
      "a.txt": "a2\n",
      ".greenline/ledger/2026-10-04-a.md": "two\n",
      ".greenline/visuals/map/one.visual.json": "{}\n",
    });
    expect(changedFiles(root, from, { kind: "commit", hash: to })).toEqual({
      kind: "files",
      files: ["a.txt"],
    });
    writeFileSync(join(root, ".greenline", "ledger", "2026-10-04-a.md"), "three\n");
    expect(changedFiles(root, to, { kind: "working-tree" })).toEqual({ kind: "files", files: [] });
  });

  it("S6 against the working tree: changed and untracked files, never an ignored one, and the index is not written", () => {
    const { root, git, commit } = repository();
    const from = commit("one", { "a.txt": "a\n", "same.txt": "s\n", ".gitignore": "*.log\n" });
    writeFileSync(join(root, "a.txt"), "a2\n");
    // Same bytes, older time: git would refresh this entry in the index if it took its optional lock.
    utimesSync(join(root, "same.txt"), new Date(2020, 0, 1), new Date(2020, 0, 1));
    writeFileSync(join(root, "new.txt"), "n\n");
    writeFileSync(join(root, "noise.log"), "l\n");
    const index = readFileSync(join(root, ".git", "index"));
    expect(changedFiles(root, from, { kind: "working-tree" })).toEqual({
      kind: "files",
      files: ["a.txt", "new.txt"],
    });
    expect(readFileSync(join(root, ".git", "index")).equals(index)).toBe(true);
    expect(git("status", "--porcelain")).toContain("new.txt");
  });

  it("S6 a commit git does not hold answers unknown", () => {
    const { root, commit } = repository();
    commit("one", { "a.txt": "a\n" });
    expect(changedFiles(root, "0".repeat(40), { kind: "working-tree" })).toMatchObject({
      kind: "unknown",
    });
  });
});

describe("history that cannot say", () => {
  it("S5 a shallow clone answers unknown", () => {
    const { root, commit } = repository();
    commit("one", { "a.txt": "a\n" });
    commit("two", { "a.txt": "b\n" });
    const clone = mkdtempSync(join(tmpdir(), "git-history-shallow-"));
    cleanup.push(clone);
    execFileSync("git", ["clone", "--quiet", "--depth", "1", `file://${root}`, clone]);
    expect(readGitHistory(clone)).toEqual({
      kind: "unknown",
      why: "shallow",
      detail: "the clone is shallow",
    });
  });

  it("S5 a directory that is not a repository answers unknown", () => {
    const plain = mkdtempSync(join(tmpdir(), "git-history-plain-"));
    cleanup.push(plain);
    expect(readGitHistory(plain)).toMatchObject({ kind: "unknown", why: "not-a-repository" });
  });

  it("S5 a log git cannot finish answers unknown", () => {
    const { root, git, commit } = repository();
    commit("one", { "a.txt": "a\n" }, "2026-10-04-w");
    commit("two", { "b.txt": "b\n" });
    // A tree the log needs goes missing, as in a broken clone; the commits themselves remain.
    const tree = git("rev-parse", "HEAD~1^{tree}");
    rmSync(join(root, ".git", "objects", tree.slice(0, 2), tree.slice(2)));
    expect(readGitHistory(root)).toMatchObject({ kind: "unknown", why: "unreadable" });
  });

  it("S5 a git that cannot run answers unknown", () => {
    const { root } = repository();
    const path = process.env["PATH"];
    process.env["PATH"] = "";
    try {
      expect(readGitHistory(root)).toMatchObject({ kind: "unknown", why: "no-git" });
    } finally {
      process.env["PATH"] = path;
    }
  });
});

describe("a change's commits in a real repository", () => {
  it("J-252 a commit a binding ties is found, and one with a typed change line and none is not", () => {
    const { root, commit } = repository();
    const id = "2026-10-04-fix";
    commit("start", { "a.txt": "a\n" });
    commit(`typed\n\nGreenline-Change: ${id}`, { "b.txt": "b\n" });
    const bound = commit("the fix", { "src/fix.ts": "f\n" }, id);
    expect(commitsOfChanges(readGitHistory(root), [id]).get(id)).toEqual({
      kind: "known",
      commits: [{ hash: bound, shared: false }],
      files: ["src/fix.ts"],
    });
  });
});

describe("J-89 S2 the commits of code since a check's commit", () => {
  it("lists the commits HEAD reaches after the commit that change code, newest first, a commit of greenline's files alone left out, with the oldest's code tree", () => {
    const { root, commit } = repository();
    const checked = commit("one", { "a.txt": "a\n", [GUIDE]: guide(root, "x") });
    const letter = commit("the letter", { "src/letter.ts": "l\n" });
    commit("the guide", { [GUIDE]: guide(root, "x, built") });
    const fine = commit("the fine", { "src/fine.ts": "f\n" });
    const since = codeCommitsSince(root, checked);
    expect(since).toEqual({
      kind: "commits",
      hashes: [fine, letter],
      oldestTree: commitTreeId(root, letter),
    });
    expect(codeCommitsSince(root, fine)).toEqual({
      kind: "commits",
      hashes: [],
      oldestTree: undefined,
    });
  });

  it("reads every commit of code for a run that recorded no commit, and none in a repository with no commit", () => {
    const empty = repository();
    expect(codeCommitsSince(empty.root, null)).toEqual({
      kind: "commits",
      hashes: [],
      oldestTree: undefined,
    });
    const { root, commit } = repository();
    const first = commit("one", { "a.txt": "a\n" });
    commit("the guide", { [GUIDE]: guide(root, "x") });
    expect(codeCommitsSince(root, null)).toMatchObject({ kind: "commits", hashes: [first] });
  });

  it("J-250 S1 a commit of the project's old greenline folder alone is no commit of code (ruling 26, N-78)", () => {
    const { root, commit } = repository();
    const checked = commit("one", { "a.txt": "a\n" });
    commit("the old ledger", { ".greenline/ledger/2026-10-04-a.md": "one\n" });
    const code = commit("the code", {
      "src/a.ts": "a\n",
      ".greenline/ledger/2026-10-04-a.md": "two\n",
    });
    commit("the old ledger again", { ".greenline/ledger/2026-10-04-a.md": "three\n" });
    expect(codeCommitsSince(root, checked)).toEqual({
      kind: "commits",
      hashes: [code],
      oldestTree: commitTreeId(root, code),
    });
    expect(codeCommitsSince(root, null)).toMatchObject({
      kind: "commits",
      hashes: [code, checked],
    });
  });

  it("answers unknown for a commit HEAD no longer reaches", () => {
    const { root, git, commit } = repository();
    commit("one", { "a.txt": "a\n" });
    const replaced = commit("two", { "b.txt": "b\n" });
    git("reset", "--quiet", "--hard", "HEAD~1");
    commit("two again", { "b.txt": "b, again\n" });
    expect(codeCommitsSince(root, replaced)).toMatchObject({ kind: "unknown" });
  });
});
