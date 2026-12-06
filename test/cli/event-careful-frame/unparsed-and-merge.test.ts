/**
 * The careful frame's corrections C1 and C2 (J-223 S1): a careful record that does not parse
 * holds both doors on each harness, and a confirmed line is judged in a merge. Since J-249
 * no record rides in a code merge: the writer judges the line at its save, and the merge of
 * twins brings the record the merged branch's twin holds (J-253, owed from J-249).
 */
import { describe, expect, it } from "vitest";
import { save, savedRecord } from "../../helpers/records.ts";
import {
  cleanUpSandboxes,
  ask,
  CAREFUL,
  commitAll,
  CONFIRM,
  end,
  framed,
  ID,
  LOANS_FRAME,
  preCommit,
  RECORD,
  recordText,
  REQUEST,
  RULE,
  sandbox,
  type Space,
  WHOLE_FRAME,
  writeCode,
  writeRecord,
} from "./shared.ts";

cleanUpSandboxes();

describe.each(["claude-code", "codex"])(
  "J-223 S1 correction C1: a careful record that does not parse holds the doors, on %s",
  (harness) => {
    const unparsed: readonly (readonly [string, string])[] = [
      [
        "its why still the skeleton's placeholder",
        recordText("careful", WHOLE_FRAME).replace(
          'why: "Give the finance office a CSV of open loans for month-end close."',
          'why: "<why the change exists, in one line>"',
        ),
      ],
      [
        "an empty confirmed line",
        recordText("careful", WHOLE_FRAME).replace("state: open", 'state: open\nconfirmed: ""'),
      ],
      ["a heading repeated", `${recordText("careful", WHOLE_FRAME)}\n## frame\n\nagain\n`],
    ];

    it.each(unparsed)(
      "refuses a write outside the homes over %s, in the parser's words",
      (_what, text) => {
        const space = framed(harness);
        end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
        ask(space, harness, CONFIRM);
        writeRecord(space, harness, text);
        const refused = writeCode(space, harness);
        expect(refused.code).not.toBe(0);
        expect(refused.err).toContain(
          "the frame is not whole: the careful record does not parse, so its frame cannot be read: ",
        );
        expect(refused.err).toContain(`; ${RULE}, greenline's harness hook`);
      },
    );

    it("refuses at git's pre-commit a staged code path beside a careful record that does not parse", () => {
      const space = framed(harness);
      const [, text = ""] = unparsed[0] ?? [];
      space.write(RECORD, text);
      space.write("src/shelf.js", "export class Shelf { loansCsv() {} }\n");
      space.git("add", "--", RECORD, "src/shelf.js");
      const refused = preCommit(space);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain(
        "the careful record does not parse, so its frame cannot be read",
      );
    });

    it("leaves a regular record that does not parse to the doors that read it, never this rule", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, "Use regular.");
      writeRecord(
        space,
        harness,
        recordText("regular", LOANS_FRAME).replace(
          'why: "Give the finance office a CSV of open loans for month-end close."',
          'why: "<why the change exists, in one line>"',
        ),
      );
      expect(writeCode(space, harness).err).not.toContain(RULE);
    });
  },
);

describe("J-223 S1 correction C2: a confirmed line is judged in a merge (J-253, owed from J-249)", () => {
  /** The change's branch with its whole careful record saved and a commit bound to it, and main moved on since. */
  function diverged(): Space {
    const space = framed("claude-code");
    space.write("src/shelf.js", "export class Shelf { open() {} }\n");
    commitAll(space, "the record", RECORD, "src/shelf.js");
    space.git("checkout", "--quiet", "main");
    space.write("README.md", "The shelf.\n");
    space.git("add", "README.md");
    space.git("commit", "--quiet", "--no-verify", "-m", "readme");
    space.git("checkout", "--quiet", `greenline/${ID}`);
    return space;
  }

  it("refuses a confirmed line written into the record during a merge of the base, the words said before the ask", () => {
    const space = diverged();
    end(space, "claude-code", "Here's what I now think you want: ... Yes / no / refine?");
    space.git("merge", "--quiet", "--no-ff", "--no-commit", "main");
    space.write(RECORD, recordText("careful", WHOLE_FRAME, CAREFUL));
    const refused = save(space.root);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `the change waits for the owner's confirmation of the frame: the confirmed line quotes "${CAREFUL}", said before the restatement was put to the owner`,
    );
  });

  it("lets a merge through that brings the record with the line the merged branch's twin holds", () => {
    const space = diverged();
    space.git("checkout", "--quiet", "-b", "confirmed-side");
    space.write(RECORD, recordText("careful", WHOLE_FRAME, CONFIRM));
    space.write("src/shelf.js", "export class Shelf { open() {} confirmed() {} }\n");
    commitAll(space, "the confirmation", RECORD, "src/shelf.js");
    space.git("checkout", "--quiet", `greenline/${ID}`);
    space.git("merge", "--quiet", "--no-ff", "-m", "merge the confirmation", "confirmed-side");
    const merged = save(space.root);
    expect(merged.code, merged.err).toBe(0);
    expect(savedRecord(space.root, ID)).toContain(`confirmed: "${CONFIRM}"`);
  });

  it("lets a merge of the base through with no confirmed line written, as before", () => {
    const space = diverged();
    space.git("merge", "--quiet", "--no-ff", "-m", "merge main", "main");
    const merged = save(space.root);
    expect(merged.code, merged.err).toBe(0);
  });
});
