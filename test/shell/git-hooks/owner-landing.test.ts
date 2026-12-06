/**
 * The owner's words held at the doors (J-283): the merge door on a personal
 * install finds a change by its branch (ruling 6; N-81, reading (c)); a
 * lifting line's words lift outside the owner's refusal of the act, and a
 * landing line's base is the branch the owner's words name (ruling 7; N-80,
 * readings 1 and 3); and a yes counts only after the change's own proposal
 * (ruling 8; N-80, reading 4).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../src/core/contract.ts";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { at } from "../../helpers/records.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { fixtureInstallation, fixtureSkills } from "../../fixtures/corpus.ts";
import {
  useShims,
  BRANCH,
  checkout,
  cleanup,
  closed,
  commitFile,
  fixture,
  type Fixture,
  ID,
  OPEN,
  opened,
  type Ran,
  record,
  saveRecord,
  usePath,
  writeFact,
} from "./shared.ts";

useShims();

/** The hooks' clock, a second on at each event, so the order of what they saw is the test's. */
let tick = 0;

/** One event through greenline event at the test's clock, as the harness's adapter pipes it. */
function fire(space: Fixture, payload: JsonValue): Ran {
  const writer = new RecordingWriter();
  tick += 1;
  const now = new Date(Date.parse("2026-11-29T05:00:00.000Z") + tick * 1000);
  const code = runEventCli(["--harness", "claude-code"], writer.writer, {
    cwd: space.root,
    stdin: () => JSON.stringify(payload),
    now: () => now,
    modes: () => ["quick", "regular", "careful"],
  });
  return { code, out: writer.out, err: writer.err };
}

/** A message of the owner's in a session, which the hooks journal there. */
const said = (space: Fixture, session: string, words: string): Ran =>
  fire(space, { hook_event_name: "UserPromptSubmit", session_id: session, prompt: words });

/** A turn's end, the reply's text as the harness hands it to the Stop hook. */
const ended = (space: Fixture, session: string, reply: string): Ran =>
  fire(space, {
    hook_event_name: "Stop",
    session_id: session,
    last_assistant_message: reply,
    stop_hook_active: false,
  });

/** A Bash call before it runs, as Claude Code pipes it, in the fixture's root. */
const bash = (space: Fixture, command: string): JsonValue => ({
  hook_event_name: "PreToolUse",
  session_id: "s1",
  tool_name: "Bash",
  cwd: space.root,
  tool_input: { command },
});

/** A change built and closed done on its branch over a green check, no landing words in it. */
function closedOnItsBranch(): Fixture {
  usePath();
  const space = opened();
  expect(commitFile(space, "b.txt", "build").code).toBe(0);
  writeFact(space, ["node", "-e", "0"], 0, "10");
  const close = saveRecord(space, closed("done"));
  expect(close.code, close.err).toBe(0);
  return space;
}

describe("J-283 ruling 7: a landing line's words lift outside the owner's refusal, on the base they name (N-80)", () => {
  it('refuses the save of a landing line whose words stand only inside "Don\'t merge it."', () => {
    const space = closedOnItsBranch();
    said(space, "s1", "Don't merge it.");
    const refused = saveRecord(space, closed("done", ['landing: "merge into main: merge it"']));
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `the landing line of ledger/${ID}.md says "merge it" after its base, merge into main:, which stands only inside the owner's refusal of the merge, "Don't merge it."`,
    );
    expect(refused.err).toContain("outside their refusal of the act");
    // The owner's own merge words lift it.
    said(space, "s1", "Merge it locally; no push.");
    const saved = saveRecord(
      space,
      closed("done", ['landing: "merge into main: Merge it locally; no push."']),
    );
    expect(saved.code, saved.err).toBe(0);
  });

  it("refuses the save of a landing line whose base is not the branch the owner's words name", () => {
    const space = closedOnItsBranch();
    said(space, "s1", "Merge it into develop.");
    const refused = saveRecord(
      space,
      closed("done", ['landing: "merge into main: Merge it into develop."']),
    );
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      "after its base, merge into main:, while the owner's words name develop",
    );
    const saved = saveRecord(
      space,
      closed("done", ['landing: "merge into develop: Merge it into develop."']),
    );
    expect(saved.code, saved.err).toBe(0);
  });
});

describe("J-283 ruling 8: a yes counts only after the change's own proposal (N-80, reading 4)", () => {
  const PROPOSAL = `I would make the retry deadline configurable, \`${ID}\`, at quick, on its own branch.\n\nWaiting on: your yes.`;

  it("refuses a yes said before the reply that proposed the change, and takes one said after it", () => {
    usePath();
    const space = fixture();
    checkout(space, "-b", BRANCH);
    // Another change's yes, then this change's proposal at the turn's end.
    said(space, "s1", "Yes, go ahead.");
    ended(space, "s1", PROPOSAL);
    said(space, "s1", "What would the default be?");
    const stale = saveRecord(space, OPEN);
    expect(stale.code).not.toBe(0);
    expect(stale.err).toContain(`the yes line quotes "Yes, go ahead.", which no message`);
    said(space, "s1", "Yes, go ahead.");
    const taken = saveRecord(space, OPEN);
    expect(taken.code, taken.err).toBe(0);
  });

  it("refuses a deferral quoted as the yes", () => {
    usePath();
    const space = fixture();
    checkout(space, "-b", BRANCH);
    ended(space, "s1", PROPOSAL);
    said(space, "s1", "Your call, either is fine.");
    const deferred = saveRecord(
      space,
      record(["choice: accepted", 'yes: "Your call, either is fine."', "state: open"]),
    );
    expect(deferred.code).not.toBe(0);
    expect(deferred.err).toContain("reads as no yes");
  });
});

/** A repository of the team's own with greenline installed personally, through `greenline init --personal`. */
function personalSpace(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "greenline-personal-merge-"));
  cleanup.push(root);
  const git = (...args: string[]): Ran => {
    const ran = spawnSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    });
    return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
  };
  git("init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "# shelf\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "the team's code");
  const writer = new RecordingWriter();
  const init = runCli(
    ["init", "--personal", "--yes", "--targets", "claude-code"],
    writer.writer,
    "0.3.0",
    {
      cwd: root,
      version: "0.3.0",
      installation: fixtureInstallation({ skills: fixtureSkills }),
    },
  );
  expect(init, writer.err + writer.out).toBe(0);
  return {
    root,
    git,
    write: (path, text) => {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(at(root, path), text);
    },
    read: (path) => readFileSync(at(root, path), "utf8"),
  };
}

describe("J-283 ruling 6: the merge door finds a change by its branch, with no trailer typed (N-81, reading (c))", () => {
  const GROUND = "feature/retry-deadline";
  const unlanded = `this merge would land change ${ID} on main, and ledger/${ID}.md carries no landing line with the owner's words as last saved on the change's twin`;

  /** The change opened, built and closed done on a branch of another name, the space given. */
  function closedOnGround(space: Fixture): void {
    expect(checkout(space, "-b", GROUND).code).toBe(0);
    expect(saveRecord(space, OPEN).code).toBe(0);
    const built = commitFile(space, "g.txt", "build on the ground");
    expect(built.code, built.err).toBe(0);
    writeFact(space, ["node", "-e", "0"], 0, "10");
    const close = saveRecord(space, closed("done"));
    expect(close.code, close.err).toBe(0);
    expect(checkout(space, "main").code).toBe(0);
  }

  it("holds a personal install's merge of the branch at the guard until the twin holds the owner's words", () => {
    usePath();
    const space = personalSpace();
    closedOnGround(space);
    // The message as the close page writes it on a personal install: its subject alone.
    const file = join(space.root, ".git", "merge-message.txt");
    writeFileSync(file, `Merge ${ID} into main\n`);
    const held = fire(space, bash(space, `git merge --no-ff -F ${file} ${GROUND}`));
    expect(held.code, held.err).toBe(2);
    expect(held.err).toContain(unlanded);
    // The same commit named by its hash or as an expression is held the same.
    const tip = space.git("rev-parse", GROUND).out.trim();
    for (const named of [tip, `${GROUND}^0`, `refs/heads/${GROUND}`]) {
      const again = fire(space, bash(space, `git merge --no-ff -F ${file} ${named}`));
      expect(again.code, `${named}: ${again.err}`).toBe(2);
    }
    // The owner's words saved on the branch's twin lift the door.
    expect(checkout(space, GROUND).code).toBe(0);
    said(space, "s1", "Merge it into main.");
    const words = saveRecord(
      space,
      closed("done", ['landing: "merge into main: Merge it into main."']),
    );
    expect(words.code, words.err).toBe(0);
    expect(checkout(space, "main").code).toBe(0);
    const lifted = fire(space, bash(space, `git merge --no-ff -F ${file} ${GROUND}`));
    expect(lifted.code, lifted.err).toBe(0);
    const merged = space.git("merge", "--quiet", "--no-ff", "-F", file, GROUND);
    expect(merged.code, merged.err).toBe(0);
    expect(space.git("log", "-1", "--format=%B").out.trim()).toBe(`Merge ${ID} into main`);
  });

  it("holds a strict clone's merge of the branch at commit-msg with no change line in its message", () => {
    usePath();
    const space = fixture();
    closedOnGround(space);
    const held = space.git("merge", "--quiet", "--no-ff", "-m", "land it", GROUND);
    expect(held.code).not.toBe(0);
    expect(held.err).toContain(unlanded);
    space.git("merge", "--abort");
    // The owner's words saved on the branch's twin lift it.
    expect(checkout(space, GROUND).code).toBe(0);
    const words = saveRecord(space, closed("done", ['landing: "merge into main: merge it"']));
    expect(words.code, words.err).toBe(0);
    expect(checkout(space, "main").code).toBe(0);
    const merged = space.git("merge", "--quiet", "--no-ff", "-m", "land it", GROUND);
    expect(merged.code, merged.err).toBe(0);
  });
});
