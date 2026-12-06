/**
 * The landing's order, walked as the pages give it:
 * corpus/skills/close/references/greenline.md, "The landing" (the local
 * merge's steps 1 to 5, and a forge's push of the change's branch), and
 * corpus/runtime/ledger.md, "Commits" (the record and its folder saved with
 * `greenline save` in every state, J-249, and the save after a local
 * landing's merge).
 *
 * One change is opened, built, checked and closed `done`; the owner's words
 * are written after the close and saved; then the landing the remote's kind
 * calls for runs: on a forge the push of the change's branch, elsewhere the
 * `--no-ff` merge with close's message, the check on the merge commit and
 * the save of its facts, nothing else committed on main after.
 * Each on the change's own `greenline/<id>` branch and on a ground branch the
 * proposal named, on a forge's remote, a path remote and no remote. The
 * merge into a base the words did not name is walked twice (J-247 S2): in a
 * strict clone the merge commit's hook refuses it, and in a default clone
 * the harness hook holds the agent's merge and a person's goes on.
 */
import { rmSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { save, local } from "../../helpers/records.ts";
import {
  agentRuns,
  type Clone,
  heldCommit,
  BRANCH,
  checkOnMerge,
  checkout,
  cleanUp,
  commitCode,
  fire,
  GROUND,
  ID,
  type Origin,
  recordText,
  saveRecord,
  savedText,
  SEQUENCE_TIMEOUT,
  SEQUENCES_OFF,
  shellEvent,
  trailerOf,
  workspace,
  writeCheck,
} from "../../helpers/sequence-workspace.ts";

afterAll(cleanUp);

// The base the offer named and the owner's answer, as close's references write them (J-148 S2).
const WORDS = 'landing: "merge into main: land it, the owner"';
const CLOSE = "the checks green; the landing offered";

describe.skipIf(SEQUENCES_OFF)("the landing's order after the close", () => {
  const cases: Array<[Origin, string, Clone]> = [
    ["forge", BRANCH, "default"],
    ["forge", GROUND, "default"],
    ["path", BRANCH, "default"],
    ["path", GROUND, "default"],
    ["none", BRANCH, "default"],
    ["none", GROUND, "default"],
    ["path", BRANCH, "strict"],
    ["none", GROUND, "strict"],
  ];
  it.each(cases)(
    "on a %s remote from %s, a %s clone: closed done, the words alone, then the landing the remote calls for",
    async (origin, branch, clone) => {
      const space = workspace(origin, clone);
      expect(checkout(space, "-b", branch).code).toBe(0);
      // Frame and build: the record saved open with the owner's yes, then the code.
      const opened = saveRecord(space, recordText(["choice: accepted", "state: open"]));
      expect(opened.code, opened.err).toBe(0);
      const built = commitCode(space, "src/shelf.ts", "build the finder");
      expect(built.code, built.err).toBe(0);
      expect(trailerOf(space)).toBe(ID);
      // The close: the check green, the state done and the close section, saved.
      writeCheck(space, 0, "10");
      const closed = saveRecord(space, recordText(["choice: accepted", "state: done"], CLOSE));
      expect(closed.code, closed.err).toBe(0);
      // The owner's words after the close, saved on the change's twin.
      const words = saveRecord(
        space,
        recordText(["choice: accepted", "state: done", WORDS], CLOSE),
      );
      expect(words.code, words.err).toBe(0);
      expect(savedText(space)).toContain(WORDS);

      if (origin === "forge") {
        // A forge's landing: the change's branch pushed, the harness hook and pre-push both letting it through.
        const push = `git push -u origin ${branch}`;
        expect(
          fire(space, "claude-code", shellEvent(space, "claude-code", "PreToolUse", "p1", push))
            .code,
        ).toBe(0);
        const pushed = space.git("push", "--quiet", "-u", "origin", branch);
        expect(pushed.code, pushed.err).toBe(0);
        return;
      }
      // A local merge: close's message, the --no-ff merge into main.
      const message = local(space.root, "work", ID, "merge-message.txt");
      writeFileSync(message, `Merge ${ID} into main\n\nGreenline-Change: ${ID}\n`);
      expect(checkout(space, "main").code).toBe(0);
      const merged = space.git("merge", "--quiet", "--no-ff", "-F", message, branch);
      expect(merged.code, merged.err).toBe(0);
      expect(space.git("log", "-1", "--format=%P").out.trim().split(" ")).toHaveLength(2);
      expect(trailerOf(space)).toBe(ID);
      rmSync(local(space.root, "work"), { recursive: true, force: true });
      // The check on the merge commit, its facts saved in the records folder.
      expect(await checkOnMerge(space, 0)).toBe(space.git("rev-parse", "HEAD").out.trim());
      const recorded = save(space.root);
      expect(recorded.code, recorded.err).toBe(0);
      expect(recorded.out).toContain(`ledger/${ID}/checks/`);
      expect(space.git("status", "--porcelain").out).toBe("");
      // Nothing else is committed on main: the harness hook holds the agent's commit, and in a strict clone
      // pre-commit refuses the owner's (J-247 S2).
      space.write("src/later.ts", "later\n");
      space.git("add", "--", "src/later.ts");
      heldCommit(space, clone, "later", "after the landing", "no change is open on main");
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "refuses the facts' save's done after a red check on the merge commit, and takes the record set back open (J-253, owed from J-249)",
    async () => {
      const space = workspace("path");
      expect(checkout(space, "-b", BRANCH).code).toBe(0);
      expect(saveRecord(space, recordText(["choice: accepted", "state: open"])).code).toBe(0);
      expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
      writeCheck(space, 0, "10");
      const closed = saveRecord(
        space,
        recordText(["choice: accepted", "state: done", WORDS], CLOSE),
      );
      expect(closed.code, closed.err).toBe(0);
      const message = local(space.root, "work", ID, "merge-message.txt");
      writeFileSync(message, `Merge ${ID} into main\n\nGreenline-Change: ${ID}\n`);
      expect(checkout(space, "main").code).toBe(0);
      expect(space.git("merge", "--quiet", "--no-ff", "-F", message, BRANCH).code).toBe(0);
      rmSync(local(space.root, "work"), { recursive: true, force: true });
      // The check is a command: the landing's merge puts the record on the artifacts' main before it reads it.
      expect(await checkOnMerge(space, 1)).toBe(space.git("rev-parse", "HEAD").out.trim());
      const red = save(space.root);
      expect(red.code).not.toBe(0);
      expect(red.err).toContain(`ledger/${ID}.md sets state: done`);
      // On a red result the record is set back open, its next line naming the check.
      const reopened = saveRecord(
        space,
        recordText(
          [
            "choice: accepted",
            "state: open",
            'next: "close: the check on the merge commit is red"',
            WORDS,
          ],
          `${CLOSE}; the merge stands red`,
        ),
      );
      expect(reopened.code, reopened.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "in a strict clone: refuses a merge into a base the owner's words did not name, and one with no words, at the merge commit's hook (J-148 S2)",
    () => {
      const space = workspace("path", "strict");
      checkout(space, "-b", BRANCH);
      expect(saveRecord(space, recordText(["choice: accepted", "state: open"])).code).toBe(0);
      expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
      writeCheck(space, 0, "10");
      // The owner's words name another base.
      expect(
        saveRecord(
          space,
          recordText(
            ["choice: accepted", "state: done", 'landing: "merge into release: yes"'],
            CLOSE,
          ),
        ).code,
      ).toBe(0);
      const message = local(space.root, "work", ID, "merge-message.txt");
      writeFileSync(message, `Merge ${ID} into main\n\nGreenline-Change: ${ID}\n`);
      checkout(space, "main");
      const elsewhere = space.git("merge", "--quiet", "--no-ff", "-F", message, BRANCH);
      expect(elsewhere.code).not.toBe(0);
      expect(elsewhere.err).toContain(
        `this merge would land change ${ID} on main, a base the owner's words in its landing line do not name, "merge into release: yes"`,
      );
      expect(elsewhere.err).toContain("; landing-words, greenline's commit-msg hook");
      space.git("merge", "--abort");
      // No words at all: the merge is refused the same way, naming the line to write.
      checkout(space, BRANCH);
      expect(saveRecord(space, recordText(["choice: accepted", "state: done"], CLOSE)).code).toBe(
        0,
      );
      checkout(space, "main");
      const none = space.git("merge", "--quiet", "--no-ff", "-F", message, BRANCH);
      expect(none.code).not.toBe(0);
      expect(none.err).toContain(
        "carries no landing line with the owner's words as last saved on the change's twin",
      );
      space.git("merge", "--abort");
      // The words name main: the merge goes on.
      checkout(space, BRANCH);
      expect(
        saveRecord(space, recordText(["choice: accepted", "state: done", WORDS], CLOSE)).code,
      ).toBe(0);
      checkout(space, "main");
      const merged = space.git("merge", "--quiet", "--no-ff", "-F", message, BRANCH);
      expect(merged.code, merged.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "in a default clone: the harness hook holds the agent's merge into a base the owner's words did not name, and one with no words, and a person's merge goes on (J-247 S2)",
    () => {
      const space = workspace("path");
      checkout(space, "-b", BRANCH);
      expect(saveRecord(space, recordText(["choice: accepted", "state: open"])).code).toBe(0);
      expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
      writeCheck(space, 0, "10");
      expect(
        saveRecord(
          space,
          recordText(
            ["choice: accepted", "state: done", 'landing: "merge into release: yes"'],
            CLOSE,
          ),
        ).code,
      ).toBe(0);
      const message = local(space.root, "work", ID, "merge-message.txt");
      writeFileSync(message, `Merge ${ID} into main\n\nGreenline-Change: ${ID}\n`);
      checkout(space, "main");
      const merge = `git merge --no-ff -F ${message} ${BRANCH}`;
      for (const [harness, ran] of agentRuns(space, "m1", merge)) {
        expect(ran.code, harness).toBe(2);
        expect(ran.err, harness).toContain(
          `this merge would land change ${ID} on main, a base the owner's words in its landing line do not name, "merge into release: yes"`,
        );
        expect(ran.err, harness).toContain("; landing-words, greenline's harness hook");
      }
      // No words at all: the agent's merge is held the same way, naming the line to write.
      checkout(space, BRANCH);
      expect(saveRecord(space, recordText(["choice: accepted", "state: done"], CLOSE)).code).toBe(
        0,
      );
      checkout(space, "main");
      for (const [harness, ran] of agentRuns(space, "m2", merge)) {
        expect(ran.code, harness).toBe(2);
        expect(ran.err, harness).toContain(
          "carries no landing line with the owner's words as last saved on the change's twin",
        );
      }
      // The person's merge, with no words, goes on in a default clone.
      const person = space.git("merge", "--quiet", "--no-ff", "-F", message, BRANCH);
      expect(person.code, person.err).toBe(0);
    },
    SEQUENCE_TIMEOUT,
  );

  it(
    "lets a merge of the base into the change's own branch through, its record open with no landing words (J-148 S2)",
    () => {
      const space = workspace("path");
      checkout(space, "-b", BRANCH);
      expect(saveRecord(space, recordText(["choice: accepted", "state: open"])).code).toBe(0);
      expect(commitCode(space, "src/shelf.ts", "build").code).toBe(0);
      // The base moves on with a commit of its own while the change is built.
      checkout(space, "main");
      space.write("BASE.md", "the base moves on\n");
      space.git("add", "BASE.md");
      expect(space.git("commit", "--quiet", "--no-verify", "-m", "base moves").code).toBe(0);
      checkout(space, BRANCH);
      const updated = space.git("merge", "--quiet", "--no-ff", "--no-edit", "main");
      expect(updated.code, updated.err).toBe(0);
      expect(space.git("log", "-1", "--format=%P").out.trim().split(" ")).toHaveLength(2);
    },
    SEQUENCE_TIMEOUT,
  );
});
