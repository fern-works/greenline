/**
 * The careful frame's correction C3 (J-223 S1): the ask noted for a change on a worktree
 * ground, on each harness.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cleanUpSandboxes,
  ask,
  beforeWrite,
  CAREFUL,
  CONFIRM,
  end,
  fire,
  ID,
  RECORD,
  recordText,
  REQUEST,
  sandbox,
  SESSION,
  type Space,
  WHOLE_FRAME,
  writtenAt,
} from "./shared.ts";

cleanUpSandboxes();

describe.each(["claude-code", "codex"])(
  "J-223 S1 correction C3: the ask noted for a change on a worktree ground, on %s",
  (harness) => {
    const WT = `.worktrees/${ID}`;

    /** The main checkout the session runs in, and the change's worktree of its own. */
    interface Grounded {
      readonly main: Space;
      readonly work: Space;
    }

    /** The change on a worktree of its own, the session in the main checkout on main; quiet, its record laid with no tool of the session's. */
    function grounded(quiet = false): Grounded {
      const main = sandbox();
      main.git("checkout", "--quiet", "main");
      main.write(".git/info/exclude", ".worktrees/\n");
      main.git("worktree", "add", "--quiet", WT, `greenline/${ID}`);
      const work: Space = {
        ...main,
        root: join(main.root, WT),
        write: (path: string, text: string): void => {
          const file = writtenAt(main.root, `${WT}/${path}`);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, text);
        },
      };
      ask(main, harness, REQUEST);
      ask(main, harness, CAREFUL);
      const text = recordText("careful", WHOLE_FRAME);
      if (!quiet) {
        const wrote = beforeWrite(main, harness, `${WT}/${RECORD}`, text);
        expect(wrote.code, wrote.err).toBe(0);
      }
      work.write(RECORD, text);
      return { main, work };
    }

    const workCode = (main: Space) =>
      beforeWrite(main, harness, `${WT}/src/shelf.js`, "export class Shelf { loansCsv() {} }\n");

    it("refuses the worktree's code before the owner's words after the ask, and opens it after", () => {
      const { main, work } = grounded();
      expect(workCode(main).err).toContain("its restatement has not been put to the owner");
      end(main, harness, "Here's what I now think you want: ... Yes / no / refine?");
      ask(main, harness, CONFIRM);
      const text = recordText("careful", WHOLE_FRAME, CONFIRM);
      {
        const wrote = beforeWrite(main, harness, `${WT}/${RECORD}`, text);
        expect(wrote.code, wrote.err).toBe(0);
      }
      work.write(RECORD, text);
      expect(workCode(main).code).toBe(0);
    });

    it("keeps one change's ask beside another's in the session's note", () => {
      const { main, work } = grounded();
      end(main, harness, "Here's what I now think you want: ... Yes / no / refine?");
      ask(main, harness, CONFIRM);
      // A second careful change on the main checkout's own branch, its frame whole too, its ask noted after the owner's words.
      const OTHER = "2026-11-10-overdue-fines";
      main.git("checkout", "--quiet", "-b", `greenline/${OTHER}`);
      main.write(`ledger/${OTHER}.md`, recordText("careful", WHOLE_FRAME));
      end(main, harness, "Here's what I now think you want for the fines: ...");
      // The worktree's change keeps its own ask, so the words said after it still confirm it.
      const text = recordText("careful", WHOLE_FRAME, CONFIRM);
      {
        const wrote = beforeWrite(main, harness, `${WT}/${RECORD}`, text);
        expect(wrote.code, wrote.err).toBe(0);
      }
      work.write(RECORD, text);
      const coded = workCode(main);
      expect(coded.code, coded.err).toBe(0);
    });

    /** The owner's yes later in the session, quoted in the worktree's record, then its code. */
    const confirmedThenCode = (main: Space, work: Space) => {
      ask(main, harness, CONFIRM);
      const text = recordText("careful", WHOLE_FRAME, CONFIRM);
      {
        const wrote = beforeWrite(main, harness, `${WT}/${RECORD}`, text);
        expect(wrote.code, wrote.err).toBe(0);
      }
      work.write(RECORD, text);
      return workCode(main);
    };

    it("C3b notes no ask for a session that only read a file in the worktree", () => {
      const { main, work } = grounded(true);
      // Claude Code reads with its read tool, Codex with a command run in the worktree's directory.
      fire(
        main,
        harness,
        harness === "codex"
          ? {
              hook_event_name: "PreToolUse",
              session_id: SESSION,
              tool_use_id: "call_r",
              tool_name: "Bash",
              tool_input: { command: `cd ${WT} && cat src/shelf.js` },
            }
          : {
              hook_event_name: "PreToolUse",
              session_id: SESSION,
              tool_use_id: "toolu_r",
              tool_name: "Read",
              tool_input: { file_path: join(main.root, WT, "src/shelf.js") },
            },
      );
      end(main, harness, "The shelf holds one class.");
      expect(confirmedThenCode(main, work).err).toContain(
        `the confirmed line quotes "${CONFIRM}", said before the restatement was put to the owner`,
      );
    });

    it("C3b notes no ask for a session whose command only names the change", () => {
      const { main, work } = grounded(true);
      fire(main, harness, {
        hook_event_name: "PreToolUse",
        session_id: SESSION,
        tool_use_id: "toolu_s",
        tool_name: "Bash",
        tool_input: { command: `greenline status --change ${ID}` },
      });
      end(main, harness, "The branch holds one commit.");
      expect(confirmedThenCode(main, work).err).toContain(
        `the confirmed line quotes "${CONFIRM}", said before the restatement was put to the owner`,
      );
    });

    it("C3b notes the ask for a session whose write in the worktree was refused", () => {
      const { main, work } = grounded(true);
      expect(workCode(main).code).not.toBe(0);
      end(main, harness, "Here's what I now think you want: ... Yes / no / refine?");
      expect(confirmedThenCode(main, work).code).toBe(0);
    });

    it("C3b notes the ask for a session whose shell command writes in the worktree", () => {
      const { main, work } = grounded(true);
      fire(main, harness, {
        hook_event_name: "PreToolUse",
        session_id: SESSION,
        tool_use_id: "toolu_w2",
        tool_name: "Bash",
        tool_input: { command: `echo note > ${WT}/notes.txt` },
      });
      end(main, harness, "Here's what I now think you want: ... Yes / no / refine?");
      expect(confirmedThenCode(main, work).code).toBe(0);
    });
  },
);
