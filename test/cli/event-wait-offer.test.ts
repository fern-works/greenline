/**
 * A yes answers the wait the turn before offered, and no other (J-298,
 * rulings 2 and 3; the close page, "Stops"), through `greenline event`'s
 * and `greenline status`'s entry points on fixture repositories with real
 * git, the run j295t-commits-landing's case: "Yes, at regular.", which
 * accepted the change's proposal, was read as answering the ticket list's
 * wait the agent wrote later in the same turn (002, item_20), and "Yes, I
 * have read it; go on.", sent straight after the agent offered the ticket
 * list, was read as resuming the work with the list's wait standing (003,
 * item_4), and so at each slice's review wait (006 to 008). The turn's end
 * notes the wait the record's next line names as offered; at the next
 * prompt a yes, the review's words, or a yes with a resume after it answers
 * the noted wait, words with no yes that ask to go on resume the work with
 * the wait standing, and a wait no turn before offered is neither answered
 * nor resumed by the turn's words, which the line says.
 */
import { join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonValue } from "../../src/core/contract.ts";
import { hookRunFileName } from "../../src/core/facts.ts";
import { parseModes, type ModesDefinition } from "../../src/core/modes.ts";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";
import { withPersonalChoices } from "../helpers/settings.ts";
import { execGit, at } from "../helpers/records.ts";

const ID = "2026-12-01-library-loans";
const RECORD = `ledger/${ID}.md`;
const SESSION = "019acd3e-j295t-commits-landing-001";
const PROPOSE = "Add loan renewals and overdue days to the library.";
const YES_MODE = "Yes, at regular.";
const READ_GO_ON = "Yes, I have read it; go on.";
const RESUME = "Carry on with that change.";
const LIST = "wait for the owner to approve the ticket list";
const REVIEW = "wait for the owner to review the renewal piece before T2";
const waiting = (action: string) => `waiting on: ${action}, from the record's next line`;
const ANSWERED = "the owner's words this turn answer it: rewrite the next line and go on";
const UNOFFERED =
  "no reply offered this wait before the owner's words this turn, so they neither answer it nor resume the work: the Waiting on row says it";
const resumed = (wait: string) =>
  `the owner's words this turn resume the work; the wait on the owner stands, ${wait}: do its act first, show again what it waits on where this checkout holds none, and wait for the owner's answer to it`;
const cleanup: string[] = [];
afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

const definition = ((): ModesDefinition => {
  const path = join(import.meta.dirname, "..", "..", "corpus", "runtime", "modes.json");
  const parsed = parseModes(readFileSync(path, "utf8"), path);
  if (parsed._tag === "err") throw parsed.error;
  return parsed.value;
})();

interface Space {
  readonly root: string;
  readonly write: (path: string, text: string) => void;
  readonly git: (...args: string[]) => string;
}

function recordText(next: string, state = "open"): string {
  return [
    "---",
    "mode: regular",
    "choice: accepted",
    `yes: "${YES_MODE}"`,
    'why: "Loans renew once and overdue days show on the list."',
    `state: ${state}`,
    ...(state === "stopped"
      ? ['stopped: "Stop there for today; I will pick this up tomorrow."']
      : []),
    `next: "${next}"`,
    "---",
    "",
    "## frame",
    "",
    "The renewals and the overdue days, three tickets.",
    "",
  ].join("\n");
}

/** The run's sandbox: the library on main and the change's branch cut, no record written yet. */
function workspace(): Space {
  const root = mkdtempSync(join(tmpdir(), "greenline-wait-offer-"));
  cleanup.push(root);
  const space: Space = {
    root,
    git: (...args: string[]): string =>
      execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
        cwd: root,
        encoding: "utf8",
      }).trim(),
    write: (path: string, text: string): void => {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(at(root, path), text);
    },
  };
  space.git("init", "--quiet", "-b", "main");
  space.write(
    ".greenline.json",
    withPersonalChoices({
      format: 1,
      targets: ["claude-code", "codex"],
      checks: [],
      proceed: "none",
      hooks: { adapters: true, git: false },
    }),
  );
  space.write(".gitignore", "work/\n");
  space.write("src/loans.js", "export const loans = () => [];\n");
  space.git("add", ".");
  space.git("commit", "--quiet", "--no-verify", "-m", "start");
  space.git("checkout", "--quiet", "-b", `greenline/${ID}`);
  return space;
}

/** The hooks' clock, a second on at each event, so the turn that started last is one. */
let tick = 0;

function fire(where: Space, harness: string, payload: JsonValue): string {
  const writer = new RecordingWriter();
  tick += 1;
  const at = new Date(Date.parse("2026-12-01T10:00:00.000Z") + tick * 1000);
  runEventCli(["--harness", harness], writer.writer, {
    cwd: where.root,
    stdin: () => JSON.stringify(payload),
    now: () => at,
    factsFile: (startedAt) => hookRunFileName(startedAt, "hook01"),
    line: () => definition,
  });
  expect(writer.err).toBe("");
  return writer.out;
}

const ask = (where: Space, harness: string, prompt: string, session = SESSION): string =>
  fire(where, harness, { hook_event_name: "UserPromptSubmit", session_id: session, prompt });

/** A turn's end on the reply given, which notes the record's wait as offered to the next words. */
const end = (where: Space, harness: string, reply: string, session = SESSION): string =>
  fire(where, harness, {
    hook_event_name: "Stop",
    session_id: session,
    last_assistant_message: reply,
    stop_hook_active: false,
  });

/** A card's answer later in the turn, journaled as one (J-290, ruling 2). */
const card = (where: Space, answer: string): string =>
  fire(where, "claude-code", {
    hook_event_name: "PostToolUse",
    session_id: SESSION,
    tool_name: "AskUserQuestion",
    tool_use_id: `toolu_${String(tick)}`,
    tool_input: { questions: [{ question: "The renewal piece?" }] },
    tool_response: { answers: { "The renewal piece?": answer } },
  });

function status(where: Space): string {
  const writer = new RecordingWriter();
  runCli(["status"], writer.writer, "0.0.0-test", {
    cwd: where.root,
    version: "0.0.0-test",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

/** Turns 001 and 002 of the run: the proposal, its yes, and the ticket list's wait the agent wrote after that yes. */
function listWritten(harness: string): Space {
  const space = workspace();
  ask(space, harness, PROPOSE);
  end(space, harness, "I propose the change at careful. Waiting on: your yes to the proposal.");
  ask(space, harness, YES_MODE);
  space.write(RECORD, recordText(`plan: ${LIST}`));
  return space;
}

/** Through turn 002's end, whose reply offered the ticket list. */
function listOffered(harness: string): Space {
  const space = listWritten(harness);
  end(
    space,
    harness,
    "The ticket list is in plan.md. Waiting on: your approval of the ticket list.",
  );
  return space;
}

describe("J-298 ruling 2: words in the turn that writes a wait neither answer nor resume it (j295t 002, item_20)", () => {
  for (const harness of ["codex", "claude-code"])
    it(`reads "${YES_MODE}" as said to no wait the record wrote after it, and says so, on ${harness}`, () => {
      const space = listWritten(harness);
      const line = status(space);
      expect(line).toContain(`${waiting(LIST)}; ${UNOFFERED}`);
      expect(line).not.toContain(ANSWERED);
    });

  it("reads a turn's resume as said to no wait the record wrote after it, the wait standing as written", () => {
    const space = listOffered("codex");
    ask(space, "codex", READ_GO_ON);
    space.write(RECORD, recordText(`build: ${REVIEW}`));
    expect(status(space)).toContain(`${waiting(REVIEW)}; ${UNOFFERED}`);
  });

  it("names the wait as written where the turn's words would neither answer nor resume it", () => {
    const space = listWritten("codex");
    space.write(RECORD, recordText(`plan: ${LIST}`));
    end(space, "codex", "Waiting on: your approval of the ticket list.");
    ask(space, "codex", "What does a renewal do to the due date?");
    space.write(RECORD, recordText(`build: ${REVIEW}`));
    expect(status(space)).toContain(`${waiting(REVIEW)}; the Waiting on row says it`);
  });
});

describe("J-298 ruling 2: a yes answers the wait the turn before offered, even with a resume after it (j295t 003 to 008)", () => {
  for (const harness of ["codex", "claude-code"])
    it(`reads "${READ_GO_ON}" as the list's approval at the turn's mirror and in status, on ${harness}`, () => {
      const space = listOffered(harness);
      const mirror = ask(space, harness, READ_GO_ON);
      expect(mirror).toContain(`${waiting(LIST)}; ${ANSWERED}`);
      expect(mirror).not.toContain("the wait on the owner stands");
      expect(status(space)).toContain(`${waiting(LIST)}; ${ANSWERED}`);
    });

  it("reads each review's yes with its resume as the answer, slice after slice", () => {
    const space = listOffered("codex");
    ask(space, "codex", READ_GO_ON);
    for (const piece of ["the renewal piece before T2", "overdue days before T3"]) {
      const action = `wait for the owner to review ${piece}`;
      space.write(RECORD, recordText(`build: ${action}`));
      end(space, "codex", `Waiting on: your review of ${piece}.`);
      expect(ask(space, "codex", READ_GO_ON)).toContain(`${waiting(action)}; ${ANSWERED}`);
    }
  });

  it('reads "OK, carry on" as the answer where the turn before offered the wait', () => {
    const space = listOffered("claude-code");
    expect(ask(space, "claude-code", "OK, carry on")).toContain(`${waiting(LIST)}; ${ANSWERED}`);
  });

  it("keeps J-214's reading of a request to go on with no yes: the work resumes and the wait stands", () => {
    const space = listOffered("codex");
    for (const words of [RESUME, "Go on."]) {
      const mirror = ask(space, "codex", words);
      expect(mirror, words).toContain(
        `${waiting(LIST)}; ${resumed("the owner to approve the ticket list")}`,
      );
      expect(mirror, words).not.toContain(ANSWERED);
      end(space, "codex", "Waiting on: your approval of the ticket list.");
    }
  });

  it("reads a yes whose resume the words refuse as no answer", () => {
    const space = listOffered("codex");
    expect(ask(space, "codex", "Yes, but don't go on yet.")).toContain(
      `${waiting(LIST)}; the Waiting on row says it`,
    );
  });

  it("reads a yes as said to no wait where the turn before noted another wait of the same change", () => {
    const space = listOffered("codex");
    space.write(RECORD, recordText(`build: ${REVIEW}`));
    expect(ask(space, "codex", READ_GO_ON)).toContain(`${waiting(REVIEW)}; ${UNOFFERED}`);
  });

  it("reads a yes as said to no wait where the turn before's end found no wait", () => {
    const space = workspace();
    space.write(RECORD, recordText("build: write the renewal"));
    ask(space, "codex", PROPOSE);
    end(space, "codex", "Working on the renewal.");
    space.write(RECORD, recordText(`build: ${REVIEW}`));
    expect(ask(space, "codex", "Yes, please.")).toContain(`${waiting(REVIEW)}; ${UNOFFERED}`);
  });

  it("reads a session's first words as said to no wait another session wrote after them", () => {
    const space = workspace();
    ask(space, "codex", PROPOSE);
    ask(space, "codex", YES_MODE, "019acd3e-another-session-002");
    space.write(RECORD, recordText(`plan: ${LIST}`));
    expect(status(space)).toContain(`${waiting(LIST)}; ${UNOFFERED}`);
  });
});

describe("J-298 ruling 2 as read at verify: the turn before is the latest turn whose end ran", () => {
  for (const [words, line] of [
    ["Yes, go on.", ANSWERED],
    ["Go on.", resumed("the owner to approve the ticket list")],
  ] as const)
    it(`reads "${words}" after an interrupted turn against the wait the turn before it offered`, () => {
      const space = listOffered("codex");
      // Turn 003: a prompt the owner interrupted, whose end never ran.
      ask(space, "codex", "Show me the list again.");
      expect(ask(space, "codex", words)).toContain(`${waiting(LIST)}; ${line}`);
    });

  it("reads a wait written in the interrupted turn as offered to no later words", () => {
    const space = listOffered("codex");
    ask(space, "codex", READ_GO_ON);
    space.write(RECORD, recordText(`build: ${REVIEW}`));
    expect(ask(space, "codex", READ_GO_ON)).toContain(`${waiting(REVIEW)}; ${UNOFFERED}`);
  });
});

describe("J-298 ruling 2: a card's answer answers the card's question (J-290, ruling 2)", () => {
  it("reads a card's yes with a resume as J-214 read it, and its review's words as the answer", () => {
    const space = listOffered("claude-code");
    ask(space, "claude-code", "Show me the list again.");
    card(space, READ_GO_ON);
    expect(status(space)).toContain(
      `${waiting(LIST)}; ${resumed("the owner to approve the ticket list")}`,
    );
    card(space, "Approved.");
    expect(status(space)).toContain(`${waiting(LIST)}; ${ANSWERED}`);
  });

  it("reads a card's bare yes as the card's answer, which answers no wait", () => {
    const space = listOffered("claude-code");
    ask(space, "claude-code", "What does a renewal do to the due date?");
    card(space, "Yes");
    expect(status(space)).toContain(`${waiting(LIST)}; the Waiting on row says it`);
  });

  it("reads a card's answer in the turn that wrote the wait as said to no wait", () => {
    const space = listWritten("claude-code");
    card(space, "Approved.");
    expect(status(space)).toContain(`${waiting(LIST)}; ${UNOFFERED}`);
  });
});

describe("J-298 ruling 2: a write that leaves the offered wait spends the offer (the falsifier's C2)", () => {
  /** The agent's write of the record through the write tool, before and after it, as the hooks see it. */
  const writeRecord = (where: Space, text: string): void => {
    const input = { file_path: at(where.root, RECORD), content: text };
    fire(where, "claude-code", {
      hook_event_name: "PreToolUse",
      session_id: SESSION,
      tool_use_id: `toolu_w${String(tick)}`,
      tool_name: "Write",
      tool_input: input,
    });
    where.write(RECORD, text);
    fire(where, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: SESSION,
      tool_use_id: `toolu_w${String(tick)}`,
      tool_name: "Write",
      tool_input: input,
      tool_response: { filePath: at(where.root, RECORD) },
    });
  };

  it("reads a wait written again in the offered wait's words, after a write that left it, as offered to none of the turn's words", () => {
    const space = listOffered("claude-code");
    expect(ask(space, "claude-code", READ_GO_ON)).toContain(`${waiting(LIST)}; ${ANSWERED}`);
    writeRecord(space, recordText("plan: write the ticket list's second draft"));
    writeRecord(space, recordText(`plan: ${LIST}`));
    expect(status(space)).toContain(`${waiting(LIST)}; ${UNOFFERED}`);
  });

  it("spends the offer at a resume's write that leaves the record stopped, so the wait written again is offered to none (the fresh falsifier's C3)", () => {
    const space = listOffered("claude-code");
    space.write(RECORD, recordText(`build: ${REVIEW}`, "stopped"));
    end(
      space,
      "claude-code",
      "Stopped at the review. Waiting on: your review of the renewal piece.",
    );
    expect(ask(space, "claude-code", "Yes, please.")).toContain(
      `waiting on: ${REVIEW}, from the record's next line; the owner's words this turn answer it: set state open as the first write and go on`,
    );
    writeRecord(space, recordText("build: write the second test set", "stopped"));
    writeRecord(space, recordText(`build: ${REVIEW}`));
    expect(status(space)).toContain(`${waiting(REVIEW)}; ${UNOFFERED}`);
  });

  it("spends the turn's own offer at a write after its end, as a background agent's, so the next yes answers no wait written again (the correction's falsifier, C1)", () => {
    const space = listOffered("claude-code");
    writeRecord(space, recordText("plan: write the ticket list's second draft"));
    writeRecord(space, recordText(`plan: ${LIST}`));
    expect(ask(space, "claude-code", READ_GO_ON)).toContain(`${waiting(LIST)}; ${UNOFFERED}`);
  });

  it("keeps the offer across a write that leaves the wait as offered", () => {
    const space = listOffered("claude-code");
    ask(space, "claude-code", READ_GO_ON);
    writeRecord(space, recordText(`plan: ${LIST}`).replace("three tickets", "three tickets, read"));
    expect(status(space)).toContain(`${waiting(LIST)}; ${ANSWERED}`);
  });
});

describe("J-298 ruling 3: a session's opening offers what it prints", () => {
  it("reads the previous turn's words at a resumed session's opening with the same test", () => {
    const space = listOffered("claude-code");
    ask(space, "claude-code", READ_GO_ON);
    end(space, "claude-code", "Approved, so T1 opens now.");
    const opening = fire(space, "claude-code", {
      hook_event_name: "SessionStart",
      session_id: SESSION,
      source: "resume",
    });
    expect(opening).toContain(`${waiting(LIST)}; ${ANSWERED}`);
  });

  it("offers the wait the opening prints to a fresh session's first prompt, a stopped change's and an open held change's alike", () => {
    const space = listOffered("codex");
    space.write(RECORD, recordText(`build: ${REVIEW}`, "stopped"));
    expect(ask(space, "codex", "Yes, please.", "019acd3e-fresh-session-003")).toContain(
      `waiting on: ${REVIEW}, from the record's next line; the owner's words this turn answer it: set state open as the first write and go on`,
    );
    space.write(RECORD, recordText(`build: ${REVIEW}`));
    expect(ask(space, "codex", "Yes, please.", "019acd3e-fresh-session-004")).toContain(
      `${waiting(REVIEW)}; ${ANSWERED}`,
    );
    expect(ask(space, "codex", "Go on.", "019acd3e-fresh-session-005")).toContain(
      `${waiting(REVIEW)}; ${resumed("the owner to review the renewal piece before T2")}`,
    );
  });

  it("notes the opening's offer at the first prompt alone: a later turn reads the latest note, and a wait written after the opening is offered to none", () => {
    const space = listOffered("codex");
    space.write(RECORD, recordText(`build: ${REVIEW}`, "stopped"));
    const fresh = "019acd3e-fresh-session-006";
    ask(space, "codex", "What were we doing?", fresh);
    space.write(RECORD, recordText(`build: ${LIST}`, "stopped"));
    expect(ask(space, "codex", "Yes, please.", fresh)).toContain(
      `waiting on: ${LIST}, from the record's next line; ${UNOFFERED}`,
    );
  });
});

describe("J-298 ruling 4: the turn's end holds nothing", () => {
  for (const harness of ["codex", "claude-code"])
    it(`notes the wait and lets the turn end as it would, on ${harness}`, () => {
      const space = listWritten(harness);
      expect(end(space, harness, "Waiting on: your approval of the ticket list.")).toBe("");
      expect(ask(space, harness, READ_GO_ON)).toContain(`${waiting(LIST)}; ${ANSWERED}`);
    });
});
