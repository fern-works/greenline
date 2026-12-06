import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonValue } from "../../../src/core/contract.ts";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { runTakeoverCli } from "../../../src/shell/cli/people.ts";
import { runAttachCli, runFetchCli, runSendCli } from "../../../src/shell/cli/remote.ts";
import { runStatus } from "../../../src/shell/cli/status.ts";
import { transportNote } from "../../../src/shell/remote.ts";
import { remoteSinceOpening } from "../../../src/shell/turn-remote.ts";
import { workspaceSettings } from "../../../src/shell/settings.ts";
import { recordsHere, storeFolderPath } from "../../../src/shell/store.ts";
import { fetchOwed, transportAfter, transportOwed } from "../../../src/shell/transport.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import {
  background,
  changeRecord,
  onBranch,
  runOn,
  saveOn,
  statusOf,
} from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  branchesOf,
  firstMachine,
  git,
  localLeaks,
  on,
  otherMachine,
  storeGit,
  storeOf,
  world,
  type Machine,
  type World,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * Other people's lines and the transports (J-275; the runs
 * j258c-takeover-unsent, findings 1 and 2, j270t-takeover-unsent,
 * j258c-others-claims and j270t-others-claims, finding 1): on two machines
 * and one artifacts remote on disk, Ann's transport fails while the remote
 * is cut from her, Bea's owner takes the twin over once it answers again,
 * and Ann's next session opens on the note from before the lift. The
 * session's start starts the follow that fetches, a later hook of the same
 * turn names the takeover the follow learnt, by a file read and no wait,
 * and `greenline status --change` names it; Bea's takeover drops the hold
 * the old claim made on her twin, so her send leaves from the command and
 * her `send:` line names no other holder; and a write through the shell to
 * a file another person's claim holds gets the claim's line once, read by
 * the files' times with no git process more.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";
const SESSION = "s-j275-transport-lines";

/** The remote on disk and the two people's machines. */
interface TwoMachines {
  readonly at: World;
  readonly a: Machine;
  readonly b: Machine;
}

/** Ann holds feature's claim and twin on the remote; Bea's clone is on feature too, her claim not made. */
function annHoldsFeature(): TwoMachines {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  git(a.root, "config", "user.name", "Ann");
  git(b.root, "config", "user.name", "Bea");
  for (const machine of [a, b])
    expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
  onBranch(a, "feature", ID, changeRecord(ID, true));
  expect(runOn(a, runSendCli).out).toContain("claim: made");
  const own = "2026-11-25-bea-own";
  onBranch(b, "feature", own, changeRecord(own, true));
  expect(background(b)).toMatchObject({ kind: "done", claim: "elsewhere" });
  return { at, a, b };
}

/** The person's own takeover on a machine, as their terminal runs it. */
function takeover(machine: Machine, branch: string): number {
  const writer = new RecordingWriter();
  const code = on(machine, () =>
    runTakeoverCli([branch], writer.writer, { cwd: machine.root, environment: {} }),
  );
  expect(writer.err).toBe("");
  return code;
}

/** The machine's adapters turned on, so the harness's hook reads its events. */
function adaptersOn(machine: Machine): void {
  const settings = join(machine.root, ".greenline.json");
  writeFileSync(
    settings,
    readFileSync(settings, "utf8").replace('"adapters": false', '"adapters": true'),
  );
}

const CONTEXT = z.object({ hookSpecificOutput: z.object({ additionalContext: z.string() }) });

/** A harness's event on a machine, its context as the agent reads it, and what it started detached. */
function fire(
  machine: Machine,
  harness: string,
  payload: Readonly<Record<string, JsonValue>>,
  started: (readonly string[])[] = [],
): string {
  const writer = new RecordingWriter();
  on(machine, () =>
    runEventCli(["--harness", harness], writer.writer, {
      cwd: machine.root,
      stdin: () => JSON.stringify({ session_id: SESSION, ...payload }),
      modes: () => ["quick", "regular", "careful"],
      start: (args) => started.push(args),
    }),
  );
  expect(writer.err).toBe("");
  return writer.out === ""
    ? ""
    : CONTEXT.parse(JSON.parse(writer.out)).hookSpecificOutput.additionalContext;
}

/** A read tool's call after it ran, which writes nothing. */
function readCall(machine: Machine, harness: string, call: string): string {
  return fire(machine, harness, {
    hook_event_name: "PostToolUse",
    tool_name: "Read",
    tool_use_id: call,
    tool_input: { file_path: join(machine.root, "README.md") },
  });
}

/** The git processes a run starts, through a wrapper first on the path. */
function gitCalls(run: () => void): number {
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
    run();
  } finally {
    process.env["PATH"] = path;
  }
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "").length;
}

/** The remote cut from Ann's transport: her send fails, then the cut is lifted. */
function cutThenLift(at: World, a: Machine): void {
  saveOn(a, "ledger/2026-11-25-unsent.md", changeRecord("2026-11-25-unsent", true));
  const away = `${at.artifacts}.cut`;
  renameSync(at.artifacts, away);
  try {
    expect(background(a)).toMatchObject({ kind: "refused" });
  } finally {
    renameSync(away, at.artifacts);
  }
}

const TAKEN =
  /^taken over: Bea \(no handle claimed\) took over the twin claim of feature on \S+; this clone's saves the remote's twin lacked stand on the artifacts remote as aside\/feature\/ann-\S+, and its later saves go there; the records folder stays as it is; 'greenline takeover feature', which the owner runs in their own terminal, takes it back\.$/m;

describe("J-275 S1 after a fault is lifted, the turn names the takeover the follow learnt (ruling 2)", () => {
  it("starts the follow at a session's start whose last fetch did not answer, though the picture is fresh", () => {
    const { at, a } = annHoldsFeature();
    adaptersOn(a);
    expect(on(a, () => fetchOwed(a.root))).toBe(false);
    const quiet: (readonly string[])[] = [];
    fire(a, "claude-code", { hook_event_name: "SessionStart", source: "startup" }, quiet);
    expect(quiet).toEqual([]);
    cutThenLift(at, a);
    expect(on(a, () => fetchOwed(a.root))).toBe(true);
    const started: (readonly string[])[] = [];
    fire(a, "claude-code", { hook_event_name: "SessionStart", source: "startup" }, started);
    expect(started).toEqual([["follow", "--transport"]]);
  });

  it("names at a later hook of the turn, once, a takeover the note gained after the turn opened on the stale note, and no hook waits", () => {
    const { at, a, b } = annHoldsFeature();
    adaptersOn(a);
    cutThenLift(at, a);
    expect(takeover(b, "feature")).toBe(0);
    fire(a, "claude-code", { hook_event_name: "SessionStart", source: "startup" });
    const opened = fire(a, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      prompt: "What happened to my change?",
    });
    expect(opened).toContain("unshared: the artifacts remote");
    expect(opened).not.toContain("taken over:");
    // Before the follow's fetch, a later hook has nothing to name, and it ran no transport.
    const noted = on(a, () => transportNote(storeOf(a)));
    expect(readCall(a, "claude-code", "toolu_r0")).not.toContain("taken over:");
    expect(on(a, () => transportNote(storeOf(a)))).toEqual(noted);
    // The follow the session's start began learns the takeover inside the turn.
    expect(background(a)).toMatchObject({ kind: "done", claim: "taken" });
    expect(readCall(a, "claude-code", "toolu_r1")).toMatch(TAKEN);
    expect(readCall(a, "claude-code", "toolu_r2")).not.toContain("taken over:");
    // The next turn's opening says it, as at every turn, and no later hook says it again.
    expect(
      fire(a, "claude-code", { hook_event_name: "UserPromptSubmit", prompt: "And now?" }),
    ).toMatch(TAKEN);
    expect(readCall(a, "claude-code", "toolu_r3")).not.toContain("taken over:");
  });

  it("starts as many git processes at the hook that names the takeover as at one with nothing to name", () => {
    const { at, a, b } = annHoldsFeature();
    adaptersOn(a);
    cutThenLift(at, a);
    expect(takeover(b, "feature")).toBe(0);
    fire(a, "claude-code", { hook_event_name: "UserPromptSubmit", prompt: "go on" });
    readCall(a, "claude-code", "toolu_g0");
    background(a);
    let named = "";
    const gained = gitCalls(() => {
      named = readCall(a, "claude-code", "toolu_g1");
    });
    expect(named).toMatch(TAKEN);
    const none = gitCalls(() => {
      expect(readCall(a, "claude-code", "toolu_g2")).toBe("");
    });
    expect(gained).toBe(none);
    // The later hook's reading of the note is file reads alone.
    rmSync(storeFolderPath(storeOf(a), "sessions", `${SESSION}.remote.json`), { force: true });
    let read: string | undefined;
    expect(
      gitCalls(() => {
        read = on(a, () => remoteSinceOpening(a.root, SESSION))?.text;
      }),
    ).toBe(0);
    expect(read).toMatch(TAKEN);
  });

  it("names at a later hook a takeover an opening with no records folder could not name", () => {
    const { at, a, b } = annHoldsFeature();
    adaptersOn(a);
    cutThenLift(at, a);
    expect(takeover(b, "feature")).toBe(0);
    background(a);
    // The folder does not stand, so the turn's opening prints no line of the note.
    const folder = on(a, () => recordsHere(a.root)?.folder);
    if (folder === undefined) throw new Error("no records folder");
    rmSync(folder, { recursive: true, force: true });
    expect(
      fire(a, "claude-code", { hook_event_name: "UserPromptSubmit", prompt: "go on" }),
    ).not.toContain("taken over:");
    expect(readCall(a, "claude-code", "toolu_f1")).toMatch(TAKEN);
    expect(readCall(a, "claude-code", "toolu_f2")).not.toContain("taken over:");
  });

  it("leaves the takeover a subagent's opening names to the session's own agent too", () => {
    const { at, a, b } = annHoldsFeature();
    adaptersOn(a);
    cutThenLift(at, a);
    expect(takeover(b, "feature")).toBe(0);
    fire(a, "claude-code", { hook_event_name: "UserPromptSubmit", prompt: "go on" });
    background(a);
    // The subagent's start carries the session's id and its own opening names the takeover.
    expect(
      fire(a, "claude-code", {
        hook_event_name: "SubagentStart",
        agent_id: "agent-1",
        agent_type: "general-purpose",
      }),
    ).toMatch(TAKEN);
    expect(readCall(a, "claude-code", "toolu_t1")).toMatch(TAKEN);
  });

  it("leaves the takeover to the next turn's opening on a harness whose after-tool takes no context", () => {
    const { at, a, b } = annHoldsFeature();
    adaptersOn(a);
    cutThenLift(at, a);
    expect(takeover(b, "feature")).toBe(0);
    expect(
      fire(a, "codex", { hook_event_name: "UserPromptSubmit", prompt: "go on" }),
    ).not.toContain("taken over:");
    background(a);
    expect(readCall(a, "codex", "call_1")).toBe("");
    expect(fire(a, "codex", { hook_event_name: "UserPromptSubmit", prompt: "and?" })).toMatch(
      TAKEN,
    );
  });

  it("names the takeover of the change's branch in greenline status --change, and none for another change", () => {
    const { at, a, b } = annHoldsFeature();
    cutThenLift(at, a);
    expect(takeover(b, "feature")).toBe(0);
    background(a);
    const change = (id: string): string =>
      on(
        a,
        () =>
          runStatus(
            {
              cwd: a.root,
              version: "0.0.0-test",
              installation: fixtureInstallation(),
              environment: {},
            },
            { view: "resume", change: id },
          ).text ?? "",
      );
    expect(change(ID)).toMatch(TAKEN);
    // A change whose record no twin of feature holds is not the takeover's.
    git(a.root, "switch", "--quiet", "main");
    onBranch(a, "other", "2026-11-25-other", changeRecord("2026-11-25-other", true));
    expect(change("2026-11-25-other")).not.toContain("taken over:");
  });
});

describe("J-275 S1 after a takeover, the send leaves from the command and its line names no other holder (ruling 3)", () => {
  it("drops the old claim's hold on the twin, so the status names none and the command starts the send", () => {
    const { at, b } = annHoldsFeature();
    const held = "send: twin/feature stays on this machine: the twin claim another clone holds.";
    expect(statusOf(b)).toContain(held);
    expect(takeover(b, "feature")).toBe(0);
    // The moment between the takeover and any send: no line names another holder.
    const after = statusOf(b);
    expect(after).not.toContain(held);
    expect(after).not.toMatch(/^claim: /m);
    expect(on(b, () => transportNote(storeOf(b))?.held?.["twin/feature"])).toBeUndefined();
    const manifest = on(b, () => workspaceSettings(b.root));
    if (manifest === undefined) throw new Error("the settings do not read");
    expect(on(b, () => transportOwed(b.root, manifest))).toBe(true);
    const started: (readonly string[])[] = [];
    on(b, () => transportAfter(b.root, (args) => started.push(args)));
    expect(started).toEqual([["send", "--background"]]);
    // The send the command started carries Bea's twin to the remote.
    expect(background(b)).toMatchObject({ kind: "done", claim: "held" });
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(
      storeGit(b, "rev-parse", "twin/feature").trim(),
    );
    expect(statusOf(b)).not.toMatch(/^send: twin\/feature/m);
  });

  it("keeps a hold of the twin's own records, which the takeover does not lift", () => {
    const { b } = annHoldsFeature();
    // A record of Bea's without the owner's yes holds the twin by the door, whoever holds the claim.
    saveOn(b, "ledger/2026-11-25-bea-unasked.md", changeRecord("2026-11-25-bea-unasked", false));
    background(b);
    expect(takeover(b, "feature")).toBe(0);
    background(b);
    expect(statusOf(b)).toMatch(
      /^send: twin\/feature stays on this machine until ledger\/2026-11-25-bea-unasked\.md carries the owner's yes; its claim alone leaves\.$/m,
    );
  });
});

/** Two machines on one remote: Ann's on feature, its claim and twin sent; Bea's on her own branch with her change open, the same file changed. */
function twoPeople(): TwoMachines {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  git(a.root, "config", "user.name", "Ann");
  git(b.root, "config", "user.name", "Bea");
  for (const machine of [a, b])
    expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
  onBranch(a, "feature", ID, changeRecord(ID, true));
  expect(runOn(a, runSendCli).code).toBe(0);
  // Bea's own change, open on her branch, under which her agent writes.
  onBranch(b, "own", "2026-11-25-bea-own", changeRecord("2026-11-25-bea-own", true));
  writeFileSync(join(b.root, "feature.js"), "export const limit = 9;\n");
  expect(runOn(b, runFetchCli).code).toBe(0);
  // The file stood before any command of the session, so only a later write moves its time.
  const before = new Date(Date.now() - 60_000);
  utimesSync(join(b.root, "feature.js"), before, before);
  return { at, a, b };
}

/** A shell command on a machine: its call before it runs, what it writes, and its call after. */
function shell(
  machine: Machine,
  harness: string,
  call: string,
  command: string,
  write: () => void,
): string {
  const input = { command };
  fire(machine, harness, {
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_use_id: call,
    tool_input: input,
  });
  write();
  return fire(machine, harness, {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_use_id: call,
    tool_input: input,
    tool_response: { stdout: "", stderr: "", interrupted: false },
  });
}

const WRITE_LINE =
  "others: this write changed feature.js, a file of the twin claim Ann (no handle claimed) holds feature; nothing is refused, so tell the owner.";

/** What this checkout was told of other people, from the store's note. */
function toldWritten(machine: Machine): readonly string[] {
  const name = on(machine, () => recordsHere(machine.root)?.name ?? "");
  try {
    return z
      .object({ written: z.array(z.string()) })
      .parse(
        JSON.parse(readFileSync(storeFolderPath(storeOf(machine), "told", `${name}.json`), "utf8")),
      ).written;
  } catch {
    return [];
  }
}

describe("J-275 S1 a write through the shell to a file another's claim holds gets the claim's line (ruling 4)", () => {
  it("names the shell write once, joins the file to the told list, and names an unchanged file never", () => {
    const { b } = twoPeople();
    adaptersOn(b);
    const append = (): void =>
      appendFileSync(join(b.root, "feature.js"), "export const more = 1;\n");
    // A command that changes no held file gets no line.
    expect(shell(b, "claude-code", "toolu_s0", "ls", () => undefined)).not.toContain("others:");
    expect(toldWritten(b)).toEqual([]);
    expect(shell(b, "claude-code", "toolu_s1", "cat >> feature.js", append)).toContain(WRITE_LINE);
    expect(toldWritten(b)).toEqual(["feature.js"]);
    expect(shell(b, "claude-code", "toolu_s2", "cat >> feature.js", append)).not.toContain(
      "others:",
    );
  });

  it("names a write through the shell at the next turn's opening on a harness whose after-tool takes no context", () => {
    const { b } = twoPeople();
    adaptersOn(b);
    fire(b, "codex", { hook_event_name: "UserPromptSubmit", prompt: "go on" });
    expect(
      shell(b, "codex", "call_s1", "cat >> feature.js", () =>
        appendFileSync(join(b.root, "feature.js"), "export const more = 1;\n"),
      ),
    ).toBe("");
    expect(fire(b, "codex", { hook_event_name: "UserPromptSubmit", prompt: "and?" })).toContain(
      WRITE_LINE,
    );
  });

  it("reads no git act that moves the tree as a write of the agent's", () => {
    const { b } = twoPeople();
    adaptersOn(b);
    const touch = (): void => {
      const now = new Date();
      utimesSync(join(b.root, "feature.js"), now, now);
    };
    expect(shell(b, "claude-code", "toolu_m1", "git stash pop", touch)).not.toContain("others:");
    expect(toldWritten(b)).toEqual([]);
  });

  it("starts as many git processes for a shell command where another's claim is known as where none is", () => {
    const { b } = twoPeople();
    adaptersOn(b);
    const append = (): void =>
      appendFileSync(join(b.root, "feature.js"), "export const more = 1;\n");
    // Each event once first, so a note every event writes once stands on both sides.
    shell(b, "claude-code", "toolu_c0", "ls", () => undefined);
    let said = "";
    const known = gitCalls(() => {
      said = shell(b, "claude-code", "toolu_c1", "cat >> feature.js", append);
    });
    expect(said).toContain(WRITE_LINE);
    rmSync(storeFolderPath(storeOf(b), "others"), { force: true });
    const none = gitCalls(() => {
      expect(shell(b, "claude-code", "toolu_c2", "cat >> feature.js", append)).not.toContain(
        "others:",
      );
    });
    expect(known).toBe(none);
  });
});
