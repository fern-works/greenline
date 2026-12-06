/**
 * The landing found four ways and merged into the artifacts' `main` (J-253,
 * rulings 11, 12 and 19): a change whose code reaches the code's default
 * branch by a merge commit, by a rebase or by a squash is found at the next
 * command, by its own commits there, its name anywhere in the landed
 * message, a tree equal to its last commit's, or a patch equal to one of
 * its commits'; the owner's word, `greenline land`, lands one the finder
 * did not find. One `landed` line says how, and every twin that holds a
 * binding line of the change's commits is merged into the artifacts'
 * `main`, which then holds its record, its checks and its lines. A commit
 * on the default branch is never read as another change's landing.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ok } from "../../src/commons/result.ts";
import { runLandCli } from "../../src/shell/cli/land.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { openingText, type FollowPoint } from "../../src/shell/records.ts";
import { readyRecords } from "../../src/shell/save.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import { recordsHere, refValueOf } from "../../src/shell/store.ts";
import { treeFiles } from "../../src/shell/writer.ts";
import { landingText } from "../../src/shell/landing.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { startSaveEntry } from "../helpers/cli.ts";
import { bindCommitTo, bindingLines, nextCommand } from "../helpers/bindings.ts";
import { readRecords, recordsOf, save, secondClone, writeRecords } from "../helpers/records.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-24-loans";
const OTHER = "2026-11-24-members";

function git(root: string, ...args: string[]): string {
  const ran = spawnSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
  return ran.stdout.trim();
}

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-landing-"));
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

const record = (id: string, state = "open"): string =>
  [
    "---",
    "mode: quick",
    `state: ${state}`,
    `why: "the change ${id}"`,
    "choice: owner",
    "---",
    "",
    "## frame",
    "",
    "lend a book",
    "",
  ].join("\n");

/** A record whose frame says the words given, as an edit of it on one twin. */
const framed = (id: string, words: string): string =>
  record(id).replace("lend a book", `lend a book ${words}`);

const SHARED = "2026-11-24-shared";

/** What the artifacts' main holds of a landed change: its record, its check's fact and its binding lines. */
const OWN_FILES = [
  `ledger/${ID}.md`,
  `ledger/${ID}/bindings.jsonl`,
  `ledger/${ID}/checks/20261124T120000000Z-abcdef.json`,
];

/** `greenline status --change <id>` as the CLI prints it. */
function statusOf(root: string, id: string): string {
  const writer = new RecordingWriter();
  runCli(["status", "--change", id], writer.writer, "0.0.0", {
    cwd: root,
    version: "0.0.0",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

function ready(root: string, at?: (point: FollowPoint) => void): void {
  const manifest = workspaceSettings(root);
  if (manifest === undefined) throw new Error("no settings");
  const done = readyRecords(
    {
      root,
      manifest,
      line: () => fixtureInstallation().modes,
      installation: () => fixtureInstallation(),
    },
    at,
  );
  if (done._tag === "err") throw done.error;
}

/** The shared record saved on main, then edited on the change's twin, the folder back on main after. */
function sharedEditedOnFeature(root: string): void {
  writeRecords(root, `ledger/${SHARED}.md`, record(SHARED));
  expect(save(root).code).toBe(0);
  built(root);
  git(root, "switch", "--quiet", "feature");
  ready(root);
  writeRecords(root, `ledger/${SHARED}.md`, framed(SHARED, "by feature"));
  expect(save(root).code).toBe(0);
  git(root, "switch", "--quiet", "main");
  ready(root);
}

/** A change on its own branch: its record saved on its twin, a check's fact beside it, and commits bound to it, the folder back on main after. */
function built(root: string, id = ID, branch = "feature", files = ["b.txt"]): readonly string[] {
  git(root, "switch", "--quiet", "-c", branch);
  ready(root);
  writeRecords(root, `ledger/${id}.md`, record(id));
  writeRecords(root, `ledger/${id}/checks/20261124T120000000Z-abcdef.json`, "{}\n");
  expect(save(root).code).toBe(0);
  const commits = files.map((file) => {
    writeFileSync(join(root, file), `${file} of ${id}\n`);
    git(root, "add", file);
    git(root, "commit", "--quiet", "-m", `build ${file}`);
    return bindCommitTo(root, id);
  });
  git(root, "switch", "--quiet", "main");
  ready(root);
  return commits;
}

function tip(root: string, twin: string): string | undefined {
  const here = recordsHere(root);
  return here === undefined ? undefined : refValueOf(here.store, `refs/heads/${twin}`);
}

function mainFiles(root: string): readonly string[] {
  const here = recordsHere(root);
  const at = tip(root, "main");
  return here === undefined || at === undefined ? [] : [...treeFiles(here.store, at).keys()];
}

/** The change's landed lines, as the index answers them. */
function landed(root: string, id = ID) {
  return bindingLines(root, id).filter((line) => line.kind === "landed");
}

/** The subjects of the artifacts' main, newest first. */
function mainLog(root: string): readonly string[] {
  const here = recordsHere(root);
  if (here === undefined) return [];
  return spawnSync(
    "git",
    ["--git-dir", join(here.store, "repo.git"), "log", "--format=%s", "main"],
    {
      encoding: "utf8",
    },
  ).stdout.split("\n");
}

/** A run of `greenline land`: its exit and its two streams. */
interface LandRun {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function land(root: string, args: readonly string[]): LandRun {
  const writer = new RecordingWriter();
  const code = runLandCli(args, writer.writer, {
    cwd: root,
    installation: () => ok(fixtureInstallation()),
  });
  return { code, out: writer.out, err: writer.err };
}

describe("J-253 ruling 11 a change's landing found four ways, and merged into the artifacts' main", () => {
  it("finds a merge commit by the change's own commits on the default branch, and merges its twin into main", () => {
    const root = workspace();
    built(root);
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    const merge = git(root, "rev-parse", "HEAD");
    ready(root);
    expect(landed(root)).toEqual([
      expect.objectContaining({ kind: "landed", change: ID, commit: merge, how: "commits" }),
    ]);
    expect(mainFiles(root)).toEqual(
      expect.arrayContaining([
        `ledger/${ID}.md`,
        `ledger/${ID}/bindings.jsonl`,
        `ledger/${ID}/checks/20261124T120000000Z-abcdef.json`,
      ]),
    );
    expect(readRecords(root, `ledger/${ID}.md`)).toBe(record(ID));
    expect(landingText(root, ID)).toContain(
      `landed: change ${ID} landed on main at ${merge.slice(0, 7)}, found by its own commits there`,
    );
    expect(statusOf(root, ID)).toContain(
      `landed: change ${ID} landed on main at ${merge.slice(0, 7)}, found by its own commits there`,
    );
    // A second command finds it landed and writes nothing more.
    const at = tip(root, "main");
    ready(root);
    expect(tip(root, "main")).toBe(at);
    expect(landed(root)).toHaveLength(1);
  });

  it("finds a rebase by an equal patch, the newest landed commit named", () => {
    const root = workspace();
    const commits = built(root, ID, "feature", ["b.txt", "c.txt"]);
    // The default branch moved on, so the rebased commits' trees are no tree of the change's.
    writeFileSync(join(root, "d.txt"), "main moved\n");
    git(root, "add", "d.txt");
    git(root, "commit", "--quiet", "-m", "main moves on");
    for (const commit of commits) git(root, "cherry-pick", commit);
    const head = git(root, "rev-parse", "HEAD");
    ready(root);
    expect(landed(root)).toEqual([expect.objectContaining({ commit: head, how: "patch" })]);
    expect(mainFiles(root)).toEqual(expect.arrayContaining(OWN_FILES));
  });

  it("finds a squash by a tree equal to the change's last commit's, and by its name where the message names it", () => {
    const root = workspace();
    built(root);
    git(root, "merge", "--quiet", "--squash", "feature");
    git(root, "commit", "--quiet", "-m", "squashed work");
    const squash = git(root, "rev-parse", "HEAD");
    ready(root);
    expect(landed(root)).toEqual([expect.objectContaining({ commit: squash, how: "tree" })]);
    expect(mainFiles(root)).toEqual(expect.arrayContaining(OWN_FILES));
    const named = workspace();
    built(named, ID, "feature", ["b.txt", "c.txt"]);
    writeFileSync(join(named, "d.txt"), "main moved\n");
    git(named, "add", "d.txt");
    git(named, "commit", "--quiet", "-m", "main moves on");
    git(named, "merge", "--quiet", "--squash", "feature");
    git(named, "commit", "--quiet", "-m", `Lend a book (#12)\n\nCloses change ${ID}.`);
    const by = git(named, "rev-parse", "HEAD");
    ready(named);
    expect(landed(named)).toEqual([expect.objectContaining({ commit: by, how: "name" })]);
    expect(mainFiles(named)).toEqual(expect.arrayContaining(OWN_FILES));
  });

  it("never reads a change's name inside a longer id as its name", () => {
    const root = workspace();
    built(root, ID, "feature", ["b.txt", "c.txt"]);
    writeFileSync(join(root, "d.txt"), "main moved\n");
    git(root, "add", "d.txt");
    git(root, "commit", "--quiet", "-m", "main moves on");
    git(root, "merge", "--quiet", "--squash", "feature");
    git(root, "commit", "--quiet", "-m", `Lend a book again\n\nCloses change ${ID}-again.`);
    ready(root);
    expect(landed(root)).toEqual([]);
  });

  it("never reads a commit as another change's landing", () => {
    const root = workspace();
    built(root);
    built(root, OTHER, "other", ["m.txt"]);
    git(root, "merge", "--quiet", "--squash", "feature");
    git(root, "commit", "--quiet", "-m", "squashed loans");
    ready(root);
    expect(landed(root)).toHaveLength(1);
    expect(landed(root, OTHER)).toEqual([]);
    expect(mainFiles(root)).not.toContain(`ledger/${OTHER}.md`);
  });

  it("never reads a teammate's commit as a change's landing by the patch of the change's merge of the base", () => {
    const root = workspace();
    built(root);
    git(root, "switch", "--quiet", "-c", "team");
    writeFileSync(join(root, "x.txt"), "a teammate's work\n");
    git(root, "add", "x.txt");
    git(root, "commit", "--quiet", "-m", "the teammate's work");
    git(root, "switch", "--quiet", "feature");
    ready(root);
    git(root, "merge", "--quiet", "--no-ff", "-m", "take the base", "team");
    bindCommitTo(root, ID);
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "merge", "--quiet", "--ff-only", "team");
    ready(root);
    expect(landed(root)).toEqual([]);
  });

  it("refuses the owner's word for a change no binding line names", () => {
    const root = workspace();
    built(root);
    git(root, "merge", "--quiet", "--squash", "feature");
    git(root, "commit", "--quiet", "-m", "squashed and changed by hand");
    const commit = git(root, "rev-parse", "HEAD");
    const refused = land(root, [commit, "--change", OTHER]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(`no binding line names change ${OTHER}`);
    expect(landed(root, OTHER)).toEqual([]);
  });

  it("keeps a landing left unmerged named, and found again, when another landing of the same reading merges", () => {
    const root = workspace();
    sharedEditedOnFeature(root);
    built(root, OTHER, "other", ["m.txt"]);
    writeRecords(root, `ledger/${SHARED}.md`, framed(SHARED, "by main"));
    expect(save(root).code).toBe(0);
    // Squashes, so no follow of the code's own merge finds the change's twin again, and the loans are read first.
    git(root, "merge", "--quiet", "--squash", "feature");
    git(root, "commit", "--quiet", "-m", "squashed loans");
    git(root, "merge", "--quiet", "--squash", "other");
    git(root, "commit", "--quiet", "-m", "squashed members");
    ready(root);
    expect(landed(root)).toEqual([]);
    expect(landed(root, OTHER)).toHaveLength(1);
    const named = `twin: main and twin/feature are left unmerged: both changed ledger/${SHARED}.md`;
    expect(openingText(root, undefined)).toContain(named);
    ready(root);
    expect(openingText(root, undefined)).toContain(named);
    // The line's own step: the file made on main to read as the change's twin holds it, by the command the line names.
    const step = /git --git-dir "([^"]+)" show (\S+?):(\S+) prints/.exec(
      openingText(root, undefined),
    );
    if (step === null) throw new Error("the line names no step");
    const [, repository = "", other = "", file = ""] = step;
    const shown = spawnSync("git", ["--git-dir", repository, "show", `${other}:${file}`], {
      encoding: "utf8",
    });
    expect(shown.status, shown.stderr).toBe(0);
    writeRecords(root, file, shown.stdout);
    expect(save(root).code).toBe(0);
    ready(root);
    expect(landed(root)).toHaveLength(1);
    expect(openingText(root, undefined)).not.toContain("left unmerged");
  });

  it("finds a landing again at the next command where its merge did not finish", () => {
    const root = workspace();
    built(root);
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    ready(root, (point) => {
      if (point === "merge-built") throw new Error("the merge did not finish");
    });
    expect(landed(root)).toEqual([]);
    ready(root);
    expect(landed(root)).toHaveLength(1);
    expect(mainFiles(root)).toContain(`ledger/${ID}.md`);
  });

  it("leaves main unmerged where another checkout's folder on it holds an unsaved edit the landing would lay over", () => {
    const root = workspace();
    sharedEditedOnFeature(root);
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    // The folder on main holds an edit of the record, unsaved when another checkout finds the landing.
    writeRecords(root, `ledger/${SHARED}.md`, framed(SHARED, "by main"));
    const second = secondClone(root);
    dirs.push(dirname(second));
    ready(second);
    expect(landed(root)).toEqual([]);
    expect(readRecords(root, `ledger/${SHARED}.md`)).toBe(framed(SHARED, "by main"));
    expect(openingText(root, undefined)).toContain(
      `twin: main and twin/feature are left unmerged: both changed ledger/${SHARED}.md`,
    );
    // A checkout whose folder is not on main is told too, since a landing waits on it.
    expect(openingText(second, undefined)).toContain(
      `twin: main and twin/feature are left unmerged: both changed ledger/${SHARED}.md`,
    );
  });

  it("lands a change without the twin of a branch stacked on it, whose own record stays off main (ruling 23)", () => {
    const root = workspace();
    built(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    // The stacked branch's twin is cut from the change's, so it holds the change's lines too.
    git(root, "switch", "--quiet", "-c", "stacked");
    ready(root);
    writeRecords(root, `ledger/${OTHER}.md`, record(OTHER));
    expect(save(root).code).toBe(0);
    writeFileSync(join(root, "s.txt"), "stacked work\n");
    git(root, "add", "s.txt");
    git(root, "commit", "--quiet", "-m", "stacked work");
    bindCommitTo(root, OTHER);
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    ready(root);
    expect(landed(root)).toHaveLength(1);
    expect(mainFiles(root)).toEqual(expect.arrayContaining(OWN_FILES));
    expect(mainFiles(root)).not.toContain(`ledger/${OTHER}.md`);
  });

  /** A change open on main with no remote, so the late binder guesses a commit that arrives there, and a commit made elsewhere that arrives by a pull. */
  function arrived(root: string, changed: boolean): string {
    writeRecords(root, `ledger/${OTHER}.md`, record(OTHER));
    expect(save(root).code).toBe(0);
    const elsewhere = join(mkdtempSync(join(tmpdir(), "greenline-forge-")), "forge");
    dirs.push(dirname(elsewhere));
    git(root, "clone", "--quiet", root, elsewhere);
    git(elsewhere, "merge", "--quiet", "--squash", "origin/feature");
    if (changed) writeFileSync(join(elsewhere, "b.txt"), "changed by hand at the merge\n");
    git(elsewhere, "commit", "--quiet", "-am", "squashed loans");
    git(root, "fetch", "--quiet", elsewhere, "main:arrived");
    git(root, "merge", "--quiet", "--ff-only", "arrived");
    const commit = git(root, "rev-parse", "HEAD");
    nextCommand(root);
    const guessed = [...bindingLines(root, ID), ...bindingLines(root, OTHER)].filter(
      (line) => line.kind === "guess" && line.commit === commit,
    );
    expect(guessed).toHaveLength(1);
    return commit;
  }

  it("finds a landing whose commit a guess ties on the default branch (ruling 24)", () => {
    const root = workspace();
    built(root);
    const squash = arrived(root, false);
    ready(root);
    expect(landed(root)).toEqual([expect.objectContaining({ commit: squash })]);
    expect(mainFiles(root)).toEqual(expect.arrayContaining(OWN_FILES));
  });

  it("refuses the owner's word with no change named on a commit only a guess ties (ruling 24)", () => {
    const root = workspace();
    built(root);
    const squash = arrived(root, true);
    const refused = land(root, [squash]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(`only a guess ties ${squash.slice(0, 12)}`);
    expect(refused.err).toContain("--change <id>");
    expect(landed(root)).toEqual([]);
    const done = land(root, [squash, "--change", ID]);
    expect(done.code, done.err).toBe(0);
    expect(landed(root)).toEqual([expect.objectContaining({ commit: squash, how: "word" })]);
  });

  it("finds a landing in a clone of a store whose other clone read a tip this one lacks (ruling 25)", () => {
    const root = workspace();
    built(root);
    const second = secondClone(root);
    dirs.push(dirname(second));
    // The first clone's main moves past what the second holds, and a command there reads it.
    writeFileSync(join(root, "y.txt"), "the first clone's work\n");
    git(root, "add", "y.txt");
    git(root, "commit", "--quiet", "-m", "main moves here");
    ready(root);
    git(second, "merge", "--quiet", "--squash", "origin/feature");
    git(second, "commit", "--quiet", "-m", "squashed loans");
    const squash = git(second, "rev-parse", "HEAD");
    ready(second);
    expect(landed(root)).toEqual([expect.objectContaining({ commit: squash })]);
  });

  it("lands on the owner's word a change the finder did not find, and refuses a commit the default branch does not hold", () => {
    const root = workspace();
    built(root);
    writeFileSync(join(root, "b.txt"), "written again by hand\n");
    git(root, "add", "b.txt");
    git(root, "commit", "--quiet", "-m", "the work, by hand");
    const commit = git(root, "rev-parse", "HEAD");
    ready(root);
    expect(landed(root)).toEqual([]);
    const refused = land(root, [git(root, "rev-parse", "feature"), "--change", ID]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("which the default branch main does not hold");
    const done = land(root, [commit, "--change", ID]);
    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`landed: change ${ID} landed on main at ${commit.slice(0, 7)}`);
    expect(landed(root)).toEqual([expect.objectContaining({ commit, how: "word" })]);
    expect(mainFiles(root)).toContain(`ledger/${ID}.md`);
  });

  it("merges into main each twin that holds a binding of the change, a holding twin among them (Q-17)", () => {
    const root = workspace();
    built(root);
    // A second checkout on the change's branch, whose twin the first holds, commits on its holding twin.
    git(root, "switch", "--quiet", "feature");
    ready(root);
    const second = secondClone(root, "feature");
    dirs.push(dirname(second));
    writeFileSync(join(second, "c.txt"), "from the second checkout\n");
    git(second, "add", "c.txt");
    git(second, "commit", "--quiet", "-m", "build c");
    bindCommitTo(second, ID);
    writeRecords(second, `ledger/${ID}/notes.md`, "the second checkout's note\n");
    expect(save(second).code).toBe(0);
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "fetch", "--quiet", second, "feature:feature");
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    ready(root);
    expect(landed(root)).toHaveLength(1);
    expect(mainFiles(root)).toEqual(
      expect.arrayContaining([`ledger/${ID}.md`, `ledger/${ID}/notes.md`]),
    );
  });

  it("merges at the landing a live second checkout's holding twin for the change's branch, its saves joining with no commit of its own (Q-17)", () => {
    const root = workspace();
    built(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    // A second checkout on the change's branch, whose twin the first holds, saves a file on its holding twin and binds no commit.
    const second = secondClone(root, "feature");
    dirs.push(dirname(second));
    writeRecords(second, `ledger/${ID}/notes.md`, "the second checkout's note\n");
    expect(save(second).code).toBe(0);
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    ready(root);
    expect(landed(root)).toHaveLength(1);
    expect(mainFiles(root)).toContain(`ledger/${ID}/notes.md`);
  });

  it("joins a released checkout's holding twin to its branch's twin at the release, its unsaved files among it, removes that twin, and the landing takes them to main (Q-17; J-296, ruling 2)", () => {
    const root = workspace();
    built(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    const second = secondClone(root, "feature");
    const name = recordsHere(second)?.name ?? "";
    writeFileSync(join(second, "c.txt"), "from the second checkout\n");
    git(second, "add", "c.txt");
    git(second, "commit", "--quiet", "-m", "build c");
    bindCommitTo(second, ID);
    expect(save(second).code).toBe(0);
    writeRecords(second, `ledger/${ID}/notes.md`, "the second checkout's note, unsaved\n");
    git(root, "fetch", "--quiet", second, "feature:from-second");
    // The second checkout's code folder goes, with its unsaved note.
    rmSync(dirname(second), { recursive: true, force: true });
    git(root, "switch", "--quiet", "main");
    ready(root);
    // The release joined the holding twin's saves to the branch's twin before it forgot the checkout (J-296, ruling 2).
    expect(tip(root, `detached/${name}`)).toBeUndefined();
    const feature = tip(root, "twin/feature");
    const store = recordsHere(root)?.store ?? "";
    expect([...treeFiles(store, feature ?? "").keys()]).toContain(`ledger/${ID}/notes.md`);
    git(
      root,
      "merge",
      "--quiet",
      "--no-ff",
      "-m",
      "Merge the second checkout's work",
      "from-second",
    );
    ready(root);
    expect(landed(root)).toHaveLength(1);
    expect(mainFiles(root)).toContain(`ledger/${ID}/notes.md`);
    expect(tip(root, `detached/${name}`)).toBeUndefined();
  });

  it("leaves one merge on main where two checkouts race for one landing", async () => {
    const root = workspace();
    built(root);
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    const second = secondClone(root);
    dirs.push(dirname(second));
    const ran = await Promise.all([
      startSaveEntry(root, ["follow"]),
      startSaveEntry(second, ["follow"]),
    ]);
    expect(ran.map((done) => done.code)).toEqual([0, 0]);
    expect(mainLog(root).filter((subject) => subject.startsWith("greenline: merge"))).toHaveLength(
      1,
    );
    expect(landed(root)).toHaveLength(1);
  });

  it.each(["merge-built", "merge-moved", "landing-merged"] as const)(
    "leaves a state the next command finishes where a landing is killed after %s",
    async (point) => {
      const root = workspace();
      built(root);
      git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
      const killed = await startSaveEntry(root, ["follow"], {
        env: { GREENLINE_WRITER_STOP_AT: point },
      });
      expect(killed.signal, killed.err).toBe("SIGKILL");
      const again = await startSaveEntry(root, ["follow"]);
      expect(again.code, again.err).toBe(0);
      expect(landed(root)).toHaveLength(1);
      expect(mainFiles(root)).toContain(`ledger/${ID}.md`);
      expect(
        mainLog(root).filter((subject) => subject.startsWith("greenline: merge")),
      ).toHaveLength(1);
    },
    120_000,
  );
});

describe("J-253 ruling 28 the follow's cost", () => {
  /** The git commands a step starts, as git's trace names them, one line each. */
  function traced(step: () => void): readonly string[] {
    const folder = mkdtempSync(join(tmpdir(), "greenline-trace-"));
    dirs.push(folder);
    const file = join(folder, "trace");
    process.env["GIT_TRACE"] = file;
    try {
      step();
    } finally {
      delete process.env["GIT_TRACE"];
    }
    return existsSync(file)
      ? readFileSync(file, "utf8")
          .split("\n")
          .filter((line) => line.includes("trace: built-in: git "))
      : [];
  }

  it("asks git nothing for the default branch at a command with no ref moved", () => {
    const root = workspace();
    built(root);
    ready(root);
    const started = traced(() => {
      ready(root);
    });
    expect(
      started.filter((line) => /symbolic-ref|config --get init\.defaultBranch/.test(line)),
    ).toEqual([]);
  });

  it("asks git once for every twin whose code branch is gone, whatever their count", () => {
    const root = workspace();
    for (const n of [1, 2, 3, 4])
      built(root, `2026-11-24-gone${String(n)}`, `gone${String(n)}`, [`g${String(n)}.txt`]);
    for (const n of [1, 2, 3, 4]) git(root, "branch", "-D", `gone${String(n)}`);
    writeFileSync(join(root, "z.txt"), "main moves\n");
    git(root, "add", "z.txt");
    git(root, "commit", "--quiet", "-m", "main moves");
    const started = traced(() => {
      ready(root);
    });
    // One reading of ancestry at most, the bindings index's of main, never one for each twin.
    expect(
      started.filter((line) => line.includes("merge-base --is-ancestor")).length,
    ).toBeLessThanOrEqual(1);
    expect(started.filter((line) => line.includes("for-each-ref --merged"))).toHaveLength(1);
  });
});
