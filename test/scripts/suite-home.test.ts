/** The suite-home row (J-248, ruling 2): the suite's greenline home set first, and every CLI a test starts given it. */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain-mjs gate helper, no declaration file (the gate-outcome precedent)
import { suiteHomeProblems } from "../../scripts/lib/suite-home.mjs";
import { cliEnvironment, suiteHome } from "../helpers/cli.ts";

const CONFIG = 'const SUITE_HOME = "test/helpers/suite-home-setup.ts";';
const page = (file: string, ...lines: string[]) => ({ file, text: lines.join("\n") + "\n" });

describe("suiteHomeProblems", () => {
  it("passes the configuration that names both setups and a test that starts the CLI through the helper", () => {
    expect(
      suiteHomeProblems({
        config: CONFIG,
        tests: [
          page("test/helpers/cli.ts", 'export const BUNDLE_PATH = "dist/bin/greenline.mjs";'),
          page("test/cli/runs.test.ts", 'const ran = runBundle(root, ["init", "--yes"]);'),
          page("test/scripts/suite-home.test.ts", 'const cli = "dist/bin/greenline.mjs";'),
        ],
      }),
    ).toEqual([]);
  });

  it("passes a command line a test reads as text, which starts nothing", () => {
    expect(
      suiteHomeProblems({
        config: CONFIG,
        tests: [
          page(
            "test/core/words.test.ts",
            '"node node_modules/greenline/dist/bin/greenline.mjs sync",',
          ),
        ],
      }),
    ).toEqual([]);
  });

  it("refuses a test that starts the bundle or the hook entry past the helper", () => {
    expect(
      suiteHomeProblems({
        config: CONFIG,
        tests: [
          page(
            "test/cli/planted.test.ts",
            'const cli = join(root, "dist", "bin", "greenline.mjs");',
            'const entry = join(import.meta.dirname, "../helpers/hooks-entry.ts");',
            'const source = join(import.meta.dirname, "../../src/shell/cli/entry.ts");',
          ),
          page("test/scripts/public-tree.test.ts", '"src/shell/cli/entry.ts",'),
        ],
      }),
    ).toEqual([
      "test/cli/planted.test.ts:1: names greenline.mjs past test/helpers/cli.ts; start the CLI through the helper, which gives it a greenline home",
      "test/cli/planted.test.ts:2: names ../helpers/hooks-entry.ts past test/helpers/cli.ts; start the CLI through the helper, which gives it a greenline home",
      "test/cli/planted.test.ts:3: names ../../src/shell/cli/entry.ts past test/helpers/cli.ts; start the CLI through the helper, which gives it a greenline home",
    ]);
  });

  it("refuses a configuration that names no setup, or names it on a condition", () => {
    expect(suiteHomeProblems({ config: "export default {};", tests: [] })).toEqual([
      "vitest.config.ts names no test/helpers/suite-home-setup.ts; the suite's greenline home is set before any test runs",
    ]);
    expect(
      suiteHomeProblems({
        config: `${CONFIG}\nglobalSetup: existsSync(resolve("test/helpers/suite-home-setup.ts")) ? [SUITE_HOME] : [],`,
        tests: [],
      }),
    ).toEqual(["vitest.config.ts names the suite's home setup on a condition; name it always"]);
  });
});

describe("the suite's greenline home", () => {
  it("is a scratch folder of this file's own, never the person's home", () => {
    const home = suiteHome();
    expect(home).not.toBe(join(homedir(), ".greenline"));
    expect(home.startsWith(process.env["GREENLINE_SUITE_HOME"] ?? "unset")).toBe(true);
    expect(statSync(home).isDirectory()).toBe(true);
  });

  it("reaches a CLI the helper starts, unless a test names another home", () => {
    expect(cliEnvironment()["GREENLINE_HOME"]).toBe(suiteHome());
    expect(cliEnvironment({ GREENLINE_HOME: "/elsewhere" })["GREENLINE_HOME"]).toBe("/elsewhere");
  });
});
