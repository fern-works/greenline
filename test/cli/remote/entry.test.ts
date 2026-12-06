import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { cliEnvironment, SOURCE_ENTRY } from "../../helpers/cli.ts";
import { localLeaks, firstMachine, git, world, type Machine } from "../../helpers/remote.ts";

/**
 * The remote's seven commands through the CLI's own entry (J-254): each
 * dispatched by name and by `greenline help <verb>`, and the personal
 * install's one line for `attach`, `send` and `share` (ruling 21).
 */

const dirs: string[] = [];
afterEach(() => {
  // No file of a store's local folder reaches any remote or bundle the test made (the claim).
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The source entry under Node's type stripping, the bundle's version constant defined first. */
function entry(machine: Machine, args: readonly string[]) {
  const version = 'data:text/javascript,globalThis.__GREEN_LINE_VERSION__="0.0.0-test"';
  const ran = spawnSync(process.execPath, ["--import", version, SOURCE_ENTRY, ...args], {
    cwd: machine.root,
    encoding: "utf8",
    env: cliEnvironment({ GREENLINE_HOME: machine.home }),
  });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

describe("J-254 S1 the remote's commands through the CLI's entry", () => {
  it("dispatches each verb and its help by name", () => {
    const machine = firstMachine(world(dirs));
    for (const verb of ["attach", "send", "share", "fetch", "show", "export", "redact"]) {
      const help = entry(machine, ["help", verb]);
      expect(help.code, verb).toBe(0);
      expect(help.out, verb).toMatch(new RegExp(`^Usage: greenline ${verb}`));
    }
  });

  it("refuses attach, send and share on a personal install in one line that names greenline init --team", () => {
    const machine = firstMachine(world(dirs));
    git(machine.root, "config", "--local", "greenline.personal", "true");
    const line =
      "a personal install never sends to the team's remote: its records stay on this machine; 'greenline init --team' makes the install the team's, which can attach, send and share";
    for (const [verb, ...rest] of [["attach"], ["send"], ["share", "--all"]] as const) {
      const refused = entry(machine, [verb, ...rest]);
      expect(refused.code, verb).toBe(1);
      expect(refused.err, verb).toBe(`greenline ${verb}: ${line}\n`);
    }
  });
});
