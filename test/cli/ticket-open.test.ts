/**
 * A ticket's open with no further wait (J-285, ruling 2; the run
 * j279c-planned-work, whose agent waited after the owner's yes to the list,
 * once after the premise review and once before the third ticket), through
 * `greenline status`'s and `greenline event`'s entry points on fixture
 * repositories with real git: while a planning change's list is complete
 * and its ready frontier names a ticket, the status and the turn's opening
 * name that ticket as opening under its approved mode with no wait, and
 * with a draft list neither names one.
 */
import { join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonValue } from "../../src/core/contract.ts";
import { hookRunFileName } from "../../src/core/facts.ts";
import { parseModes, type ModesDefinition } from "../../src/core/modes.ts";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";
import { withPersonalChoices } from "../helpers/settings.ts";
import { execGit, at } from "../helpers/records.ts";

const PLAN = "2026-11-28-chores";
const SESSION = "019a5b7e-c3f2-7e41-ticket-open";
const APPROVAL = "The list is right; go ahead.";
const OPENS = (ticket: string, mode: string, plan?: string): string =>
  `ready: ${ticket}${plan === undefined ? "" : ` of plan ${plan}`} opens under its approved mode, ${mode}, with no further wait: the owner's approval of the list is its yes`;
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
}

function workspace(): Space {
  const root = mkdtempSync(join(tmpdir(), "greenline-ticket-open-"));
  cleanup.push(root);
  const git = (...args: string[]): string =>
    execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  const space: Space = {
    root,
    write: (path: string, text: string): void => {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(at(root, path), text);
    },
  };
  git("init", "--quiet", "-b", "main");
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
  space.write("src/chores.js", "export const chores = [];\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "start");
  git("checkout", "--quiet", "-b", `greenline/${PLAN}`);
  return space;
}

/** The household chores list the replay's planned work ran, T2 after T1 and T3 after T2. */
function ticketsText(mark: "draft" | "complete"): string {
  const entry = (id: string, mode: string, after?: string): readonly string[] => [
    `## ${id}`,
    "",
    `intent: "the ${id} chores work"`,
    "scope:",
    `  - src/${id.toLowerCase()}.js`,
    "acceptance:",
    '  - "the focused tests pass"',
    ...(after === undefined ? [] : [`after: [${after}]`]),
    `mode: ${mode}`,
    "",
  ];
  return [
    "---",
    `status: ${mark}`,
    "---",
    "",
    "# Tickets",
    "",
    ...entry("T1", "regular"),
    ...entry("T2", "quick", "T1"),
    ...entry("T3", "careful", "T2"),
  ].join("\n");
}

function planningRecord(state = "open"): string {
  return [
    "---",
    "mode: careful",
    "choice: accepted",
    `yes: "${APPROVAL}"`,
    'why: "the household chores list"',
    `state: ${state}`,
    'next: "anticipate: the premise review"',
    `plan: ${PLAN}`,
    "---",
    "",
    "## frame",
    "",
    "the chores",
    "",
  ].join("\n");
}

function ticketRecord(ticket: string, state: string): string {
  return [
    "---",
    "mode: regular",
    "choice: accepted",
    `yes: "${APPROVAL}"`,
    `why: "the ${ticket} chores work"`,
    `state: ${state}`,
    `plan: ${PLAN}`,
    `ticket: ${ticket}`,
    "---",
    "",
  ].join("\n");
}

let tick = 0;

function ask(where: Space, harness: string, prompt: string) {
  const writer = new RecordingWriter();
  tick += 1;
  const now = new Date(Date.parse("2026-11-28T09:00:00.000Z") + tick * 1000);
  const payload: JsonValue = {
    hook_event_name: "UserPromptSubmit",
    session_id: SESSION,
    prompt,
  };
  runEventCli(["--harness", harness], writer.writer, {
    cwd: where.root,
    stdin: () => JSON.stringify(payload),
    now: () => now,
    factsFile: (startedAt) => hookRunFileName(startedAt, "hook01"),
    line: () => definition,
  });
  return writer.out;
}

function status(where: Space, json = false): string {
  const writer = new RecordingWriter();
  runCli(json ? ["status", "--json"] : ["status"], writer.writer, "0.0.0-test", {
    cwd: where.root,
    version: "0.0.0-test",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

function plans(where: Space): readonly JsonValue[] {
  const report = z
    .object({ changes: z.object({ plans: z.array(z.json()) }) })
    .parse(JSON.parse(status(where, true)));
  return report.changes.plans;
}

describe("J-285 a ready ticket of a complete list opens under its approved mode with no wait", () => {
  for (const harness of ["claude-code", "codex"])
    it(`names the ready ticket in the status and at the turn's opening once the list is complete, on ${harness}`, () => {
      const space = workspace();
      space.write(`ledger/${PLAN}.md`, planningRecord());
      space.write(`plans/${PLAN}/tickets.md`, ticketsText("complete"));
      // Turn 005's case: the list stands approved, the planning change open at its premise review, and T1 waits on nothing.
      expect(status(space)).toContain(`      ${OPENS("T1", "regular")}`);
      expect(ask(space, harness, APPROVAL)).toContain(OPENS("T1", "regular", PLAN));
      expect(plans(space)).toEqual([
        expect.objectContaining({
          name: PLAN,
          tickets: "complete",
          frontier: ["T1"],
          opens: [{ ticket: "T1", mode: "regular" }],
        }),
      ]);
    });

  it("names the next ticket once the one before it is done, and none while the ticket before it is in progress", () => {
    const space = workspace();
    space.write(`ledger/${PLAN}.md`, planningRecord());
    space.write(`plans/${PLAN}/tickets.md`, ticketsText("complete"));
    space.write("ledger/2026-11-28-chores-t1.md", ticketRecord("T1", "done"));
    space.write("ledger/2026-11-28-chores-t2.md", ticketRecord("T2", "open"));
    expect(status(space)).not.toContain("with no further wait");
    expect(ask(space, "claude-code", "How far along is it?")).not.toContain("with no further wait");
    // Turn 006's case: T2 done, and T3 opens with no word between the tickets.
    space.write("ledger/2026-11-28-chores-t2.md", ticketRecord("T2", "done"));
    const text = status(space);
    expect(text).toContain(`      ${OPENS("T3", "careful")}`);
    expect(text).not.toContain(OPENS("T2", "quick"));
    expect(ask(space, "codex", "Carry on.")).toContain(OPENS("T3", "careful", PLAN));
  });

  for (const state of ["done", "dropped"])
    it(`names no ticket once the planning change is ${state}`, () => {
      const space = workspace();
      space.write(`ledger/${PLAN}.md`, planningRecord(state));
      space.write(`plans/${PLAN}/tickets.md`, ticketsText("complete"));
      expect(status(space)).not.toContain("with no further wait");
      expect(ask(space, "claude-code", "What is next?")).not.toContain("with no further wait");
      expect(plans(space)).toEqual([
        expect.objectContaining({ tickets: "complete", frontier: ["T1"], opens: [] }),
      ]);
    });

  for (const harness of ["claude-code", "codex"])
    it(`names no ticket while the list is a draft, on ${harness}`, () => {
      const space = workspace();
      space.write(`ledger/${PLAN}.md`, planningRecord());
      space.write(`plans/${PLAN}/tickets.md`, ticketsText("draft"));
      expect(status(space)).not.toContain("with no further wait");
      expect(ask(space, harness, "Here is the list.")).not.toContain("with no further wait");
      expect(plans(space)).toEqual([
        expect.objectContaining({ tickets: "draft", frontier: [], opens: [] }),
      ]);
    });
});
