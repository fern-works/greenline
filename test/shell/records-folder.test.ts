import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  cpSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHECKOUT_FILE } from "../../src/core/store.ts";
import {
  ensureRecordsFolder,
  followsCode,
  openingText,
  refusalFolderLine,
  sparsePatterns,
} from "../../src/shell/records.ts";
import { folderDifference } from "../../src/shell/writer.ts";
import {
  checkoutNameOf,
  folderTwinOf,
  localPath,
  recordsHere,
  refValueOf,
} from "../../src/shell/store.ts";
import { readRecords, recordsOf, save, savedRecord, writeRecords } from "../helpers/records.ts";

/**
 * A checkout's records folder (J-249, rulings 11 and 12): its name, kept in
 * the checkout's own git directory, and the folder, a sparse worktree of the
 * store's repository on the checkout's twin, built by a command in under a
 * second, with what the agent wrote at its path laid back as unsaved.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(root: string, ...args: string[]): string {
  const ran = spawnSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
  return ran.stdout;
}

/** A git repository on main with a workspace's settings, committed. */
function workspace(name = "shelf"): string {
  const parent = mkdtempSync(join(tmpdir(), "greenline-records-"));
  dirs.push(parent);
  const root = join(parent, name);
  mkdirSync(root);
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(
    join(root, ".greenline.json"),
    `${JSON.stringify({ format: 1, targets: ["claude-code"] })}\n`,
  );
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  return root;
}

const RECORD = "ledger/2026-11-23-shelf.md";
const record = (state: string): string =>
  [
    "---",
    "mode: quick",
    `state: ${state}`,
    'why: "the shelf finds books by author"',
    "choice: owner",
    "---",
    "",
    "## frame",
    "",
    "find a book by its author",
    "",
  ].join("\n");

describe("the records folder", () => {
  it("is named from the checkout's folder and four characters, kept in its own git directory", () => {
    const root = workspace("Book Shelf");
    recordsOf(root);
    const name = checkoutNameOf(root) ?? "";
    expect(name).toMatch(/^book-shelf-[a-z0-9]{4}$/);
    expect(readFileSync(join(root, ".git", CHECKOUT_FILE), "utf8").trim()).toBe(name);
  });

  it("is a worktree of the store's repository on the code's twin, main for the default branch", () => {
    const root = workspace();
    const folder = recordsOf(root);
    const here = recordsHere(root);
    expect(here?.folder).toBe(folder);
    expect(existsSync(join(folder, ".git"))).toBe(true);
    expect(here === undefined ? undefined : folderTwinOf(here.store, here.name)).toBe("main");
    expect(here === undefined ? false : followsCode(root, here)).toBe(true);
  });

  it("is built in under one second", () => {
    const root = workspace();
    recordsOf(root);
    const copy = workspace("other");
    const started = performance.now();
    recordsOf(copy);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("is built on twin/<branch> cut from main for a checkout on another branch", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/x");
    recordsOf(root);
    const here = recordsHere(root);
    expect(here === undefined ? undefined : folderTwinOf(here.store, here.name)).toBe(
      "twin/feature/x",
    );
    expect(
      here === undefined ? undefined : refValueOf(here.store, "refs/heads/twin/feature/x"),
    ).toBe(here === undefined ? "" : refValueOf(here.store, "refs/heads/main"));
  });

  it("is built on the holding twin for a checkout with no branch", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "--detach");
    recordsOf(root);
    const here = recordsHere(root);
    expect(here === undefined ? undefined : folderTwinOf(here.store, here.name)).toBe(
      `detached/${here?.name ?? ""}`,
    );
  });

  it("lays back the files the agent wrote at its path as unsaved", () => {
    const root = workspace();
    const folder = recordsOf(root);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(join(folder, "ledger"), { recursive: true });
    writeFileSync(join(folder, RECORD), record("open"));
    const built = ensureRecordsFolder(root);
    expect(built._tag).toBe("ok");
    expect(readRecords(root, RECORD)).toBe(record("open"));
    expect(savedRecord(root, "2026-11-23-shelf")).toBeUndefined();
  });

  it("leaves out the ledger folders of finished changes, and holds the open ones and every change's pictures (J-282, ruling 2)", () => {
    expect(
      sparsePatterns({
        twin: "main",
        commit: "c",
        records: { "2026-01-01-a": record("done"), "2026-01-02-b": record("open") },
      }),
    ).toEqual(["/*", "!/ledger/2026-01-01-a/"]);
  });

  it("keeps a moved checkout's name and draws a new one for a copy whose name is in use", () => {
    const root = workspace();
    recordsOf(root);
    const name = checkoutNameOf(root);
    const copy = `${root}-copy`;
    cpSync(root, copy, { recursive: true });
    dirs.push(copy);
    recordsOf(copy);
    expect(checkoutNameOf(copy)).not.toBe(name);
    const moved = `${root}-moved`;
    renameSync(root, moved);
    dirs.push(moved);
    recordsOf(moved);
    expect(checkoutNameOf(moved)).toBe(name);
  });

  it("gives a git directory made again at a path the name the store last gave that path", () => {
    const root = workspace();
    const folder = recordsOf(root);
    const name = checkoutNameOf(root);
    rmSync(join(root, ".git", CHECKOUT_FILE));
    expect(checkoutNameOf(root)).toBeUndefined();
    expect(recordsOf(root)).toBe(folder);
    expect(checkoutNameOf(root)).toBe(name);
  });

  it("saves a record on the twin, read back as last saved", () => {
    const root = workspace();
    writeRecords(root, RECORD, record("open"));
    const ran = save(root);
    expect(ran.err).toBe("");
    expect(ran.code).toBe(0);
    expect(ran.out).toMatch(/^saved [0-9a-f]{40} on main in .+: ledger\/2026-11-23-shelf\.md\n$/);
    expect(savedRecord(root, "2026-11-23-shelf")).toBe(record("open"));
  });
});

describe("J-250 S1 the folder against its last save, read with no git process", () => {
  /** The folder's difference from its last save, as a hook reads it. */
  const difference = (root: string) => {
    const here = recordsHere(root);
    if (here === undefined) throw new Error("no records folder");
    return folderDifference(here);
  };

  it("reads a saved folder as level, then names a changed, an added and a deleted file each", () => {
    const root = workspace();
    writeRecords(root, RECORD, record("open"));
    writeRecords(root, "ledger/2026-11-23-shelf/notes.md", "notes\n");
    expect(save(root).code).toBe(0);
    expect(difference(root)).toEqual({ changed: [], added: [], deleted: [] });
    writeRecords(root, RECORD, `${record("open")}more of the frame\n`);
    writeRecords(root, "ledger/2026-11-23-shelf/more.md", "more\n");
    rmSync(join(recordsOf(root), "ledger/2026-11-23-shelf/notes.md"));
    expect(difference(root)).toEqual({
      changed: [RECORD],
      added: ["ledger/2026-11-23-shelf/more.md"],
      deleted: ["ledger/2026-11-23-shelf/notes.md"],
    });
    expect(save(root).code).toBe(0);
    expect(difference(root)).toEqual({ changed: [], added: [], deleted: [] });
  });

  it("reads a file rewritten with its bytes unchanged as level, its blob compared where its time moved", () => {
    const root = workspace();
    writeRecords(root, RECORD, record("open"));
    expect(save(root).code).toBe(0);
    writeFileSync(join(recordsOf(root), RECORD), record("open"));
    expect(difference(root)).toEqual({ changed: [], added: [], deleted: [] });
  });

  it("names a record a snapshot kept unsaved as changed, its refused bytes never taken for the saved blob", () => {
    const root = workspace();
    writeRecords(root, RECORD, record("open"));
    expect(save(root).code).toBe(0);
    // A record whose claims the writer refuses: the snapshot saves the rest and keeps this one's last save.
    writeRecords(root, RECORD, "---\nmode: quick\nstate: nonsense\n---\n");
    writeRecords(root, "ledger/2026-11-23-shelf/notes.md", "notes\n");
    expect(save(root, ["--snapshot"]).code).toBe(0);
    expect(savedRecord(root, "2026-11-23-shelf")).toBe(record("open"));
    expect(difference(root)).toEqual({ changed: [RECORD], added: [], deleted: [] });
  });

  it("opens the status with the folder's whole path, the working folder and the difference, and follows a refusal with the path", () => {
    const root = workspace();
    const folder = recordsOf(root);
    writeRecords(root, RECORD, record("open"));
    expect(save(root).code).toBe(0);
    writeRecords(root, RECORD, record("stopped"));
    expect(openingText(root, "2026-11-23-shelf").split("\n")).toEqual([
      `greenline: the records folder is ${folder}; every record is written there by its path in it, such as ledger/<id>.md, and greenline save saves it.`,
      `working files: ${localPath(root, "work")}/2026-11-23-shelf/, the change's own, never committed.`,
      `ids: a change's id here is <date>-<slug>-${(checkoutNameOf(root) ?? "").slice(-4)}, its date, a slug and this checkout's four characters, named so at the proposal.`,
      `unsaved: the records folder differs from its last save in 1 file, ${RECORD} changed; run greenline save to save them.`,
      "",
    ]);
    expect(refusalFolderLine(root)).toBe(`greenline: the records folder is ${folder}\n`);
  });
});
