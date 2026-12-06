import { bindCommitTo } from "../../helpers/bindings.ts";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { commitTreeId } from "../../../src/shell/code-tree.ts";
import type { SkillLoadFact } from "../../../src/core/skill-loads.ts";
import { frameMapOf, frameMapText } from "../../../src/core/frame-map.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { execGit, at } from "../../helpers/records.ts";

/**
 * A workspace for the changes view: a quick, a regular and a careful
 * record, each with all seven step sections, a stopped change, a change
 * with reports, a brief and check facts against its commits, and a record
 * that does not parse, committed in a real git repository.
 */

export const VERSION = "0.1.0";
export const QUICK = "2026-10-02-typo";
export const REGULAR = "2026-10-05-retry";
export const CAREFUL = "2026-10-08-sessions";
export const BROKEN = "2026-10-09-broken";
/** A ticket's record: the plan's steps are the planning record's, so it holds none of them. */
export const TICKET = "2026-10-06-deadline";
/** An open record whose form parses but whose floor the modes do not hold. */
export const MISFIT = "2026-10-07-misfit";

const records = {
  [QUICK]: [
    "---",
    "mode: quick",
    "choice: standing",
    'why: "a typo in the README"',
    "state: done",
    "next: none",
    "reviewed: none",
    "agents: 1",
    "rounds: 0",
    'landing: "push it to main"',
    "---",
    "",
    "## frame",
    "",
    "The README misspells the command.",
    "",
    "## plan",
    "",
    "Fix the one word.",
    "",
    "## anticipate",
    "",
    "none at quick",
    "",
    "## build",
    "",
    "Fixed the word.",
    "",
    "## review",
    "",
    "none at quick",
    "",
    "## verify",
    "",
    "The README reads right.",
    "",
    "## close",
    "",
    "Done.",
    "",
  ].join("\n"),
  [REGULAR]: [
    "---",
    "mode: regular",
    "choice: accepted",
    'why: "retry the upload with a deadline"',
    "state: stopped",
    'next: "review: rerun the reviewer on the fixed commits"',
    "plan: 2026-10-03-uploads",
    "---",
    "",
    "## frame",
    "",
    "Uploads hang **forever** when the server stalls.",
    "",
    "## plan",
    "",
    "- add a deadline",
    "- retry twice",
    "",
    "## anticipate",
    "",
    "none at regular",
    "",
    "## build",
    "",
    "Added the deadline in `src/upload.ts`.",
    "",
    "## review",
    "",
    `The [review](${REGULAR}/review-1.md) found one defect.`,
    "",
    "## verify",
    "",
    "## close",
    "",
  ].join("\n"),
  [CAREFUL]: [
    "---",
    "mode: careful",
    "choice: owner",
    "proposed: regular",
    'why: "move the session store to the new schema"',
    "state: open",
    'next: "verify: start the verifier on the final commit"',
    "floors: [data-migration]",
    "raises:",
    '  - { from: regular, reason: "the change migrates stored sessions" }',
    "reviewed: independent",
    'ground: "worktree: .worktrees/2026-10-08-sessions"',
    "agent: claude-code/opus",
    'confirmed: "Yes, move them to schema 2."',
    "---",
    "",
    "## frame",
    "",
    "Sessions move to schema 2. Links: [a](javascript:alert(1)), [b](data:text/html,x),",
    "[c](//elsewhere.example/x), [d](https://example.com/doc), [e](../../src/sessions.ts).",
    "",
    "## plan",
    "",
    "| Step | Owner |",
    "| --- | --- |",
    "| migrate | builder |",
    "",
    "## anticipate",
    "",
    `See [anticipate](${CAREFUL}/anticipate-1.md).`,
    "",
    "## build",
    "",
    "Wrote the migration.",
    "",
    "## review",
    "",
    `[review 1](${CAREFUL}/review-1.md) and [review 2](${CAREFUL}/review-2.md).`,
    "",
    "## verify",
    "",
    "## close",
    "",
  ].join("\n"),
  [BROKEN]: "no front matter here\n",
  [TICKET]: [
    "---",
    "mode: quick",
    "choice: accepted",
    'why: "reset the deadline on each retry"',
    "state: open",
    'next: "build: reset the deadline in the retry loop"',
    "plan: 2026-10-03-uploads",
    "ticket: T2",
    "---",
    "",
    "## build",
    "",
    "## review",
    "",
    "none at quick",
    "",
    "## verify",
    "",
    "## close",
    "",
  ].join("\n"),
  [MISFIT]: [
    "---",
    "mode: quick",
    "choice: accepted",
    'why: "a floor the modes do not hold"',
    "state: open",
    "floors: [weather]",
    "---",
    "",
    "## frame",
    "",
    "A misnamed floor.",
    "",
    "## plan",
    "",
    "## anticipate",
    "",
    "none at quick",
    "",
    "## build",
    "",
    "## review",
    "",
    "none at quick",
    "",
    "## verify",
    "",
    "## close",
    "",
  ].join("\n"),
} satisfies Readonly<Record<string, string>>;

/** The workspace built, with the commit the careful change's passing check ran on. */
export interface ChangesWorkspace {
  readonly root: string;
  readonly env: {
    readonly cwd: string;
    readonly version: string;
    readonly installation: ReturnType<typeof fixtureInstallation>;
  };
  readonly finalCommit: string;
}

function facts(startedAt: string, tree: string, commit: string, code: number): string {
  return JSON.stringify({
    schemaVersion: 1,
    state: "finished",
    arguments: ["pnpm", "test"],
    step: "build",
    startedAt,
    commit,
    tree,
    installation: "c".repeat(64),
    outcome: { kind: "exited", code },
    durationMs: 1500,
  });
}

/** One load as the hooks write it. */
function load(
  skill: string,
  file: string,
  whole: boolean,
  at: string,
  step: string | null,
  agent: string | null,
): SkillLoadFact {
  return {
    skill,
    file,
    whole,
    via: whole ? "cat" : "sed",
    at,
    step,
    agent,
    session: "s1",
    turn: 1,
  };
}

/** The careful change's loads, in the order the file holds them. */
/** The careful change's frame in the list form, the map its folder's file holds (J-117 S4). */
export const CAREFUL_FRAME: string = [
  "### Round 1",
  "",
  "- Q1 [scope] Do the old sessions move too?",
  "  - proposed: yes, every stored session",
  "  - answer: yes",
  "  - decided: owner",
  "- closed [security]: the schema holds no secret",
  "",
  "### Round 2",
  "",
  "- Q2 [data] Which field marks a moved session?",
  "  - proposed: a schema number",
  "  - answer: a schema number",
  "  - decided: agent",
  `  - research: [the store's notes](${CAREFUL}/frame-research-1.md)`,
  "",
  "Sessions move to schema 2.",
].join("\n");

export const CAREFUL_LOADS: readonly SkillLoadFact[] = [
  load("grilling", "SKILL.md", false, "2026-10-08T08:00:00.000Z", null, null),
  load("delivery-review", "SKILL.md", true, "2026-10-08T09:30:00.000Z", "review", "r1"),
  load("delivery-review", "SKILL.md", true, "2026-10-08T09:00:00.000Z", "build", null),
];

const REGULAR_LOADS: readonly SkillLoadFact[] = [
  load("delivery-review", "SKILL.md", false, "2026-10-05T10:00:00.000Z", "review", "r2"),
];

function loadsText(loads: readonly object[]): string {
  return `${loads.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
}

/**
 * Build the workspace in a new temporary directory, which the caller removes.
 * @returns the workspace
 */
export function changesWorkspace(): ChangesWorkspace {
  const root = mkdtempSync(join(tmpdir(), "greenline-changes-view-"));
  const git = (...args: string[]): string =>
    execGit(
      "git",
      [
        "-C",
        root,
        "-c",
        "user.name=QA",
        "-c",
        "user.email=qa@invalid.local",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(at(root, path)), { recursive: true });
    writeFileSync(at(root, path), text);
  };
  mkdirSync(join(root, ".git"));
  const writer = new RecordingWriter();
  const env = { cwd: root, version: VERSION, installation: fixtureInstallation() };
  if (runCli(["init", "--yes"], writer.writer, VERSION, env) !== 0) throw new Error(writer.err);
  rmSync(join(root, ".git"), { recursive: true });
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "-m", "the installation");
  const base = git("rev-parse", "HEAD");
  for (const id of [QUICK, REGULAR, BROKEN, TICKET, MISFIT] as const)
    write(`ledger/${id}.md`, records[id]);
  write(
    `ledger/${REGULAR}/review-1.md`,
    "# Review 1\n\nOne defect: the deadline is never reset.\n",
  );
  git("add", "--all");
  git("commit", "--quiet", "-m", "earlier changes");
  write("src/sessions.ts", "export const schema = 2;\n");
  write(`ledger/${CAREFUL}.md`, records[CAREFUL]);
  write(`ledger/${CAREFUL}/anticipate-1.md`, "# Anticipate\n\nThe claim: no session is lost.\n");
  write(`ledger/${CAREFUL}/review-1.md`, "# Review 1\n\nClean. See [the other](review-2.md).\n");
  write(`ledger/${CAREFUL}/review-2.md`, "# Review 2\n\n<script>alert(1)</script>\n");
  // A brief stands in the change's working folder, a local file of the store (J-250, ruling 21).
  write(`work/${CAREFUL}/brief-review-1.md`, "A brief written by hand.\n");
  // The skill loads the hooks noted (J-116 S2): one before the record, one at the skill's own step by a fresh agent, one off it.
  write(`ledger/${CAREFUL}/skills/2026-10-08.jsonl`, loadsText(CAREFUL_LOADS));
  write(`ledger/${REGULAR}/skills/2026-10-05.jsonl`, loadsText(REGULAR_LOADS));
  // The careful change's frame map, as the event hook derives it (J-117 S1); the others have none.
  write(
    `ledger/${CAREFUL}/frame-map.json`,
    frameMapText(CAREFUL, frameMapOf(CAREFUL_FRAME), "greenline event"),
  );
  git("add", "--all");
  git("commit", "--quiet", "-m", `the migration\n\nGreenline-Change: ${CAREFUL}`);
  // The typed change line ties nothing; the commit is bound to the change, as the binder binds it (J-252, ruling 14).
  const finalCommit = bindCommitTo(root, CAREFUL);
  const tree = commitTreeId(root, finalCommit);
  if (tree.kind !== "tree") throw new Error(tree.reason);
  // A failed run on code no commit holds, then a passed run on the final commit's code.
  write(
    `ledger/${CAREFUL}/checks/20261008T100000000Z-a1.json`,
    facts("2026-10-08T10:00:00.000Z", "d".repeat(40), base, 1),
  );
  write(
    `ledger/${CAREFUL}/checks/20261008T110000000Z-b2.json`,
    facts("2026-10-08T11:00:00.000Z", tree.id, finalCommit, 0),
  );
  write(`ledger/${CAREFUL}/checks/20261008T120000000Z-c3.json`, "{ half");
  return { root, env, finalCommit };
}
