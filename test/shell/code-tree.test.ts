import { recordsAt, at, local } from "../helpers/records.ts";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  commitTreeByIndex,
  commitTreeId,
  commitTreeIds,
  headCommit,
  OncePerState,
  pinnedHead,
  readGit,
  withOneReading,
  withPinnedHead,
  workingTreeChanges,
  practiceFiles,
  recordedPracticeFiles,
  recordedWorkingTree,
  usePracticePayload,
  workingTreeId,
} from "../../src/shell/code-tree.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";

const roots: string[] = [];

interface Repository {
  readonly root: string;
  readonly git: (...args: string[]) => string;
}

function repository(): Repository {
  const root = mkdtempSync(join(tmpdir(), "code-tree-"));
  roots.push(root);
  const git = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  git("init", "--quiet");
  return { root, git };
}

function treeOf(root: string): string {
  const reading = workingTreeId(root);
  if (reading.kind !== "tree") throw new Error(reading.reason);
  return reading.id;
}

/** How many objects the repository's store holds, loose and packed. */
function objectCount(git: Repository["git"]): number {
  const output = git("count-objects", "-v");
  const field = (name: string): number =>
    Number(new RegExp(`^${name}: (\\d+)$`, "m").exec(output)?.[1] ?? Number.NaN);
  return field("count") + field("in-pack");
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("the tree id of the code", () => {
  it("J-250 S1 the working tree and the commit made of it give the same tree id, the settings file left out of both", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    writeFileSync(join(root, ".greenline.json"), '{"format":1}\n');
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const commit = git("rev-parse", "HEAD");
    expect(commitTreeId(root, commit)).toEqual({ kind: "tree", id: treeOf(root) });
    expect(headCommit(root)).toEqual({ kind: "commit", id: commit });
    // The commit's own tree holds the settings file, so the rule is what makes the two agree.
    expect(git("rev-parse", "HEAD^{tree}")).not.toBe(treeOf(root));
  });

  it("S4 a tracked file an ignore rule matches stays in the tree id, so working tree and commit still agree", () => {
    const { root, git } = repository();
    mkdirSync(join(root, ".vscode"));
    writeFileSync(join(root, ".vscode", "settings.json"), "{}\n");
    writeFileSync(join(root, ".gitignore"), ".vscode/\n");
    git("add", ".gitignore");
    git("add", "--force", ".vscode/settings.json");
    git("commit", "--quiet", "-m", "one");
    expect(commitTreeId(root, git("rev-parse", "HEAD"))).toEqual({
      kind: "tree",
      id: treeOf(root),
    });
    writeFileSync(join(root, ".vscode", "settings.json"), '{ "changed": true }\n');
    expect(commitTreeId(root, git("rev-parse", "HEAD"))).not.toEqual({
      kind: "tree",
      id: treeOf(root),
    });
  });

  it("J-250 S1 leaves the project's old greenline folder out of the code's tree, committed or written since (ruling 26, N-78)", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    mkdirSync(join(root, ".greenline", "ledger"), { recursive: true });
    writeFileSync(join(root, ".greenline", "ledger", "2026-10-04-a.md"), "record\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const commit = git("rev-parse", "HEAD");
    const before = treeOf(root);
    expect(commitTreeId(root, commit)).toEqual({ kind: "tree", id: before });
    expect(git("rev-parse", "HEAD^{tree}")).not.toBe(before);
    writeFileSync(join(root, ".greenline", "ledger", "2026-10-04-a.md"), "record, moved\n");
    expect(treeOf(root)).toBe(before);
  });

  it("J-250 S1 an older commit whose settings file changed later still has its tree id", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    writeFileSync(join(root, ".greenline.json"), '{"format":1}\n');
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const first = git("rev-parse", "HEAD");
    const before = treeOf(root);
    writeFileSync(join(root, ".greenline.json"), '{"format":1,"proceed":"quick"}\n');
    git("add", "--all");
    git("commit", "--quiet", "-m", "two");
    expect(commitTreeId(root, first)).toEqual({ kind: "tree", id: before });
  });

  it("J-250 S1 reading the tree id writes no file of greenline's own into git's object store", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    writeFileSync(join(root, ".greenline.json"), '{"format":1,"unique":"4e1c"}\n');
    const blob = git("hash-object", ".greenline.json");
    treeOf(root);
    expect(() =>
      execFileSync("git", ["cat-file", "-e", blob], { cwd: root, stdio: "ignore" }),
    ).toThrow();
  });

  it("S4 reading the working tree's id writes nothing into the owner's object store", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "--quiet", "-m", "one");
    writeFileSync(join(root, "untracked.txt"), "a token only this file holds 9c2e\n");
    writeFileSync(join(root, "a.txt"), "a, modified\n");
    const blob = git("hash-object", "untracked.txt");
    const before = objectCount(git);
    expect(workingTreeId(root).kind).toBe("tree");
    expect(objectCount(git)).toBe(before);
    expect(() =>
      execFileSync("git", ["cat-file", "-e", blob], { cwd: root, stdio: "ignore" }),
    ).toThrow();
  });

  it("S4 reading a commit's id writes nothing into the owner's object store", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    mkdirSync(recordsAt(root, "ledger"), { recursive: true });
    writeFileSync(recordsAt(root, "ledger", "r.md"), "one\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const before = objectCount(git);
    const reading = commitTreeId(root, git("rev-parse", "HEAD"));
    expect(reading.kind).toBe("tree");
    expect(objectCount(git)).toBe(before);
    // The tree without .greenline is a new tree, so had it been written the count would have moved.
    expect(reading).not.toEqual({ kind: "tree", id: git("rev-parse", "HEAD^{tree}") });
  });

  it("S4 a linked worktree reads its repository's store and gives the same ids, writing nothing", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "--quiet", "-m", "one");
    const worktree = mkdtempSync(join(tmpdir(), "code-tree-worktree-"));
    roots.push(worktree);
    rmSync(worktree, { recursive: true, force: true });
    git("worktree", "add", "--quiet", worktree, "-b", "side");
    writeFileSync(join(worktree, "b.txt"), "b\n");
    const before = objectCount(git);
    const tree = workingTreeId(worktree);
    expect(tree.kind).toBe("tree");
    expect(objectCount(git)).toBe(before);
    expect(commitTreeId(worktree, "HEAD")).not.toEqual(tree);
    rmSync(join(worktree, "b.txt"));
    expect(commitTreeId(worktree, "HEAD")).toEqual(workingTreeId(worktree));
  });

  it("S4 a ledger file git cannot read leaves the tree id readable, since .greenline is never read", () => {
    const { root } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    const before = treeOf(root);
    mkdirSync(recordsAt(root, "ledger"), { recursive: true });
    const locked = recordsAt(root, "ledger", "being-written.tmp");
    writeFileSync(locked, "half a facts file\n");
    chmodSync(locked, 0o000);
    try {
      expect(workingTreeId(root)).toEqual({ kind: "tree", id: before });
    } finally {
      chmodSync(locked, 0o600);
    }
  });

  it("S4 a repository whose path holds the alternates separator still gives its tree ids", () => {
    const parent = mkdtempSync(join(tmpdir(), "code-tree-parent-"));
    roots.push(parent);
    const root = join(parent, `left${delimiter}right`);
    mkdirSync(root);
    const git = (...args: string[]): string =>
      execFileSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
        cwd: root,
        encoding: "utf8",
      }).trim();
    git("init", "--quiet");
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "--quiet", "-m", "one");
    expect(commitTreeId(root, git("rev-parse", "HEAD"))).toEqual({
      kind: "tree",
      id: treeOf(root),
    });
  });

  it("S4 a change under .greenline leaves the tree id as it was", () => {
    const { root } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    const before = treeOf(root);
    mkdirSync(recordsAt(root, "ledger", "x", "checks"), { recursive: true });
    writeFileSync(recordsAt(root, "ledger", "x", "checks", "f.json"), "{}\n");
    expect(treeOf(root)).toBe(before);
  });

  it("S4 an untracked file git would add moves the tree id, and an ignored one does not", () => {
    const { root } = repository();
    writeFileSync(join(root, ".gitignore"), "build/\n");
    writeFileSync(join(root, "a.txt"), "a\n");
    const before = treeOf(root);
    mkdirSync(join(root, "build"));
    writeFileSync(join(root, "build", "out.js"), "ignored\n");
    expect(treeOf(root)).toBe(before);
    writeFileSync(join(root, "new.txt"), "untracked\n");
    expect(treeOf(root)).not.toBe(before);
  });

  it("S4 reading the tree id leaves the owner's index and staged changes untouched", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "--quiet", "-m", "one");
    writeFileSync(join(root, "a.txt"), "staged\n");
    git("add", "a.txt");
    writeFileSync(join(root, "a.txt"), "unstaged\n");
    writeFileSync(join(root, "untracked.txt"), "u\n");
    const index = readFileSync(join(root, ".git", "index"));
    const status = git("status", "--porcelain");
    treeOf(root);
    expect(readFileSync(join(root, ".git", "index")).equals(index)).toBe(true);
    expect(git("status", "--porcelain")).toBe(status);
  });

  it("S4 a repository with no commit has a tree id and no commit", () => {
    const { root } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    expect(workingTreeId(root).kind).toBe("tree");
    expect(headCommit(root)).toEqual({ kind: "none" });
  });

  it("S4 a directory that is not a repository is reported as unknown, never thrown", () => {
    const root = mkdtempSync(join(tmpdir(), "code-tree-plain-"));
    roots.push(root);
    expect(workingTreeId(root).kind).toBe("unknown");
    expect(commitTreeId(root, "HEAD").kind).toBe("unknown");
    expect(headCommit(root).kind).toBe("unknown");
  });
});

describe("J-154 S2 a commit's code tree from one read, and a pinned reading", () => {
  it("hashes a commit's top tree without .greenline to the id the temporary index writes", () => {
    const { root, git } = repository();
    // Nested folders, an executable, a link, a name with a tab and a space, and the ledger beside them.
    mkdirSync(join(root, "src", "deep"), { recursive: true });
    writeFileSync(join(root, "src", "deep", "a.ts"), "export const a = 1;\n");
    writeFileSync(join(root, "run.sh"), "#!/bin/sh\n");
    chmodSync(join(root, "run.sh"), 0o755);
    symlinkSync("run.sh", join(root, "link"));
    writeFileSync(join(root, "odd name here"), "odd\n");
    mkdirSync(recordsAt(root, "ledger"), { recursive: true });
    writeFileSync(recordsAt(root, "ledger", "2026-10-04-a.md"), "record\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    // A commit of the ledger alone: its code tree is the empty tree.
    const ledgerOnly = repository();
    mkdirSync(join(ledgerOnly.root, ".greenline"), { recursive: true });
    writeFileSync(join(ledgerOnly.root, ".greenline.json"), "{}\n");
    ledgerOnly.git("add", "--all");
    ledgerOnly.git("commit", "--quiet", "-m", "ledger");
    for (const [where, commit] of [
      [root, git("rev-parse", "HEAD")],
      [ledgerOnly.root, ledgerOnly.git("rev-parse", "HEAD")],
    ] as const) {
      const byIndex = commitTreeByIndex(where, commit);
      expect(byIndex.kind).toBe("tree");
      expect(commitTreeId(where, commit)).toEqual(byIndex);
    }
    // The batch, every commit in one read, gives the same ids; a name git does not hold is answered unknown.
    git("commit", "--quiet", "--allow-empty", "-m", "two");
    const both = [git("rev-parse", "HEAD~1"), git("rev-parse", "HEAD")];
    const missing = "0".repeat(40);
    const batch = commitTreeIds(root, [...both, missing]);
    for (const commit of both) expect(batch.get(commit)).toEqual(commitTreeByIndex(root, commit));
    expect(batch.get(missing)?.kind).toBe("unknown");
    expect(commitTreeId(ledgerOnly.root, ledgerOnly.git("rev-parse", "HEAD"))).toEqual({
      kind: "tree",
      id: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    });
  });

  it("asks each read-only question once within a pinned reading, and again outside it", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const first = git("rev-parse", "HEAD");
    const ask = (): string => {
      const read = readGit(root, ["rev-parse", "HEAD"]);
      return read._tag === "ok" ? read.value.trim() : "";
    };
    const pinned = withPinnedHead(root, () => {
      const one = ask();
      git("commit", "--quiet", "--allow-empty", "-m", "two");
      return { one, two: ask(), head: pinnedHead(root) };
    });
    expect(pinned).toEqual({ one: first, two: first, head: first });
    expect(pinnedHead(root)).toBeUndefined();
    expect(ask()).not.toBe(first);
  });

  it("makes a reading once for the state the pinned readings name, again for another state, and each time outside one", () => {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const once = new OncePerState<number>();
    let made = 0;
    const make = (): number => {
      made += 1;
      return made;
    };
    const inState = (state: string): number =>
      withPinnedHead(root, () => once.answer(root, make), state);
    expect([inState("one"), inState("one")]).toEqual([1, 1]);
    expect(inState("two")).toBe(2);
    expect(withPinnedHead(root, () => once.answer(root, make))).toBe(3);
    expect(once.answer(root, make)).toBe(4);
  });
});

describe("J-308 S1 one reading, each read-only question asked once and HEAD not pinned", () => {
  /** A repository with one commit, and the two questions a test asks of it. */
  function asked() {
    const { root, git } = repository();
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const answer = (args: readonly string[]): string => {
      const read = readGit(root, args);
      return read._tag === "ok" ? read.value.trim() : "";
    };
    return {
      root,
      git,
      head: (): string => answer(["rev-parse", "HEAD"]),
      tree: (): string => answer(["--no-optional-locks", "status", "--porcelain=v1"]),
    };
  }

  it("keeps a question's answer within the reading alone: the next reading and a read outside one ask git again", () => {
    const { root, git, head, tree } = asked();
    const first = git("rev-parse", "HEAD");
    const within = withOneReading(root, () => {
      const before = { head: head(), tree: tree() };
      // A write no status makes, here to show the answers are the reading's own.
      writeFileSync(join(root, "b.txt"), "b\n");
      git("commit", "--quiet", "--allow-empty", "-m", "two");
      return { before, after: { head: head(), tree: tree() }, pinned: pinnedHead(root) };
    });
    expect(within.before).toEqual({ head: first, tree: "" });
    expect(within.after).toEqual(within.before);
    // HEAD is asked as HEAD, never by a commit's id.
    expect(within.pinned).toBeUndefined();
    const second = git("rev-parse", "HEAD");
    expect(second).not.toBe(first);
    // No answer outlives the reading, in the next one or outside any.
    expect(withOneReading(root, () => ({ head: head(), tree: tree() }))).toEqual({
      head: second,
      tree: "?? b.txt",
    });
    expect({ head: head(), tree: tree() }).toEqual({ head: second, tree: "?? b.txt" });
  });

  it("begins no reading where one stands for the root: the pinned reading answers, HEAD still pinned", () => {
    const { root, git, head } = asked();
    const first = git("rev-parse", "HEAD");
    const read = withPinnedHead(root, () => {
      const outer = head();
      git("commit", "--quiet", "--allow-empty", "-m", "two");
      return withOneReading(root, () => ({ outer, inner: head(), pinned: pinnedHead(root) }));
    });
    expect(read).toEqual({ outer: first, inner: first, pinned: first });
  });

  it("reads in a repository with no commit, where a pinned reading keeps nothing", () => {
    const { root } = repository();
    const tree = (): string => {
      const read = readGit(root, ["--no-optional-locks", "status", "--porcelain=v1"]);
      return read._tag === "ok" ? read.value.trim() : "unread";
    };
    const within = withOneReading(root, () => {
      const before = tree();
      writeFileSync(join(root, "a.txt"), "a\n");
      return { before, after: tree() };
    });
    expect(within).toEqual({ before: "", after: "" });
    expect(tree()).toBe("?? a.txt");
  });
});

/** The settings a test's install writes, one harness its target. */
const SETTINGS = { format: 1, targets: ["claude-code"] };

/** The practice's files the installed version renders for the settings, read from the payload (J-250, ruling 20). */
function installedPaths(root: string): readonly string[] {
  return practiceFiles(root).paths;
}

/** A repository with the practice installed and committed, the owner's code beside it. */
function installed(): Repository & { readonly write: (path: string, text: string) => void } {
  usePracticePayload(() => fixtureInstallation());
  const space = repository();
  const write = (path: string, text: string): void => {
    mkdirSync(join(space.root, path, ".."), { recursive: true });
    writeFileSync(at(space.root, path), text);
  };
  write("src/a.ts", "export const a = 1;\n");
  // The owner's own file in a folder the install also writes into stays code.
  write(".claude/agents/mine.md", "the owner's agent\n");
  write(".greenline.json", `${JSON.stringify(SETTINGS)}\n`);
  for (const path of installedPaths(space.root)) write(path, `${path}, as 0.1.0 wrote it\n`);
  space.git("add", "--all");
  space.git("commit", "--quiet", "-m", "install");
  return { ...space, write };
}

describe("J-229 S1 the practice's files leave the code's tree", () => {
  it("J-250 S1 names the files the installed version's payload renders for the settings, the guides beside the skills among them", () => {
    const { root } = installed();
    const paths = installedPaths(root);
    expect(paths).toContain("AGENTS.md");
    expect(paths).toContain(".claude/skills/LEDGER.md");
    expect(paths).toContain(".claude/skills/WORK.md");
    expect(paths.some((path) => path.startsWith(".greenline/"))).toBe(false);
  });

  it("a check run before a sync rewrites the installed files still reads on the final code", () => {
    const { root, write } = installed();
    const before = treeOf(root);
    // What a sync does: the installed files change, and a target the settings add brings files of its own.
    const had = new Set(installedPaths(root));
    write(
      ".greenline.json",
      `${JSON.stringify({ ...SETTINGS, targets: ["claude-code", "codex"] })}\n`,
    );
    const added = installedPaths(root).filter((path) => !had.has(path));
    expect(added.some((path) => path.startsWith(".agents/skills/"))).toBe(true);
    for (const path of installedPaths(root)) write(path, `${path}, as 0.2.0 writes it\n`);
    expect(treeOf(root)).toBe(before);
    expect(workingTreeChanges(root, "HEAD")).toEqual({ kind: "files", files: [] });
  });

  it("a check run while the installation stands uncommitted reads on the commit of the change's code alone", () => {
    const { root, git, write } = installed();
    for (const path of installedPaths(root)) write(path, `${path}, as 0.2.0 writes it\n`);
    write("src/a.ts", "export const a = 2;\n");
    const ran = treeOf(root);
    git("add", "src/a.ts");
    git("commit", "--quiet", "-m", "the change's code");
    expect(commitTreeId(root, git("rev-parse", "HEAD"))).toEqual({ kind: "tree", id: ran });
    expect(commitTreeByIndex(root, git("rev-parse", "HEAD"))).toEqual({ kind: "tree", id: ran });
  });

  it("a code file edited after the check still moves the tree and is named, and no installed file ever is", () => {
    const { root, write } = installed();
    const before = treeOf(root);
    write("src/a.ts", "export const a = 3;\n");
    write(".claude/agents/mine.md", "the owner's agent, edited\n");
    for (const path of installedPaths(root)) write(path, `${path}, edited\n`);
    expect(treeOf(root)).not.toBe(before);
    expect(workingTreeChanges(root, "HEAD")).toEqual({
      kind: "files",
      files: [".claude/agents/mine.md", "src/a.ts"],
    });
  });

  it("a working tree and the commit made of it still give one id, by the batch and by the index alike", () => {
    const { root, git } = installed();
    const head = git("rev-parse", "HEAD");
    const byIndex = commitTreeByIndex(root, head);
    expect(byIndex).toEqual({ kind: "tree", id: treeOf(root) });
    expect(commitTreeId(root, head)).toEqual(byIndex);
    git("commit", "--quiet", "--allow-empty", "-m", "two");
    const both = commitTreeIds(root, [head, git("rev-parse", "HEAD")]);
    expect([...both.values()]).toEqual([byIndex, byIndex]);
    // The commit's own tree holds the installed files, so the rule is what makes the two agree.
    expect(git("rev-parse", "HEAD^{tree}")).not.toBe(treeOf(root));
  });

  it("J-250 S1 a payload that cannot be read leaves .greenline.json alone out of the tree", () => {
    const { root, write } = installed();
    usePracticePayload(() => undefined);
    const before = treeOf(root);
    write("AGENTS.md", "the block, rewritten\n");
    expect(treeOf(root)).not.toBe(before);
    const after = treeOf(root);
    write(".greenline.json", `${JSON.stringify({ ...SETTINGS, checks: [] })}\n`);
    expect(treeOf(root)).toBe(after);
  });

  it("J-250 S1 the settings' targets change, and asking a commit's code tree again gives the new tree", () => {
    const { root, git, write } = installed();
    const head = git("rev-parse", "HEAD");
    git("commit", "--quiet", "--allow-empty", "-m", "two");
    const next = git("rev-parse", "HEAD");
    const first = commitTreeId(root, head);
    // Two commits take the batched reader, which keeps each answer by the commit and the practice's files.
    expect([...commitTreeIds(root, [head, next]).values()]).toEqual([first, first]);
    // Codex alone: the Claude Code skills are no file the payload renders now, so the commit's tree holds them.
    write(".greenline.json", `${JSON.stringify({ ...SETTINGS, targets: ["codex"] })}\n`);
    const second = commitTreeId(root, head);
    expect(second.kind).toBe("tree");
    expect(second).not.toEqual(first);
    expect(second).toEqual(commitTreeByIndex(root, head));
    // The batched reader answers the new tree too, never the one it kept for the old list.
    expect([...commitTreeIds(root, [head, next]).values()]).toEqual([second, second]);
  });

  it("J-250 S1 a clone with no artifacts computes the same tree: the practice's files come from the settings and the payload, never the lock", () => {
    const { root } = installed();
    const before = treeOf(root);
    const home = process.env["GREENLINE_HOME"];
    process.env["GREENLINE_HOME"] = mkdtempSync(join(tmpdir(), "code-tree-no-artifacts-"));
    try {
      expect(treeOf(root)).toBe(before);
    } finally {
      process.env["GREENLINE_HOME"] = home;
    }
  });
});

describe("J-251 a personal install leaves out what it wrote and never a file the team tracks", () => {
  /** A team's repository with its own AGENTS.md and settings file, and a personal install's files untracked and excluded. */
  function personal(): Repository & { readonly write: (path: string, text: string) => void } {
    usePracticePayload(() => fixtureInstallation());
    const space = repository();
    const write = (path: string, text: string): void => {
      mkdirSync(join(space.root, path, ".."), { recursive: true });
      writeFileSync(at(space.root, path), text);
    };
    write("src/a.ts", "export const a = 1;\n");
    write("AGENTS.md", "# The team's agents\n");
    write("CLAUDE.md", "# The team's Claude\n");
    write(".claude/settings.json", "{}\n");
    space.git("add", "--all");
    space.git("commit", "--quiet", "-m", "the team's code");
    space.git("config", "--local", "greenline.personal", "true");
    write(".greenline.json", `${JSON.stringify(SETTINGS)}\n`);
    const paths = practiceFiles(space.root).paths;
    for (const path of paths) write(path, `${path}, as the personal install wrote it\n`);
    write(
      ".git/info/exclude",
      ["/.greenline.json", ...paths.map((path) => `/${path}`)].join("\n") + "\n",
    );
    return { ...space, write };
  }

  it("leaves out none of a harness's files where the team tracks one of them, Codex's AGENTS.md and its hooks", () => {
    const { root, write } = personal();
    write(
      ".greenline.json",
      `${JSON.stringify({ ...SETTINGS, targets: ["claude-code", "codex"] })}\n`,
    );
    const paths = practiceFiles(root).paths;
    expect(paths).not.toContain("AGENTS.md");
    expect(paths.some((path) => path.startsWith(".agents/") || path.startsWith(".codex/"))).toBe(
      false,
    );
    expect(paths).toContain(".claude/rules/greenline.md");
  });

  it("names the personal files and none the team tracks", () => {
    const { root, git } = personal();
    const paths = practiceFiles(root).paths;
    expect(paths).toContain(".claude/rules/greenline.md");
    expect(paths).toContain(".claude/settings.local.json");
    const tracked = new Set(git("ls-files").split("\n"));
    expect(paths.filter((path) => tracked.has(path))).toEqual([]);
    expect(paths).not.toContain("AGENTS.md");
    expect(paths).not.toContain("CLAUDE.md");
    expect(paths).not.toContain(".claude/settings.json");
  });

  it("an edit of the team's tracked AGENTS.md changes the code's tree and shows in a change's files; the install's own files never do", () => {
    const { root, write } = personal();
    const before = treeOf(root);
    expect(workingTreeChanges(root, "HEAD")).toEqual({ kind: "files", files: [] });
    for (const path of practiceFiles(root).paths) write(path, `${path}, edited\n`);
    expect(treeOf(root)).toBe(before);
    write("AGENTS.md", "# The team's agents, edited\n");
    write(".claude/settings.json", '{ "env": {} }\n');
    expect(treeOf(root)).not.toBe(before);
    expect(workingTreeChanges(root, "HEAD")).toEqual({
      kind: "files",
      files: [".claude/settings.json", "AGENTS.md"],
    });
  });
});

describe("J-292 ruling 3 a check's practice set kept by its key", () => {
  it("keeps the set a check's tree left out by its key, which reads back after the layout became the team's and rebuilds the same tree", () => {
    usePracticePayload(() => fixtureInstallation());
    const { root, git } = repository();
    writeFileSync(join(root, "src.ts"), "export const a = 1;\n");
    writeFileSync(join(root, "AGENTS.md"), "# The team's agents\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "the team's code");
    git("config", "--local", "greenline.personal", "true");
    writeFileSync(join(root, ".greenline.json"), `${JSON.stringify(SETTINGS)}\n`);
    const personal = practiceFiles(root);
    const ran = recordedWorkingTree(root);
    expect(ran.practice).toBe(personal.key);
    expect(ran.tree).toEqual(workingTreeId(root));
    // The team's layout leaves out another set, AGENTS.md among it.
    git("config", "--local", "--unset", "greenline.personal");
    expect(practiceFiles(root).key).not.toBe(personal.key);
    expect(practiceFiles(root).paths).toContain("AGENTS.md");
    const kept = recordedPracticeFiles(root, personal.key);
    expect(kept).toEqual({ paths: personal.paths, key: personal.key });
    expect(workingTreeId(root, kept)).toEqual(ran.tree);
    expect(workingTreeId(root)).not.toEqual(ran.tree);
  });

  it("reads the empty key as .greenline.json alone, and no set where none is kept or the kept one is another's", () => {
    usePracticePayload(() => fixtureInstallation());
    const { root } = repository();
    expect(recordedPracticeFiles(root, "")).toEqual({ paths: [], key: "" });
    expect(recordedPracticeFiles(root, "0123456789abcdef")).toBeUndefined();
    const path = local(root, "practices", "0123456789abcdef.json");
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ paths: ["AGENTS.md"] })}\n`);
    expect(recordedPracticeFiles(root, "0123456789abcdef")).toBeUndefined();
  });
});

describe("J-232 S1 an edit in the second the owner's index was written", () => {
  // Git trusts a file's stat only when the file is older than the index that
  // recorded it; an entry written in the index's own second is read again. The
  // times are set here, not waited for: the file, its entry and the owner's
  // index all in one past second, then an edit of the same size in that second.
  // The ctime cannot be set, so the repository leaves it out of the stat, as
  // an edit in the same second leaves it equal.
  it("names a file edited at the same size in the second its entry and the index were written", () => {
    const { root, git } = repository();
    git("config", "core.trustctime", "false");
    const path = join(root, "src/a.ts");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(path, "export const a = 1;\n");
    const second = Math.floor(Date.now() / 1000) - 60;
    utimesSync(path, second, second);
    git("add", "--all");
    git("commit", "--quiet", "-m", "one");
    const commitTree = treeOf(root);
    writeFileSync(path, "export const a = 3;\n");
    utimesSync(path, second, second);
    utimesSync(join(root, ".git/index"), second, second);
    expect(workingTreeChanges(root, "HEAD")).toEqual({ kind: "files", files: ["src/a.ts"] });
    expect(treeOf(root)).not.toBe(commitTree);
    // Git itself, on the owner's index, sees the edit.
    expect(git("diff-files", "--name-only")).toBe("src/a.ts");
  });
});
