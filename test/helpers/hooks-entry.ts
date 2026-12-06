/**
 * The `greenline` a fixture repository's hooks and adapters reach in tests:
 * the hook and event commands alone, run from source by node, so a real git
 * running a real hook script exercises the product's own code. The shipped
 * entry point dispatches the same two commands the same way.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseModes } from "../../src/core/modes.ts";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runHookCli } from "../../src/shell/cli/hook.ts";

const [command, ...rest] = process.argv.slice(2);
const writer = { stdout: process.stdout, stderr: process.stderr };
const stdin = (): string => {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
};
const cwd = process.cwd();
// The modes' order from the product's own definition, as the shipped entry reads it from its bundle.
const line = () => {
  const path = join(import.meta.dirname, "../../corpus/runtime/modes.json");
  const parsed = parseModes(readFileSync(path, "utf8"), path);
  return parsed._tag === "ok" ? parsed.value : undefined;
};
const modes = (): readonly string[] | undefined => line()?.modes.map((mode) => mode.name);
// The harness's marks on the shell the tests run in are dropped, so a fixture's commit is a person's unless the
// test marks it an agent's with GREENLINE_TEST_SHELL_MARKS=1 and the mark it sets (J-247 S2).
const MARKS = ["CLAUDECODE", "AI_AGENT", "CODEX_THREAD_ID"];
const environment =
  process.env["GREENLINE_TEST_SHELL_MARKS"] === "1"
    ? process.env
    : Object.fromEntries(Object.entries(process.env).filter(([key]) => !MARKS.includes(key)));
process.exitCode =
  command === "hook"
    ? runHookCli(rest, writer, { cwd, stdin, modes, line, environment })
    : command === "event"
      ? runEventCli(rest, writer, { cwd, stdin, modes, line })
      : 0;
