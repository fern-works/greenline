/**
 * J-271 S1, the done door, the finished record and the owner's words at the
 * writer, walked on real git with greenline's hooks: the save that sets a
 * record done refuses each error `greenline status` would raise on it, in
 * the status's words (ruling 2), the owner's planning mode below careful
 * among none of them (ruling 3); a done record goes back to open to be
 * mended, every done door reading it again (ruling 4); the save that writes
 * a done record's landing line takes its outcome and the close's sentence on
 * the landing (ruling 5), the owner's words matched after the line's base
 * (ruling 6); and an accepted choice holds the owner's yes (ruling 7).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { local, savedRecord } from "../../helpers/records.ts";
import {
  BRANCH,
  checkout,
  fixture,
  ID,
  opened,
  record,
  saveRecord,
  useShims,
  writeFact,
  type Fixture,
} from "./shared.ts";

useShims();

const DONE = ["choice: accepted", "state: done", "next: none"];

/** The owner's messages the hooks journaled for a session, one per line. */
function ownerSaid(space: Fixture, ...words: readonly string[]): void {
  const journal = local(space.root, "sessions");
  mkdirSync(journal, { recursive: true });
  writeFileSync(
    join(journal, "s1.owner.jsonl"),
    words
      .map(
        (said, at) =>
          `${JSON.stringify({ at: `2026-11-27T10:0${String(at)}:00.000Z`, words: said })}\n`,
      )
      .join(""),
  );
}

/** A change opened, built and checked green, its record open as last saved. */
function built(): Fixture {
  const space = opened();
  writeFact(space, ["node", "-e", "0"], 0, "10");
  return space;
}

describe("J-271 S1 the save that sets done holds the record to what the status calls an error (ruling 2)", () => {
  it("refuses done on a section the mode keeps missing, GL0402 in the status's words, and takes the record whole", () => {
    const space = built();
    // j258c-situation-1: a whole-file write dropped the anticipate section greenline open wrote.
    const missing = record(DONE).replace("## anticipate\n\nnone at quick\n\n", "");
    const refused = saveRecord(space, missing);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `change ${ID} is not done while greenline status would raise an error on ledger/${ID}.md: GL0402, the done change '${ID}' does not match what its mode asks of this record: the done record has no 'anticipate' section; its mode 'quick' does not run the step, and every mode keeps the whole record: write the section with the one line 'none at quick'`,
    );
    expect(refused.err).toContain("; record-form, greenline's writer");
    expect(savedRecord(space.root, ID)).toContain("state: open");
    const taken = saveRecord(space, record(DONE));
    expect(taken.code, taken.err).toBe(0);
    expect(savedRecord(space.root, ID)).toContain("state: done");
  });

  it("refuses done on a planning change below careful the agent took, GL0407, and takes the owner's own mode below it, a notice (ruling 3)", () => {
    const space = built();
    const refused = saveRecord(space, record([...DONE, "plan: 2026-10-01-login"]));
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `GL0407, the planning change '${ID}' runs under 'quick', and a planning change runs under careful`,
    );
    const owned = saveRecord(
      space,
      record(["choice: owner", "state: done", "next: none", "plan: 2026-10-01-login"]),
    );
    expect(owned.code, owned.err).toBe(0);
  });
});

describe("J-271 S1 a done record mended by going back to open, and the landing's answer (rulings 4 to 6)", () => {
  it("names state: open as the way to mend a done record, takes it set open and reads every done door again at the next done", () => {
    const space = built();
    expect(saveRecord(space, record(DONE)).code).toBe(0);
    const edited = saveRecord(space, record(DONE).replace("## build\n\nx", "## build\n\ny"));
    expect(edited.code).toBe(2);
    expect(edited.err).toContain(
      "to mend anything else, set state: open in the record, save it, mend it and set it done again",
    );
    expect(edited.err).toContain("; finished-record-alone, greenline's writer");
    const reopened = saveRecord(
      space,
      record(["choice: accepted", "state: open", 'next: "build: mend the search"']),
    );
    expect(reopened.code, reopened.err).toBe(0);
    // Set done again, the record is held to every done door once more.
    const again = saveRecord(space, record(DONE).replace("## verify\n\nx\n\n", ""));
    expect(again.code).toBe(2);
    expect(again.err).toContain("the done record has no 'verify' section its mode requires");
    const mended = saveRecord(space, record(DONE).replace("## build\n\nx", "## build\n\ny"));
    expect(mended.code, mended.err).toBe(0);
  });

  it("saves the owner's 'Merge it.' after the base with the outcome and the close's sentence on the landing, and refuses words no message holds", () => {
    const space = built();
    const close = (sentence: string, lines: readonly string[] = []): string =>
      record([...DONE, ...lines]).replace(
        "## close\n\nx",
        `## close\n\nNo ADR needed. ${sentence}`,
      );
    expect(saveRecord(space, close("The landing offered: merge into main.")).code).toBe(0);
    ownerSaid(space, "Merge it.");
    const answered = saveRecord(
      space,
      close("Merged into main on the owner's words.", [
        'landing: "merge into main: Merge it."',
        'outcome: "The retry waits for the deadline, merged into main."',
      ]),
    );
    expect(answered.code, answered.err).toBe(0);
    expect(savedRecord(space.root, ID)).toContain('landing: "merge into main: Merge it."');
    const unowned = saveRecord(
      space,
      close("Merged into main on the owner's words.", [
        'landing: "merge into main: Merge it now."',
        'outcome: "The retry waits for the deadline, merged into main."',
      ]),
    );
    expect(unowned.code).toBe(2);
    expect(unowned.err).toContain(
      `the landing line of ledger/${ID}.md says "Merge it now." after its base, merge into main:, which no message of the owner's holds; a line lifts an act only in the owner's own words, words that stand inside one message of theirs`,
    );
  });
});

describe("J-271 S1 the landing's answer on a done record keeps it whole (the fix cycle)", () => {
  it("holds the save that answers the landing to the record's form again, and a declined answer to the owner's words", () => {
    const space = built();
    expect(saveRecord(space, record(DONE)).code).toBe(0);
    ownerSaid(space, "Leave the branch.");
    const long = `outcome: "${"The retry waits for the deadline. ".repeat(8).trim()}"`;
    const overlong = saveRecord(
      space,
      record([...DONE, long, 'landing: "declined: Leave the branch."']),
    );
    expect(overlong.code).toBe(2);
    expect(overlong.err).toContain("; record-form, greenline's writer");
    const unsaid = saveRecord(space, record([...DONE, 'landing: "declined: Not now."']));
    expect(unsaid.code).toBe(2);
    expect(unsaid.err).toContain(
      `the landing line of ledger/${ID}.md declines the landing on "Not now.", which no message of the owner's holds`,
    );
    const declined = saveRecord(
      space,
      record([
        ...DONE,
        'outcome: "The retry waits for the deadline; the branch left."',
        'landing: "declined: Leave the branch."',
      ]),
    );
    expect(declined.code, declined.err).toBe(0);
  });

  it("J-290 ruling 3: refuses a deferral or a yes saved as a decline, saying what the door reads (j287c-two-clones N6)", () => {
    const space = built();
    expect(saveRecord(space, record(DONE)).code).toBe(0);
    ownerSaid(space, "Your call.", "Yes, go ahead.", "Stop there for now.");
    const deferred = saveRecord(space, record([...DONE, 'landing: "declined: Your call."']));
    expect(deferred.code).toBe(2);
    expect(deferred.err).toContain(
      `the landing line of ledger/${ID}.md declines the landing on "Your call.", and the owner's message that holds it leaves the choice to the agent; a declined line holds the owner's words that decline the landing, read in the newest message of theirs that holds them: words that leave the branch, refuse or put off the landing's act, open on a no or read as a stop; a deferral, a yes or an act's words decline nothing, so ask the owner and quote their words there before the save`,
    );
    expect(deferred.err).toContain("; owned-words, greenline's writer");
    const yes = saveRecord(space, record([...DONE, 'landing: "declined: Yes, go ahead."']));
    expect(yes.code).toBe(2);
    expect(yes.err).toContain("asks the merge, read as the owner's answer");
    const stopped = saveRecord(
      space,
      record([
        ...DONE,
        'outcome: "The retry waits for the deadline; the branch left."',
        'landing: "declined: Stop there for now."',
      ]),
    );
    expect(stopped.code, stopped.err).toBe(0);
  });

  it("holds the save that writes the landing line alone to the status's errors, a red check's among them", () => {
    const space = built();
    expect(saveRecord(space, record(DONE)).code).toBe(0);
    ownerSaid(space, "Merge it.");
    writeFact(space, ["node", "-e", "1"], 1, "11");
    const red = saveRecord(space, record([...DONE, 'landing: "merge into main: Merge it."']));
    expect(red.code).toBe(2);
    expect(red.err).toContain("GL0404");
    const empty = saveRecord(space, record([...DONE, 'landing: "declined:"']));
    expect(empty.code).toBe(2);
    expect(empty.err).toContain("declines the landing with no words");
  });
});

describe("J-271 S1 an accepted choice holds the owner's yes (ruling 7)", () => {
  it("refuses choice: accepted with no yes line, and a deferral as no yes", () => {
    const space = fixture();
    checkout(space, "-b", BRANCH);
    ownerSaid(space, "Your call.");
    const open = record(["choice: accepted", "state: open"]);
    const bare = saveRecord(space, open.replace(/^yes: .*\n/m, ""));
    expect(bare.code).toBe(2);
    expect(bare.err).toContain(
      "the change waits for the owner's yes: the record says choice: accepted with no yes line",
    );
    expect(bare.err).toContain("; owner-yes, greenline's writer");
    const deferred = saveRecord(space, open.replace(/^yes: .*$/m, 'yes: "Your call."'));
    expect(deferred.code).toBe(2);
    expect(deferred.err).toContain(
      `the yes line quotes "Your call.", and the owner's message that holds it reads as no yes`,
    );
  });
});
