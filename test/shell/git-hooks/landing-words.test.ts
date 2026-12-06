/**
 * J-139 S1, the first of its three parts: the owner's landing words saved into a done record
 * on each ground (J-249, rulings 4 and 15), and code after the close held as no change's on a
 * ground branch and on main (J-144 S4). The finished-record-alone rule left git with J-249
 * (ruling 17, amended): the writer refuses an edit to a finished record but its landing lines
 * and its reopen, and a code commit on the change's own branch after the close stays refused.
 */
import { describe, expect, it } from "vitest";
import {
  useShims,
  BRANCH,
  closedOn,
  commitFile,
  commitWords,
  FEATURE,
  fire,
  ID,
  LANDING,
} from "./shared.ts";
import { savedRecord } from "../../helpers/records.ts";

useShims();

describe("J-139 S1 the owner's landing words saved into a done record on every ground", () => {
  it("saves the owner's landing words into a done record on a ground branch the proposal named with a forge remote", () => {
    const branch = closedOn(FEATURE, "forge");
    const words = commitWords(branch);
    expect(words.code, words.err).toBe(0);
    expect(savedRecord(branch.root, ID)).toContain(LANDING);
  });

  it("saves the same words on main with no remote", () => {
    const main = closedOn("main", "none");
    expect(main.git("remote").out).toBe("");
    const local = commitWords(main);
    expect(local.code, local.err).toBe(0);
    expect(savedRecord(main.root, ID)).toContain(LANDING);
  });

  it("saves the same words on the change's own greenline/<id> branch, whose name names the change", () => {
    const space = closedOn(BRANCH, "forge");
    const words = commitWords(space);
    expect(words.code, words.err).toBe(0);
    expect(savedRecord(space.root, ID)).toContain(LANDING);
  });

  it("J-144 S4 on the change's own greenline/<id> branch: refuses code after the close as a new change's, at the guard and at a strict clone's pre-commit (J-249, ruling 17 amended)", () => {
    const space = closedOn(BRANCH, "forge");
    space.write("c.txt", "code\n");
    space.git("add", "c.txt");
    const agent = fire(space, {
      hook_event_name: "PreToolUse",
      session_id: "s1",
      tool_name: "Bash",
      tool_input: { command: 'git commit -m "code after the close"' },
      cwd: space.root,
    });
    expect(agent.code, agent.err).toBe(2);
    expect(agent.err).toContain("finished-record-alone, greenline's harness hook");
    const code = space.git("commit", "--quiet", "-m", "code after the close");
    expect(code.code).not.toBe(0);
    expect(code.err).toContain("finished-record-alone, greenline's pre-commit hook");
    // The owner's landing words are still saved beside it untouched.
    space.git("reset", "--quiet", "--", "c.txt");
    const words = commitWords(space);
    expect(words.code, words.err).toBe(0);
  });

  it.each<[string, "forge" | "none"]>([
    [FEATURE, "forge"],
    ["main", "none"],
  ])(
    "J-144 S4 on %s: refuses code after the close as no change's, and saves the words beside it untouched",
    (branch, origin) => {
      const space = closedOn(branch, origin);
      const code = commitFile(space, "c.txt", "code after the close");
      expect(code.code).not.toBe(0);
      space.git("reset", "--quiet", "--", "c.txt");
      const words = commitWords(space);
      expect(words.code, words.err).toBe(0);
      expect(savedRecord(space.root, ID)).toContain(LANDING);
    },
  );
});
