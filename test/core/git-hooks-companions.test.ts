/**
 * A finished record changes only in its landing lines or goes back to open
 * (J-249, ruling 17 as amended on 2026-11-23): the writer refuses any other
 * edit to a record the twin holds done or dropped, its deletion among them, where git's pre-commit refused a finished record committed
 * beside code (J-144 S4, J-228 S1), since no record rides in a code commit.
 */
import { describe, expect, it } from "vitest";
import { finishedEditVerdict } from "../../src/core/git-hooks.ts";

const ID = "2026-11-10-settings";
const record = (state: string, extra: readonly string[] = []): string =>
  ["---", "mode: quick", `state: ${state}`, ...extra, "---", "", "## close", "", "done", ""].join(
    "\n",
  );

describe("J-249 S1 a finished record changes only in its landing lines or goes back to open", () => {
  it("admits an edit of a done or dropped record's landing lines alone", () => {
    expect(
      finishedEditVerdict(ID, record("done"), record("done", ['landing: "Yes, push it."'])),
    ).toEqual({ kind: "allow" });
    expect(finishedEditVerdict(ID, record("dropped"), record("dropped"))).toEqual({
      kind: "allow",
    });
  });

  it("admits a finished record set back open, as the landing sets it after a red merged result or a concluded merge", () => {
    expect(
      finishedEditVerdict(ID, record("done"), record("open", ['next: "close: the merge is red"'])),
    ).toEqual({ kind: "allow" });
    expect(finishedEditVerdict(ID, record("dropped"), record("open"))).toEqual({ kind: "allow" });
  });

  it("refuses a save that deletes a finished record, with its rule", () => {
    const refused = finishedEditVerdict(ID, record("done"), undefined);
    expect(refused.kind).toBe("refuse");
    expect(JSON.stringify(refused)).toContain(
      `change ${ID} is done, so ledger/${ID}.md is not deleted`,
    );
    expect(JSON.stringify(refused)).toContain("; finished-record-alone");
  });

  it("refuses any other edit to a finished record, with its rule", () => {
    const refused = finishedEditVerdict(
      ID,
      record("done"),
      record("done", ['next: "build: more"']),
    );
    expect(refused.kind).toBe("refuse");
    expect(JSON.stringify(refused)).toContain(
      `change ${ID} is done, so ledger/${ID}.md changes only in its landing lines`,
    );
    expect(JSON.stringify(refused)).toContain("; finished-record-alone");
  });

  it("J-271 S1 names state: open as the way to mend a finished record in its refusal (ruling 4)", () => {
    const refused = finishedEditVerdict(ID, record("done"), record("done", ["skills: [build]"]));
    expect(refused.kind).toBe("refuse");
    expect(JSON.stringify(refused)).toContain(
      "to mend anything else, set state: open in the record, save it, mend it and set it done again, which every done door reads again",
    );
  });

  it("J-271 S1 admits the save that writes the landing line with its outcome and the close section's sentence on the landing, and nothing else (ruling 5)", () => {
    const closed = (lines: readonly string[], close: string): string =>
      [
        "---",
        "mode: quick",
        "state: done",
        'outcome: "The search finds books by author."',
        ...lines,
        "---",
        "",
        "## build",
        "",
        "The search.",
        "",
        "## close",
        "",
        close,
        "",
      ]
        .join("\n")
        .replace(/^outcome: .*\n(outcome: .*)$/m, "$1");
    const before = closed(
      [],
      "No ADR needed; the checks green. The landing offered: merge into main.",
    );
    const answered = closed(
      [
        'outcome: "The search finds books by author, merged."',
        'landing: "merge into main: Merge it."',
      ],
      "No ADR needed; the checks green. Merged into main on the owner's words, checked at the merge.",
    );
    expect(finishedEditVerdict(ID, before, answered)).toEqual({ kind: "allow" });
    // A declined answer rewrites the close's sentence on the landing too.
    expect(
      finishedEditVerdict(
        ID,
        before,
        closed(
          ['landing: "declined: Leave the branch."'],
          "No ADR needed; the checks green. The landing declined: the branch left.",
        ),
      ),
    ).toEqual({ kind: "allow" });
    // The outcome or the close's other sentences move in no save that leaves the landing line as it stood.
    expect(
      finishedEditVerdict(
        ID,
        before,
        closed(
          ['outcome: "Another outcome."'],
          "No ADR needed; the checks green. The landing offered: merge into main.",
        ),
      ).kind,
    ).toBe("refuse");
    expect(
      finishedEditVerdict(
        ID,
        before,
        closed(
          ['landing: "merge into main: Merge it."'],
          "One ADR written; the checks green. Merged into main.",
        ),
      ).kind,
    ).toBe("refuse");
    // Nor any other section, beside the landing line.
    expect(
      finishedEditVerdict(
        ID,
        before,
        closed(
          ['landing: "merge into main: Merge it."'],
          "No ADR needed; the checks green. Merged into main.",
        ).replace("The search.", "The search, rebuilt."),
      ).kind,
    ).toBe("refuse");
  });

  it("J-271 S1 opens the landing's answer only on an answer the hooks read, and reads landing lines in the front matter alone", () => {
    const closed = (lines: readonly string[], close: string, body = ""): string =>
      [
        "---",
        "mode: quick",
        "state: done",
        ...lines,
        "---",
        "",
        "## build",
        "",
        `The search.${body}`,
        "",
        "## close",
        "",
        close,
        "",
      ].join("\n");
    const before = closed(['outcome: "The search."'], "The landing offered: merge into main.");
    const moved = (lines: readonly string[], body = ""): string =>
      closed(['outcome: "Another outcome."', ...lines], "Merged into main.", body);
    // A placeholder answers nothing, so the outcome stays as it was.
    expect(finishedEditVerdict(ID, before, moved(['landing: "<the owner\'s words>"'])).kind).toBe(
      "refuse",
    );
    // A landing line requoted is the same answer.
    const said = closed(['outcome: "The search."', "landing: Merge."], "The landing offered.");
    expect(
      finishedEditVerdict(
        ID,
        said,
        closed(['outcome: "Another outcome."', 'landing: "Merge."'], "Merged."),
      ).kind,
    ).toBe("refuse");
    // Nor in another case or spacing, nor an answer declining with no words.
    expect(
      finishedEditVerdict(
        ID,
        said,
        closed(['outcome: "Another outcome."', 'landing: "merge.  "'], "Merged."),
      ).kind,
    ).toBe("refuse");
    expect(finishedEditVerdict(ID, before, moved(['landing: "declined:"'])).kind).toBe("refuse");
    // A line of a section that starts like a landing line is the section's, never the landing's.
    expect(finishedEditVerdict(ID, before, `${before}landed: the verify never ran\n`).kind).toBe(
      "refuse",
    );
    expect(finishedEditVerdict(ID, before, moved([], "\nlanding: z")).kind).toBe("refuse");
    // A declined answer is an answer: it takes the outcome and the close's sentence with it.
    expect(
      finishedEditVerdict(
        ID,
        before,
        closed(
          ['outcome: "The search, the branch left."', 'landing: "declined: Leave the branch."'],
          "The landing declined.",
        ),
      ),
    ).toEqual({ kind: "allow" });
  });

  it("reads a record the twin does not hold finished, or holds nowhere, as free to change", () => {
    expect(finishedEditVerdict(ID, record("open"), record("done"))).toEqual({ kind: "allow" });
    expect(finishedEditVerdict(ID, undefined, record("done"))).toEqual({ kind: "allow" });
  });
});
