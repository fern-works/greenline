import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runHookCli } from "../../src/shell/cli/hook.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { recordHintsLine } from "../../src/shell/record-hints.ts";
import { savedOnMain } from "../../src/shell/hooks.ts";
import {
  checkoutTwin,
  holdersOf,
  openingText,
  twinFacts,
  twinOfBranch,
  type FollowPoint,
} from "../../src/shell/records.ts";
import { readyRecords, saveRecords } from "../../src/shell/save.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import {
  folderTwinOf,
  recordsHere,
  refValueOf,
  worktreeTwins,
  type RecordsHere,
} from "../../src/shell/store.ts";
import { treeFiles } from "../../src/shell/writer.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { startSaveEntry } from "../helpers/cli.ts";
import {
  readRecords,
  recordsOf,
  save,
  saveUnchecked,
  savedRecord,
  secondClone,
  writeRecords,
} from "../helpers/records.ts";
import { RecordingWriter } from "../helpers/writer.ts";
import { bindCommitTo, bindingLines } from "../helpers/bindings.ts";

/**
 * Following the code's branch (J-249, ruling 13): a new branch cuts its twin
 * in the records folder, carrying the folder's unsaved files and committing
 * them there, from the artifacts' main where the base holds its HEAD
 * (J-289, ruling 2); a twin that stands is reached by a save first and a switch
 * after; a refused save leaves the folder where it is. A hook reads the two
 * HEADs by file reads and starts the follower detached; post-checkout does
 * the same and never fails. On the artifacts' main in a clone with a remote
 * an open record waits for its change's twin (ruling 14).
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

function workspace(remote = false): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-follow-"));
  dirs.push(root);
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(
    join(root, ".greenline.json"),
    `${JSON.stringify({ format: 1, targets: ["claude-code"] })}\n`,
  );
  recordsOf(root);
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  if (remote) git(root, "remote", "add", "origin", "https://example.com/shelf.git");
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
    "find a book by its author",
    "",
  ].join("\n");

/** A record whose frame says another thing, an authored edit two twins may make apart. */
const framed = (id: string, words: string): string =>
  record(id).replace("find a book by its author", `find a book ${words}`);

function ready(root: string, at?: (point: FollowPoint) => void) {
  const manifest = workspaceSettings(root);
  if (manifest === undefined) throw new Error("no settings");
  return readyRecords(
    {
      root,
      manifest,
      line: () => fixtureInstallation().modes,
      installation: () => fixtureInstallation(),
    },
    at,
  );
}

function twinHeld(root: string): string | undefined {
  const here = recordsHere(root);
  return here === undefined ? undefined : folderTwinOf(here.store, here.name);
}

function twinTip(root: string, twin: string): string | undefined {
  const here = recordsHere(root);
  return here === undefined ? undefined : refValueOf(here.store, `refs/heads/${twin}`);
}

/** A twin's tip's parents, in order. */
function parentsOf(root: string, twin: string): readonly string[] {
  const here = recordsHere(root);
  if (here === undefined) return [];
  const listed = spawnSync(
    "git",
    ["--git-dir", join(here.store, "repo.git"), "rev-list", "--parents", "-n", "1", twin],
    { encoding: "utf8" },
  );
  return listed.stdout.trim().split(" ").slice(1);
}

function tipFiles(root: string, twin: string): readonly string[] {
  const here = recordsHere(root);
  if (here === undefined) return [];
  const tip = refValueOf(here.store, `refs/heads/${twin}`);
  return tip === undefined ? [] : [...treeFiles(here.store, tip).keys()];
}

describe("the follow", () => {
  it("cuts a new branch's twin from the folder's, carrying the unsaved records, and commits them there alone", () => {
    const root = workspace();
    writeRecords(root, "ledger/2026-11-23-a.md", record("2026-11-23-a"));
    git(root, "switch", "--quiet", "-c", "greenline/2026-11-23-a");
    const followed = ready(root);
    expect(followed._tag === "ok" ? followed.value.follow.kind : followed.error.message).toBe(
      "cut",
    );
    expect(twinHeld(root)).toBe("twin/greenline/2026-11-23-a");
    expect(tipFiles(root, "twin/greenline/2026-11-23-a")).toContain("ledger/2026-11-23-a.md");
    expect(tipFiles(root, "main")).not.toContain("ledger/2026-11-23-a.md");
    expect(readRecords(root, "ledger/2026-11-23-a.md")).toBe(record("2026-11-23-a"));
  });

  it("saves first and then switches to a twin that stands", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/b");
    writeRecords(root, "ledger/2026-11-23-b.md", record("2026-11-23-b"));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "main");
    writeRecords(root, "ledger/2026-11-23-b.md", record("2026-11-23-b", "dropped"));
    // Back on main the folder saves its edit on twin/feature/b, then holds main.
    const back = ready(root);
    expect(back._tag === "ok" ? back.value.follow : back.error.message).toEqual({
      kind: "switched",
      twin: "main",
      from: "twin/feature/b",
      saved: {
        commit: twinTip(root, "twin/feature/b"),
        paths: ["ledger/2026-11-23-b.md"],
      },
    });
    expect(twinHeld(root)).toBe("main");
    git(root, "switch", "--quiet", "feature/b");
    ready(root);
    expect(savedRecord(root, "2026-11-23-b")).toBe(record("2026-11-23-b", "dropped"));
  });

  it("says where a save across a switch saved, and that the twin the folder holds now lacks it (J-276, ruling 4)", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/s");
    writeRecords(root, "ledger/2026-11-23-s.md", record("2026-11-23-s"));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "main");
    writeRecords(root, "ledger/2026-11-23-s.md", record("2026-11-23-s", "dropped"));
    const run = save(root);
    expect(run.code, run.err).toBe(0);
    const lines = run.out.split("\n");
    expect(lines[0]).toBe(
      `saved ${twinTip(root, "twin/feature/s") ?? ""} on twin/feature/s before the switch to main: ledger/2026-11-23-s.md; main lacks it`,
    );
    expect(lines[1]).toMatch(/^saved \S+ on main in .*: nothing changed since the last save$/);
    // A save with no switch says nothing of one.
    expect(save(root).out).not.toContain("before the switch");
  });

  it("names at the next save the save a detached follower made before a switch, once (J-276, ruling 4)", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/t");
    writeRecords(root, "ledger/2026-11-23-t.md", record("2026-11-23-t"));
    expect(save(root).code).toBe(0);
    writeRecords(root, "ledger/2026-11-23-t.md", record("2026-11-23-t", "dropped"));
    git(root, "switch", "--quiet", "main");
    // The follower post-checkout starts saves before the switch and prints nothing.
    const followed = ready(root);
    expect(followed._tag === "ok" ? followed.value.follow.kind : followed.error.message).toBe(
      "switched",
    );
    // A save that names nothing, as the viewer's, leaves the note for greenline save.
    const manifest = workspaceSettings(root);
    if (manifest === undefined) throw new Error("no settings");
    const quiet = saveRecords(
      {
        root,
        manifest,
        line: () => fixtureInstallation().modes,
        installation: () => fixtureInstallation(),
      },
      "save",
    );
    expect(quiet._tag === "ok" ? quiet.value.switched : quiet.error.message).toEqual([]);
    const run = save(root);
    expect(run.code, run.err).toBe(0);
    expect(run.out.split("\n")[0]).toBe(
      `saved ${twinTip(root, "twin/feature/t") ?? ""} on twin/feature/t before the switch to main: ledger/2026-11-23-t.md; main lacks it`,
    );
    expect(save(root).out).not.toContain("before the switch");
  });

  it("stays where it is and says why when the save before a switch is refused", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/c");
    ready(root);
    git(root, "switch", "--quiet", "main");
    writeRecords(root, "ledger/2026-11-23-c.md", "---\nmode: quick\nstate: nonsense\n---\n");
    const held = ready(root);
    expect(held._tag === "ok" ? held.value.follow.kind : "").toBe("held");
    expect(twinHeld(root)).toBe("twin/feature/c");
    expect(readRecords(root, "ledger/2026-11-23-c.md")).toBe(
      "---\nmode: quick\nstate: nonsense\n---\n",
    );
  });

  it("J-284 S1 names a follow a refused save holds: the outcome, the opening's twin: line, the save's refusal and the twin facts, dropped once the save passes (ruling 4)", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/h");
    ready(root);
    git(root, "switch", "--quiet", "main");
    const broken = "---\nmode: quick\nstate: nonsense\n---\n";
    writeRecords(root, "ledger/2026-11-23-h.md", broken);
    const held = ready(root);
    const follow = held._tag === "ok" ? held.value.follow : undefined;
    expect(follow).toMatchObject({ kind: "held", twin: "twin/feature/h", toward: "main" });
    const reason = follow?.kind === "held" ? follow.reason : "";
    expect(reason).toMatch(
      /^the records folder stays on twin\/feature\/h and does not move to main, since its save before the switch was refused: the change record '2026-11-23-h' does not parse: /,
    );
    // The opening, a session's start's and the status's, names it on a twin: line.
    expect(openingText(root, undefined)).toContain(
      `twin: ${reason}; once that save passes, greenline save commits on twin/feature/h and the folder follows the code's branch.\n`,
    );
    expect(twinFacts(root)).toEqual({
      twin: "twin/feature/h",
      twinHolder: null,
      twinHeld: { twin: "twin/feature/h", toward: "main", reason },
    });
    // The save's own refusal says the folder stays, in the follow's words.
    const refused = save(root);
    expect(refused.code).toBe(2);
    expect(refused.err.split("\n")[0]).toBe(reason);
    expect(twinHeld(root)).toBe("twin/feature/h");
    // A corrected record saves, the folder moves, and no line names a hold.
    writeRecords(root, "ledger/2026-11-23-h.md", record("2026-11-23-h"));
    const passed = save(root);
    expect(passed.code, passed.err).toBe(0);
    expect(twinHeld(root)).toBe("main");
    expect(openingText(root, undefined)).not.toContain("stays on");
    expect(twinFacts(root)?.twinHeld).toBeNull();
  });

  it("J-284 S1 reads no hold once the code moves to another branch than the held follow was for, and the start says the folder follows", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/m");
    ready(root);
    git(root, "switch", "--quiet", "main");
    writeRecords(root, "ledger/2026-11-23-m.md", "---\nmode: quick\nstate: nonsense\n---\n");
    ready(root);
    expect(twinFacts(root)?.twinHeld).not.toBeNull();
    git(root, "switch", "--quiet", "-c", "feature/x");
    expect(twinFacts(root)?.twinHeld).toBeNull();
    expect(openingText(root, undefined)).not.toContain("stays on");
    // The start names the folder as following, not held, while no follow has run.
    const starts: string[][] = [];
    const writer = new RecordingWriter();
    runEventCli(["--harness", "claude-code"], writer.writer, {
      cwd: root,
      stdin: () =>
        JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          session_id: "s1",
          cwd: root,
          prompt: "go",
        }),
      modes: () => ["quick", "regular", "careful"],
      start: (args) => starts.push([...args]),
    });
    expect(writer.out).toContain("and follows the code's branch to twin/feature/x");
  });

  it("J-284 S1 reads no hold once the code's branch is the folder's own twin again, before any follow", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/k");
    ready(root);
    git(root, "switch", "--quiet", "main");
    writeRecords(root, "ledger/2026-11-23-k.md", "---\nmode: quick\nstate: nonsense\n---\n");
    ready(root);
    expect(twinFacts(root)?.twinHeld).not.toBeNull();
    git(root, "switch", "--quiet", "feature/k");
    expect(twinFacts(root)?.twinHeld).toBeNull();
    expect(openingText(root, undefined)).not.toContain("stays on");
  });

  it("leaves an open record on main unsaved in a clone with a remote, and commits it with the cut", () => {
    const root = workspace(true);
    writeRecords(root, "ledger/2026-11-23-d.md", record("2026-11-23-d"));
    expect(save(root, ["--snapshot"]).code).toBe(0);
    expect(tipFiles(root, "main")).not.toContain("ledger/2026-11-23-d.md");
    git(root, "switch", "--quiet", "-c", "greenline/2026-11-23-d");
    ready(root);
    expect(tipFiles(root, "twin/greenline/2026-11-23-d")).toContain("ledger/2026-11-23-d.md");
    expect(tipFiles(root, "main")).not.toContain("ledger/2026-11-23-d.md");
  });
});

describe("the hooks and the follow", () => {
  function event(root: string, kind: string, starts: string[][]): string {
    const writer = new RecordingWriter();
    runEventCli(["--harness", "claude-code"], writer.writer, {
      cwd: root,
      stdin: () =>
        JSON.stringify({ hook_event_name: kind, session_id: "s1", cwd: root, prompt: "go" }),
      modes: () => ["quick", "regular", "careful"],
      start: (args) => starts.push([...args]),
    });
    return writer.out;
  }

  it("starts the follower detached where the code's HEAD names another twin than the folder holds", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/e");
    const starts: string[][] = [];
    event(root, "UserPromptSubmit", starts);
    expect(starts).toEqual([["follow"]]);
    expect(twinHeld(root)).toBe("main");
  });

  it("J-284 S1 says at a turn's start that a refused save holds the folder, and opens with its twin: line (ruling 4)", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/j");
    ready(root);
    git(root, "switch", "--quiet", "main");
    writeRecords(root, "ledger/2026-11-23-j.md", "---\nmode: quick\nstate: nonsense\n---\n");
    ready(root);
    const starts: string[][] = [];
    const out = event(root, "UserPromptSubmit", starts);
    expect(starts).toEqual([["follow"]]);
    expect(out).toContain(
      "greenline: the records folder stays on twin/feature/j, held there by a refused save before the switch, so this start reads the records as last saved on main",
    );
    expect(out).toContain(
      "twin: the records folder stays on twin/feature/j and does not move to main",
    );
    expect(out).not.toContain("and follows the code's branch to");
  });

  it("starts nothing where the folder follows the code", () => {
    const root = workspace();
    const starts: string[][] = [];
    event(root, "UserPromptSubmit", starts);
    expect(starts).toEqual([]);
  });

  it("names a missing folder in one line at a session's start, builds none and starts its build detached", () => {
    const root = mkdtempSync(join(tmpdir(), "greenline-follow-"));
    dirs.push(root);
    git(root, "init", "--quiet", "-b", "main");
    mkdirSync(join(root, ".greenline"), { recursive: true });
    writeFileSync(
      join(root, ".greenline.json"),
      `${JSON.stringify({ format: 1, targets: ["claude-code"] })}\n`,
    );
    const starts: string[][] = [];
    const out = event(root, "SessionStart", starts);
    expect(out).toContain(
      "no records folder stood for this checkout, so this session's start lays it in the background",
    );
    expect(starts).toEqual([["follow"]]);
    expect(recordsHere(root)).toBeUndefined();
  });

  it("starts a snapshot detached at a session's end", () => {
    const root = workspace();
    const starts: string[][] = [];
    event(root, "SessionEnd", starts);
    expect(starts).toEqual([["save", "--snapshot"]]);
  });

  it("post-checkout starts the follower on a branch checkout and never fails", () => {
    const root = workspace();
    const starts: string[][] = [];
    const writer = new RecordingWriter();
    const run = (flag: string) =>
      runHookCli(["post-checkout", "a", "b", flag], writer.writer, {
        cwd: root,
        stdin: () => "",
        start: (args) => starts.push([...args]),
      });
    expect(run("0")).toBe(0);
    expect(starts).toEqual([]);
    expect(run("1")).toBe(0);
    expect(starts).toEqual([["follow"]]);
  });
});

describe("J-262 a second checkout on one branch", () => {
  /** A first clone on the branch given, its settings committed, and a second clone of it on the same branch, both under the one home. */
  function twoClones(branch = "main") {
    const first = workspace();
    if (branch !== "main") {
      git(first, "switch", "--quiet", "-c", branch);
      ready(first);
    }
    const second = secondClone(first, branch === "main" ? undefined : branch);
    dirs.push(dirname(second));
    return { first, second };
  }

  function hereOf(root: string): RecordsHere {
    const here = recordsHere(root);
    if (here === undefined) throw new Error(`${root} has no records folder`);
    return here;
  }

  function tip(root: string, twin: string): string | undefined {
    return refValueOf(hereOf(root).store, `refs/heads/${twin}`);
  }

  function holding(root: string): string {
    return `detached/${hereOf(root).name}`;
  }

  /** Leave the branch in the first clone, its folder following to a twin of its own. */
  function leave(first: string): void {
    git(first, "switch", "--quiet", "-c", "elsewhere");
    ready(first);
  }

  function event(root: string, kind: string, starts: string[][]): string {
    const writer = new RecordingWriter();
    runEventCli(["--harness", "claude-code"], writer.writer, {
      cwd: root,
      stdin: () =>
        JSON.stringify({ hook_event_name: kind, session_id: "s1", cwd: root, prompt: "go" }),
      modes: () => ["quick", "regular", "careful"],
      start: (args) => starts.push([...args]),
    });
    return writer.out;
  }

  it("cuts the second clone's holding twin from the branch's twin as last saved, the first clone's saves in its folder", () => {
    const first = workspace();
    git(first, "switch", "--quiet", "-c", "feature/f");
    writeRecords(first, "ledger/2026-11-24-f.md", record("2026-11-24-f"));
    expect(save(first).code).toBe(0);
    const second = secondClone(first, "feature/f");
    dirs.push(dirname(second));
    expect(twinHeld(second)).toBe(holding(second));
    expect(tip(second, holding(second))).toBe(tip(first, "twin/feature/f"));
    expect(readRecords(second, "ledger/2026-11-24-f.md")).toBe(record("2026-11-24-f"));
  });

  it("moves a holding twin that stands forward to the branch's twin where it holds no commit of its own, and leaves one that holds one", () => {
    const { first, second } = twoClones();
    const rebuild = (): void => {
      rmSync(hereOf(second).folder, { recursive: true, force: true });
      recordsOf(second);
    };
    writeRecords(first, "ledger/2026-11-24-g.md", record("2026-11-24-g"));
    expect(save(first).code).toBe(0);
    rebuild();
    expect(tip(second, holding(second))).toBe(tip(first, "main"));
    writeRecords(second, "ledger/2026-11-24-h.md", record("2026-11-24-h"));
    expect(save(second).code).toBe(0);
    const own = tip(second, holding(second));
    writeRecords(first, "ledger/2026-11-24-i.md", record("2026-11-24-i"));
    expect(save(first).code).toBe(0);
    rebuild();
    expect(tip(second, holding(second))).toBe(own);
    expect(twinHeld(second)).toBe(holding(second));
  });

  it("keeps each twin's holder and its code folder in the derived index, which a command writes again once deleted", () => {
    const { first, second } = twoClones();
    const store = hereOf(first).store;
    const expected = {
      main: { checkout: hereOf(first).name, root: first },
      [holding(second)]: { checkout: hereOf(second).name, root: second },
    };
    expect(holdersOf(store).twins).toEqual(expected);
    rmSync(join(store, "local", "derived", "holders.json"));
    // Deleting it loses nothing: a reader reads the same from the files it is derived from.
    expect(holdersOf(store).twins).toEqual(expected);
    ready(second);
    expect(existsSync(join(store, "local", "derived", "holders.json"))).toBe(true);
  });

  it("answers this checkout's twin as the one its folder is on, for HEAD and for the branch its code is on", () => {
    const { first, second } = twoClones();
    expect(checkoutTwin(first, hereOf(first))).toBe("main");
    expect(checkoutTwin(second, hereOf(second))).toBe(holding(second));
    expect(twinOfBranch(second, hereOf(second), "main")).toBe(holding(second));
    expect(twinOfBranch(second, hereOf(second), "feature/z")).toBe("twin/feature/z");
  });

  it("reads the second clone level on its holding twin, naming the first clone, and a hook there starts no follower", () => {
    const { first, second } = twoClones();
    const followed = ready(second);
    expect(followed._tag === "ok" ? followed.value.follow : followed.error.message).toEqual({
      kind: "level",
      twin: holding(second),
      holder: first,
    });
    const starts: string[][] = [];
    const out = event(second, "UserPromptSubmit", starts);
    expect(starts).toEqual([]);
    expect(out).toContain(
      `twin: this checkout's records are on its own twin ${holding(second)}, since the checkout at ${first} holds main, the twin of this branch; greenline save commits here.`,
    );
    expect(event(first, "UserPromptSubmit", starts)).not.toContain("twin: this checkout's");
    expect(starts).toEqual([]);
  });

  it("reads the second clone's guards on its own twin: a discard line saved there lifts a reset, and one the first clone saved after the cut does not", () => {
    const lines = (discard: boolean): string =>
      [
        "---",
        "mode: quick",
        'why: "w"',
        "choice: accepted",
        'yes: "Yes."',
        "state: open",
        ...(discard ? ['discard: "drop it, the owner"'] : []),
        "---",
        "",
      ].join("\n");
    const { first, second } = twoClones("feature/d");
    const id = "2026-11-24-d";
    writeRecords(first, `ledger/${id}.md`, lines(false));
    saveUnchecked(first);
    rmSync(hereOf(second).folder, { recursive: true, force: true });
    recordsOf(second);
    writeRecords(first, `ledger/${id}.md`, lines(true));
    saveUnchecked(first);
    const reset = (root: string): number =>
      runEventCli(["--harness", "claude-code"], new RecordingWriter().writer, {
        cwd: root,
        stdin: () =>
          JSON.stringify({
            hook_event_name: "PreToolUse",
            tool_name: "Bash",
            tool_input: { command: "git reset --hard" },
            cwd: root,
          }),
      });
    expect(reset(second)).toBe(2);
    writeRecords(second, `ledger/${id}.md`, lines(true));
    saveUnchecked(second);
    expect(reset(second)).toBe(0);
  });

  it("reads a change closed on the holding twin there, and on the artifacts' main not until a merge puts it there (J-253, ruling 16)", () => {
    const { first, second } = twoClones();
    writeRecords(second, "ledger/2026-11-24-c.md", record("2026-11-24-c", "dropped"));
    expect(save(second).code).toBe(0);
    expect(savedRecord(second, "2026-11-24-c")).toBe(record("2026-11-24-c", "dropped"));
    expect(savedOnMain(second, "2026-11-24-c")).toBeUndefined();
    expect(savedOnMain(first, "2026-11-24-c")).toBeUndefined();
  });

  it("switches to the branch's twin once the first clone leaves it, where that twin holds the holding twin's tip, and removes the holding twin", () => {
    const { first, second } = twoClones();
    writeRecords(first, "ledger/2026-11-24-j.md", record("2026-11-24-j"));
    expect(save(first).code).toBe(0);
    leave(first);
    const back = ready(second);
    expect(back._tag === "ok" ? back.value.follow : back.error.message).toEqual({
      kind: "switched",
      twin: "main",
      from: holding(second),
    });
    expect(twinHeld(second)).toBe("main");
    expect(tip(second, holding(second))).toBeUndefined();
    expect(readRecords(second, "ledger/2026-11-24-j.md")).toBe(record("2026-11-24-j"));
  });

  it("moves the branch's twin forward to the holding twin where the holding twin holds it, and switches", () => {
    const { first, second } = twoClones();
    writeRecords(second, "ledger/2026-11-24-k.md", record("2026-11-24-k"));
    expect(save(second).code).toBe(0);
    const own = tip(second, holding(second));
    leave(first);
    const back = ready(second);
    expect(back._tag === "ok" ? back.value.follow.kind : back.error.message).toBe("switched");
    expect(tip(second, "main")).toBe(own);
    expect(twinHeld(second)).toBe("main");
    expect(tip(second, holding(second))).toBeUndefined();
  });

  it("joins the holding twin into the branch's twin where each holds a commit the other lacks, and takes the branch's twin (J-253, Q-17)", () => {
    const { first, second } = twoClones();
    writeRecords(second, "ledger/2026-11-24-l.md", record("2026-11-24-l"));
    expect(save(second).code).toBe(0);
    const own = tip(second, holding(second));
    writeRecords(first, "ledger/2026-11-24-m.md", record("2026-11-24-m"));
    expect(save(first).code).toBe(0);
    const theirs = tip(first, "main");
    leave(first);
    const back = ready(second);
    expect(back._tag === "ok" ? back.value.follow.kind : back.error.message).toBe("switched");
    expect(twinHeld(second)).toBe("main");
    expect(parentsOf(second, "main")).toEqual([theirs, own]);
    expect(tipFiles(second, "main")).toEqual(
      expect.arrayContaining(["ledger/2026-11-24-l.md", "ledger/2026-11-24-m.md"]),
    );
    expect(tip(second, holding(second))).toBeUndefined();
    expect(readRecords(second, "ledger/2026-11-24-m.md")).toBe(record("2026-11-24-m"));
  });

  it("J-284 S1 reads no hold on the holding twin once another checkout takes the branch's twin again, the folder level there", () => {
    const { first, second } = twoClones();
    ready(second);
    writeRecords(second, "ledger/2026-11-24-q.md", "---\nmode: quick\nstate: nonsense\n---\n");
    leave(first);
    const held = ready(second);
    expect(held._tag === "ok" ? held.value.follow : held.error.message).toMatchObject({
      kind: "held",
      twin: holding(second),
      toward: "main",
    });
    expect(twinFacts(second)?.twinHeld).not.toBeNull();
    git(first, "switch", "--quiet", "main");
    ready(first);
    expect(twinFacts(second)?.twinHeld).toBeNull();
    expect(openingText(second, undefined)).not.toContain("stays on");
  });

  it("J-284 S1 names a holding twin's refused save for the branch whose saves it keeps, the record named in the save's refusal", () => {
    const { first, second } = twoClones("feature/p");
    writeRecords(second, "ledger/2026-11-24-p.md", record("2026-11-24-p"));
    expect(save(second).code).toBe(0);
    git(first, "switch", "--quiet", "main");
    ready(first);
    writeRecords(second, "ledger/2026-11-24-p.md", "---\nmode: quick\nstate: nonsense\n---\n");
    git(second, "switch", "--quiet", "main");
    const held = ready(second);
    const follow = held._tag === "ok" ? held.value.follow : undefined;
    expect(follow).toMatchObject({
      kind: "held",
      twin: holding(second),
    });
    const reason = follow?.kind === "held" ? follow.reason : "";
    // The saves wait to merge into the twin they were kept for; the folder moves nowhere.
    expect(reason).toMatch(
      new RegExp(
        `^the records folder stays on ${holding(second)}, since its save before its saves for twin/feature/p merge into that twin was refused: the change record '2026-11-24-p' does not parse`,
      ),
    );
    expect(twinFacts(second)?.twinHeld).toEqual({ twin: holding(second), toward: "main", reason });
    const refused = save(second);
    expect(refused.code).toBe(2);
    expect(refused.err.split("\n")[0]).toBe(reason);
  });

  it("stays on the holding twin where both twins changed one record apart, its save passing and the status naming the twin and the file", () => {
    const { first, second } = twoClones();
    writeRecords(first, "ledger/2026-11-24-n.md", record("2026-11-24-n"));
    expect(save(first).code).toBe(0);
    ready(second);
    writeRecords(second, "ledger/2026-11-24-n.md", framed("2026-11-24-n", "by its title"));
    expect(save(second).code).toBe(0);
    const own = tip(second, holding(second));
    writeRecords(first, "ledger/2026-11-24-n.md", record("2026-11-24-n", "dropped"));
    expect(save(first).code).toBe(0);
    const theirs = tip(first, "main");
    leave(first);
    const stayed = ready(second);
    expect(stayed._tag === "ok" ? stayed.value.follow : stayed.error.message).toEqual({
      kind: "waiting",
      twin: holding(second),
      branch: "main",
    });
    // Nothing of either twin is dropped.
    expect([tip(second, holding(second)), tip(second, "main")]).toEqual([own, theirs]);
    const saved = save(second);
    expect(saved.code, saved.err).toBe(0);
    expect(openingText(second, undefined)).toContain(
      `twin: ${holding(second)} and main are left unmerged: both changed ledger/2026-11-24-n.md; git --git-dir "${join(recordsHere(second)?.store ?? "", "repo.git")}" show main:ledger/2026-11-24-n.md prints main's text; write it in the records folder as it should stand, save it, and run greenline settle ledger/2026-11-24-n.md from this checkout, which merges the two keeping this checkout's text.`,
    );
    const starts: string[][] = [];
    event(second, "UserPromptSubmit", starts);
    expect(starts).toEqual([]);
  });
});

describe("J-253 the code's merges mirrored by a merge of twins (rulings 9 and 10)", () => {
  const A = "2026-11-24-alpha";
  const B = "2026-11-24-beta";

  /** A change's record saved on the checkout's twin and a commit of the code bound to it. */
  function change(root: string, id: string, file: string): string {
    writeRecords(root, `ledger/${id}.md`, record(id));
    expect(save(root).code).toBe(0);
    writeFileSync(join(root, file), `${id}\n`);
    git(root, "add", file);
    git(root, "commit", "--quiet", "-m", id);
    return bindCommitTo(root, id);
  }

  it("merges the merged branch's twin into the receiving twin at the next command: two parents, both twins' lines and records", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "other");
    ready(root);
    const bound = change(root, A, "a.txt");
    // The folder goes back to main's first, though a branch made from main starts its twin from main all the same (J-289, ruling 2).
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "switch", "--quiet", "-c", "feature");
    ready(root);
    change(root, B, "b.txt");
    const before = [twinTip(root, "twin/feature"), twinTip(root, "twin/other")];
    git(root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
    const followed = ready(root);
    expect(followed._tag).toBe("ok");
    expect(parentsOf(root, "twin/feature")).toEqual(before);
    expect(tipFiles(root, "twin/feature")).toEqual(
      expect.arrayContaining([
        `ledger/${A}.md`,
        `ledger/${A}/bindings.jsonl`,
        `ledger/${B}.md`,
        `ledger/${B}/bindings.jsonl`,
      ]),
    );
    expect(readRecords(root, `ledger/${A}.md`)).toBe(record(A));
    expect(bindingLines(root, A).some((line) => line.commit === bound)).toBe(true);
    // A command that owes no merge merges nothing again.
    const merged = twinTip(root, "twin/feature");
    ready(root);
    expect(twinTip(root, "twin/feature")).toBe(merged);
  });

  it("merges the base's twin into a branch's twin once the code merges the base into the branch", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature");
    ready(root);
    git(root, "switch", "--quiet", "main");
    ready(root);
    change(root, A, "a.txt");
    git(root, "switch", "--quiet", "feature");
    ready(root);
    const own = change(root, B, "b.txt");
    expect(tipFiles(root, "twin/feature")).not.toContain(`ledger/${A}.md`);
    git(root, "merge", "--quiet", "--no-ff", "-m", "merge main", "main");
    ready(root);
    expect(parentsOf(root, "twin/feature")).toHaveLength(2);
    expect(tipFiles(root, "twin/feature")).toContain(`ledger/${A}/bindings.jsonl`);
    // The branch's own lines and records stand beside the base's.
    expect(tipFiles(root, "twin/feature")).toEqual(
      expect.arrayContaining([`ledger/${B}.md`, `ledger/${B}/bindings.jsonl`]),
    );
    expect(readRecords(root, `ledger/${B}.md`)).toBe(record(B));
    expect(bindingLines(root, B).some((line) => line.commit === own)).toBe(true);
  });

  it("takes the lander's page where both twins redrew it and marks it for redrawing", () => {
    const root = workspace();
    const page = (title: string): string =>
      `${JSON.stringify({ schema: "greenline.atlas-page/v1", title, layer: "core", summary: "s.", files: ["a.txt"], read: "2026-11-24", calls: [] })}\n`;
    writeRecords(root, "visuals/atlas/pages/loans.json", page("Loans"));
    writeRecords(root, "visuals/subsystems/loans.md", "# Loans\n");
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "-c", "other");
    ready(root);
    writeRecords(root, "visuals/subsystems/loans.md", "# Loans, as other drew them\n");
    change(root, A, "a.txt");
    // The folder goes back to main's first, though a branch made from main starts its twin from main all the same (J-289, ruling 2).
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "switch", "--quiet", "-c", "feature");
    ready(root);
    writeRecords(root, "visuals/subsystems/loans.md", "# Loans, as feature drew them\n");
    change(root, B, "b.txt");
    git(root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
    ready(root);
    expect(parentsOf(root, "twin/feature")).toHaveLength(2);
    expect(readRecords(root, "visuals/subsystems/loans.md")).toBe("# Loans, as other drew them\n");
    expect(JSON.parse(readRecords(root, "visuals/atlas/pages/loans.json")).redraw).toBe(true);
  });

  it("leaves the twin unmerged where both changed an authored file apart, drops nothing and names the twin and the file", () => {
    const root = workspace();
    writeRecords(root, "ledger/2026-11-24-shared.md", record("2026-11-24-shared"));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "-c", "other");
    ready(root);
    writeRecords(root, "ledger/2026-11-24-shared.md", framed("2026-11-24-shared", "by its title"));
    change(root, A, "a.txt");
    // The folder goes back to main's first, though a branch made from main starts its twin from main all the same (J-289, ruling 2).
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "switch", "--quiet", "-c", "feature");
    ready(root);
    writeRecords(root, "ledger/2026-11-24-shared.md", record("2026-11-24-shared", "dropped"));
    change(root, B, "b.txt");
    const before = [twinTip(root, "twin/feature"), twinTip(root, "twin/other")];
    git(root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
    ready(root);
    expect([twinTip(root, "twin/feature"), twinTip(root, "twin/other")]).toEqual(before);
    expect(openingText(root, undefined)).toContain(
      "twin: twin/feature and twin/other are left unmerged: both changed ledger/2026-11-24-shared.md; git --git-dir",
    );
    // Once the record stands as the other twin has it, the next command merges them.
    writeRecords(root, "ledger/2026-11-24-shared.md", framed("2026-11-24-shared", "by its title"));
    expect(save(root).code).toBe(0);
    ready(root);
    expect(parentsOf(root, "twin/feature")).toHaveLength(2);
    expect(openingText(root, undefined)).not.toContain("left unmerged");
  });

  it("names the file where the folder holds an unsaved edit of a record the merged twin changed, and lays neither over the other", () => {
    const root = workspace();
    writeRecords(root, "ledger/2026-11-24-shared.md", record("2026-11-24-shared"));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "-c", "other");
    ready(root);
    writeRecords(root, "ledger/2026-11-24-shared.md", framed("2026-11-24-shared", "by its title"));
    change(root, A, "a.txt");
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "switch", "--quiet", "-c", "feature");
    ready(root);
    change(root, B, "b.txt");
    // The folder's edit is unsaved when the code merges.
    writeRecords(root, "ledger/2026-11-24-shared.md", framed("2026-11-24-shared", "by its year"));
    git(root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
    ready(root);
    expect(parentsOf(root, "twin/feature")).toHaveLength(1);
    expect(readRecords(root, "ledger/2026-11-24-shared.md")).toBe(
      framed("2026-11-24-shared", "by its year"),
    );
    expect(openingText(root, undefined)).toContain(
      "twin: twin/feature and twin/other are left unmerged: both changed ledger/2026-11-24-shared.md",
    );
  });

  /** Two branches that changed one record apart, merged by the code, the twins left unmerged. */
  function leftUnmerged(root: string): void {
    writeRecords(root, "ledger/2026-11-24-shared.md", record("2026-11-24-shared"));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "-c", "other");
    ready(root);
    writeRecords(root, "ledger/2026-11-24-shared.md", framed("2026-11-24-shared", "by its title"));
    change(root, A, "a.txt");
    git(root, "switch", "--quiet", "main");
    ready(root);
    git(root, "switch", "--quiet", "-c", "feature");
    ready(root);
    writeRecords(root, "ledger/2026-11-24-shared.md", record("2026-11-24-shared", "dropped"));
    change(root, B, "b.txt");
    git(root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
    ready(root);
    expect(openingText(root, undefined)).toContain(
      "twin: twin/feature and twin/other are left unmerged",
    );
  }

  it("drops a pair's note once the waiting twin holds the other, as after a kill between the merge's move and its note (ruling 26)", async () => {
    const root = workspace();
    leftUnmerged(root);
    writeRecords(root, "ledger/2026-11-24-shared.md", framed("2026-11-24-shared", "by its title"));
    const killed = await startSaveEntry(root, ["save"], {
      env: { GREENLINE_WRITER_STOP_AT: "merge-moved" },
    });
    expect(killed.signal, killed.err).toBe("SIGKILL");
    expect(parentsOf(root, "twin/feature")).toHaveLength(2);
    ready(root);
    expect(openingText(root, undefined)).not.toContain("left unmerged");
  });

  it("drops a pair's note once the code no longer owes its merge, as after the code's merge undone (ruling 26)", () => {
    const root = workspace();
    leftUnmerged(root);
    git(root, "reset", "--quiet", "--hard", "HEAD~1");
    ready(root);
    expect(openingText(root, undefined)).not.toContain("left unmerged");
  });

  it.each(["merge-built", "merge-moved"] as const)(
    "leaves a state the next command finishes where a merge is killed after %s",
    async (point) => {
      const root = workspace();
      git(root, "switch", "--quiet", "-c", "other");
      ready(root);
      change(root, A, "a.txt");
      git(root, "switch", "--quiet", "main");
      ready(root);
      git(root, "switch", "--quiet", "-c", "feature");
      ready(root);
      change(root, B, "b.txt");
      git(root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
      const killed = await startSaveEntry(root, ["follow"], {
        env: { GREENLINE_WRITER_STOP_AT: point },
      });
      expect(killed.signal, killed.err).toBe("SIGKILL");
      const again = await startSaveEntry(root, ["follow"]);
      expect(again.code, again.err).toBe(0);
      expect(parentsOf(root, "twin/feature")).toHaveLength(2);
      expect(tipFiles(root, "twin/feature")).toEqual(
        expect.arrayContaining([`ledger/${A}.md`, `ledger/${B}.md`]),
      );
      expect(readRecords(root, `ledger/${A}.md`)).toBe(record(A));
    },
    120_000,
  );
});

describe("J-262 a holding twin is taken back for its own branch's twin alone (the verdict review's F1)", () => {
  function hereOf(root: string): RecordsHere {
    const here = recordsHere(root);
    if (here === undefined) throw new Error(`${root} has no records folder`);
    return here;
  }
  const tip = (root: string, twin: string): string | undefined =>
    refValueOf(hereOf(root).store, `refs/heads/${twin}`);

  it("a second clone on a held branch that moves to a branch no one holds saves and switches, the artifacts' main left as it was", () => {
    const first = workspace();
    git(first, "switch", "--quiet", "-c", "feature/a");
    ready(first);
    writeRecords(first, "ledger/2026-11-24-a.md", record("2026-11-24-a"));
    expect(save(first).code).toBe(0);
    const second = secondClone(first, "feature/a");
    dirs.push(dirname(second));
    const holding = `detached/${hereOf(second).name}`;
    expect(twinHeld(second)).toBe(holding);
    const main = tip(second, "main");
    git(second, "switch", "--quiet", "main");
    const moved = ready(second);
    expect(moved._tag === "ok" ? moved.value.follow : moved.error.message).toEqual({
      kind: "switched",
      twin: "main",
      from: holding,
    });
    expect(tip(second, "main")).toBe(main);
    // The holding twin held no save of its own, so twin/feature/a holds it whole and the clean-up removes it (J-253, ruling 15).
    expect(tip(second, holding)).toBeUndefined();
  });

  it("a checkout with no branch, its saves on its holding twin, moves to a branch's twin as J-250 moves it, that twin left as it was", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "feature/x");
    ready(root);
    git(root, "switch", "--quiet", "--detach");
    ready(root);
    writeRecords(root, "ledger/2026-11-24-x.md", record("2026-11-24-x"));
    expect(save(root).code).toBe(0);
    const before = tip(root, "twin/feature/x");
    git(root, "switch", "--quiet", "feature/x");
    const moved = ready(root);
    expect(moved._tag === "ok" ? moved.value.follow.kind : moved.error.message).toBe("switched");
    expect(twinHeld(root)).toBe("twin/feature/x");
    expect(tip(root, "twin/feature/x")).toBe(before);
    expect(tip(root, `detached/${hereOf(root).name}`)).toBeDefined();
  });

  it("a lost map of checkouts releases no live checkout (the verdict review's F3)", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const store = hereOf(first).store;
    rmSync(join(store, "local", "checkouts.json"));
    const followed = ready(second);
    expect(followed._tag === "ok" ? followed.value.follow.kind : followed.error.message).toBe(
      "level",
    );
    expect(existsSync(hereOf(first).folder)).toBe(true);
    expect(twinHeld(second)).toBe(`detached/${hereOf(second).name}`);
  });
});

describe("J-262 the release of a checkout whose code folder is gone", () => {
  const PLAN = "plans/2026-11-24-p/plan.md";
  const BROKEN = "ledger/2026-11-24-q.md";

  /** Two clones on main; the first leaves a plan and a record no door takes unsaved, and its code folder is deleted. */
  function deadFirst() {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    writeRecords(first, PLAN, "# the plan\n");
    writeRecords(first, BROKEN, "---\nmode: quick\nstate: nonsense\n---\n");
    const here = recordsHere(first);
    if (here === undefined) throw new Error("no folder");
    rmSync(first, { recursive: true, force: true });
    return { second, store: here.store, name: here.name };
  }

  function released(second: string, store: string, name: string) {
    const here = recordsHere(second);
    const main = refValueOf(store, "refs/heads/main") ?? "";
    const plan = spawnSync(
      "git",
      [`--git-dir=${join(store, "repo.git")}`, "show", `${main}:${PLAN}`],
      {
        encoding: "utf8",
      },
    );
    return {
      twin: here === undefined ? undefined : folderTwinOf(store, here.name),
      plan: plan.status === 0 ? plan.stdout : undefined,
      kept: existsSync(join(store, "local", "released", name, BROKEN)),
      folder: existsSync(join(store, "records", name)),
      mapped: Object.keys(
        z
          .record(z.string(), z.string())
          .parse(JSON.parse(readFileSync(join(store, "local", "checkouts.json"), "utf8"))),
      ).includes(name),
      holders: [...worktreeTwins(store).values()],
    };
  }

  const WHOLE = {
    twin: "main",
    plan: "# the plan\n",
    kept: true,
    folder: false,
    mapped: false,
  };

  it("releases it at the second clone's next command: its unsaved files a snapshot on the twin, a file a door refused kept aside, its folder gone, and the second clone on the branch's twin", () => {
    const { second, store, name } = deadFirst();
    const back = ready(second);
    expect(back._tag === "ok" ? back.value.follow.kind : back.error.message).toBe("switched");
    const state = released(second, store, name);
    expect(state).toMatchObject(WHOLE);
    expect(state.holders).not.toContain(name);
    expect(readFileSync(join(store, "local", "released", name, BROKEN), "utf8")).toBe(
      "---\nmode: quick\nstate: nonsense\n---\n",
    );
    expect(openingText(second, undefined)).toContain(
      `released: ${join(store, "local", "released", name)} holds the files of a released checkout`,
    );
  });

  it.each([
    "release-moved",
    "release-snapshot",
    "release-kept",
    "release-joined",
    "release-unmapped",
    "release-pruned",
  ] as const)(
    "a kill after the release's step %s leaves a state the next command releases whole",
    async (point) => {
      const { second, store, name } = deadFirst();
      const killed = await startSaveEntry(second, ["follow"], {
        env: { GREENLINE_WRITER_STOP_AT: point },
      });
      expect(killed.signal, killed.err).toBe("SIGKILL");
      const again = await startSaveEntry(second, ["follow"]);
      expect(again.code, again.err).toBe(0);
      expect(released(second, store, name)).toMatchObject(WHOLE);
      const snapshots = spawnSync(
        "git",
        [`--git-dir=${join(store, "repo.git")}`, "log", "--format=%s", "main"],
        { encoding: "utf8" },
      ).stdout.split("\n");
      expect(snapshots.filter((line) => line.includes(`snapshot of ${name}`))).toHaveLength(1);
    },
    120_000,
  );

  it("is done once when two live clones reach it at the same moment", async () => {
    const first = workspace();
    const second = secondClone(first);
    const third = secondClone(first);
    dirs.push(dirname(second), dirname(third));
    writeRecords(first, PLAN, "# the plan\n");
    const here = recordsHere(first);
    if (here === undefined) throw new Error("no folder");
    rmSync(first, { recursive: true, force: true });
    const ran = await Promise.all([
      startSaveEntry(second, ["follow"]),
      startSaveEntry(third, ["follow"]),
    ]);
    expect(ran.map((done) => done.code)).toEqual([0, 0]);
    const log = spawnSync(
      "git",
      [`--git-dir=${join(here.store, "repo.git")}`, "log", "--format=%s", "main"],
      { encoding: "utf8" },
    ).stdout.split("\n");
    expect(log.filter((line) => line.includes(`snapshot of ${here.name}`))).toHaveLength(1);
    const twins = [second, third].map(twinHeld).sort();
    const holdings = [second, third].map((root) => `detached/${recordsHere(root)?.name ?? ""}`);
    expect(twins).toContain("main");
    expect(
      twins.filter((twin) => twin !== "main").every((twin) => holdings.includes(twin ?? "")),
    ).toBe(true);
  }, 120_000);
});

describe("J-262 the overseer's read: the release, the dead test and the reader's twin", () => {
  function hereOf(root: string): RecordsHere {
    const here = recordsHere(root);
    if (here === undefined) throw new Error(`${root} has no records folder`);
    return here;
  }
  const tip = (root: string, twin: string): string | undefined =>
    refValueOf(hereOf(root).store, `refs/heads/${twin}`);
  const PLAN = "plans/2026-11-24-r/plan.md";
  const BROKEN = "ledger/2026-11-24-s.md";

  it("keeps a moved code folder alive: its next command teaches the map its new path, and the other clone's follow releases nothing (C1)", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const name = hereOf(first).name;
    const moved = `${first}-moved`;
    renameSync(first, moved);
    dirs.push(moved);
    // A hook in the moved clone starts the follower, its folder level, since the map names its old path.
    const starts: string[][] = [];
    runEventCli(["--harness", "claude-code"], new RecordingWriter().writer, {
      cwd: moved,
      stdin: () =>
        JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          session_id: "s1",
          cwd: moved,
          prompt: "go",
        }),
      modes: () => ["quick", "regular", "careful"],
      start: (args) => starts.push([...args]),
    });
    expect(starts).toEqual([["follow"]]);
    ready(moved);
    const map = z
      .record(z.string(), z.string())
      .parse(
        JSON.parse(readFileSync(join(hereOf(moved).store, "local", "checkouts.json"), "utf8")),
      );
    expect(map[name]).toBe(moved);
    const followed = ready(second);
    expect(followed._tag === "ok" ? followed.value.follow : followed.error.message).toMatchObject({
      kind: "level",
      holder: moved,
    });
    expect(existsSync(hereOf(moved).folder)).toBe(true);
  });

  it("removes no file it did not save: one written into the dead folder while the release runs is kept (C1, step 4)", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const here = hereOf(first);
    writeRecords(first, PLAN, "# the plan\n");
    rmSync(first, { recursive: true, force: true });
    const late = join(here.folder, "plans", "late.md");
    const back = ready(second, (point) => {
      if (point === "release-snapshot") {
        mkdirSync(dirname(late), { recursive: true });
        writeFileSync(late, "written after the snapshot\n");
      }
    });
    expect(back._tag === "ok" ? back.value.follow.kind : back.error.message).toBe("switched");
    expect(
      readFileSync(join(here.store, "local", "released", here.name, "plans", "late.md"), "utf8"),
    ).toBe("written after the snapshot\n");
    expect(existsSync(here.folder)).toBe(false);
  });

  it("stops and says why where a file of the dead folder cannot be read, and releases it whole once it can (C5)", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const here = hereOf(first);
    writeRecords(first, PLAN, "# the plan\n");
    const locked = join(here.folder, "plans", "locked.md");
    writeFileSync(locked, "unreadable\n");
    chmodSync(locked, 0o000);
    rmSync(first, { recursive: true, force: true });
    const stopped = ready(second);
    expect(stopped._tag === "ok" ? stopped.value.follow : stopped.error.message).toMatchObject({
      kind: "held",
    });
    expect(
      stopped._tag === "ok" && "reason" in stopped.value.follow ? stopped.value.follow.reason : "",
    ).toContain("locked.md");
    const aside = join(here.store, "local", "aside", `released-${here.name}`, "plans", "locked.md");
    chmodSync(existsSync(aside) ? aside : locked, 0o644);
    const back = ready(second);
    expect(back._tag === "ok" ? back.value.follow.kind : back.error.message).toBe("switched");
    // Once readable, the snapshot saves it in a commit on the twin.
    const main = refValueOf(here.store, "refs/heads/main") ?? "";
    expect(
      spawnSync(
        "git",
        [`--git-dir=${join(here.store, "repo.git")}`, "show", `${main}:plans/locked.md`],
        {
          encoding: "utf8",
        },
      ).stdout,
    ).toBe("unreadable\n");
  });

  it("overwrites no file an earlier release of the same name kept (C5)", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const here = hereOf(first);
    writeRecords(first, BROKEN, "---\nmode: quick\nstate: nonsense\n---\n");
    const earlier = join(here.store, "local", "released", here.name, BROKEN);
    mkdirSync(dirname(earlier), { recursive: true });
    writeFileSync(earlier, "kept by an earlier release\n");
    rmSync(first, { recursive: true, force: true });
    expect(ready(second)._tag).toBe("ok");
    expect(readFileSync(earlier, "utf8")).toBe("kept by an earlier release\n");
    const kept = readdirSync(dirname(earlier)).map((file) =>
      readFileSync(join(dirname(earlier), file), "utf8"),
    );
    expect(kept).toContain("---\nmode: quick\nstate: nonsense\n---\n");
  });

  it("reads the holding twin where its note is missing, never the holder's twin (C4)", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const here = hereOf(second);
    rmSync(join(here.store, "local", "holding", here.name), { force: true });
    expect(checkoutTwin(second, here)).toBe(`detached/${here.name}`);
    const starts: string[][] = [];
    runEventCli(["--harness", "claude-code"], new RecordingWriter().writer, {
      cwd: second,
      stdin: () =>
        JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          session_id: "s1",
          cwd: second,
          prompt: "go",
        }),
      modes: () => ["quick", "regular", "careful"],
      start: (args) => starts.push([...args]),
    });
    expect(starts).toEqual([]);
  });

  it("merges the holding twin's saves for one branch into that branch's twin where its checkout moves to another held branch, and its save passes there (C4; J-253, Q-17)", () => {
    const first = workspace();
    git(first, "branch", "feature/g");
    const second = secondClone(first);
    const third = secondClone(first, "feature/g");
    dirs.push(dirname(second), dirname(third));
    expect(twinHeld(third)).toBe("twin/feature/g");
    writeRecords(second, "ledger/2026-11-24-t.md", record("2026-11-24-t"));
    expect(save(second).code).toBe(0);
    git(second, "switch", "--quiet", "feature/g");
    const moved = ready(second);
    expect(moved._tag === "ok" ? moved.value.follow.kind : moved.error.message).toBe("level");
    const here = hereOf(second);
    expect(checkoutTwin(second, here)).toBe(`detached/${here.name}`);
    // The saves the holding twin kept for main are main's now, and nothing of them is lost.
    expect(tipFiles(second, "main")).toContain("ledger/2026-11-24-t.md");
    writeRecords(second, "ledger/2026-11-24-v.md", record("2026-11-24-v"));
    const saved = save(second);
    expect(saved.code, saved.err).toBe(0);
    expect(savedRecord(second, "2026-11-24-v")).toBe(record("2026-11-24-v"));
  });

  it("builds a folder again on its holding twin where that twin holds a commit the branch's twin lacks, and the way back takes it (C3c)", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    writeRecords(second, "ledger/2026-11-24-u.md", record("2026-11-24-u"));
    expect(save(second).code).toBe(0);
    const holding = `detached/${hereOf(second).name}`;
    const own = tip(second, holding);
    git(first, "switch", "--quiet", "-c", "elsewhere");
    ready(first);
    rmSync(hereOf(second).folder, { recursive: true, force: true });
    recordsOf(second);
    expect(twinHeld(second)).toBe(holding);
    const back = ready(second);
    expect(back._tag === "ok" ? back.value.follow.kind : back.error.message).toBe("switched");
    expect(tip(second, "main")).toBe(own);
  });
});

describe("J-253 the clean-up at the follow (ruling 15)", () => {
  const ID = "2026-11-24-clean";

  function hereOf(root: string): RecordsHere {
    const here = recordsHere(root);
    if (here === undefined) throw new Error(`${root} has no records folder`);
    return here;
  }

  /** A change on its own branch, its record saved on its twin and a commit bound to it, the folder back on main. */
  function built(root: string, branch = "feature"): void {
    git(root, "switch", "--quiet", "-c", branch);
    ready(root);
    writeRecords(root, `ledger/${ID}.md`, record(ID));
    expect(save(root).code).toBe(0);
    writeFileSync(join(root, "b.txt"), "b\n");
    git(root, "add", "b.txt");
    git(root, "commit", "--quiet", "-m", "build");
    bindCommitTo(root, ID);
    git(root, "switch", "--quiet", "main");
    ready(root);
  }

  it("removes a landed twin once its code branch is gone and main holds its commits, and never before", () => {
    const root = workspace();
    built(root);
    // Its branch gone before the landing: main does not hold its commits, so the twin stays.
    git(root, "branch", "-D", "feature");
    ready(root);
    expect(twinTip(root, "twin/feature")).toBeDefined();
    const kept = workspace();
    built(kept);
    git(kept, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    ready(kept);
    expect(tipFiles(kept, "main")).toContain(`ledger/${ID}.md`);
    // Landed, its branch still standing: the twin stays.
    expect(twinTip(kept, "twin/feature")).toBeDefined();
    git(kept, "branch", "-d", "feature");
    ready(kept);
    expect(twinTip(kept, "twin/feature")).toBeUndefined();
  });

  it("removes a holding twin another twin holds and no folder is on, and keeps one that holds saves no other twin holds", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "--detach");
    ready(root);
    const holding = `detached/${hereOf(root).name}`;
    expect(twinTip(root, holding)).toBeDefined();
    git(root, "switch", "--quiet", "-c", "feature/y");
    ready(root);
    expect(twinHeld(root)).toBe("twin/feature/y");
    expect(twinTip(root, holding)).toBeUndefined();
    const saves = workspace();
    git(saves, "switch", "--quiet", "--detach");
    ready(saves);
    writeRecords(saves, "ledger/2026-11-24-y.md", record("2026-11-24-y"));
    expect(save(saves).code).toBe(0);
    git(saves, "switch", "--quiet", "main");
    ready(saves);
    expect(twinTip(saves, `detached/${hereOf(saves).name}`)).toBeDefined();
  });

  it("releases a dead checkout that holds only its own holding twin, its unsaved files a snapshot there, which joins main, the twin it was placed for, and the holding twin goes (Q-17; J-296, ruling 3)", () => {
    const first = workspace();
    const second = secondClone(first);
    const name = hereOf(second).name;
    const folder = hereOf(second).folder;
    writeRecords(second, "ledger/2026-11-24-z.md", record("2026-11-24-z"));
    rmSync(dirname(second), { recursive: true, force: true });
    ready(first);
    expect(existsSync(folder)).toBe(false);
    expect(tipFiles(first, "main")).toContain("ledger/2026-11-24-z.md");
    expect(readRecords(first, "ledger/2026-11-24-z.md")).toBe(record("2026-11-24-z"));
    expect(twinTip(first, `detached/${name}`)).toBeUndefined();
  });

  it("releases a dead checkout before the landings are read, so the landing's merge takes its unsaved files (ruling 27)", () => {
    const first = workspace();
    built(first);
    const second = secondClone(first, "feature");
    expect(twinHeld(second)).toBe("twin/feature");
    writeRecords(second, `ledger/${ID}/notes.md`, "the second checkout's note, unsaved\n");
    rmSync(dirname(second), { recursive: true, force: true });
    git(first, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    ready(first);
    expect(tipFiles(first, "main")).toContain(`ledger/${ID}/notes.md`);
  });

  it("keeps the files of a folder a killed release left aside with its worktree pruned, under the released folder, and removes it (Q-17)", () => {
    const root = workspace();
    const store = hereOf(root).store;
    const aside = join(store, "local", "aside", "released-gone-abcd");
    mkdirSync(join(aside, "ledger"), { recursive: true });
    writeFileSync(join(aside, "ledger", "2026-11-24-w.md"), "unsaved\n");
    writeFileSync(join(root, "c.txt"), "c\n");
    git(root, "add", "c.txt");
    git(root, "commit", "--quiet", "-m", "move on");
    ready(root);
    expect(existsSync(aside)).toBe(false);
    expect(
      readFileSync(
        join(store, "local", "released", "gone-abcd", "ledger", "2026-11-24-w.md"),
        "utf8",
      ),
    ).toBe("unsaved\n");
  });
});

describe("J-289 the twin of a branch made from the base (ruling 2)", () => {
  const OTHER = "2026-11-30-find-by-year";
  const NEW = "2026-11-30-loan-three-weeks";

  /** A change's record saved on the twin of a branch that holds a commit main lacks. */
  function otherChange(root: string): void {
    git(root, "switch", "--quiet", "-c", "find-by-year");
    ready(root);
    writeRecords(root, `ledger/${OTHER}.md`, record(OTHER));
    expect(save(root).code).toBe(0);
    writeFileSync(join(root, "b.txt"), "b\n");
    git(root, "add", "b.txt");
    git(root, "commit", "--quiet", "-m", "find by year");
  }

  it("cuts the twin of a branch made from main from the artifacts' main, carrying the folder's unsaved records and leaving the other twin's saved ones", () => {
    const root = workspace();
    otherChange(root);
    writeRecords(root, `ledger/${NEW}.md`, record(NEW));
    writeRecords(root, `ledger/${OTHER}.md`, framed(OTHER, "by its year, unsaved"));
    git(root, "switch", "--quiet", "-c", "loan", "main");
    const followed = ready(root);
    expect(followed._tag === "ok" ? followed.value.follow.kind : followed.error.message).toBe(
      "cut",
    );
    expect(twinHeld(root)).toBe("twin/loan");
    expect(parentsOf(root, "twin/loan")).toEqual([twinTip(root, "main")]);
    // The unsaved records ride to the new twin, the other twin's saved ones stay there.
    expect(tipFiles(root, "twin/loan")).toEqual(
      expect.arrayContaining([`ledger/${NEW}.md`, `ledger/${OTHER}.md`]),
    );
    expect(readRecords(root, `ledger/${OTHER}.md`)).toBe(framed(OTHER, "by its year, unsaved"));
    expect(readRecords(root, `ledger/${NEW}.md`)).toBe(record(NEW));
    expect(tipFiles(root, "twin/find-by-year")).not.toContain(`ledger/${NEW}.md`);
    // The folder holds the new twin's tip and no file of the other's left behind.
    const status = spawnSync("git", ["status", "--porcelain"], {
      cwd: recordsHere(root)?.folder ?? "",
      encoding: "utf8",
    });
    expect(status.stdout.trim()).toBe("");
  });

  it("leaves the other twin's saved records behind where the folder holds none unsaved", () => {
    const root = workspace();
    otherChange(root);
    git(root, "switch", "--quiet", "-c", "loan", "main");
    ready(root);
    expect(twinHeld(root)).toBe("twin/loan");
    expect(tipFiles(root, "twin/loan")).not.toContain(`ledger/${OTHER}.md`);
    expect(existsSync(join(recordsHere(root)?.folder ?? "", "ledger", `${OTHER}.md`))).toBe(false);
    // The way back to the other branch finds its record where it was saved.
    git(root, "switch", "--quiet", "find-by-year");
    ready(root);
    expect(readRecords(root, `ledger/${OTHER}.md`)).toBe(record(OTHER));
  });

  it("cuts from main a branch made from main in a second clone working on its holding twin (the verdict review's 1)", () => {
    const first = workspace();
    git(first, "switch", "--quiet", "-c", "feature");
    ready(first);
    writeRecords(first, `ledger/${OTHER}.md`, record(OTHER));
    expect(save(first).code).toBe(0);
    const second = secondClone(first, "feature");
    dirs.push(dirname(second));
    ready(second);
    expect(twinHeld(second)).toMatch(/^detached\//);
    // The second clone holds no local main: the branch is made from the remote's, which the base holds there.
    git(second, "switch", "--quiet", "-c", "loan", "origin/main");
    ready(second);
    expect(twinHeld(second)).toBe("twin/loan");
    expect(twinTip(second, "twin/loan")).toBe(twinTip(second, "main"));
    expect(tipFiles(second, "twin/loan")).not.toContain(`ledger/${OTHER}.md`);
  });

  it("keeps a checkout's own saves on its holding twin with no branch: a branch made from there carries them (the fix cycle's falsifier, F1)", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "--detach");
    ready(root);
    expect(twinHeld(root)).toMatch(/^detached\//);
    writeRecords(root, `ledger/${NEW}.md`, record(NEW));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "-c", "loan");
    ready(root);
    expect(twinHeld(root)).toBe("twin/loan");
    expect(tipFiles(root, "twin/loan")).toContain(`ledger/${NEW}.md`);
    expect(readRecords(root, `ledger/${NEW}.md`)).toBe(record(NEW));
  });

  it("lays again a file the folder deleted unsaved where main holds it, as the build carries files alone", () => {
    const root = workspace();
    const kept = "plans/2026-11-30-shelf/plan.md";
    writeRecords(root, kept, "# the shelf\n");
    expect(save(root).code).toBe(0);
    otherChange(root);
    rmSync(join(recordsHere(root)?.folder ?? "", kept));
    git(root, "switch", "--quiet", "-c", "loan", "main");
    const followed = ready(root);
    expect(followed._tag === "ok" ? followed.value.follow : followed.error.message).toMatchObject({
      kind: "cut",
    });
    expect(tipFiles(root, "twin/loan")).toContain(kept);
    expect(existsSync(join(recordsHere(root)?.folder ?? "", kept))).toBe(true);
  });

  it("keeps a stacked branch's twin cut from the folder's twin", () => {
    const root = workspace();
    otherChange(root);
    git(root, "switch", "--quiet", "-c", "stacked");
    ready(root);
    expect(twinHeld(root)).toBe("twin/stacked");
    expect(tipFiles(root, "twin/stacked")).toContain(`ledger/${OTHER}.md`);
    expect(twinTip(root, "twin/stacked")).toBe(twinTip(root, "twin/find-by-year"));
  });

  it("cuts from main a branch made from main while the folder stands on the twin of a branch main holds", () => {
    const root = workspace();
    git(root, "switch", "--quiet", "-c", "map");
    ready(root);
    writeRecords(root, `ledger/${OTHER}.md`, record(OTHER));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "-c", "loan");
    ready(root);
    expect(tipFiles(root, "twin/loan")).not.toContain(`ledger/${OTHER}.md`);
  });
});

describe("J-289 a removed clone's hold (ruling 4)", () => {
  it("releases a removed clone's hold at the other clone's next command, with no code ref moved", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    git(first, "switch", "--quiet", "-c", "feature");
    ready(first);
    const plan = "plans/2026-11-30-p/plan.md";
    writeRecords(first, plan, "# the plan\n");
    const here = recordsHere(first);
    if (here === undefined) throw new Error("no folder");
    // The second clone's follow notes the refs, so its next command owes no follow of the code.
    expect(ready(second)._tag).toBe("ok");
    expect(worktreeTwins(here.store).get("twin/feature")).toBe(here.name);
    rmSync(first, { recursive: true, force: true });
    expect(ready(second)._tag).toBe("ok");
    const map = z
      .record(z.string(), z.string())
      .parse(JSON.parse(readFileSync(join(here.store, "local", "checkouts.json"), "utf8")));
    expect(Object.keys(map)).not.toContain(here.name);
    expect(existsSync(here.folder)).toBe(false);
    expect([...worktreeTwins(here.store).values()]).not.toContain(here.name);
    const tip = refValueOf(here.store, "refs/heads/twin/feature") ?? "";
    expect([...treeFiles(here.store, tip).keys()]).toContain(plan);
  });
});

describe("J-289 a tidied change's briefs (ruling 5)", () => {
  const ID = "2026-11-30-find-by-year";
  const done = (): string =>
    [
      "---",
      "mode: quick",
      "state: done",
      `why: "the change ${ID}"`,
      "choice: owner",
      "floors: none",
      "ground: branch",
      'agent: "claude-code/opus"',
      "skills: [frame, build, verify, close]",
      'outcome: "A book is found by its year."',
      "---",
      "",
      "## frame",
      "",
      "find a book by its year",
      "",
      "## plan",
      "",
      "one search",
      "",
      "## anticipate",
      "",
      "none at quick",
      "",
      "## build",
      "",
      "the search built",
      "",
      "## review",
      "",
      "none at quick",
      "",
      "## verify",
      "",
      "the search finds",
      "",
      "## close",
      "",
      "the search kept",
      "",
    ].join("\n");

  it("writes no event into a done change's tidied working folder from a second clone whose holding twin reads it open, and the brief hint stays silent", () => {
    const first = workspace();
    git(first, "switch", "--quiet", "-c", "feature");
    ready(first);
    writeRecords(first, `ledger/${ID}.md`, record(ID));
    expect(save(first).code).toBe(0);
    git(first, "add", ".");
    git(first, "commit", "--quiet", "--allow-empty", "-m", "the feature");
    // The second clone on the same branch works on its holding twin, cut while the record read open.
    const second = secondClone(first, "feature");
    dirs.push(dirname(second));
    ready(second);
    expect(readRecords(second, `ledger/${ID}.md`)).toBe(record(ID));
    // The first clone's working folder, a review's report, the done save and the tidy.
    const here = recordsHere(first);
    if (here === undefined) throw new Error("no folder");
    const work = join(here.store, "local", "work", ID);
    mkdirSync(work, { recursive: true });
    writeFileSync(join(work, "events.jsonl"), "");
    writeRecords(first, `ledger/${ID}/review-1.md`, "# Review\n\nNo findings.\n");
    writeRecords(first, `ledger/${ID}.md`, done());
    const savedDone = save(first);
    expect(savedDone.code, savedDone.err).toBe(0);
    const writer = new RecordingWriter();
    expect(
      runCli(["tidy", "--change", ID], writer.writer, "0.0.0", {
        cwd: first,
        version: "0.0.0",
        installation: fixtureInstallation(),
      }),
      writer.err,
    ).toBe(0);
    expect(existsSync(work)).toBe(false);
    // The second clone's session starts on the branch: its folder still reads the record open.
    expect(readRecords(second, `ledger/${ID}.md`)).toBe(record(ID));
    const event = new RecordingWriter();
    runEventCli(["--harness", "claude-code"], event.writer, {
      cwd: second,
      stdin: () => JSON.stringify({ hook_event_name: "SessionStart", session_id: "s2" }),
    });
    expect(existsSync(work)).toBe(false);
    expect(recordHintsLine(first, ID)).toBeUndefined();
    expect(recordHintsLine(second, ID)).toBeUndefined();
    // An edit the second clone makes that differs from its twin's copy decides: its events are logged again.
    writeRecords(second, `ledger/${ID}.md`, framed(ID, "by its year, again"));
    runEventCli(["--harness", "claude-code"], new RecordingWriter().writer, {
      cwd: second,
      stdin: () => JSON.stringify({ hook_event_name: "SessionStart", session_id: "s3" }),
    });
    expect(existsSync(work)).toBe(true);
  });
});
