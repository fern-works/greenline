import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { WHOLE_ENTRY } from "../../../src/core/others.ts";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { runAttachCli, runFetchCli, runSendCli } from "../../../src/shell/cli/remote.ts";
import { recordsHere } from "../../../src/shell/store.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { follow, save, writeRecords } from "../../helpers/records.ts";
import { background, runOn, saveOn, statusOf } from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  branchesOf,
  firstMachine,
  git,
  localLeaks,
  on,
  otherMachine,
  storeGit,
  world,
  type Machine,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * A decision told once, and a protected `main` (J-255, rulings 11, 21 and
 * 22): an entry the decisions book gains on the artifacts' `main` from
 * another person is named once at a turn's start in each checkout, with
 * its author, and not to the person who wrote it; the status lists the ones
 * not yet told and marks nothing; and a push of `main` the remote refuses
 * leaves the saves on a proposed branch, named in the status.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ENTRY = "- Sessions are kept in Postgres, never in memory";
const LINE = `decision: Ann (no handle claimed) added to the decisions book on the artifacts' main: "${ENTRY}"; it binds this work too.`;

/** Ann and Bea on one remote, each attached, so each reading starts from the remote's main. */
function twoPeople() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  git(a.root, "config", "user.name", "Ann");
  git(b.root, "config", "user.name", "Bea");
  for (const machine of [a, b])
    expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
  return { at, a, b };
}

/** A turn's start on a checkout, as Claude Code's adapter pipes it; its output. */
function turnStart(machine: Machine, root: string = machine.root): string {
  const settings = join(root, ".greenline.json");
  writeFileSync(
    settings,
    readFileSync(settings, "utf8").replace('"adapters": false', '"adapters": true'),
  );
  const writer = new RecordingWriter();
  on(machine, () =>
    runEventCli(["--harness", "claude-code"], writer.writer, {
      cwd: root,
      stdin: () =>
        JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          session_id: "s-decisions",
          prompt: "go on",
        }),
      modes: () => ["quick", "regular", "careful"],
    }),
  );
  // The context the harness reads, as its adapter's JSON carries it.
  const output = z
    .object({ hookSpecificOutput: z.object({ additionalContext: z.string().optional() }) })
    .safeParse(JSON.parse(writer.out));
  return output.success ? (output.data.hookSpecificOutput.additionalContext ?? "") : "";
}

describe("J-255 S1 a decision on main is told once in each checkout, with its author", () => {
  it("names Ann's entry to Bea once at a turn's start, lists it at the status until then, and never to Ann", () => {
    const { a, b } = twoPeople();
    saveOn(a, "DECISIONS.md", `# Decisions\n\n${ENTRY}\n`);
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    // The status lists it and marks nothing.
    expect(statusOf(b)).toContain(LINE);
    expect(statusOf(b)).toContain(LINE);
    expect(turnStart(b)).toContain(LINE);
    expect(turnStart(b)).not.toContain("decision:");
    expect(statusOf(b)).not.toContain("decision:");
    // The person who wrote it is not told it.
    expect(runOn(a, runFetchCli).code).toBe(0);
    expect(statusOf(a)).not.toContain("decision:");
    expect(turnStart(a)).not.toContain("decision:");
  });

  it("tells another checkout of the same machine once too", () => {
    const { a, b } = twoPeople();
    saveOn(a, "DECISIONS.md", `# Decisions\n\n${ENTRY}\n`);
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    expect(turnStart(b)).toContain(LINE);
    const side = join(b.root, "..", "b-side");
    git(b.root, "worktree", "add", "--quiet", "-b", "side", side);
    dirs.push(side);
    on(b, () => follow(side));
    expect(turnStart(b, side)).toContain(LINE);
    expect(turnStart(b, side)).not.toContain("decision:");
  });
});

describe("J-299 a decision is named by its entry whole, a heading never alone (ruling 2)", () => {
  /** The `decision:` lines of an opening. */
  const decisionLines = (opening: string): readonly string[] =>
    opening.split("\n").filter((line) => line.trimStart().startsWith("decision:"));

  it("names a heading's wrapped item as one line, and a later heading with its paragraph as one", () => {
    const { a, b } = twoPeople();
    saveOn(
      a,
      "DECISIONS.md",
      "# Decisions\n\n## Loans\n\n- A loan lasts three weeks, settled\n  by the owner.\n",
    );
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    expect(decisionLines(turnStart(b))).toEqual([
      `decision: Ann (no handle claimed) added to the decisions book on the artifacts' main: "- A loan lasts three weeks, settled by the owner."; it binds this work too.`,
    ]);
    saveOn(
      a,
      "DECISIONS.md",
      "# Decisions\n\n## Loans\n\n- A loan lasts three weeks, settled\n  by the owner.\n\n## Fines\n\nNo fines.\n",
    );
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    expect(decisionLines(turnStart(b))).toEqual([
      `decision: Ann (no handle claimed) added to the decisions book on the artifacts' main: "## Fines No fines."; it binds this work too.`,
    ]);
  });
});

describe("J-282 a decision kept by a change that commits no code reaches the other person", () => {
  const ID = "2026-11-28-sessions-store";
  /** A quick change's record that keeps a decision, open or done with every line its mode owes. */
  const kept = (state: "open" | "done"): string =>
    [
      "---",
      "mode: quick",
      `state: ${state}`,
      'why: "where sessions are kept"',
      "choice: owner",
      ...(state === "done"
        ? [
            "floors: none",
            "ground: branch",
            'agent: "claude-code/opus"',
            "skills: [frame, close]",
            'outcome: "Sessions are kept in Postgres, a decision in the book."',
          ]
        : []),
      "---",
      "",
      "## frame",
      "",
      "decide where sessions are kept",
      "",
      ...(state === "done"
        ? [
            ...[
              ["plan", "one entry in the decisions book"],
              ["anticipate", "none at quick"],
              ["build", "the entry written"],
              ["review", "none at quick"],
              ["verify", "the entry reads in the book"],
            ].flatMap(([step, line]) => [`## ${step ?? ""}`, "", line ?? "", ""]),
            "## close",
            "",
            "the decision written in the book, nothing to land",
            "",
          ]
        : []),
    ].join("\n");

  it("lands the change's twin into main at its done save, so the send carries the entry and Bea's fetch names it", () => {
    const { a, b } = twoPeople();
    git(a.root, "switch", "--quiet", "-c", "decide");
    on(a, () => {
      follow(a.root);
      writeRecords(a.root, `ledger/${ID}.md`, kept("open"));
      expect(save(a.root).code).toBe(0);
      writeRecords(a.root, "DECISIONS.md", `# Decisions\n\n${ENTRY}\n`);
      writeRecords(a.root, `ledger/${ID}.md`, kept("done"));
      const done = save(a.root);
      expect(done.code, done.err).toBe(0);
      expect(done.out).toContain(`landed: change ${ID} made no code commit`);
    });
    expect(storeGit(a, "show", "main:DECISIONS.md")).toContain(ENTRY);
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    expect(statusOf(b)).toContain(LINE);
  }, 120_000);
});

describe("J-255 S1 a protected main leaves the saves on a proposed branch (ruling 22)", () => {
  it("pushes the same tip to proposed/<handle>-<clone> and says in one line where the saves stand", () => {
    const { at, a } = twoPeople();
    // The forge's protection: the remote refuses every push of main.
    const hook = join(at.artifacts, "hooks", "pre-receive");
    writeFileSync(
      hook,
      '#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = refs/heads/main ]; then echo "main is a protected branch" >&2; exit 1; fi\ndone\nexit 0\n',
    );
    chmodSync(hook, 0o755);
    const before = branchesOf(at.artifacts).get("main");
    saveOn(a, "DECISIONS.md", `# Decisions\n\n${ENTRY}\n`);
    background(a);
    const clone = on(a, () => recordsHere(a.root)?.name ?? "");
    const proposed = `proposed/ann-${clone}`;
    expect(branchesOf(at.artifacts).get("main")).toBe(before);
    expect(branchesOf(at.artifacts).get(proposed)).toBe(storeGit(a, "rev-parse", "main").trim());
    expect(statusOf(a)).toMatch(
      new RegExp(
        `^main: the artifacts remote protects main and refused this clone's push of it \\(.+\\), so its saves stand on ${proposed} on the artifacts remote; a pull request from ${proposed} into main lands them, and greenline opens none\\.$`,
        "m",
      ),
    );
  });
});

describe("J-303 a cut decision line says where the whole entry is read (ruling 2)", () => {
  const LONG = [
    "- **A loan lasts three weeks (21 days).**",
    "  Settled by the owner on 2026-12-01;",
    "  a renewal adds one week, granted once,",
    "  and a late book pays no fine.",
  ];
  const WHOLE = LONG.map((line) => line.trim()).join(" ");

  /** `greenline status --json`'s decisions, untold and told, as the CLI prints them. */
  function decisionsOf(machine: Machine) {
    const writer = new RecordingWriter();
    on(machine, () =>
      runCli(["status", "--json"], writer.writer, "0.0.0", {
        cwd: machine.root,
        version: "0.0.0",
        installation: fixtureInstallation(),
      }),
    );
    const entries = z.array(z.object({ entry: z.string() }).passthrough());
    const others = z
      .object({ others: z.object({ decisions: entries, toldDecisions: entries }).passthrough() })
      .passthrough()
      .parse(JSON.parse(writer.out)).others;
    return {
      untold: others.decisions.map((each) => each.entry),
      told: others.toldDecisions.map((each) => each.entry),
    };
  }

  it("names status --json on the cut line, and the JSON carries the entry whole before the opening tells it and after", () => {
    const { a, b } = twoPeople();
    saveOn(a, "DECISIONS.md", `# Decisions\n\n${LONG.join("\n")}\n`);
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    expect(decisionsOf(b)).toEqual({ untold: [WHOLE], told: [] });
    expect(statusOf(b)).toContain(`it binds this work too; ${WHOLE_ENTRY}.`);
    const opened = turnStart(b)
      .split("\n")
      .filter((line) => line.trimStart().startsWith("decision:"));
    expect(opened).toEqual([
      `decision: Ann (no handle claimed) added to the decisions book on the artifacts' main: "${WHOLE.slice(0, 79)}…"; it binds this work too; ${WHOLE_ENTRY}.`,
    ]);
    // Right after the opening told it, the JSON carries it whole among the told.
    expect(decisionsOf(b)).toEqual({ untold: [], told: [WHOLE] });
    expect(statusOf(b)).not.toContain("decision:");
  });

  it("adds nothing to a line the bound does not cut", () => {
    const { a, b } = twoPeople();
    saveOn(a, "DECISIONS.md", `# Decisions\n\n${ENTRY}\n`);
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    const opened = turnStart(b);
    expect(opened).toContain(LINE);
    expect(opened).not.toContain("status --json");
    expect(decisionsOf(b)).toEqual({ untold: [], told: [ENTRY] });
  });
});
