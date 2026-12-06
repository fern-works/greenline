import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { refusalOf } from "../../src/core/reply-forms.ts";
import { folderTwinOf, recordsHere, refValueOf, type RecordsHere } from "../../src/shell/store.ts";
import {
  commitFolder,
  savedGuardLines,
  treeFiles,
  withWriterLock,
  WRITER_TRIES,
} from "../../src/shell/writer.ts";
import { checkoutNameOf } from "../../src/shell/store.ts";
import { startSaveEntry } from "../helpers/cli.ts";
import {
  readRecords,
  recordsOf,
  save,
  savedRecord,
  secondClone,
  writeRecords,
  local,
} from "../helpers/records.ts";

/**
 * `greenline save` and the writer under two sessions (J-249, rulings 4, 21,
 * 22 and 25; the slice's claim): two sessions that save at the same moment
 * each get their commit, a writer whose ref moved under it builds again on
 * the new parent with its own paths alone, and a kill inside the writer
 * leaves the twin at its last commit or the whole new one, the store clean,
 * the folder's files untouched and the next save whole. The store's own
 * hooks refuse a ref change and a commit the writer did not make.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A process timeout for the source entry under a loaded suite. */
const LONG = 120_000;

function git(root: string, ...args: string[]): string {
  const ran = spawnSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
  return ran.stdout;
}

/** A git repository with a workspace's settings committed, on the branch given. */
function workspace(branch = "main"): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-save-"));
  dirs.push(root);
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(
    join(root, ".greenline.json"),
    `${JSON.stringify({ format: 1, targets: ["claude-code"] })}\n`,
  );
  recordsOf(root);
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  if (branch !== "main") git(root, "switch", "--quiet", "-c", branch);
  return root;
}

const record = (id: string, state = "open", extra: readonly string[] = []): string =>
  [
    "---",
    "mode: quick",
    `state: ${state}`,
    `why: "the change ${id}"`,
    "choice: owner",
    ...extra,
    "---",
    "",
    "## frame",
    "",
    "find a book by its author",
    "",
  ].join("\n");

const recordPath = (id: string): string => `ledger/${id}.md`;

/** The store's repository, run with the writer's mark or without it. */
function storeGit(here: RecordsHere, marked: boolean, ...args: string[]) {
  const env = { ...process.env };
  if (marked) env["GREENLINE_WRITER"] = "1";
  else delete env["GREENLINE_WRITER"];
  return spawnSync("git", [`--git-dir=${join(here.store, "repo.git")}`, ...args], {
    encoding: "utf8",
    env: {
      ...env,
      GIT_AUTHOR_NAME: "o",
      GIT_AUTHOR_EMAIL: "o@o",
      GIT_COMMITTER_NAME: "o",
      GIT_COMMITTER_EMAIL: "o@o",
    },
  });
}

function hereOf(root: string): RecordsHere {
  recordsOf(root);
  const here = recordsHere(root);
  if (here === undefined) throw new Error(`${root} names no records folder`);
  return here;
}

/** The files the twin's tip holds. */
function tipFiles(here: RecordsHere, twin: string): readonly string[] {
  const tip = refValueOf(here.store, `refs/heads/${twin}`) ?? "";
  return [...treeFiles(here.store, tip).keys()];
}

/** Move a twin's ref onto a commit that adds a file, as another writer whose lock was broken would. */
function moveUnder(here: RecordsHere, twin: string, path: string): void {
  const tip = refValueOf(here.store, `refs/heads/${twin}`) ?? "";
  const blob = storeGit(here, true, "hash-object", "-w", "--stdin");
  void blob;
  const index = join(here.store, "local", "test-index");
  const indexed = (...args: string[]) =>
    spawnSync("git", [`--git-dir=${join(here.store, "repo.git")}`, ...args], {
      encoding: "utf8",
      input: args[0] === "hash-object" ? `${path}\n` : undefined,
      env: { ...process.env, GIT_INDEX_FILE: index, GREENLINE_WRITER: "1" },
    });
  indexed("read-tree", tip);
  const hashed = indexed("hash-object", "-w", "--stdin").stdout.trim();
  indexed("update-index", "--add", "--cacheinfo", `100644,${hashed},${path}`);
  const tree = indexed("write-tree").stdout.trim();
  const commit = storeGit(
    here,
    true,
    "commit-tree",
    tree,
    "-p",
    tip,
    "-m",
    "another writer",
  ).stdout.trim();
  storeGit(here, true, "update-ref", `refs/heads/${twin}`, commit, tip);
  rmSync(index, { force: true });
}

describe("greenline save", () => {
  it("exits 0 with the commit it made on the twin, and reads the record back as saved", () => {
    const root = workspace();
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    const ran = save(root);
    expect(ran.code).toBe(0);
    const here = hereOf(root);
    expect(ran.out.split("\n")[0]).toBe(
      `saved ${refValueOf(here.store, "refs/heads/main") ?? ""} on main in ${here.folder}: ledger/2026-11-23-a.md`,
    );
    expect(savedRecord(root, "2026-11-23-a")).toBe(record("2026-11-23-a"));
  });

  it("J-262 S1 exits 0 in a second clone on a branch another clone holds the twin of, committing on its holding twin and naming it", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const before = refValueOf(hereOf(first).store, "refs/heads/main");
    writeRecords(second, recordPath("2026-11-24-a"), record("2026-11-24-a"));
    const ran = save(second);
    expect(ran.code, ran.err).toBe(0);
    const here = hereOf(second);
    const holding = `detached/${here.name}`;
    expect(ran.out.split("\n")[0]).toBe(
      `saved ${refValueOf(here.store, `refs/heads/${holding}`) ?? ""} on ${holding} in ${here.folder}: ledger/2026-11-24-a.md`,
    );
    expect(refValueOf(here.store, "refs/heads/main")).toBe(before);
    expect(savedRecord(second, "2026-11-24-a")).toBe(record("2026-11-24-a"));
    expect(savedRecord(first, "2026-11-24-a")).toBeUndefined();
  });

  it("J-250 S1 exits 2 with one line ending in the rule and greenline's writer, which the package's reader parses, the records folder's path on the next", () => {
    const root = workspace();
    writeRecords(root, recordPath("2026-11-23-a"), "---\nmode: quick\nstate: nonsense\n---\n");
    const ran = save(root);
    expect(ran.code).toBe(2);
    expect(ran.out).toBe("");
    const lines = ran.err.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/; record-form, greenline's writer$/);
    expect(lines[1]).toBe(`greenline: the records folder is ${hereOf(root).folder}`);
    expect(refusalOf(lines[0] ?? "")).toMatchObject({ rule: "record-form", hook: "writer" });
    expect(savedRecord(root, "2026-11-23-a")).toBeUndefined();
  });

  it("refuses a stop the owner's words do not hold, and commits nothing", () => {
    const root = workspace();
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    expect(save(root).code).toBe(0);
    const journal = local(root, "sessions");
    mkdirSync(journal, { recursive: true });
    writeFileSync(
      join(journal, "s1.owner.jsonl"),
      `${JSON.stringify({ at: "2026-11-23T10:00:00.000Z", words: "carry on" })}\n`,
    );
    writeRecords(
      root,
      recordPath("2026-11-23-a"),
      record("2026-11-23-a", "stopped", [
        'stopped: "Stop here for today."',
        'next: "build: resume the search"',
      ]),
    );
    const ran = save(root);
    expect(ran.code).toBe(2);
    expect(ran.err.trimEnd().split("\n")).toEqual([
      expect.stringMatching(/; owned-words, greenline's writer$/),
      `greenline: the records folder is ${hereOf(root).folder}`,
    ]);
    expect(savedRecord(root, "2026-11-23-a")).toBe(record("2026-11-23-a"));
  });

  it("refuses an edit to a finished record but its landing lines", () => {
    const root = workspace();
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a", "dropped"));
    expect(save(root).code).toBe(0);
    writeRecords(root, recordPath("2026-11-23-a"), `${record("2026-11-23-a", "dropped")}more\n`);
    const ran = save(root);
    expect(ran.code).toBe(2);
    expect(ran.err.trimEnd().split("\n")).toEqual([
      expect.stringMatching(/; finished-record-alone, greenline's writer$/),
      `greenline: the records folder is ${hereOf(root).folder}`,
    ]);
  });

  it("takes a finished record set back open, as the landing sets it after a red merged result or a merge the owner concluded (J-249, ruling 17 amended)", () => {
    const root = workspace();
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a", "dropped"));
    expect(save(root).code).toBe(0);
    const reopened = record("2026-11-23-a", "open", [
      'next: "close: the check on the merge commit is red"',
    ]);
    writeRecords(root, recordPath("2026-11-23-a"), reopened);
    const ran = save(root);
    expect(ran.code, ran.err).toBe(0);
    expect(savedRecord(root, "2026-11-23-a")).toBe(reopened);
  });

  it("refuses a save that deletes a finished record, and a snapshot keeps its last save (J-249, ruling 17 amended)", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a", "dropped"));
    expect(save(root).code).toBe(0);
    rmSync(join(here.folder, recordPath("2026-11-23-a")));
    const ran = save(root);
    expect(ran.code).toBe(2);
    expect(ran.err.trimEnd().split("\n")).toEqual([
      expect.stringMatching(/; finished-record-alone, greenline's writer$/),
      `greenline: the records folder is ${hereOf(root).folder}`,
    ]);
    expect(refusalOf(ran.err.split("\n")[0] ?? "")).toMatchObject({
      rule: "finished-record-alone",
      hook: "writer",
    });
    expect(save(root, ["--snapshot"]).code).toBe(0);
    expect(savedRecord(root, "2026-11-23-a")).toBe(record("2026-11-23-a", "dropped"));
    expect(tipFiles(here, "main")).toContain(recordPath("2026-11-23-a"));
  });

  it("takes the patch of the code's edits the owner saw with a stop, and names its files", () => {
    const root = workspace();
    writeFileSync(join(root, "a.txt"), "a\n");
    git(root, "add", "a.txt");
    git(root, "commit", "--quiet", "-m", "a");
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    expect(save(root).code).toBe(0);
    writeFileSync(join(root, "a.txt"), "a changed\n");
    writeFileSync(join(root, "new.txt"), "new\n");
    writeFileSync(join(root, ".gitignore"), "ignored.txt\n");
    writeFileSync(join(root, "ignored.txt"), "ignored\n");
    writeRecords(
      root,
      recordPath("2026-11-23-a"),
      record("2026-11-23-a", "stopped", [
        'stopped: "Stop here."',
        'next: "build: resume the search"',
      ]),
    );
    const ran = save(root);
    expect(ran.err).toBe("");
    expect(ran.out).toContain("the stop's patch took .gitignore, a.txt, new.txt");
    const patch = readRecords(root, "ledger/2026-11-23-a/shown.patch");
    expect(patch).toContain("+a changed");
    expect(patch).toContain("+++ b/new.txt");
    expect(patch).not.toContain("ignored.txt\n+ignored");
    const here = hereOf(root);
    expect(tipFiles(here, "main")).toContain("ledger/2026-11-23-a/shown.patch");
  });
});

describe("the writer under two sessions (the claim)", () => {
  it(
    "two saves released together on two records of one checkout both exit 0, and the twin's tip holds both",
    async () => {
      const root = workspace();
      const here = hereOf(root);
      writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
      writeRecords(root, recordPath("2026-11-23-b"), record("2026-11-23-b"));
      const [first, second] = await Promise.all([
        startSaveEntry(root, ["save"]),
        startSaveEntry(root, ["save"]),
      ]);
      expect([first?.code, second?.code], `${first?.err ?? ""}${second?.err ?? ""}`).toEqual([
        0, 0,
      ]);
      expect(tipFiles(here, "main")).toEqual(
        expect.arrayContaining([recordPath("2026-11-23-a"), recordPath("2026-11-23-b")]),
      );
    },
    LONG,
  );

  it(
    "two saves across two worktrees on two twins each move their own twin once, and main not at all",
    async () => {
      const root = workspace("feature/a");
      const other = join(mkdtempSync(join(tmpdir(), "greenline-save-wt-")), "b");
      dirs.push(other);
      git(root, "worktree", "add", "--quiet", "-b", "feature/b", other);
      const one = hereOf(root);
      const two = hereOf(other);
      expect(two.folder).not.toBe(one.folder);
      expect(folderTwinOf(two.store, two.name)).toBe("twin/feature/b");
      expect(two.store).toBe(one.store);
      // Each folder follows its branch first, cutting its twin.
      expect(save(root).code).toBe(0);
      expect(save(other).code).toBe(0);
      const before = {
        main: refValueOf(one.store, "refs/heads/main"),
        a: refValueOf(one.store, "refs/heads/twin/feature/a"),
        b: refValueOf(one.store, "refs/heads/twin/feature/b"),
      };
      writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
      writeRecords(other, recordPath("2026-11-23-b"), record("2026-11-23-b"));
      const ran = await Promise.all([
        startSaveEntry(root, ["save"]),
        startSaveEntry(other, ["save"]),
      ]);
      expect(
        ran.map((each) => each.code),
        ran.map((each) => each.err).join(""),
      ).toEqual([0, 0]);
      const parent = (ref: string) => storeGit(one, false, "rev-parse", `${ref}^`).stdout.trim();
      expect(refValueOf(one.store, "refs/heads/main")).toBe(before.main);
      expect(parent("refs/heads/twin/feature/a")).toBe(before.a);
      expect(parent("refs/heads/twin/feature/b")).toBe(before.b);
      expect(tipFiles(one, "twin/feature/a")).toContain(recordPath("2026-11-23-a"));
      expect(tipFiles(one, "twin/feature/a")).not.toContain(recordPath("2026-11-23-b"));
      expect(tipFiles(one, "twin/feature/b")).toContain(recordPath("2026-11-23-b"));
    },
    LONG,
  );

  it(
    "twelve saves at once on one twin each commit or refuse with their reason, and no file is lost",
    async () => {
      const root = workspace();
      const here = hereOf(root);
      const ids = Array.from({ length: 12 }, (_, at) => `2026-11-23-r${String(at)}`);
      for (const id of ids) writeRecords(root, recordPath(id), record(id));
      const ran = await Promise.all(ids.map(() => startSaveEntry(root, ["save"])));
      for (const each of ran) {
        if (each.code === 0) expect(each.out).toMatch(/^saved [0-9a-f]{40} on main/);
        else expect(each.err.trim()).not.toBe("");
      }
      expect(tipFiles(here, "main")).toEqual(expect.arrayContaining(ids.map(recordPath)));
      for (const id of ids) expect(readRecords(root, recordPath(id))).toBe(record(id));
    },
    LONG,
  );

  it("a writer whose ref moved under it builds again on the new parent, and the tip holds both changes", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    const attempts: number[] = [];
    const done = withWriterLock(here.store, (held) =>
      commitFolder(held, here, {
        mode: "save",
        message: "test",
        claims: () => [],
        options: {
          beforeMove: (attempt) => {
            attempts.push(attempt);
            if (attempt === 0) moveUnder(here, "main", "elsewhere/other.md");
          },
        },
      }),
    );
    expect(done._tag === "ok" && done.value._tag).toBe("ok");
    expect(attempts).toEqual([0, 1]);
    expect(tipFiles(here, "main")).toEqual(
      expect.arrayContaining([recordPath("2026-11-23-a"), "elsewhere/other.md"]),
    );
    // The other writer's file is laid in the folder, and the next save keeps it (the verdict review's F1).
    expect(readFileSync(join(here.folder, "elsewhere/other.md"), "utf8")).toBe(
      "elsewhere/other.md\n",
    );
    expect(save(root).code).toBe(0);
    expect(tipFiles(here, "main")).toContain("elsewhere/other.md");
  });

  it("a retry's derived index is read from the commit it made, the mover's records among them", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    const done = withWriterLock(here.store, (held) =>
      commitFolder(held, here, {
        mode: "save",
        message: "test",
        claims: () => [],
        options: {
          beforeMove: (attempt) => {
            if (attempt === 0) moveUnder(here, "main", recordPath("2026-11-23-b"));
          },
        },
      }),
    );
    expect(done._tag === "ok" && done.value._tag).toBe("ok");
    expect(Object.keys(savedGuardLines(here.store, "main")?.records ?? {}).sort()).toEqual([
      "2026-11-23-a",
      "2026-11-23-b",
    ]);
  });

  it("a save after another writer's commit on the twin keeps that writer's files and bytes, and lays them in the folder", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, "shared.json", "the folder's first bytes\n");
    expect(save(root).code).toBe(0);
    // Another writer, as the install's commit on main does, changes a file the folder holds and adds one.
    moveUnder(here, "main", "shared.json");
    moveUnder(here, "main", "locks/new.json");
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    const ran = save(root);
    expect(ran.code, ran.err).toBe(0);
    expect(ran.out).toContain(recordPath("2026-11-23-a"));
    expect(ran.out).not.toContain("shared.json");
    const tip = refValueOf(here.store, "refs/heads/main") ?? "";
    expect(storeGit(here, false, "show", `${tip}:shared.json`).stdout).toBe("shared.json\n");
    expect(tipFiles(here, "main")).toEqual(
      expect.arrayContaining(["locks/new.json", recordPath("2026-11-23-a")]),
    );
    expect(readFileSync(join(here.folder, "shared.json"), "utf8")).toBe("shared.json\n");
    expect(existsSync(join(here.folder, "locks/new.json"))).toBe(true);
    // A save with nothing of its own changes nothing more.
    expect(save(root).code).toBe(0);
    expect(refValueOf(here.store, "refs/heads/main")).toBe(tip);
  });

  it("keeps the folder's base where another writer's files could not be laid, so the next save sets none of them back", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, "locked/a.md", "a\n");
    expect(save(root).code).toBe(0);
    moveUnder(here, "main", "locked/new.md");
    // The folder's own folder refuses the write, so the other writer's file cannot be laid.
    chmodSync(join(here.folder, "locked"), 0o555);
    try {
      writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
      expect(save(root).code).toBe(0);
    } finally {
      chmodSync(join(here.folder, "locked"), 0o755);
    }
    expect(existsSync(join(here.folder, "locked/new.md"))).toBe(false);
    const next = save(root);
    expect(next.code, next.err).toBe(0);
    expect(tipFiles(here, "main")).toContain("locked/new.md");
    expect(readFileSync(join(here.folder, "locked/new.md"), "utf8")).toBe("locked/new.md\n");
  });

  it("commits the record's bytes the claims checked, whatever the file holds after the check", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    const checked: string[] = [];
    const done = withWriterLock(here.store, (held) =>
      commitFolder(held, here, {
        mode: "save",
        message: "test",
        claims: (claims) => {
          for (const claim of claims) checked.push(claim.after ?? "");
          // The agent writes the record again while the writer works (the verdict review's F6).
          writeRecords(root, recordPath("2026-11-23-a"), "---\nstate: nonsense\n---\n");
          return [];
        },
      }),
    );
    expect(done._tag === "ok" && done.value._tag).toBe("ok");
    expect(checked).toEqual([record("2026-11-23-a")]);
    const tip = refValueOf(here.store, "refs/heads/main") ?? "";
    expect(storeGit(here, false, "show", `${tip}:${recordPath("2026-11-23-a")}`).stdout).toBe(
      record("2026-11-23-a"),
    );
    expect(savedRecord(root, "2026-11-23-a")).toBe(record("2026-11-23-a"));
  });

  it(
    "two first commands at once in a new checkout draw one name and one folder",
    async () => {
      const root = workspace();
      const here = hereOf(root);
      const other = join(mkdtempSync(join(tmpdir(), "greenline-save-name-")), "b");
      dirs.push(other);
      git(root, "worktree", "add", "--quiet", "-b", "feature/b", other);
      const [first, second] = await Promise.all([
        startSaveEntry(other, ["follow"]),
        startSaveEntry(other, ["follow"]),
      ]);
      expect([first?.code, second?.code], `${first?.err ?? ""}${second?.err ?? ""}`).toEqual([
        0, 0,
      ]);
      const name = checkoutNameOf(other) ?? "";
      expect(readdirSync(join(here.store, "records")).sort()).toEqual([here.name, name].sort());
      expect(folderTwinOf(here.store, name)).toBe("twin/feature/b");
    },
    LONG,
  );

  it("past its bound it refuses and leaves the folder's files as they were", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    let moved = 0;
    const done = withWriterLock(here.store, (held) =>
      commitFolder(held, here, {
        mode: "save",
        message: "test",
        claims: () => [],
        options: { beforeMove: () => moveUnder(here, "main", `elsewhere/${String(moved++)}.md`) },
      }),
    );
    expect(done._tag === "ok" && done.value._tag).toBe("err");
    expect(moved).toBe(WRITER_TRIES);
    expect(tipFiles(here, "main")).not.toContain(recordPath("2026-11-23-a"));
    expect(readRecords(root, recordPath("2026-11-23-a"))).toBe(record("2026-11-23-a"));
  });

  it("a retry lays only its own paths, so a file the sparse folder leaves out is never deleted", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, recordPath("2026-11-23-done"), record("2026-11-23-done", "dropped"));
    writeRecords(root, "ledger/2026-11-23-done/report.md", "kept\n");
    expect(save(root).code).toBe(0);
    // The folder leaves the finished change's folder out, as a folder built after it is.
    writeFileSync(
      join(here.store, "repo.git", "worktrees", here.name, "info", "sparse-checkout"),
      "/*\n!/ledger/2026-11-23-done/\n",
    );
    rmSync(join(here.folder, "ledger", "2026-11-23-done"), { recursive: true, force: true });
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    const done = withWriterLock(here.store, (held) =>
      commitFolder(held, here, {
        mode: "save",
        message: "test",
        claims: () => [],
        options: {
          beforeMove: (attempt) => {
            if (attempt === 0) moveUnder(here, "main", "elsewhere/other.md");
          },
        },
      }),
    );
    expect(done._tag === "ok" && done.value._tag).toBe("ok");
    expect(tipFiles(here, "main")).toEqual(
      expect.arrayContaining([
        "ledger/2026-11-23-done/report.md",
        "elsewhere/other.md",
        recordPath("2026-11-23-a"),
      ]),
    );
  });

  for (const point of ["locked", "indexed", "built", "moved", "refreshed"] as const)
    it(
      `a kill ${point === "locked" ? "with the lock held" : `once the commit is ${point}`} leaves the twin at its last or its whole new commit, the store clean and the next save whole`,
      async () => {
        const root = workspace();
        const here = hereOf(root);
        writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
        expect(save(root).code).toBe(0);
        const last = refValueOf(here.store, "refs/heads/main");
        const text = `${record("2026-11-23-a")}more of the frame\n`;
        writeRecords(root, recordPath("2026-11-23-a"), text);
        const killed = await startSaveEntry(root, ["save"], {
          env: { GREENLINE_WRITER_STOP_AT: point },
        });
        expect(killed.signal, killed.err).toBe("SIGKILL");
        const tip = refValueOf(here.store, "refs/heads/main");
        if (tip !== last) {
          expect(storeGit(here, false, "rev-parse", `${tip ?? ""}^`).stdout.trim()).toBe(last);
          expect(tipFiles(here, "main")).toContain(recordPath("2026-11-23-a"));
        }
        const fsck = storeGit(here, false, "fsck", "--no-dangling");
        expect(fsck.status, fsck.stderr + fsck.stdout).toBe(0);
        expect(readRecords(root, recordPath("2026-11-23-a"))).toBe(text);
        const next = save(root);
        expect(next.code, next.err).toBe(0);
        expect(savedRecord(root, "2026-11-23-a")).toBe(text);
        expect(existsSync(join(here.store, "local", "writer.lock"))).toBe(false);
      },
      LONG,
    );
});

describe("the store's own hooks", () => {
  it("refuse a ref change without the writer's mark", () => {
    const root = workspace();
    const here = hereOf(root);
    const main = refValueOf(here.store, "refs/heads/main") ?? "";
    const refused = storeGit(here, false, "update-ref", "refs/heads/elsewhere", main);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("writer-only, greenline's store hook");
    expect(refValueOf(here.store, "refs/heads/elsewhere")).toBeUndefined();
  });

  it("refuse a commit made in a records folder, with its hooks skipped too", () => {
    const root = workspace();
    const here = hereOf(root);
    writeRecords(root, recordPath("2026-11-23-a"), record("2026-11-23-a"));
    const env = { ...process.env };
    delete env["GREENLINE_WRITER"];
    const run = (...args: string[]) =>
      spawnSync("git", ["-c", "user.name=O", "-c", "user.email=o@o", ...args], {
        cwd: here.folder,
        encoding: "utf8",
        env,
      });
    run("add", "-A");
    const refused = run("commit", "-qm", "by hand");
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("writer-only, greenline's store hook");
    const skipped = run("commit", "--no-verify", "-qm", "by hand");
    expect(skipped.status).not.toBe(0);
    expect(skipped.stderr).toContain("writer-only, greenline's store hook");
    expect(tipFiles(here, "main")).not.toContain(recordPath("2026-11-23-a"));
    expect(readFileSync(join(here.folder, recordPath("2026-11-23-a")), "utf8")).toBe(
      record("2026-11-23-a"),
    );
  });
});
