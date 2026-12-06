/**
 * The careful frame's before-write door on each harness, the ask noted at a question tool's call
 * and status's notice of the frame's gaps (J-223 S1, the run j217t-frame-nodes's case told in
 * `./shared.ts`).
 */
import { describe, expect, it } from "vitest";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import {
  cleanUpSandboxes,
  ask,
  CAREFUL,
  CONFIRM,
  end,
  fire,
  framed,
  ID,
  LOANS_FRAME,
  preCommit,
  RECORD,
  recordText,
  REQUEST,
  ROUND,
  RULE,
  sandbox,
  SESSION,
  type Space,
  WHOLE_FRAME,
  writeCode,
  writeRecord,
} from "./shared.ts";
import { save } from "../../helpers/records.ts";

cleanUpSandboxes();

describe.each(["claude-code", "codex"])(
  "J-223 S1 the before-write door at careful, on %s (j217t-frame-nodes)",
  (harness) => {
    it("refuses the code while the frame is not whole, naming the nodes the lint finds uncovered", () => {
      const space = framed(harness, LOANS_FRAME);
      const refused = writeCode(space, harness);
      expect(refused.code).not.toBe(0);
      // Claude Code's write tool names the absolute path, Codex's patch the path from the root.
      expect(refused.err).toMatch(
        /at careful nothing outside the change's homes is written before the owner confirms the frame: the write to \S*src\/shelf\.js lies outside the records folder and the change's working folder \S+\/, and /,
      );
      expect(refused.err).toContain(
        "the frame is not whole: the careful frame leaves 10 of the 12 subject nodes neither asked nor closed, purpose, scope, adjacent, journey, behaviour, security, performance, operations, verification and constraints",
      );
      expect(refused.err).toContain(`; ${RULE}, greenline's harness hook`);
    });

    it("refuses it while the whole frame's restatement has not been put, then while it was put and is unanswered", () => {
      const space = framed(harness);
      expect(writeCode(space, harness).err).toContain(
        "the frame is whole and its restatement has not been put to the owner: put it to them, by a card or in the reply that ends your turn, and wait for their words",
      );
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      writeRecord(space, harness, recordText("careful", WHOLE_FRAME));
      expect(writeCode(space, harness).err).toContain(
        "the restatement was put to the owner and they have not answered",
      );
    });

    it("refuses a confirmed line quoting words said before the ask, the answer to the proposal and an interview answer", () => {
      const space = framed(harness);
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      for (const words of [CAREFUL, ROUND]) {
        writeRecord(space, harness, recordText("careful", WHOLE_FRAME, words));
        expect(writeCode(space, harness).err).toContain(
          `the confirmed line quotes "${words}", said before the restatement was put to the owner`,
        );
      }
    });

    it("admits the code once the owner's words after the ask stand in the confirmed line, and git's pre-commit takes it", () => {
      const space = framed(harness);
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      ask(space, harness, CONFIRM);
      writeRecord(space, harness, recordText("careful", WHOLE_FRAME, CONFIRM));
      expect(writeCode(space, harness).code).toBe(0);
      space.write("src/shelf.js", "export class Shelf { loansCsv() {} }\n");
      space.git("add", "--", RECORD, "src/shelf.js");
      expect(preCommit(space)).toEqual({ code: 0, err: "" });
    });

    it("lets the save take the record before the confirmation, and refuses a staged code path at git's pre-commit", () => {
      const space = framed(harness);
      expect(save(space.root).code).toBe(0);
      space.write("src/shelf.js", "export class Shelf { loansCsv() {} }\n");
      space.git("add", "--", "src/shelf.js");
      const refused = preCommit(space);
      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain(
        "at careful nothing outside the change's homes is committed before the owner confirms the frame: the commit stages src/shelf.js, and the frame is whole and its restatement has not been put to the owner",
      );
      expect(refused.err).toContain(`; ${RULE}`);
    });

    it("refuses at the save a confirmed line said before the ask (J-249, ruling 15)", () => {
      const space = framed(harness);
      end(space, harness, "Here's what I now think you want: ... Yes / no / refine?");
      space.write(RECORD, recordText("careful", WHOLE_FRAME, CAREFUL));
      const refused = save(space.root);
      expect(refused.code).toBe(2);
      expect(refused.err).toContain(
        `the change waits for the owner's confirmation of the frame: the confirmed line quotes "${CAREFUL}", said before the restatement was put to the owner`,
      );
      expect(refused.err).toMatch(
        /; frame-confirmed, greenline's writer\ngreenline: the records folder is \S+\n$/,
      );
    });

    it("holds nothing at regular: the code goes on after the owner's choice, frame or none", () => {
      const space = sandbox();
      ask(space, harness, REQUEST);
      ask(space, harness, "Use regular.");
      writeRecord(space, harness, recordText("regular", LOANS_FRAME));
      expect(writeCode(space, harness).code).toBe(0);
      space.write("src/shelf.js", "export class Shelf { loansCsv() {} }\n");
      space.git("add", "--", RECORD, "src/shelf.js");
      expect(preCommit(space)).toEqual({ code: 0, err: "" });
    });
  },
);

describe("J-223 S1 the ask noted at a question tool's call, a card answered in the same turn counted", () => {
  it("notes the ask on Claude Code's question card before its answers are journaled, so its answer confirms", () => {
    const space = framed("claude-code");
    const card = fire(space, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: SESSION,
      tool_name: "AskUserQuestion",
      tool_use_id: "toolu_confirm",
      tool_input: {
        questions: [
          {
            header: "frame",
            question: "Here's what I now think you want: ... Is that right?",
            options: [
              { label: "Yes (Recommended)", description: "The restatement holds." },
              { label: "Refine", description: "Something is off." },
            ],
          },
        ],
      },
      tool_response: {
        answers: { "Here's what I now think you want: ... Is that right?": "Yes, that is it" },
      },
    });
    expect(card.code).toBe(0);
    writeRecord(space, "claude-code", recordText("careful", WHOLE_FRAME, "Yes, that is it"));
    expect(writeCode(space, "claude-code").code).toBe(0);
  });

  it("notes no ask while the frame is not whole, so a card's answer then never confirms", () => {
    const space = framed("claude-code", LOANS_FRAME);
    fire(space, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: SESSION,
      tool_name: "AskUserQuestion",
      tool_use_id: "toolu_round",
      tool_input: { questions: [{ header: "scope", question: "Open loans alone?", options: [] }] },
      tool_response: { answers: { "Open loans alone?": "Yes" } },
    });
    writeRecord(space, "claude-code", recordText("careful", WHOLE_FRAME, "Yes"));
    expect(writeCode(space, "claude-code").err).toContain(
      'the confirmed line quotes "Yes", said before the restatement was put to the owner',
    );
  });
});

describe("J-223 S1 status names the careful frame's gaps while the record is open", () => {
  it("names the nodes not covered as the record-form notice, and none once the frame is whole", () => {
    const status = (where: Space): string => {
      const writer = new RecordingWriter();
      runCli(["status", "--change", ID], writer.writer, "0.0.0-test", {
        cwd: where.root,
        version: "0.0.0-test",
        installation: fixtureInstallation(),
      });
      return `${writer.out}${writer.err}`;
    };
    const space = framed("codex", LOANS_FRAME);
    expect(status(space)).toContain(
      `correct the open change '${ID}''s record before done, which git's hooks refuse while it stands: the careful frame leaves 10 of the 12 subject nodes neither asked nor closed`,
    );
    writeRecord(space, "codex", recordText("careful", WHOLE_FRAME));
    expect(status(space)).not.toContain("the careful frame leaves");
  });
});
