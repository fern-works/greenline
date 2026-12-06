import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { cliEnvironment } from "../../helpers/cli.ts";

/**
 * No test reaches the real forge tool (J-254, rulings 28 and 37): the
 * suite's setup puts a stand-in `gh` first on the path of every test
 * process, which fails and names itself, so a test that falls back to the
 * suite's path reaches it. The probe asks the tool for its version, which
 * changes nothing where the real tool answers.
 */
describe("J-254 S1 the suite's stand-in for the forge's tool", () => {
  it("answers a bare gh in a test process, and in a CLI a test starts, by failing and naming itself", () => {
    for (const env of [process.env, cliEnvironment()]) {
      const ran = spawnSync("gh", ["--version"], { encoding: "utf8", env });
      expect(ran.status).toBe(97);
      expect(ran.stderr).toContain("the test suite's stand-in for the forge's tool");
    }
  });
});
