/**
 * The base names a change a live clone holds (J-303, ruling 3; the runs
 * j302t-two-clones and j301c-two-clones): while a second clone of the
 * branch holds the change on its holding twin, the first clone, moved to
 * `main`, reads the record as that clone holds it, open or done, never as
 * the stop the branch's twin last saved, and names that clone's folder
 * rather than a switch to the branch; the opening offers no wait for the
 * stale stop. A holding twin whose clone is gone is J-296's release.
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { doneOnTwins, openOnTwins, stoppedOnTwins } from "../../src/shell/hooks.ts";
import { mirroredWaits } from "../../src/shell/skill-loads.ts";
import { savedGuardLines } from "../../src/shell/writer.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { saveUnchecked, secondClone, writeRecords } from "../helpers/records.ts";
import { git, ready, workspace as made } from "../helpers/settle.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-12-03-find-by-year";
const BRANCH = `greenline/${ID}`;
const FILE = `ledger/${ID}.md`;

/** The change's record in a state, a stopped one with the line it resumes from. */
function record(state: "open" | "stopped" | "done" | "dropped"): string {
  return [
    "---",
    "mode: quick",
    `state: ${state}`,
    'why: "find a book by its year"',
    "choice: owner",
    ...(state === "stopped"
      ? ['stopped: "stop here for today"', 'next: "build: the year filter"']
      : []),
    "---",
    "",
    "## frame",
    "",
    "find a book by its year",
    "",
  ].join("\n");
}

/** `greenline status` as the CLI prints it. */
function status(root: string, json = false): string {
  const writer = new RecordingWriter();
  runCli(["status", ...(json ? ["--json"] : [])], writer.writer, "0.0.0", {
    cwd: root,
    version: "0.0.0",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

/** The situation's other twins as `status --json` carries them. */
function situationOf(root: string) {
  return z
    .object({
      situation: z.object({
        stoppedElsewhere: z
          .object({
            changes: z.array(z.string()),
            clones: z.array(z.object({ id: z.string(), path: z.string() })).optional(),
          })
          .passthrough(),
        openOnTwins: z
          .array(z.object({ id: z.string(), branch: z.string(), clone: z.string().optional() }))
          .optional(),
        doneElsewhere: z
          .array(
            z.object({
              id: z.string(),
              branch: z.string(),
              waits: z.string(),
              clone: z.string().optional(),
            }),
          )
          .optional(),
      }),
    })
    .passthrough()
    .parse(JSON.parse(status(root, true))).situation;
}

/** A session's opening on a checkout, as Claude Code's adapter pipes it. */
function opening(root: string): string {
  const event = new RecordingWriter();
  runEventCli(["--harness", "claude-code"], event.writer, {
    cwd: root,
    stdin: () => JSON.stringify({ hook_event_name: "SessionStart", session_id: "s-live" }),
  });
  return event.out;
}

/**
 * The runs' shape: the first clone holds the change's branch and saves its
 * record stopped; a second clone of the branch holds it on its holding twin
 * and sets it in a state, saved or not; the first clone moves to `main`.
 */
function twoClones(state: "open" | "stopped" | "done" | "dropped", saved: boolean) {
  const first = made(dirs);
  git(first, "switch", "--quiet", "-c", BRANCH);
  ready(first);
  writeRecords(first, FILE, record("stopped"));
  saveUnchecked(first);
  const second = secondClone(first, BRANCH);
  dirs.push(dirname(second));
  writeRecords(second, FILE, record(state));
  if (saved) saveUnchecked(second);
  git(first, "switch", "--quiet", "main");
  ready(first);
  return { first, second };
}

describe(
  "J-303 the base names a change a live clone holds (ruling 3)",
  { timeout: 120_000 },
  () => {
    it("names the change open in the second clone's folder, in the status, the JSON and the opening, never stopped, and offers no wait for the stop (the run j302t-two-clones)", () => {
      const { first, second } = twoClones("open", true);
      const words = `${ID} on ${BRANCH}, open in the clone at ${second}, which holds ${BRANCH}; it goes on in that clone`;
      const text = status(first);
      expect(text).toContain("  stopped on other branches: none\n");
      expect(text).toContain(`  open on other branches: ${words}\n`);
      const situation = situationOf(first);
      expect(situation.stoppedElsewhere.changes).toEqual([]);
      expect(situation.openOnTwins).toEqual([{ id: ID, branch: BRANCH, clone: second }]);
      const opened = opening(first);
      expect(opened).toContain(`open elsewhere: ${words}`);
      expect(opened).not.toContain("stopped elsewhere:");
      expect(mirroredWaits(first, undefined)).toEqual([]);
    });

    it("reads the second clone's own copy, set open and not saved yet", () => {
      const { first, second } = twoClones("open", false);
      expect(situationOf(first).openOnTwins).toEqual([{ id: ID, branch: BRANCH, clone: second }]);
      expect(opening(first)).not.toContain("stopped elsewhere:");
    });

    it("names the change done and waiting in the second clone's folder, never stopped (the run j301c-two-clones)", () => {
      const { first, second } = twoClones("done", false);
      const text = status(first);
      expect(text).toContain("  stopped on other branches: none\n");
      expect(text).toContain(
        `  done on other branches, not landed: ${ID} on ${BRANCH}, done in the clone at ${second}, it made no code commit, and its records wait on another change's landing to reach the artifacts' main\n`,
      );
      const situation = situationOf(first);
      expect(situation.doneElsewhere).toEqual([
        { id: ID, branch: BRANCH, waits: "records", clone: second },
      ]);
      expect(situation.openOnTwins ?? []).toEqual([]);
      const opened = opening(first);
      expect(opened).toContain(
        `done elsewhere: ${ID} on ${BRANCH}, done in the clone at ${second} and not landed; it made no code commit`,
      );
      expect(opened).not.toContain("stopped elsewhere:");
      expect(mirroredWaits(first, undefined)).toEqual([]);
    });

    it("names a change the second clone holds stopped as stopped there, resumed in its folder rather than by a switch", () => {
      const { first, second } = twoClones("stopped", true);
      expect(situationOf(first).stoppedElsewhere.clones).toEqual([{ id: ID, path: second }]);
      expect(status(first)).toContain(
        `  stopped on other branches: ${ID} (in the clone at ${second})\n`,
      );
      expect(opening(first)).toContain(
        `stopped elsewhere: ${ID} on ${BRANCH}, stopped in the clone at ${second}, which holds ${BRANCH}; it resumes in that clone`,
      );
    });

    it("leaves a holding twin whose clone is gone to its release, which joins its saves to the branch's twin (J-296)", () => {
      const { first, second } = twoClones("open", true);
      rmSync(dirname(second), { recursive: true, force: true });
      // Before the release, the gone clone's copy is read by no reader.
      expect(stoppedOnTwins(first, new Set(), savedGuardLines)).toEqual([
        expect.objectContaining({ id: ID, branch: BRANCH, clone: undefined }),
      ]);
      expect(openOnTwins(first, new Set(), savedGuardLines)).toEqual([]);
      ready(first);
      expect(situationOf(first).openOnTwins).toEqual([{ id: ID, branch: BRANCH }]);
      expect(status(first)).toContain(
        `  open on other branches: ${ID} on ${BRANCH}, its record saved on that branch's twin; it resumes on ${BRANCH}, switched to first\n`,
      );
    });

    it("reads a branch's twin that moved past the clone's stale stop, naming the change done and waiting, never stopped (the falsifier's refutation 1)", () => {
      const first = made(dirs);
      git(first, "switch", "--quiet", "-c", BRANCH);
      ready(first);
      writeRecords(first, FILE, record("stopped"));
      saveUnchecked(first);
      const second = secondClone(first, BRANCH);
      dirs.push(dirname(second));
      writeRecords(first, FILE, record("done"));
      saveUnchecked(first);
      git(first, "switch", "--quiet", "main");
      ready(first);
      const situation = situationOf(first);
      expect(situation.stoppedElsewhere.changes).toEqual([]);
      expect(situation.doneElsewhere).toEqual([{ id: ID, branch: BRANCH, waits: "records" }]);
      expect(opening(first)).not.toContain("stopped elsewhere:");
      expect(mirroredWaits(first, undefined)).toEqual([]);
    });

    it("leaves a branch's twin another checkout's records are on to that checkout's copy, a stand-in's stale copy unread (the review's F1)", () => {
      const first = made(dirs);
      git(first, "switch", "--quiet", "-c", BRANCH);
      ready(first);
      writeRecords(first, FILE, record("open"));
      saveUnchecked(first);
      const second = secondClone(first, BRANCH);
      dirs.push(dirname(second));
      writeRecords(first, FILE, record("stopped"));
      saveUnchecked(first);
      const third = secondClone(first, "main");
      dirs.push(dirname(third));
      const situation = situationOf(third);
      expect(situation.stoppedElsewhere.changes).toEqual([ID]);
      expect(situation.stoppedElsewhere.clones).toBeUndefined();
      expect(situation.openOnTwins ?? []).toEqual([]);
    });

    /**
     * The F1 shape with the checkout on the twin itself removed and not yet
     * released (J-306, ruling 6): the first clone's records folder stays on
     * the branch's twin until J-296's release, its own copy reading stopped.
     */
    function goneDirectHolder(state: "open" | "stopped" | "done", saved: boolean) {
      const first = made(dirs);
      git(first, "switch", "--quiet", "-c", BRANCH);
      ready(first);
      writeRecords(first, FILE, record("open"));
      saveUnchecked(first);
      const second = secondClone(first, BRANCH);
      dirs.push(dirname(second));
      writeRecords(second, FILE, record(state));
      if (saved) saveUnchecked(second);
      writeRecords(first, FILE, record("stopped"));
      saveUnchecked(first);
      const third = secondClone(first, "main");
      dirs.push(dirname(third));
      rmSync(first, { recursive: true, force: true });
      return { second, third };
    }

    it("reads a live clone's stand-in where the checkout on the twin is gone and not yet released, naming the change open in that clone (J-306, ruling 6)", () => {
      const { second, third } = goneDirectHolder("open", true);
      // Before any command's follow releases the gone checkout, as a hook's event reads it.
      expect(stoppedOnTwins(third, new Set(), savedGuardLines)).toEqual([]);
      expect(openOnTwins(third, new Set(), savedGuardLines)).toEqual([
        { id: ID, branch: BRANCH, clone: second },
      ]);
      expect(mirroredWaits(third, undefined)).toEqual([]);
      const opened = opening(third);
      expect(opened).toContain(
        `open elsewhere: ${ID} on ${BRANCH}, open in the clone at ${second}, which holds ${BRANCH}; it goes on in that clone`,
      );
      expect(opened).not.toContain("stopped elsewhere:");
    });

    it("reads a live clone's unsaved copy and its done record past a gone checkout's folder on the twin (J-306, ruling 6)", () => {
      const open = goneDirectHolder("open", false);
      expect(stoppedOnTwins(open.third, new Set(), savedGuardLines)).toEqual([]);
      expect(openOnTwins(open.third, new Set(), savedGuardLines)).toEqual([
        { id: ID, branch: BRANCH, clone: open.second },
      ]);
      const done = goneDirectHolder("done", false);
      expect(stoppedOnTwins(done.third, new Set(), savedGuardLines)).toEqual([]);
      expect(doneOnTwins(done.third, new Set(), savedGuardLines)).toEqual([
        { id: ID, branch: BRANCH, waits: "records", clone: done.second },
      ]);
    });

    it("names a stop a live clone holds past a gone checkout's folder on the twin, resumed in that clone (J-306, ruling 6)", () => {
      const { second, third } = goneDirectHolder("stopped", true);
      expect(stoppedOnTwins(third, new Set(), savedGuardLines)).toEqual([
        expect.objectContaining({ id: ID, branch: BRANCH, clone: second }),
      ]);
    });

    it("keeps a live checkout on the twin deciding over a stand-in, by its own copy, unsaved (J-306, ruling 6)", () => {
      const first = made(dirs);
      git(first, "switch", "--quiet", "-c", BRANCH);
      ready(first);
      writeRecords(first, FILE, record("stopped"));
      saveUnchecked(first);
      const second = secondClone(first, BRANCH);
      dirs.push(dirname(second));
      writeRecords(second, FILE, record("open"));
      saveUnchecked(second);
      const third = secondClone(first, "main");
      dirs.push(dirname(third));
      expect(stoppedOnTwins(third, new Set(), savedGuardLines)).toEqual([
        expect.objectContaining({ id: ID, branch: BRANCH, clone: undefined }),
      ]);
      expect(openOnTwins(third, new Set(), savedGuardLines)).toEqual([]);
      // Its own copy set open and not saved yet decides there too.
      writeRecords(first, FILE, record("open"));
      expect(stoppedOnTwins(third, new Set(), savedGuardLines)).toEqual([]);
    });

    it("holds a clone whose code moved off the branch no more, so the branch's twin decides (the falsifier's refutation 4)", () => {
      const { first, second } = twoClones("open", true);
      execFileSync("git", ["switch", "--quiet", "main"], { cwd: second, stdio: "ignore" });
      const situation = situationOf(first);
      expect(situation.stoppedElsewhere.changes).toEqual([ID]);
      expect(situation.stoppedElsewhere.clones).toBeUndefined();
      expect(situation.openOnTwins ?? []).toEqual([]);
    });

    it("leaves a change the second clone dropped unnamed, its stale stop offered as no wait (the fresh falsifier's F1)", () => {
      const { first } = twoClones("dropped", false);
      const situation = situationOf(first);
      expect(situation.stoppedElsewhere.changes).toEqual([]);
      expect(situation.openOnTwins ?? []).toEqual([]);
      expect(situation.doneElsewhere ?? []).toEqual([]);
      expect(opening(first)).not.toContain("stopped elsewhere:");
      expect(mirroredWaits(first, undefined)).toEqual([]);
    });
  },
);
