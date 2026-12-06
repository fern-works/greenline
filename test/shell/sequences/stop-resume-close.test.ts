/**
 * The stop, the resume and the close on the default branch of a repository
 * with no remote, walked as the pages give them: corpus/runtime/ledger.md,
 * "Open and stopped" (every stop sets `stopped`, rewrites the next line and
 * saves the record with `greenline save`, J-249; a resume sets it `open` as
 * its first write) and "Commits" (with no remote, a change's commits stay on the
 * current branch, the default branch included);
 * corpus/skills/close/references/greenline.md, "Stops"; and docs/SPEC.md,
 * the owner's yes settled once the record that quotes it is saved on the
 * twin (J-186 S1; J-249, ruling 15), so a fresh session resumes with no second yes. The first
 * walk runs twice (J-247 S2): in a strict clone pre-commit refuses code
 * while no change is open, and in a default clone the harness hook holds the
 * agent's commit and the owner's own goes on, raw. The stop on a change's
 * own branch with a remote is found from main and from a second clone of
 * the code, by the store's twins (J-274, rulings 2 and 3).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import {
  agentRuns,
  BRANCH,
  checkout,
  type Clone,
  cleanUp,
  commitCode,
  fire,
  ID,
  ownerSays,
  recordText,
  saveRecord,
  savedText,
  SEQUENCE_TIMEOUT,
  SEQUENCES_OFF,
  trailerOf,
  workspace,
  writeCheck,
  writeEvent,
  type Workspace,
} from "../../helpers/sequence-workspace.ts";
import { save } from "../../helpers/records.ts";

const parents: string[] = [];
afterAll(() => {
  cleanUp();
  for (const parent of parents.splice(0)) rmSync(parent, { recursive: true, force: true });
});

/** `greenline status` in a checkout, its text. */
function status(root: string, ...flags: string[]): string {
  const writer = new RecordingWriter();
  runCli(["status", ...flags], writer.writer, "0.0.0-test", {
    cwd: root,
    version: "0.0.0-test",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

/**
 * Code committed while no change is open on main (J-247 S2): a strict clone's pre-commit refuses it and
 * the file is unstaged; in a default clone the harness hook holds the agent's commit on each harness's
 * payload, and the owner's own commit goes on, raw.
 */
function codeWithNoChange(space: Workspace, clone: Clone, path: string, message: string): void {
  if (clone === "strict") {
    const refused = commitCode(space, path, message);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("no change is open on main");
    space.git("reset", "--quiet", "--", path);
    space.git("clean", "--quiet", "--force", "--", path);
    return;
  }
  space.write(path, `${path}\n`);
  space.git("add", "--", path);
  for (const [harness, ran] of agentRuns(space, path, `git commit -m "${message}"`)) {
    expect(ran.code, harness).toBe(2);
    expect(ran.err, harness).toContain("no change is open on main");
    expect(ran.err, harness).toContain("no-open-change, greenline's harness hook");
  }
  const person = space.git("commit", "--quiet", "-m", message);
  expect(person.code, person.err).toBe(0);
  expect(trailerOf(space)).toBe("");
}

describe.skipIf(SEQUENCES_OFF)("the stop, the resume and the close on main with no remote", () => {
  it.each<Clone>(["default", "strict"])(
    "in a %s clone: stops with a save, holds code while stopped, resumes open as the first write, builds on and closes done",
    (clone) => {
      const space = workspace("none", clone);
      expect(space.git("remote").out).toBe("");
      const opened = saveRecord(space, recordText(["choice: accepted", "state: open"]));
      expect(opened.code, opened.err).toBe(0);
      expect(savedText(space)).toContain("state: open");
      expect(commitCode(space, "src/shelf.ts", "build the finder").code).toBe(0);
      expect(trailerOf(space)).toBe(ID);
      // The stop: stopped, its next line, saved on the twin with the owner's words checked.
      writeCheck(space, 0, "10");
      const stopped = saveRecord(
        space,
        recordText([
          "choice: accepted",
          "state: stopped",
          'next: "build: the author index"',
          'stopped: "Stop there for today."',
        ]),
      );
      expect(stopped.code, stopped.err).toBe(0);
      expect(savedText(space)).toContain("state: stopped");
      // While it stands stopped, no change is open on main: code is held.
      codeWithNoChange(space, clone, "src/meanwhile.ts", "code while stopped");
      // The resume: open as the first write, saved.
      const resumed = saveRecord(
        space,
        recordText(["choice: accepted", "state: open", 'next: "build: the author index"']),
      );
      expect(resumed.code, resumed.err).toBe(0);
      expect(commitCode(space, "src/index.ts", "build the author index").code).toBe(0);
      expect(trailerOf(space)).toBe(ID);
      // The close: done over a green check, the close section written.
      writeCheck(space, 0, "11");
      const closed = saveRecord(
        space,
        recordText(["choice: accepted", "state: done", "next: none"], "the checks green"),
      );
      expect(closed.code, closed.err).toBe(0);
      expect(savedText(space)).toContain("state: done");
      expect(space.git("status", "--porcelain").out).toBe("");
      // Done, the next code is a new change's.
      codeWithNoChange(space, clone, "src/later.ts", "after the close");
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "resumes in a fresh session whose journal holds only the resume, the saved yes settled, with no second yes",
    () => {
      const space = workspace("none");
      expect(saveRecord(space, recordText(["choice: accepted", "state: open"])).code).toBe(0);
      const stopped = saveRecord(
        space,
        recordText([
          "choice: accepted",
          "state: stopped",
          'next: "build: the author index"',
          'stopped: "Stop there for today."',
        ]),
      );
      expect(stopped.code, stopped.err).toBe(0);
      // A fresh session: the hooks journal its one message, which holds no yes.
      expect(ownerSays(space, "claude-code", "Carry on with the author index.").code).toBe(0);
      const resumed = saveRecord(
        space,
        recordText(["choice: accepted", "state: open", 'next: "build: the author index"']),
      );
      expect(resumed.code, resumed.err).toBe(0);
      const write = fire(
        space,
        "claude-code",
        writeEvent(space, "claude-code", "PreToolUse", "r1", "src/index.ts"),
      );
      expect(write.code, write.err).toBe(0);
      expect(commitCode(space, "src/index.ts", "build the author index").code).toBe(0);
      expect(trailerOf(space)).toBe(ID);
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "refuses a save done over a red check in the same turn, and takes the close once the check is green",
    () => {
      const space = workspace("none");
      expect(saveRecord(space, recordText(["choice: accepted", "state: open"])).code).toBe(0);
      expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
      writeCheck(space, 1, "10");
      const red = saveRecord(
        space,
        recordText(["choice: accepted", "state: done", "next: none"], "closing"),
      );
      expect(red.code).toBe(2);
      expect(red.err).toMatch(/; done-checks, greenline's writer\n/);
      expect(savedText(space)).toContain("state: open");
      writeCheck(space, 0, "11");
      const green = save(space.root);
      expect(green.code, green.err).toBe(0);
      expect(savedText(space)).toContain("state: done");
    },
    SEQUENCE_TIMEOUT,
  );
});

describe.skipIf(SEQUENCES_OFF)(
  "the stop on a change's own branch, found from main and from a second clone (J-274)",
  () => {
    it(
      "names the stopped change with its wait at main's next turn, in a second clone's status, and in status --change on its branch",
      () => {
        const space = workspace("path");
        expect(checkout(space, "-b", BRANCH).code).toBe(0);
        expect(saveRecord(space, recordText(["choice: accepted", "state: open"])).code).toBe(0);
        const next =
          'next: "build: wait for the owner\'s review of the author tests, then write the index"';
        const stopped = saveRecord(
          space,
          recordText([
            "choice: accepted",
            "state: stopped",
            next,
            'stopped: "Stop there for today."',
          ]),
        );
        expect(stopped.code, stopped.err).toBe(0);
        expect(space.git("push", "--quiet", "origin", BRANCH).code).toBe(0);
        expect(checkout(space, "main").code).toBe(0);
        // The next turn on main, a branch with no record of its own (ruling 2).
        const turn = ownerSays(space, "codex", "Carry on with that change.");
        expect(turn.code, turn.err).toBe(0);
        expect(turn.out).toContain(
          `stopped elsewhere: ${ID} on ${BRANCH}, its record saved on that branch's twin; it resumes on ${BRANCH}, switched to first; waiting on: wait for the owner's review of the author tests, then write the index, from the stopped change ${ID}'s next line; the owner's words this turn resume the work`,
        );
        // A second clone of the code on this machine, on main, the branch remote-tracking alone (ruling 3).
        const parent = mkdtempSync(join(tmpdir(), "greenline-sequence-second-"));
        parents.push(parent);
        const second = join(parent, "second");
        execFileSync("git", ["clone", "--quiet", "-b", "main", space.root, second], {
          stdio: "ignore",
        });
        expect(status(second)).toContain(`  stopped on other branches: ${ID}\n`);
        // Back on the change's branch, its resume view prints the wait (ruling 2).
        expect(checkout(space, BRANCH).code).toBe(0);
        expect(status(space.root, "--change", ID)).toContain(
          "waiting on: wait for the owner's review of the author tests, then write the index, from the record's next line",
        );
      },
      SEQUENCE_TIMEOUT,
    );
  },
);
