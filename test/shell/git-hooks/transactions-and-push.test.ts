/**
 * reference-transaction, pre-rebase and pre-push (J-93 S3), and the default branch of a
 * repository with no remote holding an open change (J-98 S1).
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOOKS_ON } from "../../../src/core/manifest.ts";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import {
  useShims,
  BRANCH,
  checkout,
  commitFile,
  fixture,
  type Fixture,
  ID,
  manifest,
  noChange,
  OPEN,
  opened,
  type Ran,
  record,
  remote,
  saveRecord,
  saveRecords,
  trailerOf,
  usePath,
  writeFact,
} from "./shared.ts";

useShims();

describe("J-93 S3 reference-transaction and pre-rebase", () => {
  it("refuses an amend, a reset to another commit and a forced branch move of the change's branch", () => {
    usePath();
    const space = opened();
    expect(commitFile(space, "b.txt", "add b").code).toBe(0);
    const head = space.git("rev-parse", "HEAD").out.trim();
    const amend = space.git("commit", "--quiet", "--amend", "-m", "add b, reworded");
    expect(amend.code).not.toBe(0);
    expect(amend.err).toContain(`this would rewrite change ${ID}'s history`);
    const reset = space.git("reset", "--quiet", "--hard", "HEAD~1");
    expect(reset.code).not.toBe(0);
    space.git("checkout", "--quiet", "main");
    const moved = space.git("branch", "-f", BRANCH, "main");
    expect(moved.code).not.toBe(0);
    expect(space.git("rev-parse", BRANCH).out.trim()).toBe(head);
  });

  it("refuses a rebase of the change's branch before any work, and lets one through with the owner's rebase line", () => {
    usePath();
    const space = opened();
    expect(commitFile(space, "b.txt", "add b").code).toBe(0);
    checkout(space, "main");
    // main holds no open change, so only the owner's bypass moves it.
    expect(commitFile(space, "m.txt", "main moves", "--no-verify").code).toBe(0);
    checkout(space, BRANCH);
    const refused = space.git("rebase", "--quiet", "main");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("carries no rebase line");
    expect(
      saveRecord(
        space,
        record(["choice: accepted", "state: open", 'rebase: "the owner: rebase onto main"']),
      ).code,
    ).toBe(0);
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
    const amended = space.git("commit", "--quiet", "--amend", "-m", "reworded with the words");
    expect(amended.code, amended.err).toBe(0);
    const events = space.read(`work/${ID}/events.jsonl`);
    expect(events).toContain('"kind":"rewrite"');
    expect(events).toContain('"by":"amend"');
    expect(events).toContain('"by":"rebase"');
  });
});

describe("J-93 S3 pre-push", () => {
  it("refuses a push of the change's branch while the record lacks landing, and allows it once the owner's words are saved", () => {
    usePath();
    const space = opened();
    remote(space);
    const refused = space.git("push", "--quiet", "origin", BRANCH);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("carries no landing line");
    space.write(
      `ledger/${ID}.md`,
      record(["choice: accepted", "state: open", 'landing: "push it, the owner"']),
    );
    // J-129 S4: unsaved, the landing line lifts no push.
    const uncommitted = space.git("push", "--quiet", "origin", BRANCH);
    expect(uncommitted.code).not.toBe(0);
    expect(uncommitted.err).toContain("holds the landing line only in the records folder, unsaved");
    expect(saveRecords(space).code).toBe(0);
    const pushed = space.git("push", "--quiet", "origin", BRANCH);
    expect(pushed.code, pushed.err).toBe(0);
  });

  it("refuses a force push of the change's branch with the landing words alone, and lets it through with the rebase words too (J-114 S3)", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open", 'landing: "push it, the owner"']);
    remote(space);
    expect(commitFile(space, "b.txt", "add b").code).toBe(0);
    expect(space.git("push", "--quiet", "origin", BRANCH).code).toBe(0);
    space.write(
      `ledger/${ID}.md`,
      record([
        "choice: accepted",
        "state: open",
        'landing: "push it, the owner"',
        'rebase: "the owner: rework the branch"',
      ]),
    );
    // J-129 S4: an amend while the rebase line stands unsaved is refused; the line is saved first.
    const carried = space.git("commit", "--quiet", "--amend", "-m", "add b, reworded");
    expect(carried.code).not.toBe(0);
    expect(carried.err).toContain("holds the rebase line only in the records folder, unsaved");
    expect(saveRecords(space).code).toBe(0);
    expect(space.git("commit", "--quiet", "--amend", "-m", "add b, reworded").code).toBe(0);
    const withBoth = space.git("push", "--quiet", "--force", "origin", BRANCH);
    expect(withBoth.code, withBoth.err).toBe(0);
    expect(
      saveRecord(
        space,
        record(["choice: accepted", "state: open", 'landing: "push it, the owner"']),
      ).code,
    ).toBe(0);
    expect(commitFile(space, "c.txt", "after the rebase words withdrawn").code).toBe(0);
    expect(space.git("push", "--quiet", "origin", BRANCH).code).toBe(0);
    const rewritten = space.git("reset", "--quiet", "--soft", "HEAD~1");
    expect(rewritten.code).not.toBe(0);
  });
});

describe("J-98 S1 the default branch of a repository with no remote holds an open change", () => {
  /** What a test pipes as Claude Code's payload: its event's name and the fields the event reads. */
  interface Payload {
    readonly hook_event_name: string;
    readonly tool_name?: string;
    readonly tool_input?: { readonly file_path: string; readonly content: string };
    readonly cwd?: string;
  }

  /** One event through greenline event, as Claude Code's adapter pipes it. */
  function event(space: Fixture, payload: Payload): Ran {
    const writer = new RecordingWriter();
    const code = runEventCli(["--harness", "claude-code"], writer.writer, {
      cwd: space.root,
      stdin: () => JSON.stringify(payload),
    });
    return { code, out: writer.out, err: writer.err };
  }

  it("refuses a commit and a write before the yes, writes the trailer on every commit of the change, and refuses a done over red at the save", () => {
    usePath();
    const space = fixture({
      manifest: manifest(HOOKS_ON, [{ name: "unit", command: "pnpm run test", dir: "." }]),
    });
    expect(space.git("remote").out).toBe("");
    // Before the yes: the record stands with no choice line.
    space.write(`ledger/${ID}.md`, record(["state: open"]));
    const early = commitFile(space, "e.txt", "too early");
    expect(early.code).not.toBe(0);
    expect(early.err).toContain(`ledger/${ID}.md carries no choice line`);
    space.git("reset", "--quiet", "--", "e.txt");
    const write = event(space, {
      hook_event_name: "PreToolUse",
      tool_name: "Write",
      tool_input: { file_path: join(space.root, "src/a.ts"), content: "x" },
      cwd: space.root,
    });
    expect(write.code).toBe(2);
    expect(write.err).toContain(`ledger/${ID}.md carries no choice line`);
    const mirror = event(space, { hook_event_name: "SessionStart" });
    expect(mirror.out).toContain(`greenline: change ${ID}, quick, open.`);
    expect(mirror.out).not.toContain("no open change");
    // The yes: every commit of the change carries its trailer.
    const yes = saveRecord(space, OPEN);
    expect(yes.code, yes.err).toBe(0);
    expect(commitFile(space, "b.txt", "build").code).toBe(0);
    expect(trailerOf(space)).toBe(ID);
    // The close: refused at the save over a red check, let through over green (J-249, ruling 17).
    const done = (): Ran =>
      saveRecord(
        space,
        record(["choice: accepted", "state: done", 'outcome: "The change landed."']),
      );
    writeFact(space, ["pnpm", "run", "test"], 1, "10");
    const red = done();
    expect(red.code).toBe(2);
    expect(red.err).toContain("the latest recorded run of the declared check 'unit' exited 1");
    writeFact(space, ["pnpm", "run", "test"], 0, "11");
    const closed = done();
    expect(closed.code, closed.err).toBe(0);
    // Once the change is done, the default branch holds no change again, so a commit there is refused (J-102 S1).
    const after = commitFile(space, "c.txt", "after the close");
    expect(after.code).not.toBe(0);
    expect(after.err).toContain(noChange("main"));
    expect(commitFile(space, "c.txt", "after the close", "--no-verify").code).toBe(0);
    expect(trailerOf(space)).toBe("");
    expect(event(space, { hook_event_name: "SessionStart" }).out).toContain("no open change");
  });

  it("where a remote exists, the default branch holds no open change: no trailer, no open change in the mirror, and the commit and the write refused as no change's (J-102 S1)", () => {
    usePath();
    const space = fixture();
    remote(space);
    space.write(`ledger/${ID}.md`, record(["state: open"]));
    const write = event(space, {
      hook_event_name: "PreToolUse",
      tool_name: "Write",
      tool_input: { file_path: join(space.root, "src/a.ts"), content: "x" },
    });
    expect(write.code).toBe(2);
    expect(write.err).toContain(noChange("main"));
    expect(event(space, { hook_event_name: "SessionStart" }).out).toContain("no open change");
    expect(commitFile(space, "m.txt", "on main").err).toContain(noChange("main"));
    expect(space.git("commit", "--quiet", "--no-verify", "-m", "on main").code).toBe(0);
    expect(trailerOf(space)).toBe("");
  });
});
