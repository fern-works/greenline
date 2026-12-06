import { describe, expect, it } from "vitest";
import { recordHasYes, recordOfPath } from "../../../src/core/remote.ts";

/**
 * The door a twin passes before it leaves (J-254, rulings 3 and 16): a
 * record holds its owner's yes only where its choice is the owner's, a
 * standing one the proceed setting admits, or an accepted proposal with the
 * owner's words quoted; never the skeleton's placeholder, which the walk on
 * the candidate found read as a yes.
 */
const record = (lines: readonly string[]): string =>
  ["---", "mode: regular", ...lines, 'why: "x"', "state: open", "---", ""].join("\n");
const never = (): boolean => false;
const regular = (mode: string | undefined): boolean => mode === "regular";

describe("J-254 S1 the door's reading of the owner's yes", () => {
  it("reads the owner's choice, an admitted standing choice and a quoted yes", () => {
    expect(recordHasYes("change", record(["choice: owner"]), never)).toBe(true);
    expect(recordHasYes("change", record(["choice: standing"]), regular)).toBe(true);
    expect(recordHasYes("change", record(["choice: standing"]), never)).toBe(false);
    expect(
      recordHasYes("change", record(["choice: accepted", 'yes: "Yes, go ahead"']), never),
    ).toBe(true);
  });

  it("reads no yes in an accepted proposal with no words, the skeleton's placeholder, or a record that does not read", () => {
    expect(recordHasYes("change", record(["choice: accepted"]), never)).toBe(false);
    expect(
      recordHasYes(
        "change",
        record([
          "choice: accepted",
          'yes: "<the owner\'s words that answered the proposal, as they said them; leave the line out unless the choice is accepted>"',
        ]),
        never,
      ),
    ).toBe(false);
    expect(recordHasYes("change", record(['choice: "<owner, accepted or standing>"']), never)).toBe(
      false,
    );
    expect(recordHasYes("change", "no front matter", never)).toBe(false);
    expect(recordHasYes("discussion", "---\nidea: x\nstate: open\n---\n", never)).toBe(false);
    // A discussion past open holds the yes only with the owner's words line (ruling 30).
    expect(recordHasYes("discussion", "---\nidea: x\nstate: parked\n---\n", never)).toBe(false);
    expect(
      recordHasYes(
        "discussion",
        '---\nidea: x\nstate: parked\nwords: "<the owner\'s words>"\n---\n',
        never,
      ),
    ).toBe(false);
    expect(
      recordHasYes("discussion", '---\nidea: x\nstate: parked\nwords: "Park it"\n---\n', never),
    ).toBe(true);
  });

  it("ties a change's folder, plan and pictures to its record, and the knowledge to none", () => {
    const id = "2026-11-25-limit-logins";
    for (const path of [
      `ledger/${id}.md`,
      `ledger/${id}/shown.patch`,
      `plans/${id}/plan.md`,
      `visuals/${id}/a.svg`,
    ])
      expect(recordOfPath(path)).toEqual({ kind: "change", id });
    expect(recordOfPath(`ledger/discussions/${id}.md`)).toEqual({ kind: "discussion", id });
    for (const path of [
      "pairing.json",
      "visuals/atlas/pages/a.json",
      "DECISIONS.md",
      "ledger/interface/marks.json",
    ])
      expect(recordOfPath(path)).toBeUndefined();
  });
});
