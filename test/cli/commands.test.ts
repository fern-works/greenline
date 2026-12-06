import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/shell/cli/args.ts";
import { cliEnvironment, SOURCE_ENTRY } from "../helpers/cli.ts";

/**
 * The root help lists every command the CLI answers (J-268): the commands
 * the entry routes before the parser stand in it with the parser's own, in
 * the order of the spec's CLI surface, and `greenline help <command>`
 * prints each one's own help, a line opening in its help's words.
 */

const REPOSITORY = join(import.meta.dirname, "..", "..");

/** The spec's page, which the workshop keeps out of the public tree. */
const SPEC = join(REPOSITORY, "docs/SPEC.md");

/** Whether the spec stands here: in the workshop's tree, not in the public one. */
const SPEC_HERE = existsSync(SPEC);

/**
 * The root help's commands, each with its one line, in the order it prints them.
 * @returns the commands by name, `help` among them
 */
function rootCommands(): ReadonlyMap<string, string> {
  const invocation = parseArgs(["--help"], "1.2.3");
  if (invocation.kind !== "help") throw new Error("help expected");
  const block = invocation.text.split("\nCommands:\n")[1] ?? "";
  const commands = new Map<string, string>();
  let last: string | undefined;
  for (const line of block.split("\n")) {
    if (line.trim() === "") break;
    const start = /^ {2}([a-z]+)(?: \[[a-z]+\])*\s{2,}(.*)$/.exec(line);
    if (start?.[1] !== undefined) {
      last = start[1];
      commands.set(last, start[2] ?? "");
    } else if (last !== undefined) commands.set(last, `${commands.get(last) ?? ""} ${line.trim()}`);
  }
  return commands;
}

/** The commands the root help lists but its own `help`. */
const listed = (): readonly string[] =>
  [...rootCommands().keys()].filter((name) => name !== "help");

/**
 * The commands the spec's CLI surface table names, in its order, each once.
 * @returns the commands
 */
function specCommands(): readonly string[] {
  const spec = readFileSync(SPEC, "utf8");
  // The table opens the section, after the heading's blank line, and ends at the next blank line.
  const section = spec.split("\n## 4. CLI surface\n\n")[1]?.split("\n\n")[0] ?? "";
  const names = [...section.matchAll(/^\| `([a-z]+)\b/gm)].map((match) => match[1] ?? "");
  return names.filter((name, index) => names.indexOf(name) === index);
}

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Run the CLI's own entry from source, the bundle's version constant defined first.
 * @param args its arguments
 * @returns its exit and its two streams
 */
function entry(args: readonly string[]) {
  const cwd = mkdtempSync(join(tmpdir(), "commands-"));
  dirs.push(cwd);
  const version = 'data:text/javascript,globalThis.__GREEN_LINE_VERSION__="0.0.0-test"';
  const ran = spawnSync(process.execPath, ["--import", version, SOURCE_ENTRY, ...args], {
    cwd,
    encoding: "utf8",
    env: cliEnvironment(),
  });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

/**
 * A text's first two words, lowercased and without punctuation.
 * @param text the text
 * @returns the words, joined by one space
 */
const opening = (text: string): string =>
  text
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.replace(/[^a-z']/gi, "").toLowerCase())
    .join(" ");

describe("J-268 S1 the root help lists every command the CLI answers", () => {
  it("lists every command the entry routes by name before the parser", () => {
    const source = readFileSync(join(REPOSITORY, "src/shell/cli/entry.ts"), "utf8");
    const routed = [...source.matchAll(/\b(?:argv\[0\]|input\[1\]) === "([a-z-]+)"/g)].map(
      (match) => match[1],
    );
    const names = listed();
    expect(routed.filter((name) => name !== undefined && !names.includes(name))).toEqual([]);
  });

  // Where the spec stands; the list's own order is held by test/cli/args.test.ts in either tree.
  it.skipIf(!SPEC_HERE)(
    "lists the commands in the order of the spec's CLI surface, each the spec names",
    () => {
      expect(listed()).toEqual(specCommands());
    },
  );

  it("names the person's own acts and the commands greenline starts itself as such", () => {
    const lines = rootCommands();
    for (const name of ["takeover", "handle"])
      expect(lines.get(name), name).toMatch(/^The person's own act: /);
    for (const name of ["event", "hook", "follow"])
      expect(lines.get(name), name).toMatch(/^Started by greenline itself: /);
  });

  it("sends the reader to its own --help for every command but the parser's own and those greenline starts itself", () => {
    const parsers = [...rootCommands()]
      .filter(([name, line]) => name !== "help" && !line.endsWith(`use ${name} --help`))
      .map(([name]) => name);
    expect(parsers).toEqual([
      "init",
      "sync",
      "status",
      "tidy",
      "remove",
      "unpair",
      "inspect",
      "connectors",
      "event",
      "hook",
      "follow",
    ]);
  });

  it("names every command it lists in the refusal of a command it does not know", () => {
    const invocation = parseArgs(["bogus"], "1.2.3");
    if (invocation.kind !== "usage-error") throw new Error("usage error expected");
    const names = listed();
    expect(names).toContain("save");
    expect(invocation.message).toBe(
      `unknown command 'bogus'; the commands are ${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`,
    );
  });

  it.each(listed())("prints the command's own help for greenline help %s", (name) => {
    const help = entry(["help", name]);
    expect(help.err).toBe("");
    expect(help.code).toBe(0);
    expect(help.out).toMatch(new RegExp(`^Usage: greenline ${name}\\b`));
    const line = rootCommands().get(name) ?? "";
    // A line that sends the reader to the command's own --help promises its own parser's help, never
    // the root parser's stand-in written from the line; that help opens in the line's words.
    if (!line.endsWith(`use ${name} --help`)) return;
    expect(help.out).not.toMatch(new RegExp(`^Usage: greenline ${name} \\[options\\]`));
    const prose = help.out.split("\n\n")[1] ?? "";
    expect(opening(line.replace(/^The person's own act: /, ""))).toBe(opening(prose));
  });
});
