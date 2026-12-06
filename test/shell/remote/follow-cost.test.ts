import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ok } from "../../../src/commons/result.ts";
import { runAttachCli } from "../../../src/shell/cli/remote.ts";
import { runFollowCli } from "../../../src/shell/cli/save.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { saveUnchecked, writeRecords } from "../../helpers/records.ts";
import {
  artifactsFrom,
  firstMachine,
  localLeaks,
  on,
  world,
  type Machine,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * The follow stops where nothing moved (J-254, ruling 24): a command whose
 * code refs and fetched tips did not move since the last follow, with no
 * pair left unmerged, starts no git process for the twins, attached or not.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The git processes a run starts, by their arguments, through a wrapper first on the path. */
function gitCalls(run: () => void): readonly string[] {
  const bin = mkdtempSync(join(tmpdir(), "greenline-git-count-"));
  dirs.push(bin);
  const log = join(bin, "calls.log");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> "${log}"\nexec "${real}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  writeFileSync(log, "");
  const path = process.env["PATH"];
  process.env["PATH"] = `${bin}:${path ?? ""}`;
  try {
    run();
  } finally {
    process.env["PATH"] = path;
  }
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "");
}

function follow(machine: Machine): void {
  on(machine, () =>
    runFollowCli({ cwd: machine.root, installation: () => ok(fixtureInstallation()) }),
  );
}

/** The twins' work the follow does: the index's listing, the clean-up's tips and the finder's reading. */
const TWINS_WORK = /^--git-dir=\S+ for-each-ref|^rev-list --first-parent|^--git-dir=\S+ rev-list/;

describe("J-254 S1 a follow where nothing moved starts no git process for the twins", () => {
  it("starts none in a store with no remote", () => {
    const machine = firstMachine(world(dirs));
    on(machine, () => {
      writeRecords(machine.root, "ledger/2026-11-25-a.md", "---\nchoice: owner\n---\n");
      saveUnchecked(machine.root);
    });
    follow(machine);
    const calls = gitCalls(() => follow(machine));
    expect(calls.filter((call) => TWINS_WORK.test(call))).toEqual([]);
  });

  it("starts none in an attached store whose fetched tips did not move", () => {
    const at = world(dirs);
    const machine = firstMachine(at);
    artifactsFrom(at, machine);
    expect(
      on(machine, () =>
        runAttachCli(["--same-readers"], new RecordingWriter().writer, { cwd: machine.root }),
      ),
    ).toBe(0);
    follow(machine);
    const calls = gitCalls(() => follow(machine));
    expect(calls.filter((call) => TWINS_WORK.test(call))).toEqual([]);
  });
});
