/**
 * The suite's own greenline home (J-248, ruling 2; N-77, section 22, P14):
 * before any test runs, `GREENLINE_HOME` names a scratch folder, so no test
 * and no CLI a test starts writes to the person's own `~/.greenline/`. A
 * test file that imports `cli.ts` then takes a home of its own below it.
 * The teardown removes the scratch and fails the run when the person's own
 * home appeared or changed while it ran. The public tree keeps this setup,
 * as the private one keeps its storage setup beside it (`vitest.config.ts`).
 */
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";

/** The person's own home's last change, or undefined where it does not exist. */
function stamp(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
}

export default function setup(): () => void {
  const original = {
    home: process.env["GREENLINE_HOME"],
    suite: process.env["GREENLINE_SUITE_HOME"],
    path: process.env["PATH"],
  };
  // No test reaches the real forge tool (J-254, ruling 28): a stand-in `gh` stands first on every test process's path.
  const standIn = mkdtempSync(join(tmpdir(), "greenline-forge-stand-in-"));
  writeFileSync(
    join(standIn, "gh"),
    "#!/bin/sh\necho \"greenline: the test suite's stand-in for the forge's tool answered 'gh $*'; a test puts its own fixture first on the path\" >&2\nexit 97\n",
  );
  chmodSync(join(standIn, "gh"), 0o755);
  process.env["PATH"] = [standIn, original.path ?? ""].join(delimiter);
  const person = join(homedir(), ".greenline");
  const before = stamp(person);
  const scratch = mkdtempSync(join(tmpdir(), "greenline-suite-home-"));
  process.env["GREENLINE_SUITE_HOME"] = scratch;
  process.env["GREENLINE_HOME"] = scratch;
  return () => {
    for (const [name, value] of [
      ["GREENLINE_HOME", original.home],
      ["GREENLINE_SUITE_HOME", original.suite],
      ["PATH", original.path],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(scratch, { recursive: true, force: true });
    rmSync(standIn, { recursive: true, force: true });
    if (stamp(person) !== before)
      throw new Error(
        `the suite wrote to the person's greenline home at ${person}; every CLI a test starts takes its environment from test/helpers/cli.ts`,
      );
  };
}
