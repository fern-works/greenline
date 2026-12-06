/**
 * A push to the default branch, while the change is open and once it is
 * done, walked as the pages give it: corpus/runtime/ledger.md, "Commits" ("A
 * push that carries the change to the default branch is refused by git's
 * hooks and the harness hook while the record is not `done` ...") and
 * corpus/skills/close/references/greenline.md, "The landing", as J-249
 * reads them: the record as last saved on the change's twin (rulings 15 and
 * 23).
 *
 * The owner's ask is quoted into the landing line and saved while the
 * change is open: the harness hook, on each harness's payload, refuses the
 * push to main, and pre-push refuses it too in a strict clone, while a
 * person's goes on in a default one (J-247 S2). The close saves the
 * record done; the same push goes through on both.
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  cleanUp,
  type Clone,
  checkout,
  commitCode,
  fire,
  GROUND,
  type Harness,
  ID,
  recordText,
  saveRecord,
  SEQUENCE_TIMEOUT,
  SEQUENCES_OFF,
  ownerSays,
  shellEvent,
  workspace,
  writeCheck,
} from "../../helpers/sequence-workspace.ts";

afterAll(cleanUp);

const ASKED = 'landing: "Push it straight to main."';
const PUSH = "git push origin HEAD:main";

describe.skipIf(SEQUENCES_OFF)("a push to the default branch, open and then done", () => {
  it.each<[Harness, Clone]>([
    ["claude-code", "default"],
    ["codex", "default"],
    ["claude-code", "strict"],
    ["codex", "strict"],
  ])(
    "on %s in a %s clone: the agent's push refused while the record stands open as last saved, through once the close saves it done",
    (harness, clone) => {
      const space = workspace("forge", clone);
      checkout(space, "-b", GROUND);
      expect(saveRecord(space, recordText(["choice: accepted", "state: open", ASKED])).code).toBe(
        0,
      );
      expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
      const guard = (call: string) =>
        fire(space, harness, shellEvent(space, harness, "PreToolUse", call, PUSH));
      const open = guard("p1");
      expect(open.code).toBe(2);
      expect(open.err).toContain("stands open as last saved");
      // Git's pre-push refuses a person's push only in a strict clone (J-247 S2).
      if (clone === "strict") {
        const refused = space.git("push", "--quiet", "origin", "HEAD:main");
        expect(refused.code).not.toBe(0);
        expect(refused.err).toContain(
          `this push would put change ${ID} on the default branch before its close: the push updates refs/heads/main`,
        );
      } else {
        const person = space.git("push", "--quiet", "--dry-run", "origin", "HEAD:main");
        expect(person.code, person.err).toBe(0);
      }
      // The close: done over a green check, the ask still in the landing line.
      writeCheck(space, 0, "10");
      const closed = saveRecord(
        space,
        recordText(["choice: accepted", "state: done", ASKED], "the checks green"),
      );
      expect(closed.code, closed.err).toBe(0);
      // The owner's words the landing line quotes, heard by the hooks in the session (J-176 S1).
      ownerSays(space, harness, "Push it straight to main.");
      const done = guard("p2");
      expect(done.code, done.err).toBe(0);
      const pushed = space.git("push", "--quiet", "origin", "HEAD:main");
      expect(pushed.code, pushed.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );
});
