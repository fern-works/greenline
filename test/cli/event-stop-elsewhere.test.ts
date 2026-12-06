/**
 * The stop and its resume from another branch and another clone (J-274;
 * the runs j258c-states-stop-1, finding 1, and j258c-states-stop-2,
 * findings 1 and 2), through `greenline event`'s and `greenline status`'s
 * entry points on fixture repositories with real git: the owner stopped a
 * careful change on its own branch after the tests were shown, and the stop
 * was saved on the branch's twin. On main the next turn's opening named no
 * wait; in a second clone of the code sharing the store, the status found no
 * stop, since the branch stood there only as a remote-tracking one, and the
 * session's start read the records folder its own detached build was laying
 * and asked for a save of a record the stop had saved.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ok } from "../../src/commons/result.ts";
import type { JsonValue } from "../../src/core/contract.ts";
import { hookRunFileName } from "../../src/core/facts.ts";
import { parseModes, type ModesDefinition } from "../../src/core/modes.ts";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { runFollowCli } from "../../src/shell/cli/save.ts";
import { stoppedElsewhereText } from "../../src/shell/skill-loads.ts";
import { recordsHere, storeFolderPath } from "../../src/shell/store.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";
import { withPersonalChoices } from "../helpers/settings.ts";
import { execGit, saveUnchecked, writeRecords } from "../helpers/records.ts";

const ID = "2026-11-27-find-by-year";
const BRANCH = `greenline/${ID}`;
const RECORD = `ledger/${ID}.md`;
const SESSION = "01a1bd93-3737-7fb1-bef4-j274-stop-resume";
const YES = "Yes, go ahead. Write the tests first and show them to me before you write the code.";
const STOP = "Stop there for today; I will pick this up tomorrow.";
const RESUME = "Carry on with that change.";
const ACTION = "wait for the owner's review of the tests, then implement findByYear";
const NAMED = `stopped elsewhere: ${ID} on ${BRANCH}, its record saved on that branch's twin; it resumes on ${BRANCH}, switched to first`;
const WAIT = `waiting on: ${ACTION}, from the stopped change ${ID}'s next line`;
const RESUMED = `${NAMED}; ${WAIT}; the owner's words this turn resume the work: set state open as the first write, at build; the wait on the owner stands, the owner's review of the tests: do its act first, show again what it waits on where this checkout holds none, and wait for the owner's answer to it`;
/** The resume as the session's first prompt, at which the opening offered the stopped change's wait (J-298, ruling 3). */
const RESUME_TURN = { words: RESUME, card: false, offered: [{ change: ID, wait: ACTION }] };

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const definition = ((): ModesDefinition => {
  const path = join(import.meta.dirname, "..", "..", "corpus", "runtime", "modes.json");
  const parsed = parseModes(readFileSync(path, "utf8"), path);
  if (parsed._tag === "err") throw parsed.error;
  return parsed.value;
})();

const CONTEXT = z.object({
  hookSpecificOutput: z.object({ additionalContext: z.string() }),
});

/** A test's git in a workspace, records-aware: a checkout follows the code's branch with the records folder, as the code's post-checkout does. */
function git(root: string, ...args: string[]): string {
  return execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
  }).trim();
}

/** A plain git, which starts no follow: a checkout whose git hooks are off, before any command. */
function plainGit(root: string, ...args: string[]): void {
  const ran = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
}

function recordText(state: string): string {
  return [
    "---",
    "mode: careful",
    "choice: accepted",
    `yes: "${YES}"`,
    'why: "Find shelf books published in a year range, ordered oldest first."',
    `state: ${state}`,
    ...(state === "stopped" ? [`stopped: "${STOP}"`] : []),
    `next: "build: ${ACTION}"`,
    "---",
    "",
    "## build",
    "",
    "Wrote the range test before implementation; the tests remain uncommitted.",
    "",
  ].join("\n");
}

/** The shelf on main, the change opened on its own branch, stopped and saved there; the code still on the change's branch. */
function stoppedSandbox(): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-stop-elsewhere-"));
  dirs.push(root);
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(
    join(root, ".greenline.json"),
    withPersonalChoices({
      format: 1,
      targets: ["claude-code", "codex"],
      checks: [],
      proceed: "none",
      hooks: { adapters: true, git: false },
    }),
  );
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "shelf.js"), "export class Shelf {}\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  git(root, "checkout", "--quiet", "-b", BRANCH);
  writeRecords(root, RECORD, recordText("open"));
  saveUnchecked(root);
  // The stop's save, on the change's twin (J-249).
  writeRecords(root, RECORD, recordText("stopped"));
  saveUnchecked(root);
  return root;
}

/** The stop on the change's branch, and the checkout back on main, its records folder followed there. */
function backOnMain(): string {
  const root = stoppedSandbox();
  git(root, "checkout", "--quiet", "main");
  return root;
}

/** A second clone of the code on this machine, sharing the store, on main or the branch given, with no records folder built yet. */
function cloneOf(root: string, branch = "main"): string {
  const clone = join(mkdtempSync(join(tmpdir(), "greenline-second-")), "second");
  dirs.push(join(clone, ".."));
  execFileSync("git", ["clone", "--quiet", "-b", branch, root, clone], { stdio: "ignore" });
  execFileSync("git", ["remote", "set-head", "origin", "main"], { cwd: clone, stdio: "ignore" });
  return clone;
}

let tick = 0;

function fire(
  root: string,
  harness: string,
  payload: JsonValue,
  start?: (args: readonly string[]) => void,
): string {
  const writer = new RecordingWriter();
  tick += 1;
  const at = new Date(Date.parse("2026-11-27T09:40:00.000Z") + tick * 1000);
  runEventCli(["--harness", harness], writer.writer, {
    cwd: root,
    stdin: () => JSON.stringify(payload),
    now: () => at,
    factsFile: (startedAt) => hookRunFileName(startedAt, "hook01"),
    line: () => definition,
    // A start that runs nothing where the test gives none: a detached start leaves the event as it reads.
    start: start ?? (() => undefined),
  });
  expect(writer.err).toBe("");
  return writer.out === ""
    ? ""
    : CONTEXT.parse(JSON.parse(writer.out)).hookSpecificOutput.additionalContext;
}

const turn = (root: string, harness: string, prompt: string): string =>
  fire(root, harness, { hook_event_name: "UserPromptSubmit", session_id: SESSION, prompt });

/** A turn's end, whose note offers the waits the turn's mirror names to the owner's next words (J-298, ruling 2). */
const end = (root: string, harness: string): string =>
  fire(root, harness, {
    hook_event_name: "Stop",
    session_id: SESSION,
    last_assistant_message: "The change stopped on its branch waits for your review of its tests.",
    stop_hook_active: false,
  });

function status(root: string, ...flags: string[]): string {
  const writer = new RecordingWriter();
  runCli(["status", ...flags], writer.writer, "0.0.0-test", {
    cwd: root,
    version: "0.0.0-test",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

/** What a run returned, and the git processes it started. */
interface Counted<T> {
  readonly calls: number;
  readonly value: T;
}

/** The git processes a run starts, through a wrapper first on the path. */
function gitCalls<T>(run: () => T): Counted<T> {
  const bin = mkdtempSync(join(tmpdir(), "greenline-git-count-"));
  dirs.push(bin);
  const log = join(bin, "calls.log");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> "${log}"\nexec "${real}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  writeFileSync(log, "");
  const path = process.env["PATH"];
  process.env["PATH"] = `${bin}:${path ?? ""}`;
  try {
    const value = run();
    return {
      calls: readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line !== "").length,
      value,
    };
  } finally {
    process.env["PATH"] = path;
  }
}

describe("J-274 S1 the next turn on another branch names the change stopped on its branch, with its wait (ruling 2, j258c-states-stop-1 f1)", () => {
  for (const harness of ["claude-code", "codex"])
    it(`names it at the turn's opening on main, beside the owner's words, on ${harness}`, () => {
      const root = backOnMain();
      expect(turn(root, harness, RESUME)).toContain(RESUMED);
      expect(turn(root, harness, "What were we doing?")).toContain(
        `${NAMED}; ${WAIT}; the Waiting on row says it`,
      );
    });

  it("names it while the records folder still stands on the change's twin, before any follow", () => {
    const root = stoppedSandbox();
    plainGit(root, "switch", "--quiet", "main");
    const starts: string[][] = [];
    const opening = fire(
      root,
      "claude-code",
      { hook_event_name: "UserPromptSubmit", session_id: SESSION, prompt: RESUME },
      (args) => starts.push([...args]),
    );
    expect(starts).toEqual([["follow"]]);
    expect(opening).toContain(RESUMED);
  });

  it("names it on any branch with no record of its own, and not on the change's own branch", () => {
    const root = backOnMain();
    git(root, "checkout", "--quiet", "-b", "feature/other");
    expect(turn(root, "claude-code", RESUME)).toContain(RESUMED);
    git(root, "checkout", "--quiet", BRANCH);
    const own = turn(root, "claude-code", RESUME);
    expect(own).not.toContain("stopped elsewhere:");
    expect(own).toContain(`greenline: change ${ID}, careful, stopped`);
  });

  it("names a change whose next line waits on no word of the owner's alone, and none once its twin holds it done", () => {
    const root = stoppedSandbox();
    writeRecords(
      root,
      RECORD,
      recordText("stopped").replace(`next: "build: ${ACTION}"`, 'next: "build: write findByYear"'),
    );
    saveUnchecked(root);
    git(root, "checkout", "--quiet", "main");
    const opening = turn(root, "claude-code", RESUME);
    expect(opening).toContain(`  ${NAMED}\n`);
    expect(opening).not.toContain(WAIT);
    git(root, "checkout", "--quiet", BRANCH);
    writeRecords(root, RECORD, recordText("stopped").replace("state: stopped", "state: done"));
    saveUnchecked(root);
    git(root, "checkout", "--quiet", "main");
    expect(turn(root, "claude-code", RESUME)).not.toContain("stopped elsewhere:");
  });

  it("reads the store's twins by file reads alone, starting no git process (ruling 5)", () => {
    const root = backOnMain();
    const read = gitCalls(() => stoppedElsewhereText(root, RESUME_TURN));
    expect(read.value).toEqual([RESUMED]);
    expect(read.calls).toBe(0);
    // A twin whose derived index is gone is left for the status, which reads it through git.
    const here = recordsHere(root);
    if (here === undefined) throw new Error("no records folder");
    rmSync(storeFolderPath(here.store, "derived", `${encodeURIComponent(`twin/${BRANCH}`)}.json`));
    const stale = gitCalls(() => stoppedElsewhereText(root, RESUME_TURN));
    expect(stale).toEqual({ calls: 0, value: [] });
    expect(status(root)).toContain(`  stopped on other branches: ${ID}\n`);
  });

  it("starts as many git processes at the turn's start where a change stands stopped elsewhere as where none does (ruling 5)", () => {
    const root = stoppedSandbox();
    // A record on main, so the opening reads no orientation on either side.
    git(root, "checkout", "--quiet", "main");
    writeRecords(
      root,
      "ledger/2026-11-26-shelf.md",
      recordText("stopped").replace("state: stopped", "state: done"),
    );
    saveUnchecked(root);
    // Each side's event once first, so a note every event writes once stands on both.
    turn(root, "claude-code", RESUME);
    end(root, "claude-code");
    const named = gitCalls(() => turn(root, "claude-code", RESUME));
    expect(named.value).toContain(RESUMED);
    git(root, "checkout", "--quiet", BRANCH);
    writeRecords(root, RECORD, recordText("stopped").replace("state: stopped", "state: done"));
    saveUnchecked(root);
    git(root, "checkout", "--quiet", "main");
    turn(root, "claude-code", RESUME);
    end(root, "claude-code");
    const none = gitCalls(() => turn(root, "claude-code", RESUME));
    expect(none.value).not.toContain("stopped elsewhere:");
    expect(named.calls).toBe(none.calls);
    // The wrapper sees a command's git: the status reads through git.
    expect(gitCalls(() => status(root)).calls).toBeGreaterThan(0);
  });

  it("lets the change's own twin decide, and names no change whose own twin a hook cannot read, never a copy on another twin", () => {
    const root = stoppedSandbox();
    // A branch cut from the change's, its twin cut from the folder's tip with the stopped copy.
    git(root, "checkout", "--quiet", "-b", "greenline/2026-11-27-later");
    git(root, "checkout", "--quiet", BRANCH);
    writeRecords(root, RECORD, recordText("stopped").replace("state: stopped", "state: done"));
    saveUnchecked(root);
    git(root, "checkout", "--quiet", "main");
    expect(turn(root, "claude-code", RESUME)).not.toContain("stopped elsewhere:");
    const here = recordsHere(root);
    if (here === undefined) throw new Error("no records folder");
    rmSync(storeFolderPath(here.store, "derived", `${encodeURIComponent(`twin/${BRANCH}`)}.json`));
    expect(stoppedElsewhereText(root, RESUME_TURN)).toEqual([]);
  });

  it("names a change a linked worktree holds stopped as resuming there, and none the worktree set open and has not saved", () => {
    const root = backOnMain();
    const parent = mkdtempSync(join(tmpdir(), "greenline-worktree-"));
    dirs.push(parent);
    const worktree = join(parent, "wt");
    git(root, "worktree", "add", "--quiet", worktree, BRANCH);
    const opening = turn(root, "claude-code", RESUME);
    expect(opening).toContain(
      `stopped elsewhere: ${ID} on ${BRANCH}, its record saved on that branch's twin; it resumes in the worktree `,
    );
    expect(opening).toContain(`, which has ${BRANCH} checked out; ${WAIT}`);
    writeRecords(worktree, RECORD, recordText("open"));
    expect(turn(root, "claude-code", RESUME)).not.toContain("stopped elsewhere:");
  });

  it("prints the waiting line in greenline status --change on the change's branch (ruling 2)", () => {
    const root = backOnMain();
    git(root, "checkout", "--quiet", BRANCH);
    expect(status(root, "--change", ID)).toContain(
      `waiting on: ${ACTION}, from the record's next line; the Waiting on row says it\n`,
    );
  });
});

describe("J-274 S1 a second clone finds the stop in the store's twins (ruling 3, j258c-states-stop-2 f1)", () => {
  it("names it in the status and at the turn's opening, whose only copy of the branch is remote-tracking", () => {
    const root = stoppedSandbox();
    const clone = cloneOf(root);
    expect(
      execFileSync("git", ["branch", "--list"], { cwd: clone, encoding: "utf8" }),
    ).not.toContain(BRANCH);
    expect(status(clone)).toContain(`  stopped on other branches: ${ID}\n`);
    expect(turn(clone, "codex", RESUME)).toContain(RESUMED);
  });

  it("names it at a first turn's opening before any session's start named the clone or laid its folder", () => {
    const clone = cloneOf(stoppedSandbox());
    expect(recordsHere(clone)).toBeUndefined();
    expect(turn(clone, "claude-code", RESUME)).toContain(RESUMED);
  });

  it("names it where the clone holds no copy of the branch at all", () => {
    const root = stoppedSandbox();
    const clone = cloneOf(root);
    plainGit(clone, "update-ref", "-d", `refs/remotes/origin/${BRANCH}`);
    expect(status(clone)).toContain(`  stopped on other branches: ${ID}\n`);
    expect(turn(clone, "claude-code", RESUME)).toContain(RESUMED);
  });
});

describe("J-274 S1 a session's start that lays the records folder reads nothing more of it (ruling 4, j258c-states-stop-2 f2)", () => {
  /** The session's start in the clone, its detached build run before the event reads on, as a fast build can, leaving the given file in the folder. */
  function startLaying(clone: string, stray?: string): string {
    return fire(
      clone,
      "claude-code",
      { hook_event_name: "SessionStart", session_id: SESSION, source: "startup" },
      () => {
        runFollowCli({ cwd: clone, installation: () => ok(fixtureInstallation()) });
        if (stray !== undefined) writeRecords(clone, RECORD, stray);
      },
    );
  }

  it("says it laid the folder and asks no save of a record the stop saved, whatever the build left in the folder", () => {
    const clone = cloneOf(stoppedSandbox());
    const start = startLaying(clone, recordText("stopped"));
    expect(start).toContain(
      "greenline: no records folder stood for this checkout, so this session's start lays it in the background",
    );
    expect(start).not.toContain("unsaved:");
    expect(start).not.toContain("not saved");
    expect(start).not.toContain("greenline: the records folder is");
    // The stopped change is named from the store's twins all the same.
    expect(start).toContain(`${NAMED}; ${WAIT}; the Waiting on row says it`);
  });

  it("asks no save of the stopped record at a session's start in a clone on the change's branch, before the follow names it", () => {
    const root = stoppedSandbox();
    git(root, "checkout", "--quiet", "main");
    const clone = cloneOf(root, BRANCH);
    const start = fire(clone, "claude-code", {
      hook_event_name: "SessionStart",
      session_id: SESSION,
      source: "startup",
    });
    expect(recordsHere(clone)).toBeUndefined();
    expect(start).toContain(`greenline: change ${ID}, careful, stopped`);
    expect(start).not.toContain("not saved");
    expect(start).not.toContain("unsaved:");
  });

  it("reads the folder again at the next turn's start, once it stands", () => {
    const clone = cloneOf(stoppedSandbox());
    startLaying(clone);
    const next = turn(clone, "claude-code", RESUME);
    expect(next).toContain("greenline: the records folder is ");
    expect(next).not.toContain("unsaved:");
    expect(next).toContain(RESUMED);
  });

  it("names no difference of a folder whose follow the turn's start starts, and names it once the follow ran", () => {
    const root = stoppedSandbox();
    // An unsaved edit in the folder on the change's twin, then the code switched with no follow.
    writeRecords(root, "ledger/notes.txt", "a note\n");
    plainGit(root, "switch", "--quiet", "main");
    const opening = fire(
      root,
      "claude-code",
      { hook_event_name: "UserPromptSubmit", session_id: SESSION, prompt: RESUME },
      () => undefined,
    );
    expect(opening).toContain("greenline: the records folder is ");
    expect(opening).not.toContain("unsaved:");
    // While the follow is held the folder stays, and each start says where it reads.
    const held = `greenline: the records folder stands on twin/${BRANCH} and follows the code's branch to main, so this start reads the records as last saved on main; greenline status names the folder's unsaved files`;
    expect(opening).toContain(held);
    expect(turn(root, "claude-code", RESUME)).toContain(held);
    // A command follows, saving the folder before its switch; the next start reads the folder again.
    expect(status(root)).not.toContain("follows the code's branch to");
    writeRecords(root, "ledger/later.txt", "a later note\n");
    const followed = turn(root, "claude-code", RESUME);
    expect(followed).not.toContain(held);
    expect(followed).toContain("unsaved:");
  });

  it("reads the records as last saved while greenline's writer is at work in the store, and says so", () => {
    const root = stoppedSandbox();
    writeRecords(root, "ledger/notes.txt", "a note\n");
    expect(turn(root, "claude-code", RESUME)).toContain("unsaved:");
    const here = recordsHere(root);
    if (here === undefined) throw new Error("no records folder");
    // A live writer's lock: this process's own pid.
    writeFileSync(storeFolderPath(here.store, "lock"), `${String(process.pid)}\n`);
    try {
      const busy = turn(root, "claude-code", RESUME);
      expect(busy).toContain(
        `greenline: greenline's writer is at work in the store, so this start reads the records as last saved on twin/${BRANCH}`,
      );
      expect(busy).not.toContain("unsaved:");
    } finally {
      rmSync(storeFolderPath(here.store, "lock"), { force: true });
    }
  });
});
