/**
 * The workspace the lifecycle sequences drive (J-140 S2; test/shell/sequences/):
 * a real git repository with greenline's git hooks installed and registered,
 * a `greenline` on the PATH that runs the product's own `hook` and `event`
 * commands from source, a remote of the kind a sequence names, and the
 * harness payloads Claude Code and Codex pipe to `greenline event`. Each
 * sequence file walks one documented lifecycle in the order its page gives.
 * The suite runs only under GREENLINE_SEQUENCES=1, which the
 * lifecycle-sequences gate row sets (scripts/lib/lifecycle-sequences.mjs).
 */
import { join } from "node:path";
import { recordsAt, at } from "./records.ts";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { expect } from "vitest";
import { ok } from "../../src/commons/result.ts";
import {
  factsFileName,
  finishedFacts,
  parseFacts,
  serializeFacts,
  startedFacts,
} from "../../src/core/facts.ts";
import { HOOKS_ON } from "../../src/core/manifest.ts";
import { runCheckCli } from "../../src/shell/cli/check.ts";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { registerGitHooks } from "../../src/shell/hooks.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "./writer.ts";
import { writeShim } from "./cli.ts";
import { withPersonalChoices } from "./settings.ts";
import { follow, recordsOf, save, savedRecord } from "./records.ts";

/** Whether this run holds the sequence suite: only under GREENLINE_SEQUENCES=1. */
export const SEQUENCES_OFF: boolean = process.env["GREENLINE_SEQUENCES"] !== "1";

/** A sequence's time: real git runs a hook through node for each act. */
export const SEQUENCE_TIMEOUT: number = 180_000;

export const ID: string = "2026-10-27-shelf";
export const BRANCH: string = `greenline/${ID}`;
export const GROUND: string = "feature/find-by-author";
/** The record's old place in the project, which `placed` takes to the records folder (J-249, ruling 19). */
export const RECORD: string = `ledger/${ID}.md`;
const REVISION = "c".repeat(64);
const cleanup: string[] = [];
const originalPath = process.env["PATH"] ?? "";
let shim = "";

/** Remove every directory this module made; each sequence file calls it after all. */
export function cleanUp(): void {
  process.env["PATH"] = originalPath;
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
  shim = "";
}

/** Put greenline's shim first on the PATH, as an installed workspace has `greenline`. */
export function useShim(): void {
  if (shim === "") {
    shim = mkdtempSync(join(tmpdir(), "greenline-sequence-shim-"));
    cleanup.push(shim);
    writeShim(shim);
  }
  process.env["PATH"] = [shim, originalPath].join(":");
}

export interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

export interface Workspace {
  readonly root: string;
  readonly git: (...args: string[]) => Ran;
  readonly write: (path: string, text: string) => void;
  readonly read: (path: string) => string;
}

/** The remote a sequence runs against: a forge's URL pushed into a bare repository, a path, or none. */
export type Origin = "forge" | "path" | "none";

/**
 * The clone a sequence runs in (J-247 S2): a default clone, whose git hooks refuse only a commit's record
 * claims while the harness hook holds the agent's acts, or a strict one, whose git hooks refuse every act
 * they refused before.
 */
export type Clone = "default" | "strict";

/** A workspace on `main` with the hooks registered, its manifest's checks declared, and its remote. */
export function workspace(origin: Origin, clone: Clone = "default"): Workspace {
  useShim();
  const root = mkdtempSync(join(tmpdir(), "greenline-sequence-"));
  cleanup.push(root);
  const git = (...args: string[]): Ran => {
    const ran = spawnSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GIT_EDITOR: "true" },
    });
    return { code: ran.status ?? -1, out: ran.stdout, err: ran.stderr };
  };
  const write = (path: string, text: string): void => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(at(root, path), text);
  };
  git("init", "--quiet", "-b", "main");
  if (clone === "strict") git("config", "--local", "greenline.strict", "true");
  write("a.txt", "a\n");
  write(
    ".greenline.json",
    `${withPersonalChoices({ format: 1, targets: ["claude-code"], proceed: "none", checks: [], hooks: HOOKS_ON })}\n`,
  );
  // Paired and its records folder built before the first commit, so the pair is committed with the settings, as init commits it (J-249).
  recordsOf(root);
  git("add", ".");
  git("commit", "--quiet", "-m", "start");
  registerGitHooks(root, HOOKS_ON);
  const space = {
    root,
    git,
    write,
    read: (path: string) => readFileSync(at(root, path), "utf8"),
  };
  if (origin !== "none") {
    const bare = mkdtempSync(join(tmpdir(), "greenline-sequence-remote-"));
    cleanup.push(bare);
    spawnSync("git", ["init", "--quiet", "--bare", bare]);
    if (origin === "path") git("remote", "add", "origin", bare);
    else {
      const url = "https://github.com/example/shelf.git";
      git("remote", "add", "origin", url);
      git("config", `url.${bare}.insteadOf`, url);
    }
    git("push", "--quiet", "origin", "main");
  }
  return space;
}

/**
 * The outcome line a done record states (J-168 S1), where its lines give
 * none of their own.
 * @param lines the record's front-matter lines
 * @returns the line, or none
 */
export function outcomeOf(lines: readonly string[]): readonly string[] {
  const has = (key: string): boolean => lines.some((line) => line.startsWith(`${key}:`));
  // An accepted record quotes the owner's yes, and a done one carries every line its mode owes (J-176 S1).
  const yes = lines.includes("choice: accepted") && !has("yes") ? ['yes: "Yes, go ahead."'] : [];
  if (!lines.includes("state: done")) return yes;
  return [
    ...yes,
    // The floors line, owed from the open in every mode (J-226 S1).
    ...(has("floors") ? [] : ["floors: none"]),
    ...(has("ground") ? [] : ["ground: branch"]),
    ...(has("agent") ? [] : ['agent: "claude-code/opus"']),
    ...(has("skills") ? [] : ["skills: [frame, build, verify, close]"]),
    ...(has("outcome") ? [] : ['outcome: "The shelf finds books by author."']),
  ];
}

/** The quick record's sections between its frame and its close, each step's line, which a done record keeps whole (J-271, ruling 2). */
const QUICK_STEPS = [
  ["plan", "the shelf's index by author"],
  ["anticipate", "none at quick"],
  ["build", "the index and the search"],
  ["review", "none at quick"],
  ["verify", "the search finds the author's books"],
] as const;

/**
 * A change record in the ledger guide's front matter, with a frame and, when
 * given, a close section; a done record carries every section its mode keeps,
 * since the save refuses done on a section status would find missing
 * (J-271, ruling 2).
 */
export function recordText(lines: readonly string[], close?: string): string {
  const done = lines.includes("state: done");
  return [
    "---",
    "mode: quick",
    'why: "the shelf finds books by author"',
    ...lines,
    ...outcomeOf(lines),
    "---",
    "",
    "## frame",
    "",
    "find a book by its author",
    "",
    ...(done ? QUICK_STEPS.flatMap(([step, line]) => [`## ${step}`, "", line, ""]) : []),
    ...(close === undefined && !done ? [] : ["## close", "", close ?? "the checks green", ""]),
  ].join("\n");
}

/**
 * Write the record in the records folder and save it with `greenline save`
 * (J-249, rulings 4 and 17): the writer checks its claims and commits it,
 * and its folder, on the checkout's twin; no record rides in a code commit.
 * @param space the workspace
 * @param text the record's text
 * @returns the save's exit and its streams
 */
export function saveRecord(space: Workspace, text: string): Ran {
  space.write(RECORD, text);
  return save(space.root);
}

/**
 * The change's record as the twin of the code's branch last saved it.
 * @param space the workspace
 * @returns its text, or undefined where the twin holds none
 */
export const savedText = (space: Workspace): string | undefined => savedRecord(space.root, ID);

/**
 * Check out a branch and follow it with the records folder, as the code's
 * `post-checkout` starts the follower (J-249, ruling 13).
 * @param space the workspace
 * @param args the checkout's arguments
 * @returns git's exit and its streams
 */
export function checkout(space: Workspace, ...args: string[]): Ran {
  const ran = space.git("checkout", "--quiet", ...args);
  follow(space.root);
  return ran;
}

/** Write a code file and commit it. */
export function commitCode(space: Workspace, path: string, message: string): Ran {
  space.write(path, `${path}\n`);
  space.git("add", "--", path);
  return space.git("commit", "--quiet", "-m", message);
}

/** The change trailer of the latest commit, as git reads its trailers. */
export const trailerOf = (space: Workspace): string =>
  space.git("log", "-1", "--format=%(trailers:key=Greenline-Change,valueonly)").out.trim();

/** A check's facts under the change's folder, exited with the code given at the hour given. */
export function writeCheck(space: Workspace, code: number, at: string): void {
  const startedAt = `2026-10-27T${at}:00:00.000Z`;
  const started = startedFacts({
    arguments: ["node", "-e", "the unit check"],
    startedAt,
    commit: null,
    tree: null,
    installation: REVISION,
  });
  space.write(
    `ledger/${ID}/checks/${factsFileName(startedAt, "seq001")}`,
    serializeFacts(finishedFacts(started, { kind: "exited", code }, 5)),
  );
}

/** `greenline check` on the merge commit for the change at the close step; returns the commit its facts name. */
export async function checkOnMerge(space: Workspace, code: number): Promise<string | null> {
  const writer = new RecordingWriter();
  await runCheckCli(
    ["--change", ID, "--step", "close", "--", "node", "-e", `process.exit(${String(code)})`],
    writer.writer,
    {
      cwd: space.root,
      installation: () => ok(fixtureInstallation()),
      environment: process.env,
      stdio: "ignore",
    },
  );
  const folder = recordsAt(space.root, "ledger", ID, "checks");
  const newest = readdirSync(folder).sort().at(-1) ?? "";
  const facts = parseFacts(readFileSync(join(folder, newest), "utf8"), "facts");
  return facts._tag === "ok" ? facts.value.commit : null;
}

/** A harness's name for `greenline event --harness`. */
export type Harness = "claude-code" | "codex";

/** A tool's event as a harness pipes it to `greenline event`: Codex's carries a turn and its model, Claude Code's a shell call's duration after it. */
export interface ToolEvent {
  readonly hook_event_name: "PreToolUse" | "PostToolUse";
  readonly session_id: string;
  readonly tool_name: string;
  readonly tool_use_id: string;
  readonly cwd: string;
  readonly tool_input: Readonly<Record<string, string>>;
  readonly turn_id?: string;
  readonly model?: string;
  duration_ms?: number;
}

/**
 * A message of the owner's at a turn's start, in the session the harness's
 * tool events carry, which the hooks journal (J-176 S1).
 */
export function ownerSays(space: Workspace, harness: Harness, words: string): Ran {
  const writer = new RecordingWriter();
  const code = runEventCli(["--harness", harness], writer.writer, {
    cwd: space.root,
    stdin: () =>
      JSON.stringify({
        hook_event_name: "UserPromptSubmit",
        session_id: harness === "codex" ? "c1" : "s1",
        cwd: space.root,
        prompt: words,
      }),
    modes: () => ["quick", "regular", "careful"],
  });
  return { code, out: writer.out, err: writer.err };
}

/** One event through `greenline event`, as the harness's adapter pipes it. */
export function fire(space: Workspace, harness: Harness, payload: ToolEvent): Ran {
  const writer = new RecordingWriter();
  const code = runEventCli(["--harness", harness], writer.writer, {
    cwd: space.root,
    stdin: () => JSON.stringify(payload),
    modes: () => ["quick", "regular", "careful"],
  });
  return { code, out: writer.out, err: writer.err };
}

/** A shell command's tool event, in the harness's own shape: Codex's carries a turn and no duration. */
export function shellEvent(
  space: Workspace,
  harness: Harness,
  name: "PreToolUse" | "PostToolUse",
  call: string,
  command: string,
): ToolEvent {
  if (harness === "codex")
    return {
      hook_event_name: name,
      session_id: "c1",
      turn_id: "t1",
      cwd: space.root,
      model: "gpt-6.1-sol",
      tool_name: "Bash",
      tool_input: { command },
      tool_use_id: call,
    };
  const event: ToolEvent = {
    hook_event_name: name,
    session_id: "s1",
    tool_name: "Bash",
    tool_use_id: call,
    cwd: space.root,
    tool_input: { command },
  };
  if (name === "PostToolUse") event.duration_ms = 1000;
  return event;
}

/** The write tool's event for one path, in the harness's shape: Claude Code's Write, Codex's apply_patch. */
export function writeEvent(
  space: Workspace,
  harness: Harness,
  name: "PreToolUse" | "PostToolUse",
  call: string,
  path: string,
): ToolEvent {
  return harness === "codex"
    ? {
        hook_event_name: name,
        session_id: "c1",
        turn_id: "t1",
        cwd: space.root,
        model: "gpt-6.1-sol",
        tool_name: "apply_patch",
        tool_input: {
          command: `*** Begin Patch\n*** Add File: ${at(space.root, path)}\n+x\n*** End Patch\n`,
        },
        tool_use_id: call,
      }
    : {
        hook_event_name: name,
        session_id: "s1",
        tool_name: "Write",
        tool_use_id: call,
        cwd: space.root,
        tool_input: { file_path: at(space.root, path), content: "x" },
      };
}

/**
 * An agent's shell command before the tool runs, on each harness's payload (J-247 S2): what the harness
 * hook answers on Claude Code's event and on Codex's, the command itself never run.
 * @param space the workspace
 * @param call the tool call's id, made apart for each harness
 * @param command the command's text
 * @returns each harness's answer
 */
export function agentRuns(
  space: Workspace,
  call: string,
  command: string,
): readonly (readonly [Harness, Ran])[] {
  return (["claude-code", "codex"] as const).map(
    (harness) =>
      [
        harness,
        fire(
          space,
          harness,
          shellEvent(space, harness, "PreToolUse", `${call}-${harness}`, command),
        ),
      ] as const,
  );
}

/**
 * A commit of what the index stages, held while no change is open (J-247 S2): in a strict clone git's
 * pre-commit refuses the owner's commit, and in a default clone the harness hook holds the agent's on
 * each harness's payload, the command never run; the refusal holds the fact given either way.
 * @param space the workspace
 * @param clone the clone's kind
 * @param call the tool call's id, for the default clone's events
 * @param message the commit's message
 * @param fact what the refusal says
 */
export function heldCommit(
  space: Workspace,
  clone: Clone,
  call: string,
  message: string,
  fact: string,
): void {
  if (clone === "strict") {
    const refused = space.git("commit", "--quiet", "-m", message);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(fact);
    return;
  }
  for (const [harness, ran] of agentRuns(space, call, `git commit -m "${message}"`)) {
    expect(ran.code, harness).toBe(2);
    expect(ran.err, harness).toContain(fact);
    expect(ran.err, harness).toContain("greenline's harness hook");
  }
}
