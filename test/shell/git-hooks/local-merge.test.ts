/**
 * The local merge's sequence on a remote that is no forge (J-130 S1), and the
 * landing's merge held to the landing words the change's twin holds (J-249,
 * ruling 23; the apparatus canary's finding on J-249 S1): a merge names a
 * commit, and its change's record is read on the twin of the branch
 * concerned, never this checkout's, which is the base's; once the code
 * lands, the landing's merge puts the record on the artifacts' main, where
 * the check on the merge commit reads it (J-253, ruling 16).
 */
import { local } from "../../helpers/records.ts";
import { savedOnMain } from "../../../src/shell/hooks.ts";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  useShims,
  BRANCH,
  checkMerged,
  checkout,
  commitFile,
  fire,
  type Fixture,
  ID,
  noChange,
  opened,
  record,
  remote,
  saveRecord,
  saveRecords,
  trailerOf,
  usePath,
  writeFact,
  writeTo,
  withClose,
} from "./shared.ts";

useShims();

const LANDING = 'landing: "merge it into main, the owner"';

/** The record as the close saves it on the change's branch before the merge: the state, the landing words when given, and the close section. */
const closed = (state: string, words: readonly string[] = [LANDING]): string =>
  withClose(
    record(["choice: accepted", `state: ${state}`, ...words]),
    "merged into main on the owner's word; checked on the merge commit",
  );

/** A change built and closed on its branch, its build check green, its record saved as the close leaves it. */
function closedOnItsBranch(words: readonly string[], withRemote = true): Fixture {
  usePath();
  const space = opened();
  if (withRemote) remote(space);
  expect(commitFile(space, "b.txt", "build").code).toBe(0);
  writeFact(space, ["node", "-e", "0"], 0, "10");
  const close = saveRecord(space, closed("done", words));
  expect(close.code, close.err).toBe(0);
  return space;
}

describe("J-130 S1 the local merge's sequence on a remote that is no forge", () => {
  /** A change built and closed on its branch, merged into main with the page's message. */
  function landed(withRemote: boolean): Fixture {
    const space = closedOnItsBranch([LANDING], withRemote);
    // The message as close's references write it, in the change's working folder, its trailers its last paragraph.
    const message = local(space.root, "work", ID, "merge-message.txt");
    writeFileSync(message, `Merge branch '${BRANCH}' into main\n\nGreenline-Change: ${ID}\n`);
    expect(checkout(space, "main").code).toBe(0);
    const merged = space.git("merge", "--quiet", "--no-ff", "-F", message, BRANCH);
    expect(merged.code, merged.err).toBe(0);
    // The working folder goes with the close's tidy; nothing of it is committed.
    rmSync(local(space.root, "work"), { recursive: true, force: true });
    expect(space.git("log", "-1", "--format=%P").out.trim().split(" ")).toHaveLength(2);
    expect(trailerOf(space)).toBe(ID);
    return space;
  }

  it("ends with the merge commit checked through greenline check and its facts saved, no commit on main refused", async () => {
    const space = landed(true);
    await checkMerged(space, 0);
    const recorded = saveRecords(space);
    expect(recorded.code, recorded.err).toBe(0);
    expect(recorded.out).toContain(`ledger/${ID}/checks/`);
    // Nothing of the change stands uncommitted in the project but its working folder, which the close's tidy removes.
    expect(space.git("status", "--porcelain", "--", ".", ":!work").out).toBe("");
    // Nothing else is committed on main: the landing's merge was the last of the change there.
    const after = commitFile(space, "c.txt", "after the landing");
    expect(after.code).not.toBe(0);
    expect(after.err).toContain(`${noChange("main")}`);
  });

  it("holds a red merged result to the record: done over it is refused, the record set open with the red check goes in (J-253, owed from J-249)", async () => {
    const space = landed(true);
    await checkMerged(space, 1);
    // The landing's merge put the change's record on the artifacts' main, where the check read it (J-253, ruling 16).
    expect(savedOnMain(space.root, ID)).toContain("state: done");
    const over = saveRecords(space);
    expect(over.code).not.toBe(0);
    expect(over.err).toContain(
      `the change cannot be marked done yet: ledger/${ID}.md sets state: done`,
    );
    expect(over.err).toContain("or keep the record open");
    const kept = saveRecord(space, closed("open", ['next: "close: the merge is red"']));
    expect(kept.code, kept.err).toBe(0);
    expect(savedOnMain(space.root, ID)).toContain('next: "close: the merge is red"');
  });

  it("lifts nothing but the landing's own merge: the harness hook still refuses a write outside the homes on main", async () => {
    const space = landed(true);
    await checkMerged(space, 0);
    const path = join(space.root, "src/a.ts");
    const refused = fire(space, { ...writeTo(path), cwd: space.root });
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(noChange("main"));
  });

  it("holds code beside the merge's facts on main as no change's, and saves the facts with no remote too", async () => {
    const space = landed(true);
    await checkMerged(space, 0);
    space.write("d.txt", "code\n");
    space.git("add", ".");
    const mixed = space.git("commit", "--quiet", "-m", "code beside the facts");
    expect(mixed.code).not.toBe(0);
    expect(mixed.err).toContain(noChange("main"));
    const local = landed(false);
    await checkMerged(local, 0);
    const recorded = saveRecords(local);
    expect(recorded.code, recorded.err).toBe(0);
  });
});

describe("J-249 the landing's merge reads the change's record on the twin of the branch concerned (the canary's finding)", () => {
  // Each door is read on its own, soft, so a red at the guard does not hide the hook's.
  /** The refusal's words for a merge with no landing line on the twin. */
  const unlanded = `this merge would land change ${ID} on main, and ledger/${ID}.md carries no landing line with the owner's words as last saved on the change's twin`;

  /** A Bash call before it runs, as Claude Code pipes it, in the fixture's root. */
  const bash = (space: Fixture, command: string) => ({
    hook_event_name: "PreToolUse",
    session_id: "s1",
    tool_name: "Bash",
    cwd: space.root,
    tool_input: { command },
  });

  it("holds the merge of the change's own branch at git's hook and at the guard while the twin holds no landing words, and lets it through once they are saved", () => {
    const space = closedOnItsBranch([]);
    expect(checkout(space, "main").code).toBe(0);
    // The guard's door, mergeActVerdict: the change named by its branch.
    const guarded = fire(space, bash(space, `git merge --no-ff ${BRANCH}`));
    expect.soft(guarded.code, guarded.err).toBe(2);
    expect.soft(guarded.err).toContain(unlanded);
    // Git's own hook in a strict clone, through mergedChanges.
    const held = space.git("merge", "--quiet", "--no-ff", "-m", "land it", BRANCH);
    expect.soft(held.code).not.toBe(0);
    expect.soft(held.err).toContain(unlanded);
    space.git("merge", "--abort");
    // The owner's words saved on the change's twin lift both doors.
    expect(checkout(space, BRANCH).code).toBe(0);
    expect(saveRecord(space, closed("done")).code).toBe(0);
    expect(checkout(space, "main").code).toBe(0);
    expect(fire(space, bash(space, `git merge --no-ff ${BRANCH}`)).code).toBe(0);
    const merged = space.git("merge", "--quiet", "--no-ff", "-m", "land it", BRANCH);
    expect(merged.code, merged.err).toBe(0);
  });

  it("holds the merge of a ground branch named only by the message's change line, at both doors, until the twin holds the words", () => {
    usePath();
    const space = opened();
    const GROUND = "feature/find-by-author";
    // The change worked on a ground branch of its own, whose twin holds its record.
    expect(checkout(space, "-b", GROUND).code).toBe(0);
    expect(saveRecord(space, closed("open", [])).code).toBe(0);
    expect(commitFile(space, "g.txt", "build on the ground").code).toBe(0);
    writeFact(space, ["node", "-e", "0"], 0, "10");
    expect(saveRecord(space, closed("done", [])).code).toBe(0);
    expect(checkout(space, "main").code).toBe(0);
    const message = `land it\n\nGreenline-Change: ${ID}`;
    const guarded = fire(space, bash(space, `git merge --no-ff -m "${message}" ${GROUND}`));
    expect.soft(guarded.code, guarded.err).toBe(2);
    expect.soft(guarded.err).toContain(unlanded);
    const held = space.git("merge", "--quiet", "--no-ff", "-m", message, GROUND);
    expect.soft(held.code).not.toBe(0);
    expect.soft(held.err).toContain(unlanded);
    space.git("merge", "--abort");
    expect(checkout(space, GROUND).code).toBe(0);
    expect(saveRecord(space, closed("done")).code).toBe(0);
    expect(checkout(space, "main").code).toBe(0);
    const merged = space.git("merge", "--quiet", "--no-ff", "-m", message, GROUND);
    expect(merged.code, merged.err).toBe(0);
  });
});
