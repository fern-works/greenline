/**
 * The careful frame held by two doors (J-223 S1; the register's rows of
 * 2026-11-05, "The keeper over the oracle", and 2026-11-09, "Outcomes, not
 * manners"), through `greenline event`'s and `greenline hook pre-commit`'s
 * entry points on fixture repositories with real git, the run
 * j217t-frame-nodes's case: the owner asked for a CSV export of the open
 * loans and answered the proposal with "Use careful."; the agent asked two
 * rounds on two nodes, left ten untouched, never put its restatement to the
 * owner and wrote the plan, the tests and the code in the same turn. Here
 * the harness's before-write hook and git's pre-commit refuse everything
 * outside the change's homes until the frame is whole by the lint and the
 * owner's words, said after the CLI noted the restatement put to them,
 * stand in the record's confirmed line; on Claude Code and on Codex, by a
 * turn's end and by a question tool's card, and never at regular.
 *
 * The tests are a directory of files that vitest runs side by side (J-239 S1);
 * this module holds what they share, the sandbox, the run's frame and the
 * doors' entry points, and each file calls `cleanUpSandboxes()` before its
 * blocks.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect } from "vitest";
import type { JsonValue } from "../../../src/core/contract.ts";
import { hookRunFileName } from "../../../src/core/facts.ts";
import { parseModes, type ModesDefinition } from "../../../src/core/modes.ts";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { runHookCli } from "../../../src/shell/cli/hook.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { execGit, recordsAt, at } from "../../helpers/records.ts";

export const ID = "2026-11-10-open-loans-csv";
export const RECORD: string = `ledger/${ID}.md`;
export const SESSION = "019a6e1f-7c4b-7d20-9a31-frame-nodes";
export const REQUEST = "Add a CSV export of the open loans for the finance office.";
export const CAREFUL = "Use careful.";
export const ROUND = "1.1, and member numbers only, never names.";
export const CONFIRM = "Yes, that is what I want.";
export const RULE = "frame-confirmed";
const cleanup: string[] = [];

const definition = ((): ModesDefinition => {
  const path = join(import.meta.dirname, "..", "..", "..", "corpus", "runtime", "modes.json");
  const parsed = parseModes(readFileSync(path, "utf8"), path);
  if (parsed._tag === "err") throw parsed.error;
  return parsed.value;
})();

/** What one event through `greenline event` returned. */
interface Ran {
  code: number;
  out: string;
  err: string;
}

/** What git's pre-commit returned. */
interface Verdict {
  code: number;
  err: string;
}

export interface Space {
  readonly root: string;
  readonly write: (path: string, text: string) => void;
  readonly git: (...args: string[]) => string;
}

/** The run's sandbox: the shelf on main and the change's branch cut. */
export function sandbox(): Space {
  const root = mkdtempSync(join(tmpdir(), "greenline-careful-frame-"));
  cleanup.push(root);
  const space: Space = {
    root,
    git: (...args: string[]): string =>
      execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
        cwd: root,
        encoding: "utf8",
      }).trim(),
    write: (path: string, text: string): void => {
      const file = writtenAt(root, path);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
    },
  };
  space.git("init", "--quiet", "-b", "main");
  // Strict, so git's pre-commit holds the frame's doors as it did in every clone before J-247 S2; the harness
  // hook's own hold of an agent's commit is test/shell/git-hooks/guard-holds.test.ts's.
  space.git("config", "--local", "greenline.strict", "true");
  space.write(
    ".greenline.json",
    JSON.stringify({
      format: 1,
      targets: ["claude-code", "codex"],
      checks: [],
      // git's hooks on, so `greenline hook pre-commit` reads the commit; none is registered with git here.
      hooks: { adapters: true, git: true },
    }),
  );
  space.write("src/shelf.js", "export class Shelf {}\n");
  space.git("add", ".");
  space.git("commit", "--quiet", "-m", "start");
  space.git("checkout", "--quiet", "-b", `greenline/${ID}`);
  return space;
}

/** The run's frame: two rounds on surface and data, ten nodes untouched, the restatement written. */
export const LOANS_FRAME: string[] = [
  "Finance needs a CSV of open loans for month-end close, opened in Excel on Windows.",
  "",
  "### Round 1",
  "",
  "- Q1 [surface] How should finance receive the CSV?",
  "  - proposed: a library function the desk app can call",
  "  - answer: a library function",
  "  - decided: owner",
  "- Q2 [data] Which columns should the export contain?",
  "  - proposed: ISBN, title, member number and due date",
  "  - answer: those columns; member number, never a name",
  "  - decided: owner",
];

/** The frame whole: every subject node asked or closed with a reason, the restatement beside them. */
export const WHOLE_FRAME: string[] = [
  ...LOANS_FRAME,
  "- Q3 [purpose] Is the export for the month-end close alone?",
  "  - proposed: yes",
  "  - answer: yes",
  "  - decided: owner",
  "- closed [scope, adjacent, journey]: a library function beside the shelf, open loans alone",
  "- closed [behaviour, security, performance]: an empty shelf gives the header, no personal data, a few hundred rows",
  "- closed [operations, verification, constraints]: nothing deploys; the shelf's tests; no runtime dependency",
  "",
  "Out of scope: names, storage and a screen.",
];

export function recordText(mode: string, frame: readonly string[], confirmed?: string): string {
  return [
    "---",
    `mode: ${mode}`,
    ...(mode === "careful" ? ["choice: owner", "proposed: regular"] : ["choice: owner"]),
    'why: "Give the finance office a CSV of open loans for month-end close."',
    "state: open",
    "next: \"frame: wait for the owner's confirmation of the frame's restatement\"",
    ...(confirmed === undefined ? [] : [`confirmed: "${confirmed}"`]),
    "---",
    "",
    "## frame",
    "",
    ...frame,
    "",
  ].join("\n");
}

/** The hooks' clock, a second on at each event, so every message and note has its own time. */
let tick = 0;

export function fire(where: Space, harness: string, payload: JsonValue): Ran {
  const writer = new RecordingWriter();
  tick += 1;
  const at = new Date(Date.parse("2026-11-10T10:00:00.000Z") + tick * 1000);
  const code = runEventCli(["--harness", harness], writer.writer, {
    cwd: where.root,
    stdin: () => JSON.stringify(payload),
    now: () => at,
    factsFile: (startedAt) => hookRunFileName(startedAt, "hook01"),
    line: () => definition,
  });
  return { code, out: writer.out, err: writer.err };
}

export const ask = (where: Space, harness: string, prompt: string): Ran =>
  fire(where, harness, { hook_event_name: "UserPromptSubmit", session_id: SESSION, prompt });

export const end = (where: Space, harness: string, reply: string): Ran =>
  fire(where, harness, {
    hook_event_name: "Stop",
    session_id: SESSION,
    last_assistant_message: reply,
    stop_hook_active: false,
  });

/**
 * A path from a checkout's root as the agent writes it: a record's path in
 * the records folder, `ledger/` or `plans/`, of this checkout or of a
 * worktree below it, taken to that checkout's records folder (J-249, ruling
 * 19; J-250, ruling 23), and any other path in the checkout.
 */
export function writtenAt(root: string, path: string): string {
  const inner = /^(.*?\/)?((?:ledger|plans|visuals)\/.*)$/.exec(path);
  return inner?.[2] === undefined
    ? at(root, path)
    : recordsAt(join(root, inner[1] ?? ""), inner[2]);
}

/** A write tool's call on a path, as each harness hands it before the tool. */
export function beforeWrite(where: Space, harness: string, path: string, text: string): Ran {
  const file = writtenAt(where.root, path);
  return fire(
    where,
    harness,
    harness === "codex"
      ? {
          hook_event_name: "PreToolUse",
          session_id: SESSION,
          tool_use_id: "call_w",
          tool_name: "apply_patch",
          tool_input: { command: `*** Begin Patch\n*** Update File: ${file}\n*** End Patch` },
        }
      : {
          hook_event_name: "PreToolUse",
          session_id: SESSION,
          tool_use_id: "toolu_w",
          tool_name: "Write",
          tool_input: { file_path: file, content: text },
        },
  );
}

/** The agent's write of the record, admitted inside the homes, its text then on disk. */
export function writeRecord(where: Space, harness: string, text: string): void {
  expect(beforeWrite(where, harness, RECORD, text).code).toBe(0);
  where.write(RECORD, text);
}

/** The code's write, the before-write door's reading of it. */
export const writeCode = (where: Space, harness: string): Ran =>
  beforeWrite(where, harness, "src/shelf.js", "export class Shelf { loansCsv() {} }\n");

/** git's pre-commit over what the index stages. */
export function preCommit(where: Space): Verdict {
  const writer = new RecordingWriter();
  const code = runHookCli(["pre-commit"], writer.writer, {
    cwd: where.root,
    stdin: () => "",
    modes: () => definition.modes.map((mode) => mode.name),
    line: () => definition,
  });
  return { code, err: writer.err };
}

/** The run to the frame whole: the request, careful named, the rounds answered, the record written. */
export function framed(harness: string, frame: readonly string[] = WHOLE_FRAME): Space {
  const space = sandbox();
  ask(space, harness, REQUEST);
  end(space, harness, "I propose a regular change. Waiting on: your yes.");
  ask(space, harness, CAREFUL);
  writeRecord(space, harness, recordText("careful", LOANS_FRAME));
  end(space, harness, "1. **Delivery** ...\n2. **Columns** ...");
  ask(space, harness, ROUND);
  writeRecord(space, harness, recordText("careful", frame));
  return space;
}

/** A setup commit the test makes past the hooks, as the owner's own terminal would. */
export const commitAll = (where: Space, message: string, ...paths: string[]): void => {
  where.git("add", "--", ...paths);
  where.git("commit", "--quiet", "--no-verify", "-m", `${message}\n\nGreenline-Change: ${ID}`);
};

/** Each test file removes the sandboxes its tests made after each test. */
export function cleanUpSandboxes(): void {
  afterEach(() => {
    for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
  });
}
