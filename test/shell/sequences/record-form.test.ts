/**
 * The close refused over a record that breaks its forms (J-149 S1, S3; the
 * ledger guide, "The sections" and "Planned work"), walked on real git with
 * greenline's hooks: a frame question left with neither an answer nor
 * `answer: open` holds `done`, the record-form rule named; marked open, the
 * close goes through. Since J-249 the writer holds the rule at the save
 * (ruling 17), and a save takes every file of the records folder, a plan's
 * edits with it, so no plan edit is left outside a close.
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  cleanUp,
  ID,
  outcomeOf,
  saveRecord,
  SEQUENCE_TIMEOUT,
  SEQUENCES_OFF,
  workspace,
  writeCheck,
} from "../../helpers/sequence-workspace.ts";

afterAll(cleanUp);

/**
 * A regular record whose frame holds one question in the list form, its
 * lines given: a written frame holds the list, and a done one keeps every
 * section its mode runs, its review citing its one report (J-271, ruling 2).
 */
function record(state: readonly string[], question: readonly string[]): string {
  const done = state.includes("state: done");
  return [
    "---",
    "mode: regular",
    'why: "the shelf finds books by author"',
    "choice: accepted",
    ...state,
    ...outcomeOf(["choice: accepted", ...state]),
    ...(done ? ["agents: 2", "rounds: 0", 'starts: ["review 1"]'] : []),
    "---",
    "",
    "## frame",
    "",
    "- Q1 [scope] Does it find archived books?",
    ...question,
    "",
    ...(done
      ? [
          "## plan",
          "",
          "The shelf's index by author.",
          "",
          "## anticipate",
          "",
          "none at regular",
          "",
          "## build",
          "",
          "The index and the search.",
          "",
          "## review",
          "",
          `[review 1](${ID}/review-1.md) found nothing.`,
          "",
          "## verify",
          "",
          "The search finds the author's books.",
          "",
        ]
      : []),
    "## close",
    "",
    "the checks green",
    "",
  ].join("\n");
}

/** The review's one report in the change's folder, which a done record's review section cites. */
function reviewed(space: ReturnType<typeof workspace>): void {
  space.write(`ledger/${ID}/review-1.md`, "# review 1\n\nNo findings.\n");
}

describe.skipIf(SEQUENCES_OFF)(
  "the record lint at the close's save, on main with no remote",
  () => {
    it(
      "refuses done over an unanswered frame question with one line naming it, and takes it marked open",
      () => {
        const space = workspace("none");
        expect(saveRecord(space, record(["state: open"], [])).code).toBe(0);
        writeCheck(space, 0, "10");
        reviewed(space);
        const refused = saveRecord(
          space,
          record(["state: done", "next: none"], ["  - proposed: no", "  - decided: owner"]),
        );
        expect(refused.code).toBe(2);
        expect(refused.err).toContain(
          `change ${ID} is not done while its record breaks its form: frame question Q1 holds no answer`,
        );
        expect(refused.err).toContain("; record-form, greenline's writer");
        const taken = saveRecord(
          space,
          record(
            ["state: done", "next: none"],
            ["  - proposed: no", "  - answer: open", "  - decided: owner"],
          ),
        );
        expect(taken.code, taken.err).toBe(0);
      },
      SEQUENCE_TIMEOUT,
    );

    it(
      "J-173 S1 refuses done while the record links neither its visuals nor the interface check's runs, and takes it linked",
      () => {
        const space = workspace("none");
        const answered = ["  - answer: no", "  - decided: owner"];
        expect(saveRecord(space, record(["state: open"], answered)).code).toBe(0);
        // What the hooks and the check wrote in the change's folder: the links file and one run.
        space.write(
          `ledger/${ID}/visuals.json`,
          `${JSON.stringify({ generatedBy: "greenline event", change: ID, visuals: [{ id: `${ID}/capture-home`, title: "Capture of /", file: null, manifest: `visuals/${ID}/capture-home.visual.json` }] })}\n`,
        );
        space.write(
          `ledger/${ID}/interface/20261031T130840811Z-5e65f4.json`,
          `${JSON.stringify({ generatedBy: "greenline check interface" })}\n`,
        );
        writeCheck(space, 0, "10");
        reviewed(space);
        const done = record(["state: done", "next: none"], answered);
        const refused = saveRecord(space, done);
        expect(refused.code).toBe(2);
        expect(refused.err).toContain(
          `change ${ID} is not done while its record breaks its form: the done record does not link its visuals`,
        );
        expect(refused.err).toContain("; record-form, greenline's writer");
        const linked = done.replace(
          "the checks green\n",
          `the checks green\n\n[visuals](${ID}/visuals.json), [interface check](${ID}/interface/)\n`,
        );
        const taken = saveRecord(space, linked);
        expect(taken.code, taken.err).toBe(0);
      },
      SEQUENCE_TIMEOUT,
    );

    it(
      "refuses done while the close says a mark waits that the marks files hold closed, or names a floor finding with no ruling (J-148 S3)",
      () => {
        const space = workspace("none");
        const answered = ["  - answer: no", "  - decided: owner"];
        expect(saveRecord(space, record(["state: open"], answered)).code).toBe(0);
        writeCheck(space, 0, "10");
        reviewed(space);
        const done = ["state: done", "next: none"];
        const said = (marks: string, more = ""): string =>
          record(done, answered).replace(
            "the checks green\n",
            `the checks green\n- ${marks}\n${more}`,
          );
        // No mark stands open in the marks files: a close that says one waits is refused.
        const waiting = saveRecord(space, said("marks: 1 open on /settings"));
        expect(waiting.code).toBe(2);
        expect(waiting.err).toContain(
          `the close section's marks line says "marks: 1 open on /settings", and the marks files say "marks: none open"`,
        );
        // A floor finding the record names with no ruling is refused too.
        const floor = saveRecord(
          space,
          said("marks: none open", "\n## Interface\n\n- floor target-size at the remove button\n"),
        );
        expect(floor.code).toBe(2);
        expect(floor.err).toContain(
          "the floor finding target-size at the remove button has no ruling",
        );
        expect(floor.err).toContain("; record-form, greenline's writer");
        // The status's line copied, the owner's ruling written: the close goes through.
        const taken = saveRecord(
          space,
          said(
            "marks: none open",
            '\n## Interface\n\n- floor target-size at the remove button: waived, "a dense table, keep it"\n',
          ),
        );
        expect(taken.code, taken.err).toBe(0);
      },
      SEQUENCE_TIMEOUT,
    );
  },
);
