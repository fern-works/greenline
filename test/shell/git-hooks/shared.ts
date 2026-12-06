/**
 * The git hooks on a fixture repository (J-93 S3; the research page
 * docs/research/2026-10-19-harness-hooks.md, "The design of the git hooks"):
 * real git running greenline's real scripts, which reach `greenline hook`
 * through a `greenline` on the PATH that runs the product's own code. Every
 * refusal is driven by a commit, an amend, a reset, a rebase or a push, and
 * every registration path is taken: git 2.54's config-based hooks, an older
 * git's core.hooksPath, and an older git with the owner's hooks, where
 * nothing is installed. An older git is a wrapper that answers `--version`
 * with an older number and hands every other command to the real git.
 *
 * The tests are a directory of files that vitest runs side by side (J-239 S1);
 * this module holds what they share, the shims, the fixtures and the helpers,
 * and each file calls `useShims()` before its blocks.
 */
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, loadavg, tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import { TIMEOUT } from "../../../vitest.config.ts";
import { ok } from "../../../src/commons/result.ts";
import {
  factsFileName,
  finishedFacts,
  parseFacts,
  serializeFacts,
  startedFacts,
} from "../../../src/core/facts.ts";
import { runCheckCli } from "../../../src/shell/cli/check.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { writeShim } from "../../helpers/cli.ts";
import { HOOKS_ON, type HookSettings } from "../../../src/core/manifest.ts";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { registerGitHooks } from "../../../src/shell/hooks.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { withPersonalChoices } from "../../helpers/settings.ts";
import { save, follow, recordsOf, recordsAt, at } from "../../helpers/records.ts";

export const ID = "2026-10-19-retry";
export const BRANCH: string = `greenline/${ID}`;
const REVISION = "c".repeat(64);
export const cleanup: string[] = [];
export const originalPath: string = process.env["PATH"] ?? "";
let shimDirectory = "";
let oldGitDirectory = "";
export const realGit: string =
  spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim() || "git";

/** The PATH the hooks run under: greenline's shim first, an older git ahead when asked. */
export function usePath(
  options: { readonly greenline?: boolean; readonly oldGit?: boolean } = {},
): void {
  const parts = [
    ...(options.oldGit === true ? [oldGitDirectory] : []),
    ...(options.greenline === false ? [] : [shimDirectory]),
    originalPath,
  ];
  process.env["PATH"] = parts.join(":");
}

export interface Ran {
  readonly code: number;
  readonly err: string;
  readonly out: string;
}

export interface Fixture {
  readonly root: string;
  readonly git: (...args: string[]) => Ran;
  readonly write: (path: string, text: string) => void;
  readonly read: (path: string) => string;
}

export function record(lines: readonly string[], mode = "quick"): string {
  const has = (key: string): boolean => lines.some((line) => line.startsWith(`${key}:`));
  const done = lines.includes("state: done");
  // An accepted record quotes the owner's yes, and a done one carries every line the agent writes (J-176 S1).
  const yes = lines.includes("choice: accepted") && !has("yes") ? ['yes: "Yes, go ahead."'] : [];
  // A stopped record quotes the owner's stop (J-200 S1).
  const stop =
    lines.includes("state: stopped") && !has("stopped") ? ['stopped: "Stop there for today."'] : [];
  // A stopped record names the action that resumes it, or status cannot read it (J-208 S1).
  const resume =
    lines.includes("state: stopped") && !has("next") ? ['next: "build: carry on"'] : [];
  const closing = done
    ? [
        // The floors line, owed from the open in every mode (J-226 S1).
        ...(has("floors") ? [] : ["floors: none"]),
        ...(has("ground") ? [] : ["ground: branch"]),
        ...(has("agent") ? [] : ['agent: "claude-code/opus"']),
        ...(has("skills") ? [] : ["skills: [frame, build, verify, close]"]),
        ...(mode === "quick" || has("agents") ? [] : ["agents: 2", "rounds: 1"]),
        ...(mode === "quick" || has("starts") ? [] : ['starts: ["review 1"]']),
        // A done record states what landed (J-168 S1).
        ...(has("outcome") ? [] : ['outcome: "The retry waits for the deadline."']),
      ]
    : [];
  return [
    "---",
    `mode: ${mode}`,
    'why: "the retry"',
    ...lines,
    ...yes,
    ...stop,
    ...resume,
    ...closing,
    "---",
    "",
    ...(done
      ? wholeBody(
          mode,
          lines.some((line) => /^interface: "?yes/.test(line)),
        )
      : ["## frame", "", "x", ""]),
  ].join("\n");
}

let modesRead: ReturnType<typeof fixtureInstallation>["modes"] | undefined;

/**
 * A done record's sections whole for its mode (J-271, ruling 2): the save
 * that sets it done refuses each error status raises, a section its mode
 * keeps missing (GL0402) among them, so every step the mode runs has a line
 * and every step it skips the one line saying so, design only on a change
 * whose record says it touches an interface.
 */
export function wholeBody(mode: string, touches = false): readonly string[] {
  modesRead ??= fixtureInstallation().modes;
  const steps = modesRead.modes.find((entry) => entry.name === mode)?.steps ?? {};
  return (
    Object.entries(steps)
      // The design step runs only on a change whose record says interface: yes.
      .filter(([step]) => touches || step !== "design")
      .flatMap(([step, depth]) => [
        `## ${step}`,
        "",
        // An interface change's design names the components it builds, from the closed list (J-199 S1).
        depth.depth === "none" ? `none at ${mode}` : step === "design" ? "components: table" : "x",
        "",
      ])
  );
}

export const OPEN: string = record(["choice: accepted", "state: open"]);

/**
 * A record with its close section's text: a done record's whole body takes
 * it in place of its close line, any other gains the section after its frame.
 * @param text the record, as {@link record} writes it
 * @param close the close section's text
 * @returns the record with that close section
 */
export function withClose(text: string, close: string): string {
  return withSection(text, "close", close);
}

/**
 * A record with one step's section text: a done record's whole body takes
 * it in place of that step's line, any other gains the section at its end.
 * @param text the record, as {@link record} writes it
 * @param step the step
 * @param body the section's text
 * @returns the record with that section
 */
export function withSection(text: string, step: string, body: string): string {
  const line = new RegExp(`\n## ${step}\n\n[^\n]*\n`);
  return line.test(text)
    ? text.replace(line, `\n## ${step}\n\n${body}\n`)
    : `${text}\n## ${step}\n\n${body}\n`;
}

export function manifest(
  hooks: HookSettings = HOOKS_ON,
  checks: readonly object[] = [],
  proceed = "none",
): string {
  return `${withPersonalChoices({ format: 1, targets: ["claude-code"], proceed, checks, hooks })}\n`;
}

/** What a test pipes as a harness's payload: its event's name and the fields the event reads. */
export interface ToolPayload {
  readonly hook_event_name: string;
  readonly session_id?: string;
  readonly prompt?: string;
  readonly tool_name?: string;
  readonly tool_input?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly transcript_path?: string;
  /** Codex's turn and model, which its tool events carry. */
  readonly turn_id?: string;
  readonly model?: string;
}

/** One event through greenline event, as the harness's adapter pipes it. */
export function fire(space: Fixture, payload: ToolPayload, harness = "claude-code"): Ran {
  const writer = new RecordingWriter();
  const code = runEventCli(["--harness", harness], writer.writer, {
    cwd: space.root,
    stdin: () => JSON.stringify(payload),
    modes: () => ["quick", "regular", "careful"],
  });
  return { code, out: writer.out, err: writer.err };
}

/** A write-class tool's before-tool event for one path, as Claude Code pipes it. */
export function writeTo(path: string): ToolPayload {
  return {
    hook_event_name: "PreToolUse",
    tool_name: "Write",
    tool_input: { file_path: path, content: "x" },
  };
}

/** The line every hook gives while no change is open on the branch. */
export function noChange(branch: string): string {
  return `no change is open on ${branch}, so nothing is committed there yet; open the change's record under ledger/ first, once the owner has said yes; no-open-change`;
}

/**
 * Save the fixture's records folder with `greenline save` (J-249, rulings
 * 4 and 17): the record is committed on the checkout's twin, never with the
 * code.
 * @param space the fixture
 * @returns the save's exit and its streams
 */
export function saveRecords(space: Fixture): Ran {
  return save(space.root);
}

/**
 * Write the change's record in the records folder and save it.
 * @param space the fixture
 * @param text the record's text
 * @returns the save's exit and its streams
 */
export function saveRecord(space: Fixture, text: string): Ran {
  space.write(`ledger/${ID}.md`, text);
  return save(space.root);
}

/**
 * Check out a branch and follow it with the records folder, as the code's
 * `post-checkout` starts the follower (J-249, ruling 13).
 * @param space the fixture
 * @param args the checkout's arguments
 * @returns git's exit and its streams
 */
export function checkout(space: Fixture, ...args: string[]): Ran {
  const ran = space.git("checkout", "--quiet", ...args);
  follow(space.root);
  return ran;
}

/**
 * A fixture repository with greenline's git hooks written and registered. It is strict unless asked
 * otherwise (J-247 S2), so these files hold every git refusal of 0.2.1 in a strict clone; a test of a
 * default clone, whose hooks refuse only a commit's record claims, asks `strict: false`.
 */
export function fixture(
  options: {
    readonly register?: boolean;
    readonly manifest?: string;
    readonly strict?: boolean;
  } = {},
): Fixture {
  const root = mkdtempSync(join(tmpdir(), "greenline-hooks-"));
  cleanup.push(root);
  const git = (...args: string[]): Ran => {
    const ran = spawnSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GIT_EDITOR: "true" },
    });
    return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
  };
  const write = (path: string, text: string): void => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(at(root, path), text);
    // Settings written again take back the pair the records folder was built under, as sync keeps it.
    if (path === ".greenline.json" && existsSync(join(root, ".git"))) recordsOf(root);
  };
  git("init", "--quiet", "-b", "main");
  if (options.strict !== false) git("config", "--local", "greenline.strict", "true");
  write("a.txt", "a\n");
  write(".greenline.json", options.manifest ?? manifest());
  // Paired and its records folder built before the first commit, so the pair is committed with the settings (J-249).
  recordsOf(root);
  git("add", ".");
  git("commit", "--quiet", "-m", "start");
  if (options.register !== false) registerGitHooks(root, HOOKS_ON);
  return { root, git, write, read: (path) => readFileSync(at(root, path), "utf8") };
}

/** A fixture on the change's branch with its record saved, the owner's yes on it. */
export function opened(
  lines: readonly string[] = ["choice: accepted", "state: open"],
  strict = true,
): Fixture {
  const space = fixture({ strict });
  checkout(space, "-b", BRANCH);
  const saved = saveRecord(space, record(lines));
  expect(saved.code, saved.err).toBe(0);
  return space;
}

export function commitFile(space: Fixture, path: string, message: string, ...flags: string[]): Ran {
  space.write(path, `${path}\n`);
  space.git("add", path);
  return space.git("commit", "--quiet", "-m", message, ...flags);
}

/** The change trailer of the latest commit, as git reads its trailers. */
export function trailerOf(space: Fixture): string {
  return space.git("log", "-1", "--format=%(trailers:key=Greenline-Change,valueonly)").out.trim();
}

/** A bare repository added as the fixture's origin, so the repository has a remote. */
export function remote(space: Fixture): void {
  const bare = mkdtempSync(join(tmpdir(), "greenline-remote-"));
  cleanup.push(bare);
  spawnSync("git", ["init", "--quiet", "--bare", bare]);
  space.git("remote", "add", "origin", bare);
}

export function writeFact(
  space: Fixture,
  args: readonly string[],
  code: number,
  at: string,
  declared: { readonly check: string; readonly dir: string } | undefined = undefined,
  id: string = ID,
): string {
  const startedAt = `2026-10-19T${at}:00:00.000Z`;
  const started = startedFacts({
    arguments: args,
    startedAt,
    commit: null,
    tree: null,
    installation: REVISION,
    ...declared,
  });
  const name = factsFileName(startedAt, "abc123");
  space.write(
    `ledger/${id}/checks/${name}`,
    serializeFacts(finishedFacts(started, { kind: "exited", code }, 5)),
  );
  return name;
}

/** greenline check on the merge commit, for the change, at the close step, its facts naming HEAD. */
export async function checkMerged(space: Fixture, code: number): Promise<string> {
  const writer = new RecordingWriter();
  const ran = await runCheckCli(
    ["--change", ID, "--step", "close", "--", "node", "-e", `process.exit(${String(code)})`],
    writer.writer,
    {
      cwd: space.root,
      installation: () => ok(fixtureInstallation()),
      environment: process.env,
      stdio: "ignore",
    },
  );
  expect(ran, writer.err).toBe(code === 0 ? 0 : 1);
  const folder = recordsAt(space.root, "ledger", ID, "checks");
  const newest = readdirSync(folder).sort().at(-1) ?? "";
  const facts = parseFacts(readFileSync(join(folder, newest), "utf8"), "facts");
  expect(facts._tag === "ok" ? facts.value.commit : null).toBe(
    space.git("rev-parse", "HEAD").out.trim(),
  );
  return newest;
}

// J-139 S1's block runs in three parts, each a file of its own (J-239 S1); these helpers serve them all.
export const FEATURE = "feature/find-by-author";
export const LANDING = 'landing: "merge into main: merge it anyway, the owner"';
/** The record closed: done, the close section written, the landing's words when given. */
export const closed = (state: string, words: readonly string[] = []): string =>
  withClose(
    record(["choice: accepted", `state: ${state}`, ...words]),
    "the checks green; the landing offered",
  );

/** A change opened, built and closed done over a green check on the branch given, the owner's words not yet in it. */
export function closedOn(branch: string, origin: "forge" | "bare" | "none"): Fixture {
  usePath();
  const space = fixture();
  if (origin === "forge")
    space.git("remote", "add", "origin", "https://github.com/example/shelf.git");
  if (origin === "bare") remote(space);
  if (branch !== "main") checkout(space, "-b", branch);
  const open = saveRecord(space, OPEN);
  expect(open.code, open.err).toBe(0);
  expect(commitFile(space, "b.txt", "build").code).toBe(0);
  expect(trailerOf(space)).toBe(ID);
  writeFact(space, ["node", "-e", "0"], 0, "10");
  const close = saveRecord(space, closed("done"));
  expect(close.code, close.err).toBe(0);
  return space;
}

/** The owner's words written into the done record after the close and saved. */
export function commitWords(space: Fixture): Ran {
  return saveRecord(space, closed("done", [LANDING]));
}

/**
 * A test's timeout in these files: twice the suite's, or the suite's scaled by
 * the one-minute load where that is longer, read as the file is collected.
 * Each test drives real git through greenline's hooks, and the directory's
 * files run side by side, so their tests contend for the cores as the one
 * file's serial tests never did (J-239 S1).
 */
function contendedTimeout(): number {
  return Math.round(TIMEOUT * Math.max(2, (2 * (loadavg()[0] ?? 0)) / availableParallelism()));
}

/**
 * Each test file builds the two shims before its tests: greenline's entry on
 * the PATH and an older git that hands every command but `--version` to the
 * real one; the PATH is restored after each test and every fixture removed at
 * the end. It first sets the timeout of the tests the file then collects.
 */
export function useShims(): void {
  vi.setConfig({ testTimeout: contendedTimeout() });
  beforeAll(() => {
    shimDirectory = mkdtempSync(join(tmpdir(), "greenline-shim-"));
    cleanup.push(shimDirectory);
    writeShim(shimDirectory);
    oldGitDirectory = mkdtempSync(join(tmpdir(), "greenline-old-git-"));
    cleanup.push(oldGitDirectory);
    writeFileSync(
      join(oldGitDirectory, "git"),
      `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "git version 2.40.0"; exit 0; fi\nexec "${realGit}" "$@"\n`,
    );
    chmodSync(join(oldGitDirectory, "git"), 0o755);
  });
  afterEach(() => {
    process.env["PATH"] = originalPath;
  });
  afterAll(() => {
    for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
  });
}
