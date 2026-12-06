/**
 * The careful frame's corrections C4 and 2 (J-223 S1): a ticket's frame is its planning
 * change's, with no door left open, on each harness.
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
import { save } from "../../helpers/records.ts";

cleanUpSandboxes();

describe.each(["claude-code", "codex"])(
  "J-223 S1 correction C4: a ticket's frame is its planning change's, on %s",
  (harness) => {
    const TICKET = "2026-11-10-loans-export-t1";
    const PLAN_LINE = "plan: 2026-10-01-loans";
    const planning = (confirmed?: string): string =>
      recordText("careful", WHOLE_FRAME, confirmed).replace(
        "state: open",
        `state: open\n${PLAN_LINE}`,
      );
    const ticket = [
      "---",
      "mode: careful",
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
    const ticketRecord = `ledger/${TICKET}.md`;

    function planned(confirm: boolean): Space {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      writeRecord(space, harness, planning());
      if (confirm) {
        end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
        ask(space, harness, CONFIRM);
        writeRecord(space, harness, planning(CONFIRM));
        commitAll(space, "the planning change's confirmed frame", RECORD);
      }
      ask(space, harness, "Open the first ticket.");
      expect(beforeWrite(space, harness, ticketRecord, ticket).code).toBe(0);
      space.write(ticketRecord, ticket);
      return space;
    }

    it("opens the ticket's writes and commits on its planning change's confirmed frame, no confirmation of its own", () => {
      const space = planned(true);
      expect(writeCode(space, harness).code).toBe(0);
      space.write("src/shelf.js", "export class Shelf { loansCsv() {} }\n");
      space.git("add", "--", ticketRecord, "src/shelf.js");
      expect(preCommit(space)).toEqual({ code: 0, err: "" });
    });

    it("refuses the ticket's code while its planning change's frame is not confirmed, naming that record", () => {
      const space = planned(false);
      const refused = writeCode(space, harness);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain(
        `the frame is its planning change's, ledger/${ID}.md, and the frame is whole and its restatement has not been put to the owner`,
      );
    });
  },
);

describe.each(["claude-code", "codex"])(
  "J-223 S1 correction 2, C4: a ticket's frame with no door left open, on %s",
  (harness) => {
    const TICKET = "2026-11-10-loans-export-t1";
    const TICKET_RECORD = `ledger/${TICKET}.md`;
    const PLAN_LINE = "plan: 2026-10-01-loans";
    const withLines = (text: string, ...lines: string[]): string =>
      text.replace("state: open", ["state: open", ...lines].join("\n"));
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

    it("input 1: holds a careful record that names a plan no record leads, naming the cure at both doors", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      laid(space, RECORD, withLines(recordText("careful", LOANS_FRAME), PLAN_LINE, "ticket: T9"));
      const refused = writeCode(space, harness);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain("the ticket's planning change is not found");
      expect(refused.err).toContain(
        `write the plan line on the planning change's record, or take the plan and ticket lines out of ledger/${ID}.md so the change owes its own frame`,
      );
      expect(codeCommit(space, RECORD).err).toContain("the ticket's planning change is not found");
      // The second cure: the lines out, the change owes its own frame.
      laid(space, RECORD, recordText("careful", LOANS_FRAME));
      expect(writeCode(space, harness).err).toContain(
        "the frame is not whole: the careful frame leaves",
      );
    });

    it("input 1, the first cure: the plan line on a confirmed careful planning record opens the ticket", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      laid(space, RECORD, withLines(recordText("careful", WHOLE_FRAME), PLAN_LINE));
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      ask(space, harness, CONFIRM);
      laid(space, RECORD, withLines(recordText("careful", WHOLE_FRAME, CONFIRM), PLAN_LINE));
      commitAll(space, "the planning change's confirmed frame", RECORD);
      laid(space, TICKET_RECORD, ticketOf("careful"));
      expect(writeCode(space, harness).code).toBe(0);
      expect(codeCommit(space, TICKET_RECORD)).toEqual({ code: 0, err: "" });
    });

    it("input 2: refuses at the save a confirmed line on a careful ticket's record, and never settles one beside a ticket line", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      const lined = withLines(recordText("careful", WHOLE_FRAME, CAREFUL), PLAN_LINE, "ticket: T9");
      space.write(RECORD, lined);
      const ticketed = save(space.root);
      expect(ticketed.code).toBe(2);
      expect(ticketed.err).toContain(
        "a ticket's record holds no confirmed line: its frame is its planning change's",
      );
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      space.write(RECORD, recordText("careful", WHOLE_FRAME, CAREFUL));
      expect(save(space.root).err).toContain(
        `the confirmed line quotes "${CAREFUL}", said before the restatement was put to the owner`,
      );
    });

    it("input 3: a stand-in planning record that names no plan holds a ticket of any mode while it is careful and unconfirmed", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      laid(space, RECORD, recordText("careful", WHOLE_FRAME));
      laid(space, TICKET_RECORD, ticketOf("regular"));
      const refused = writeCode(space, harness);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain(`the frame is its planning change's, ledger/${ID}.md, and`);
      expect(codeCommit(space, TICKET_RECORD).err).toContain(
        `the frame is its planning change's, ledger/${ID}.md`,
      );
    });

    it("input 3, a stand-in never opens: a careful ticket under a confirmed stand-in is held as not found", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      laid(space, RECORD, recordText("careful", WHOLE_FRAME));
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      ask(space, harness, CONFIRM);
      laid(space, RECORD, recordText("careful", WHOLE_FRAME, CONFIRM));
      laid(space, TICKET_RECORD, ticketOf("careful"));
      expect(writeCode(space, harness).err).toContain("the ticket's planning change is not found");
    });

    it("input 4: of two records that name the plan, an unconfirmed careful one holds, named", () => {
      const space = sandbox();
      const SECOND = "2026-11-10-zz-loans-plan";
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      laid(space, RECORD, withLines(recordText("regular", WHOLE_FRAME), PLAN_LINE));
      laid(space, `ledger/${SECOND}.md`, withLines(recordText("careful", WHOLE_FRAME), PLAN_LINE));
      laid(space, TICKET_RECORD, ticketOf("careful"));
      const refused = writeCode(space, harness);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain(`the frame is its planning change's, ledger/${SECOND}.md, and`);
      expect(codeCommit(space, TICKET_RECORD).err).toContain(`ledger/${SECOND}.md`);
    });

    it("input 5 (correction 3): a dropped planning record that is careful and unconfirmed holds the ticket by name, with the cure", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      laid(
        space,
        RECORD,
        withLines(recordText("careful", WHOLE_FRAME), PLAN_LINE)
          .replace("state: open", "state: dropped")
          .replace(/next: .*\n/, "next: none\n"),
      );
      laid(space, TICKET_RECORD, ticketOf("careful"));
      const cure = `which is dropped and holds no confirmation: take the plan and ticket lines out of ledger/${TICKET}.md so the change owes its own frame`;
      expect(writeCode(space, harness).err).toContain(
        `the frame is its planning change's, ledger/${ID}.md, ${cure}`,
      );
      expect(codeCommit(space, TICKET_RECORD).err).toContain(cure);
    });

    it("input 5 (correction 3): a dropped planning record that is confirmed leaves a careful ticket held as not found", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, CAREFUL);
      laid(space, RECORD, withLines(recordText("careful", WHOLE_FRAME), PLAN_LINE));
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      ask(space, harness, CONFIRM);
      laid(
        space,
        RECORD,
        withLines(recordText("careful", WHOLE_FRAME, CONFIRM), PLAN_LINE)
          .replace("state: open", "state: dropped")
          .replace(/next: .*\n/, "next: none\n"),
      );
      laid(space, TICKET_RECORD, ticketOf("careful"));
      expect(writeCode(space, harness).err).toContain("the ticket's planning change is not found");
      expect(codeCommit(space, TICKET_RECORD).err).toContain(
        "the ticket's planning change is not found",
      );
    });

    it("what stays: a ticket below careful whose plan only a dropped record below careful names is a change at its own mode", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, "Use regular.");
      laid(
        space,
        RECORD,
        withLines(recordText("regular", WHOLE_FRAME), PLAN_LINE)
          .replace("state: open", "state: dropped")
          .replace(/next: .*\n/, "next: none\n"),
      );
      laid(space, TICKET_RECORD, ticketOf("regular"));
      expect(writeCode(space, harness).err).not.toContain(RULE);
    });
  },
);
