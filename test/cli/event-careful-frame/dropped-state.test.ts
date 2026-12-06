/**
 * The careful frame's correction 3 and F1 (J-223 S1): a dropped state opens nothing, on each
 * harness. F2, the commit reading the records as the code's index carries them, left with
 * J-249: no record rides in a code commit, and the doors read the records folder.
 */
import { describe, expect, it } from "vitest";
import {
  cleanUpSandboxes,
  ask,
  beforeWrite,
  CAREFUL,
  commitAll,
  CONFIRM,
  end,
  framed,
  preCommit,
  RECORD,
  recordText,
  REQUEST,
  sandbox,
  type Space,
  WHOLE_FRAME,
  writeCode,
  writeRecord,
} from "./shared.ts";
import { save } from "../../helpers/records.ts";

cleanUpSandboxes();

describe.each(["claude-code", "codex"])(
  "J-223 S1 correction 3, F1 and F2: a dropped state opens nothing, and the commit reads what it carries, on %s",
  (harness) => {
    const TICKET = "2026-11-10-loans-export-t1";
    const TICKET_RECORD = `ledger/${TICKET}.md`;
    const PLAN_LINE = "plan: 2026-10-01-loans";
    const DROPPED = "the change is dropped and its frame was never confirmed";
    const dropped = (text: string): string =>
      text.replace("state: open", "state: dropped").replace(/next: .*\n/, "next: none\n");
    const withPlan = (text: string): string =>
      text.replace("state: open", `state: open\n${PLAN_LINE}`);
    const ticketOf = (mode: string): string =>
      [
        "---",
        `mode: ${mode}`,
        "choice: owner",
        'why: "Export the open loans as CSV, the plan\'s first ticket."',
        "state: open",
        PLAN_LINE,
        "ticket: T1",
        "---",
        "",
        "## build",
        "",
        "The export's first test.",
        "",
      ].join("\n");
    const laid = (space: Space, path: string, text: string): void => {
      expect(beforeWrite(space, harness, path, text).code).toBe(0);
      space.write(path, text);
    };
    const codeCommit = (space: Space, ...records: string[]) => {
      space.write("src/shelf.js", "export class Shelf { loansCsv() {} }\n");
      space.git("add", "--", ...records, "src/shelf.js");
      return preCommit(space);
    };

    it("F1 inputs 1 and 2: a careful record set dropped before its confirmation is refused a write and a commit outside the homes, the cure a record-alone commit", () => {
      const space = framed(harness);
      laid(space, RECORD, dropped(recordText("careful", WHOLE_FRAME)));
      const refused = writeCode(space, harness);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain(DROPPED);
      expect(refused.err).toContain("make the other work a new change");
      expect(refused.err).not.toContain("put it to them");
      expect(codeCommit(space, RECORD).err).toContain(DROPPED);
    });

    it("F1 input 3: a confirmed line said before the ask, on a dropped record, is refused at the save; the drop alone is saved", () => {
      const space = framed(harness);
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      space.write(RECORD, dropped(recordText("careful", WHOLE_FRAME, CAREFUL)));
      const refused = save(space.root);
      expect(refused.code).toBe(2);
      expect(refused.err).toContain(
        `the change is dropped and its confirmed line quotes "${CAREFUL}"`,
      );
      space.write(RECORD, dropped(recordText("careful", WHOLE_FRAME)));
      expect(save(space.root).code).toBe(0);
    });

    it("F1: a careful change dropped after its confirmation writes and commits its taken-back code", () => {
      const space = framed(harness);
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      ask(space, harness, CONFIRM);
      writeRecord(space, harness, recordText("careful", WHOLE_FRAME, CONFIRM));
      commitAll(space, "the confirmed frame", RECORD);
      laid(space, RECORD, dropped(recordText("careful", WHOLE_FRAME, CONFIRM)));
      expect(writeCode(space, harness).code).toBe(0);
      expect(codeCommit(space, RECORD)).toEqual({ code: 0, err: "" });
    });

    it.each(["regular", "careful"])(
      "F1 input 4: a dropped careful planning record with no confirmation holds a %s ticket, naming the cure",
      (mode) => {
        const space = sandbox();
        ask(space, harness, REQUEST);
        ask(space, harness, CAREFUL);
        laid(space, RECORD, dropped(withPlan(recordText("careful", WHOLE_FRAME))));
        laid(space, TICKET_RECORD, ticketOf(mode));
        const cure = `take the plan and ticket lines out of ledger/${TICKET}.md so the change owes its own frame`;
        const refused = writeCode(space, harness);
        expect(refused.code).not.toBe(0);
        expect(refused.err).toContain(cure);
        expect(codeCommit(space, TICKET_RECORD).err).toContain(cure);
      },
    );
  },
);
