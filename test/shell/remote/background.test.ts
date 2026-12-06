import { z } from "zod";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ok } from "../../../src/commons/result.ts";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { runHookCli } from "../../../src/shell/cli/hook.ts";
import { runAttachCli } from "../../../src/shell/cli/remote.ts";
import { runFollowCli, runSaveCli } from "../../../src/shell/cli/save.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { writeRecords } from "../../helpers/records.ts";
import {
  localLeaks,
  artifactsFrom,
  branchesOf,
  firstMachine,
  on,
  storeGit,
  storeOf,
  world,
  type Machine,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * The transport in the background (J-254, rulings 17 and 24): a save starts
 * `greenline send --background` detached after its work, only where the
 * store names a remote and something is owed; a session's event starts the
 * follow it starts today, which fetches and sends as a command; and no git
 * hook's event starts a transport, nor runs one, nor reaches the remote.
 */

const dirs: string[] = [];
afterEach(() => {
  // No file of a store's local folder reaches any remote or bundle the test made (the claim).
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";
const RECORD = [
  "---",
  "mode: quick",
  "state: open",
  'why: "limit the logins"',
  "choice: owner",
  "---",
  "",
  "## frame",
  "",
  "limit the logins",
  "",
].join("\n");

function attachedWorld() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const writer = new RecordingWriter();
  expect(on(a, () => runAttachCli(["--same-readers"], writer.writer, { cwd: a.root }))).toBe(0);
  return { at, a };
}

function saveWith(machine: Machine, starts: (readonly string[])[]): number {
  const writer = new RecordingWriter();
  return on(machine, () =>
    runSaveCli([], writer.writer, {
      cwd: machine.root,
      installation: () => ok(fixtureInstallation()),
      start: (args) => starts.push(args),
    }),
  );
}

describe("J-254 S1 a command starts the transport it owes, detached, and a hook never does", () => {
  it("starts greenline send --background after a save in an attached store, and nothing in one that is not", () => {
    const { at, a } = attachedWorld();
    const starts: (readonly string[])[] = [];
    on(a, () => writeRecords(a.root, `ledger/${ID}.md`, RECORD));
    expect(saveWith(a, starts)).toBe(0);
    expect(starts).toEqual([["send", "--background"]]);
    // The save itself sent nothing: the transport runs after it, in the background.
    expect([...branchesOf(at.artifacts).keys()]).toEqual(["main"]);
    const lone = world(dirs);
    const b = firstMachine(lone, "b");
    const none: (readonly string[])[] = [];
    on(b, () => writeRecords(b.root, `ledger/${ID}.md`, RECORD));
    expect(saveWith(b, none)).toBe(0);
    expect(none).toEqual([]);
  });

  it("starts no transport from post-checkout, which starts the plain follow alone", () => {
    const { at, a } = attachedWorld();
    const starts: (readonly string[])[] = [];
    const before = branchesOf(at.artifacts);
    on(a, () =>
      runHookCli(
        ["post-checkout", "0".repeat(40), "0".repeat(40), "1"],
        new RecordingWriter().writer,
        {
          cwd: a.root,
          stdin: () => "",
          start: (args) => starts.push(args),
        },
      ),
    );
    for (const args of starts) expect(args).toEqual(["follow"]);
    expect(branchesOf(at.artifacts)).toEqual(before);
  });

  it("has a session's start start the follow that fetches, and the event itself reach no remote", () => {
    const { at, a } = attachedWorld();
    // The picture is old: the last fetch was long ago.
    const note = join(storeOf(a), "local", "transport.json");
    writeFileSync(
      note,
      JSON.stringify({
        ...JSON.parse(readFileSync(note, "utf8")),
        fetched: "2026-01-01T00:00:00.000Z",
      }),
    );
    // The harness's adapters on, so its events are read.
    const settings = join(a.root, ".greenline.json");
    const fields = z.looseObject({}).parse(JSON.parse(readFileSync(settings, "utf8")));
    writeFileSync(settings, JSON.stringify({ ...fields, hooks: { git: false, adapters: true } }));
    const starts: (readonly string[])[] = [];
    const before = branchesOf(at.artifacts);
    on(a, () =>
      runEventCli(["--harness", "claude-code"], new RecordingWriter().writer, {
        cwd: a.root,
        stdin: () =>
          JSON.stringify({ hook_event_name: "SessionStart", session_id: "s1", source: "startup" }),
        start: (args) => starts.push(args),
      }),
    );
    expect(starts).toEqual([["follow", "--transport"]]);
    expect(branchesOf(at.artifacts)).toEqual(before);
    // A turn's start with a fresh picture and a folder that follows the code starts nothing.
    const turn: (readonly string[])[] = [];
    on(a, () =>
      runEventCli(["--harness", "claude-code"], new RecordingWriter().writer, {
        cwd: a.root,
        stdin: () =>
          JSON.stringify({
            hook_event_name: "UserPromptSubmit",
            session_id: "s1",
            prompt: "go on",
          }),
        start: (args) => turn.push(args),
      }),
    );
    expect(turn).toEqual([]);
  });

  it("runs the transport in the follow a session's event starts, a command", () => {
    const { at, a } = attachedWorld();
    on(a, () =>
      runFollowCli({ cwd: a.root, installation: () => ok(fixtureInstallation()) }, ["--transport"]),
    );
    // The address the attach committed on main leaves with the follow's send.
    expect(branchesOf(at.artifacts).get("main")).toBe(
      storeGit(a, "rev-parse", "refs/heads/main").trim(),
    );
  });
});
