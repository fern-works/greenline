/**
 * The one door through which a test starts greenline's CLI (J-248, ruling
 * 2): the built bundle, and the hook and event entry a fixture's git hooks
 * and harness hooks reach through a shim on the PATH, each run with the
 * environment this module gives, which always carries a greenline home. The
 * gate's `suite-home` row refuses a test that names either entry past this
 * module, so a CLI a test starts never reaches the person's own home.
 */
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { join } from "node:path";

/*
 * A test file that imports this helper takes a greenline home of its own
 * below the suite's, as it is imported and before its tests run, so the
 * person's settings one file writes never reach another file beside it.
 */
const suite = process.env["GREENLINE_SUITE_HOME"];
if (suite === undefined || suite === "")
  throw new Error("the suite's greenline home is unset; run the tests through vitest.config.ts");
process.env["GREENLINE_HOME"] = mkdtempSync(join(suite, "file-"));

/** The built bundle, from the repository's root: what a package's `bin` names. */
export const BUNDLE_PATH = "dist/bin/greenline.mjs";

/** The built bundle, by its absolute path. */
export const BUNDLE: string = join(import.meta.dirname, "..", "..", BUNDLE_PATH);

/** The hook and event commands run from source, which a shim hands every argument to. */
export const HOOKS_ENTRY: string = join(import.meta.dirname, "hooks-entry.ts");

/** The CLI's own entry, run from source under Node's type stripping. */
export const SOURCE_ENTRY: string = join(import.meta.dirname, "..", "..", "src/shell/cli/entry.ts");

/**
 * This test file's greenline home, which the suite's setup set.
 * @returns its path
 */
export function suiteHome(): string {
  const home = process.env["GREENLINE_HOME"];
  if (home === undefined || home === "")
    throw new Error("GREENLINE_HOME is unset; run the tests through vitest.config.ts");
  return home;
}

/**
 * The environment a CLI a test starts runs with: the test's own process
 * environment, the additions given, and a greenline home, the test file's
 * unless the additions name another.
 * @param extra the variables to add or replace
 * @returns the environment
 */
export function cliEnvironment(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { ...process.env, ...extra, GREENLINE_HOME: extra["GREENLINE_HOME"] ?? suiteHome() };
}

/**
 * The environment of a CLI a test starts with nothing of its own process's
 * environment but the variables given, and the greenline home.
 * @param variables the only variables the CLI is to see
 * @returns the environment
 */
export function isolatedEnvironment(variables: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...variables, GREENLINE_HOME: variables["GREENLINE_HOME"] ?? suiteHome() };
}

/**
 * Write the `greenline` a fixture's hooks reach into a directory a test puts
 * first on the PATH. The shim refuses to run without a greenline home.
 * @param directory the directory
 * @returns the shim's path
 */
export function writeShim(directory: string): string {
  const shim = join(directory, "greenline");
  writeFileSync(
    shim,
    [
      "#!/bin/sh",
      `: "\${GREENLINE_HOME:?the test shim runs only with a greenline home}"`,
      `exec "${process.execPath}" "${HOOKS_ENTRY}" "$@"`,
      "",
    ].join("\n"),
  );
  chmodSync(shim, 0o755);
  return shim;
}

/** How one CLI run is started: its directory, its stdin and what else its environment holds. */
export interface CliRun {
  readonly input?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeout?: number;
}

/**
 * Run the built bundle to its end.
 * @param cwd the directory it runs in
 * @param args its arguments
 * @param run its stdin and the environment's additions
 * @returns the finished process
 */
export function runBundle(
  cwd: string,
  args: readonly string[],
  run: CliRun = {},
): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [BUNDLE, ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: cliEnvironment(run.env),
    input: run.input,
    timeout: run.timeout,
  });
}

/**
 * Run the hook and event entry from source to its end, as a harness runs a hook.
 * @param cwd the directory it runs in
 * @param args its arguments
 * @param run its stdin and the environment's additions
 * @returns the finished process
 */
export function runHooksEntry(
  cwd: string,
  args: readonly string[],
  run: CliRun = {},
): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [HOOKS_ENTRY, ...args], {
    cwd,
    encoding: "utf8",
    env: cliEnvironment(run.env),
    input: run.input,
    timeout: run.timeout,
  });
}

/** A CLI run's exit and its two streams. */
export interface Finished {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly out: string;
  readonly err: string;
}

/** The save and follow commands run from source, as the shipped entry dispatches them, with a test's stop of the writer. */
export const SAVE_ENTRY: string = join(import.meta.dirname, "save-entry.ts");

/**
 * Start the save entry as its own process and wait for its end, so several
 * can run at the same moment (J-249, the writer's claim).
 * @param cwd the directory it runs in
 * @param args its arguments
 * @param run the environment's additions
 * @returns the finished process
 */
export function startSaveEntry(
  cwd: string,
  args: readonly string[],
  run: CliRun = {},
): Promise<Finished> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [SAVE_ENTRY, ...args], {
      cwd,
      env: cliEnvironment(run.env),
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("close", (code, signal) => done({ code, signal, out, err }));
  });
}

/** The transport's commands run from source, which a test starts as processes of their own (J-254). */
export const REMOTE_ENTRY: string = join(import.meta.dirname, "remote-entry.ts");

/**
 * Start the transport's entry as its own process and wait for its end, so
 * several clones, each with its own greenline home, send at the same moment.
 * @param cwd the directory it runs in
 * @param args its arguments
 * @param run the environment's additions, the clone's greenline home among them
 * @returns the finished process
 */
export function startRemoteEntry(
  cwd: string,
  args: readonly string[],
  run: CliRun = {},
): Promise<Finished> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [REMOTE_ENTRY, ...args], {
      cwd,
      env: cliEnvironment(run.env),
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("close", (code, signal) => done({ code, signal, out, err }));
  });
}
