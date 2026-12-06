/**
 * The owner's words before each act a record line lifts, walked as the pages
 * give them: corpus/runtime/ledger.md, "Commits"; corpus/skills/build/references/greenline.md,
 * "Commits"; and corpus/skills/close/references/greenline.md, "The landing",
 * as J-249 changes them (rulings 15 and 16): a line lifts its act only once
 * the record is saved on the twin, so the owner's words are quoted into the
 * line, the record saved with `greenline save`, then the act run. The pages
 * themselves still say "commit" until J-250.
 *
 * For each act, discard, rebase and landing: refused without its line;
 * refused with the line in the records folder alone, the refusal naming the
 * save to make; allowed once the record is saved with the words.
 * The rebase and the landing are walked twice (J-247 S2): in a strict clone,
 * where git's hooks refuse them as before, and in a default clone, where the
 * harness hook holds the agent's act on each harness's payload and a
 * person's act goes on.
 */
import { afterAll, describe, expect, it } from "vitest";
import { save } from "../../helpers/records.ts";
import {
  agentRuns,
  BRANCH,
  type Clone,
  cleanUp,
  checkout,
  commitCode,
  fire,
  type Harness,
  ownerSays,
  RECORD,
  recordText,
  saveRecord,
  SEQUENCE_TIMEOUT,
  SEQUENCES_OFF,
  shellEvent,
  workspace,
} from "../../helpers/sequence-workspace.ts";

afterAll(cleanUp);

const OPEN = ["choice: accepted", "state: open"];

/** A change opened on its branch with a path remote and one commit of code. */
function built(clone: Clone = "default") {
  const space = workspace("path", clone);
  checkout(space, "-b", BRANCH);
  expect(saveRecord(space, recordText(OPEN)).code).toBe(0);
  expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
  return space;
}

describe.skipIf(SEQUENCES_OFF)("the owner's words before each lifted act", () => {
  it.each<Harness>(["claude-code", "codex"])(
    "discard on %s: refused without the line, refused from the records folder unsaved, allowed once saved",
    (harness) => {
      const space = built();
      const reset = (call: string) =>
        fire(space, harness, shellEvent(space, harness, "PreToolUse", call, "git reset --hard"));
      const without = reset("d1");
      expect(without.code).toBe(2);
      expect(without.err).toContain("holds no discard line");
      space.write(RECORD, recordText([...OPEN, 'discard: "throw the spike away, the owner"']));
      const working = reset("d2");
      expect(working.code).toBe(2);
      expect(working.err).toContain(
        "the owner's words in the discard line of ledger/2026-10-27-shelf.md stand only in the records folder, unsaved",
      );
      expect(working.err).toContain("save the record first, `greenline save`");
      expect(save(space.root).code).toBe(0);
      expect(reset("d3").code).toBe(0);
      space.write("src/shelf.ts", "work to throw away\n");
      expect(space.git("reset", "--quiet", "--hard").code).toBe(0);
      expect(space.read(RECORD)).toContain("discard:");
    },
    SEQUENCE_TIMEOUT,
  );

  /** The change built, main moved on past it, and the branch checked out again. */
  function movedOn(clone: Clone) {
    const space = built(clone);
    checkout(space, "main");
    space.write("m.txt", "m\n");
    space.git("add", "m.txt");
    expect(space.git("commit", "--quiet", "--no-verify", "-m", "main moves").code).toBe(0);
    checkout(space, BRANCH);
    return space;
  }

  /** Each harness's hook refuses the agent's command, its words containing the fact given. */
  function heldFor(space: ReturnType<typeof built>, call: string, command: string, fact: string) {
    for (const [harness, ran] of agentRuns(space, call, command)) {
      expect(ran.code, harness).toBe(2);
      expect(ran.err, harness).toContain(fact);
    }
  }

  it(
    "rebase in a strict clone: refused without the line, an amend while it stands unsaved refused, allowed once saved",
    () => {
      const space = movedOn("strict");
      checkout(space, "main");
      expect(commitCode(space, "n.txt", "main moves again").code).not.toBe(0);
      space.git("reset", "--quiet", "--", "n.txt");
      checkout(space, BRANCH);
      const without = space.git("rebase", "--quiet", "main");
      expect(without.code).not.toBe(0);
      expect(without.err).toContain("carries no rebase line");
      space.write(RECORD, recordText([...OPEN, 'rebase: "regroup onto main, the owner"']));
      const carried = space.git("commit", "--quiet", "--amend", "--all", "-m", "build, reworded");
      expect(carried.code).not.toBe(0);
      expect(carried.err).toContain("holds the rebase line only in the records folder, unsaved");
      expect(save(space.root).code).toBe(0);
      const rebased = space.git("rebase", "--quiet", "main");
      expect(rebased.code, rebased.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "rebase in a default clone: the agent's held by the harness hook without the line and while it stands unsaved, allowed once saved; a person's goes on",
    () => {
      const space = movedOn("default");
      heldFor(space, "r1", "git rebase main", "carries no rebase line");
      space.write(RECORD, recordText([...OPEN, 'rebase: "regroup onto main, the owner"']));
      heldFor(
        space,
        "r2",
        'git commit --amend --all -m "build, reworded"',
        "holds the rebase line only in the records folder, unsaved",
      );
      expect(save(space.root).code).toBe(0);
      for (const [harness, ran] of agentRuns(space, "r3", "git rebase main"))
        expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
      const rebased = space.git("rebase", "--quiet", "main");
      expect(rebased.code, rebased.err).toBe(0);
      // The person's rebase, with no line at all, goes on in a default clone.
      const person = movedOn("default").git("rebase", "--quiet", "main");
      expect(person.code, person.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "landing in a strict clone: a push of the branch refused without the line and while it stands unsaved, allowed once saved",
    () => {
      const space = built("strict");
      const without = space.git("push", "--quiet", "origin", BRANCH);
      expect(without.code).not.toBe(0);
      expect(without.err).toContain("carries no landing line");
      // A push mid-change is named so, the record open (J-148 S2).
      expect(without.err).toContain("mid-change while the record is open, and");
      space.write(RECORD, recordText([...OPEN, 'landing: "push it, the owner"']));
      const working = space.git("push", "--quiet", "origin", BRANCH);
      expect(working.code).not.toBe(0);
      expect(working.err).toContain("holds the landing line only in the records folder, unsaved");
      expect(save(space.root).code).toBe(0);
      const pushed = space.git("push", "--quiet", "origin", BRANCH);
      expect(pushed.code, pushed.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "landing in a default clone: the agent's push held by the harness hook without the line and while it stands unsaved, allowed once saved; a person's goes on",
    () => {
      const space = built("default");
      heldFor(space, "l1", `git push origin ${BRANCH}`, "holds no landing line");
      space.write(RECORD, recordText([...OPEN, 'landing: "push it, the owner"']));
      heldFor(
        space,
        "l2",
        `git push origin ${BRANCH}`,
        "the landing line of ledger/2026-10-27-shelf.md stand only in the records folder, unsaved",
      );
      expect(save(space.root).code).toBe(0);
      ownerSays(space, "claude-code", "push it, the owner");
      ownerSays(space, "codex", "push it, the owner");
      for (const [harness, ran] of agentRuns(space, "l3", `git push origin ${BRANCH}`))
        expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
      const pushed = space.git("push", "--quiet", "origin", BRANCH);
      expect(pushed.code, pushed.err).toBe(0);
      // The person's push, with no line at all, goes on in a default clone.
      const person = built("default").git("push", "--quiet", "origin", BRANCH);
      expect(person.code, person.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );
});
