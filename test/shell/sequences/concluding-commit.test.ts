/**
 * The concluding save from each state, walked as the pages give it since
 * J-249: corpus/runtime/ledger.md, "Commits" and "Open and stopped", as the
 * records folder changes them (J-249, rulings 4, 14 and 17): a record is
 * saved on the checkout's twin with `greenline save`, never committed with
 * the code, and the writer refuses an edit to a finished record but its
 * landing lines.
 *
 * From each state the twin holds, open, stopped and done, the save that sets
 * the next state is taken, on main with no remote and on the change's
 * branch with a path remote. A done record edited beyond its landing lines
 * is refused by the writer in the same turn, on the change's own branch as
 * on main and on a ground branch (J-144 S4). A done change's check fact
 * saved after the close is taken on main with a remote and no change open,
 * on main with none, on a ground branch and on its own branch (J-145 S2).
 * The interface home's path index is saved with a done record's landing
 * words (J-228 S1).
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  BRANCH,
  checkout,
  type Clone,
  cleanUp,
  commitCode,
  GROUND,
  ID,
  type Origin,
  RECORD,
  recordText,
  saveRecord,
  savedText,
  SEQUENCE_TIMEOUT,
  SEQUENCES_OFF,
  trailerOf,
  workspace,
  writeCheck,
} from "../../helpers/sequence-workspace.ts";
import { save, savedRecord } from "../../helpers/records.ts";

afterAll(cleanUp);

/** The record in a state, with what that state carries: a next line when stopped, a close when finished. */
const inState = (state: string, extra: readonly string[] = []): string =>
  state === "stopped"
    ? recordText([
        "choice: accepted",
        "state: stopped",
        'next: "build: the index"',
        'stopped: "Stop there for today."',
        ...extra,
      ])
    : state === "done" || state === "dropped"
      ? recordText(["choice: accepted", `state: ${state}`, "next: none", ...extra], "concluded")
      : recordText(["choice: accepted", `state: ${state}`, ...extra]);

/** A change opened and built on the ground given, the twin holding its record in the state given. */
function heldIn(
  origin: Origin,
  state: string,
  branch = origin === "none" ? "main" : BRANCH,
  clone: Clone = "default",
) {
  const space = workspace(origin, clone);
  if (branch !== "main") checkout(space, "-b", branch);
  const opened = saveRecord(space, inState("open"));
  expect(opened.code, opened.err).toBe(0);
  expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
  expect(trailerOf(space)).toBe(ID);
  writeCheck(space, 0, "10");
  if (state !== "open") {
    const set = saveRecord(space, inState(state));
    expect(set.code, set.err).toBe(0);
  }
  return space;
}

/** Each state the twin holds, and the state its concluding save sets. */
const MOVES: ReadonlyArray<readonly [string, string]> = [
  ["open", "stopped"],
  ["open", "done"],
  ["open", "dropped"],
  ["stopped", "open"],
  ["stopped", "done"],
  ["stopped", "dropped"],
  ["done", "done"],
];

describe.skipIf(SEQUENCES_OFF)("the concluding save from each state", () => {
  const steps: Array<[Origin, string, string]> = [];
  for (const origin of ["none", "path"] as const)
    for (const [from, to] of MOVES) steps.push([origin, from, to]);

  it.each(steps)(
    "with %s remote, from %s to %s: the save is taken and the twin holds the new state",
    (origin, from, to) => {
      const space = heldIn(origin, from);
      const extra = from === "done" ? ['landing: "merge it, the owner"'] : [];
      const concluded = saveRecord(space, inState(to, extra));
      expect(concluded.code, concluded.err).toBe(0);
      expect(savedText(space)).toContain(`state: ${to}`);
    },
    SEQUENCE_TIMEOUT,
  );

  // J-144 S4: the refusal holds on the change's own greenline/<id> branch too,
  // as on main with no remote and on a ground branch the proposal named.
  it.each<[Origin, string]>([
    ["none", "main"],
    ["path", GROUND],
    ["path", BRANCH],
  ])(
    "with %s remote on %s: a done record edited beyond its landing lines is refused, its landing words taken with their outcome",
    (origin, branch) => {
      const space = heldIn(origin, "done", branch);
      const edited = saveRecord(
        space,
        inState("done", ['landing: "merge it, the owner"', "skills: [frame, build]"]),
      );
      expect(edited.code).toBe(2);
      expect(edited.err).toContain(
        `change ${ID} is done, so ledger/${ID}.md changes only in its landing lines`,
      );
      expect(edited.err).toMatch(/; finished-record-alone, greenline's writer\n/);
      // The save that writes the landing line takes the landing's outcome with it (J-271, ruling 5).
      const answered = saveRecord(
        space,
        inState("done", [
          'landing: "merge it, the owner"',
          'outcome: "The shelf finds books, merged."',
        ]),
      );
      expect(answered.code, answered.err).toBe(0);
      expect(savedText(space)).toContain('landing: "merge it, the owner"');
      expect(savedText(space)).toContain('outcome: "The shelf finds books, merged."');
    },
    SEQUENCE_TIMEOUT,
  );

  /** The done change landed on main of a repository with a path remote: its ground branch fast-forwarded, no change open there. */
  function landedOnMain(clone: Clone = "default") {
    const space = heldIn("path", "done", GROUND, clone);
    expect(checkout(space, "main").code).toBe(0);
    expect(space.git("merge", "--quiet", "--ff-only", GROUND).code).toBe(0);
    return space;
  }

  // J-145 S2: a done change's check rerun after the close is saved under the change's folder.
  it.each<[string, () => ReturnType<typeof heldIn>]>([
    ["main with a remote, no change open", landedOnMain],
    ["main with no remote, no change open", () => heldIn("none", "done")],
    ["a ground branch", () => heldIn("path", "done", GROUND)],
    ["the change's own branch", () => heldIn("path", "done", BRANCH)],
  ])(
    "on %s: a done change's check fact saved under its folder",
    (_where, made) => {
      const space = made();
      writeCheck(space, 0, "11");
      const fact = save(space.root);
      expect(fact.code, fact.err).toBe(0);
      expect(fact.out).toContain(`ledger/${ID}/checks/`);
    },
    SEQUENCE_TIMEOUT,
  );

  // J-228 S1, the run j217c-roster-use F13: the interface check's path index goes with the change's record.
  it.each<[string, () => ReturnType<typeof heldIn>]>([
    ["main with no remote, a strict clone", () => heldIn("none", "done", "main", "strict")],
    ["main with no remote, a default clone", () => heldIn("none", "done")],
    ["the change's own branch", () => heldIn("path", "done", BRANCH)],
  ])(
    "on %s: the done record's landing words saved with the interface home's path index",
    (_where, made) => {
      const space = made();
      space.write("ledger/interface/paths.json", '{ "generatedBy": "greenline check" }\n');
      space.write(RECORD, inState("done", ['landing: "declined: leave the branch"']));
      const carried = save(space.root);
      expect(carried.code, carried.err).toBe(0);
      expect(carried.out).toContain("ledger/interface/paths.json");
      expect(savedRecord(space.root, ID)).toContain("declined: leave the branch");
    },
    SEQUENCE_TIMEOUT,
  );
});
