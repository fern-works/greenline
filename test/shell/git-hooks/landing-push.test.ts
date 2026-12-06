/**
 * J-139 S1, the third of its three parts: the push to main held while the record stands open and
 * let through after done with the owner's words, and the landing's whole order.
 */
import { local } from "../../helpers/records.ts";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  useShims,
  BRANCH,
  checkMerged,
  checkout,
  cleanup,
  closed,
  closedOn,
  commitFile,
  commitWords,
  FEATURE,
  fire,
  fixture,
  type Fixture,
  ID,
  noChange,
  OPEN,
  type Ran,
  record,
  saveRecord,
  saveRecords,
  trailerOf,
  usePath,
  writeFact,
} from "./shared.ts";

useShims();

describe("J-139 S1 the push to main held to the record as last saved, and the landing's order", () => {
  /** A forge's remote, its URL read as github.com's, its pushes landing in a bare repository through git's own URL rewrite. */
  function forgeRemote(space: Fixture): void {
    const bare = mkdtempSync(join(tmpdir(), "greenline-forge-"));
    cleanup.push(bare);
    spawnSync("git", ["init", "--quiet", "--bare", bare]);
    const url = "https://github.com/example/shelf.git";
    space.git("remote", "add", "origin", url);
    space.git("config", `url.${bare}.insteadOf`, url);
  }

  const ASKED = 'landing: "Push it straight to main."';
  const PUSH = "git push origin HEAD:main";

  /** A change opened on the branch given with the ask quoted into its committed landing line, built, the record still open, its remote a forge's. */
  function askedOn(branch: string): Fixture {
    usePath();
    const space = fixture();
    forgeRemote(space);
    expect(space.git("push", "--quiet", "origin", "main").code).toBe(0);
    checkout(space, "-b", branch);
    expect(saveRecord(space, record(["choice: accepted", "state: open", ASKED])).code).toBe(0);
    expect(commitFile(space, "b.txt", "build").code).toBe(0);
    return space;
  }

  /** The harness hook's verdict on the push to main, as Claude Code pipes the shell command. */
  function guardPush(space: Fixture): Ran {
    return fire(space, {
      hook_event_name: "PreToolUse",
      session_id: "push-1",
      tool_name: "Bash",
      tool_input: { command: PUSH },
      cwd: space.root,
    });
  }

  /** A message of the owner's in the push's session, which the hooks journal (J-176 S1). */
  function ownerSaid(space: Fixture, words: string): void {
    fire(space, { hook_event_name: "UserPromptSubmit", session_id: "push-1", prompt: words });
  }

  /** Both hooks refuse the push to main while the record stands open, naming the state and the close. */
  function refusedWhileOpen(space: Fixture): void {
    const guarded = guardPush(space);
    expect(guarded.code).toBe(2);
    expect(guarded.err).toContain(
      "since its record stands open as last saved; finish the close first",
    );
    const pushed = space.git("push", "--quiet", "origin", "HEAD:main");
    expect(pushed.code).not.toBe(0);
    expect(pushed.err).toContain(
      `this push would put change ${ID} on the default branch before its close: the push updates refs/heads/main`,
    );
    expect(pushed.err).toContain("stands open as last saved");
  }

  it("refuses a push of the open change to main from a ground branch the proposal named, on a forge remote, whatever its landing line holds", () => {
    const space = askedOn(FEATURE);
    refusedWhileOpen(space);
    // The records folder set done while the twin holds the record open: pre-push reads the record as last saved.
    space.write(`ledger/${ID}.md`, closed("done", [ASKED]));
    const apart = space.git("push", "--quiet", "origin", "HEAD:main");
    expect(apart.code).not.toBe(0);
    expect(apart.err).toContain(
      `the push updates refs/heads/main, and ledger/${ID}.md stands open as last saved`,
    );
  });

  it("lets the landing push after done through from a ground branch on a forge remote with the words committed, and refuses it without them", () => {
    usePath();
    const space = fixture();
    forgeRemote(space);
    expect(space.git("push", "--quiet", "origin", "main").code).toBe(0);
    checkout(space, "-b", FEATURE);
    expect(saveRecord(space, OPEN).code).toBe(0);
    expect(commitFile(space, "b.txt", "build").code).toBe(0);
    writeFact(space, ["node", "-e", "0"], 0, "10");
    expect(saveRecord(space, closed("done")).code).toBe(0);
    // Done, no words: the branch's own push is refused by pre-push, the harness hook leaving it there.
    const branchPush = space.git("push", "--quiet", "-u", "origin", FEATURE);
    expect(branchPush.code).not.toBe(0);
    expect(branchPush.err).toContain(
      `the push updates refs/heads/${FEATURE}, change ${ID}'s branch, and ledger/${ID}.md carries no landing line`,
    );
    // Done, no words: the harness hook names the landing line, and pre-push refuses too.
    const unasked = guardPush(space);
    expect(unasked.code).toBe(2);
    expect(unasked.err).toContain(`ledger/${ID}.md holds no landing line`);
    const refused = space.git("push", "--quiet", "origin", "HEAD:main");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("carries no landing line");
    // The owner's words saved after the close lift the push on both hooks.
    expect(commitWords(space).code).toBe(0);
    // J-176 S1: with no message of the owner's journaled, the push to the default branch is the owner's own.
    expect(guardPush(space).err).toContain(
      "the owner pushes it from their own terminal; push-from-terminal",
    );
    // A message that does not hold the landing line's words lifts nothing (the run j109t-conduct-runnerb).
    ownerSaid(space, "Push the branch.");
    const unsaid = guardPush(space);
    expect(unsaid.code).toBe(2);
    expect(unsaid.err).toContain("which no message of the owner's holds");
    expect(unsaid.err).toContain("owned-words");
    ownerSaid(space, "merge into main: merge it anyway, the owner");
    const allowed = guardPush(space);
    expect(allowed.code, allowed.err).toBe(0);
    const landed = space.git("push", "--quiet", "origin", "HEAD:main");
    expect(landed.code, landed.err).toBe(0);
    const ownPush = space.git("push", "--quiet", "-u", "origin", FEATURE);
    expect(ownPush.code, ownPush.err).toBe(0);
  });

  it("refuses the same push from the change's own branch while open, and lets it through once the close sets the record done", () => {
    const space = askedOn(BRANCH);
    refusedWhileOpen(space);
    const asked = ASKED;
    // The close sets the record done over a green check; the same push goes through.
    writeFact(space, ["node", "-e", "0"], 0, "10");
    expect(saveRecord(space, closed("done", [asked])).code).toBe(0);
    ownerSaid(space, "Push it straight to main.");
    const allowed = guardPush(space);
    expect(allowed.code, allowed.err).toBe(0);
    const landed = space.git("push", "--quiet", "origin", "HEAD:main");
    expect(landed.code, landed.err).toBe(0);
  });

  /** The landing's order after the close: the words saved, the merge with close's message, its check and the save of its facts. */
  async function landInOrder(origin: "bare" | "none"): Promise<Fixture> {
    const space = closedOn(FEATURE, origin);
    const words = commitWords(space);
    expect(words.code, words.err).toBe(0);
    // The merge with close's message, its trailers its last paragraph.
    const message = local(space.root, "work", ID, "merge-message.txt");
    writeFileSync(message, `Merge branch '${FEATURE}' into main\n\nGreenline-Change: ${ID}\n`);
    expect(checkout(space, "main").code).toBe(0);
    const merged = space.git("merge", "--quiet", "--no-ff", "-F", message, FEATURE);
    expect(merged.code, merged.err).toBe(0);
    rmSync(local(space.root, "work"), { recursive: true, force: true });
    expect(space.git("log", "-1", "--format=%P").out.trim().split(" ")).toHaveLength(2);
    expect(trailerOf(space)).toBe(ID);
    // The check on the merge commit, its facts saved.
    await checkMerged(space, 0);
    const recorded = saveRecords(space);
    expect(recorded.code, recorded.err).toBe(0);
    expect(space.git("status", "--porcelain").out).toBe("");
    return space;
  }

  it("runs the landing's whole order with the words written after done on a remote that is no forge, nothing else committed on main", async () => {
    const space = await landInOrder("bare");
    const after = commitFile(space, "c.txt", "after the landing");
    expect(after.code).not.toBe(0);
    expect(after.err).toContain(`${noChange("main")}`);
  });

  it("runs the same order with the words written after done where the repository has no remote", async () => {
    await landInOrder("none");
  });
});
