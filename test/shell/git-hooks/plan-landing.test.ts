/**
 * J-272 S1, the push and merge doors after a done close, walked on real git
 * with greenline's hooks in a strict clone (the run j258c-commits-landing,
 * finding 1): a planning change's branch, its commits carrying its tickets'
 * lines, pushes on the planning record's saved landing words at the harness
 * hook and at git's pre-push, and is refused without them (ruling 2);
 * tickets of two plans, or a ticket whose plan no record leads, find no change, and the
 * refusal says so; and the harness hook's merge door reads a merge's
 * message file as it reads `-m` (ruling 3).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { local } from "../../helpers/records.ts";
import {
  checkout,
  fire,
  fixture,
  record,
  remote,
  saveRecords,
  useShims,
  usePath,
  writeFact,
  type Fixture,
  type Ran,
} from "./shared.ts";

useShims();

const PLAN = "2026-10-01-renew";
const PLANNING = "2026-11-27-loan-renewal";
const RENEW = "2026-11-27-renew-once";
const LATE = "2026-11-27-days-late";
const GROUND = "feature/overdue";
const WORDS = "Yes, land it: push the branch and open the pull request.";
const PUSH = `git push -u origin ${GROUND}`;

/** A Bash call before it runs, as Claude Code pipes it, in the fixture's root. */
function guard(space: Fixture, command: string): Ran {
  return fire(space, {
    hook_event_name: "PreToolUse",
    session_id: "land-1",
    tool_name: "Bash",
    cwd: space.root,
    tool_input: { command },
  });
}

/** A message of the owner's in the session, which the hooks journal (J-176 S1). */
function ownerSaid(space: Fixture, words: string): void {
  fire(space, { hook_event_name: "UserPromptSubmit", session_id: "land-1", prompt: words });
}

/** The planning record, its plan's line, its ground the branch, and the lines given. */
function planning(state: string, lines: readonly string[] = []): string {
  return record(["choice: owner", `state: ${state}`, `plan: ${PLAN}`, "ground: branch", ...lines]);
}

/** A ticket's record of the plan given, the plan's own steps left to the planning record. */
function ticket(
  state: string,
  name: string,
  plan: string = PLAN,
  lines: readonly string[] = [],
): string {
  return record([
    "choice: accepted",
    `state: ${state}`,
    `plan: ${plan}`,
    `ticket: ${name}`,
    ...lines,
  ]).replace(/## (?:frame|plan|anticipate)\n\n[^\n]*\n\n/g, "");
}

/** A strict clone with a remote that holds main, on the ground branch. */
function grounded(): Fixture {
  usePath();
  const space = fixture();
  remote(space);
  expect(space.git("push", "--quiet", "origin", "main").code).toBe(0);
  expect(checkout(space, "-b", GROUND).code).toBe(0);
  return space;
}

/** A commit of one file carrying a change's line, the hooks writing the rest. */
function commitFor(space: Fixture, id: string, path: string): void {
  space.write(path, `${path}\n`);
  space.git("add", path);
  const made = space.git("commit", "--quiet", "-m", `${path}`, "-m", `Greenline-Change: ${id}`);
  expect(made.code, made.err).toBe(0);
}

/**
 * The run's shape: a planning change and its two tickets opened on the ground
 * branch, each ticket's commit carrying its own line, every record closed done
 * over a green check, the planning record saved with the lines given.
 */
function plannedAndClosed(lines: readonly string[] = []): Fixture {
  const space = grounded();
  space.write(`ledger/${PLANNING}.md`, planning("open"));
  space.write(`ledger/${RENEW}.md`, ticket("open", "renew-once"));
  space.write(`ledger/${LATE}.md`, ticket("open", "days-late"));
  const opened = saveRecords(space);
  expect(opened.code, opened.err).toBe(0);
  commitFor(space, RENEW, "renew.js");
  commitFor(space, LATE, "late.js");
  const carried = space.git("log", "--format=%(trailers:key=Greenline-Change,valueonly)", "main..");
  expect(carried.out.split("\n").filter((line) => line !== "")).toEqual([LATE, RENEW]);
  for (const id of [PLANNING, RENEW, LATE])
    writeFact(space, ["node", "-e", "0"], 0, "10", undefined, id);
  space.write(`ledger/${RENEW}.md`, ticket("done", "renew-once"));
  space.write(`ledger/${LATE}.md`, ticket("done", "days-late"));
  space.write(`ledger/${PLANNING}.md`, planning("done", lines));
  const closed = saveRecords(space);
  expect(closed.code, closed.err).toBe(0);
  return space;
}

/** A commit carrying the change line given, past the doors that refuse it, as a branch's history may hold it. */
function bareCommit(space: Fixture, id: string, path: string): void {
  space.write(path, `${path}\n`);
  space.git("add", path);
  const made = space.git(
    "commit",
    "--quiet",
    "--no-verify",
    "-m",
    `${path}\n\nGreenline-Change: ${id}`,
  );
  expect(made.code, made.err).toBe(0);
  expect(
    space.git("log", "-1", "--format=%(trailers:key=Greenline-Change,valueonly)").out.trim(),
  ).toBe(id);
}

describe("J-272 ruling 2 a planning change's branch with its tickets' commits pushes on the planning record's words", () => {
  it("refuses the push at both doors as the planning change's without its landing line, a ticket's lifting nothing, and lets it through once the words are saved", () => {
    const space = plannedAndClosed();
    // j258c-commits-landing: the harness hook named a branch other than the change's, finding none.
    const unasked = guard(space, PUSH);
    expect(unasked.code).toBe(2);
    expect(unasked.err).toContain(
      `would push ${GROUND}, change ${PLANNING}'s branch, and ledger/${PLANNING}.md holds no landing line`,
    );
    expect(unasked.err).not.toContain("other than the change's");
    // A strict clone's pre-push let it through with no hold before: it holds it to the same line.
    const hooked = space.git("push", "--quiet", "-u", "origin", GROUND);
    expect(hooked.code).not.toBe(0);
    expect(hooked.err).toContain(
      `the push updates refs/heads/${GROUND}, change ${PLANNING}'s branch, and ledger/${PLANNING}.md carries no landing line`,
    );
    // A ticket's own landing line lifts nothing: the push is the planning change's.
    ownerSaid(space, WORDS);
    space.write(`ledger/${RENEW}.md`, ticket("done", "renew-once", PLAN, [`landing: "${WORDS}"`]));
    const ticketSaved = saveRecords(space);
    expect(ticketSaved.code, ticketSaved.err).toBe(0);
    const ticketWords = guard(space, PUSH);
    expect(ticketWords.code).toBe(2);
    expect(ticketWords.err).toContain(`ledger/${PLANNING}.md holds no landing line`);
    expect(space.git("push", "--quiet", "-u", "origin", GROUND).code).not.toBe(0);
    // The owner's words saved on the done planning record lift both doors.
    space.write(`ledger/${PLANNING}.md`, planning("done", [`landing: "${WORDS}"`]));
    const saved = saveRecords(space);
    expect(saved.code, saved.err).toBe(0);
    const allowed = guard(space, PUSH);
    expect(allowed.code, allowed.err).toBe(0);
    const pushed = space.git("push", "--quiet", "-u", "origin", GROUND);
    expect(pushed.code, pushed.err).toBe(0);
  });

  it("finds no change for tickets of two plans on one branch, nor for a ticket whose plan no record leads, and says so", () => {
    const space = grounded();
    const OTHER = "2026-11-27-fees";
    const FEES = "2026-11-27-fee-waiver";
    const STRAY = "2026-11-27-stray";
    space.write(`ledger/${PLANNING}.md`, planning("done", [`landing: "${WORDS}"`]));
    space.write(`ledger/${RENEW}.md`, ticket("done", "renew-once"));
    space.write(
      `ledger/${OTHER}.md`,
      record(["choice: owner", "state: done", "plan: 2026-10-02-fees", `landing: "${WORDS}"`]),
    );
    space.write(`ledger/${FEES}.md`, ticket("done", "fee-waiver", "2026-10-02-fees"));
    space.write(`ledger/${STRAY}.md`, ticket("done", "stray", "2026-10-03-orphan"));
    for (const id of [PLANNING, RENEW, OTHER, FEES, STRAY])
      writeFact(space, ["node", "-e", "0"], 0, "10", undefined, id);
    const saved = saveRecords(space);
    expect(saved.code, saved.err).toBe(0);
    bareCommit(space, RENEW, "renew.js");
    // One plan's ticket alone is its planning change's push, lifted by that record's words.
    const one = guard(space, PUSH);
    expect(one.code, one.err).toBe(0);
    bareCommit(space, FEES, "fees.js");
    const two = guard(space, PUSH);
    expect(two.code).toBe(2);
    expect(two.err).toContain(`\`${PUSH}\` would push, and no change was found for it`);
    expect(two.err).toContain("a plan's tickets read as their planning change");
    expect(two.err).not.toContain("other than the change's");
    // A strict clone's pre-push, which let such a push through, refuses it in the same words.
    const hooked = space.git("push", "--quiet", "-u", "origin", GROUND);
    expect(hooked.code).not.toBe(0);
    expect(hooked.err).toContain("and no change was found for it");
    // A ticket whose plan no record leads, a record never saving a ticket with no plan, is no one change's push either.
    expect(checkout(space, "-b", "feature/stray", "main").code).toBe(0);
    bareCommit(space, STRAY, "stray.js");
    const stray = guard(space, "git push -u origin feature/stray");
    expect(stray.code).toBe(2);
    expect(stray.err).toContain("would push, and no change was found for it");
    const strayHooked = space.git("push", "--quiet", "-u", "origin", "feature/stray");
    expect(strayHooked.code).not.toBe(0);
    expect(strayHooked.err).toContain("and no change was found for it");
  });
});

describe("J-272 ruling 3 the harness hook's merge door reads a merge's message file, as it reads -m", () => {
  it("holds a merge with -F whose file carries the planning change's line to its landing words, as one with -m, refuses a file it cannot read first, and lets it through on words naming the base", () => {
    const space = plannedAndClosed([`landing: "${WORDS}"`]);
    expect(checkout(space, "main").code).toBe(0);
    const message = `Merge ${PLANNING} into main\n\nGreenline-Change: ${PLANNING}\n`;
    const file = local(space.root, "work", PLANNING, "merge-message.txt");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, message);
    const unnamed = `this merge would land change ${PLANNING} on main, a base the owner's words in its landing line do not name`;
    const filed = guard(space, `git merge --no-ff -F ${file} ${GROUND}`);
    expect(filed.code).toBe(2);
    expect(filed.err).toContain(unnamed);
    const messaged = guard(space, `git merge --no-ff -m "${message.trim()}" ${GROUND}`);
    expect(messaged.code).toBe(2);
    expect(messaged.err).toContain(unnamed);
    // git reads a trailer with space before its colon, and a unique prefix of --file, as the door does.
    const spaced = local(space.root, "work", PLANNING, "spaced.txt");
    writeFileSync(spaced, `Merge\n\nGreenline-Change : ${PLANNING}\n`);
    const loose = guard(space, `git merge --no-ff --fil ${spaced} ${GROUND}`);
    expect(loose.code).toBe(2);
    expect(loose.err).toContain(unnamed);
    // A file the door cannot read before the merge runs: the standard input, by name or by path, a file nowhere, one the same command writes.
    const stdin = guard(space, `git merge --no-ff -F - ${GROUND}`);
    expect(stdin.code).toBe(2);
    expect(stdin.err).toContain("the merge's message file is its standard input");
    const piped = guard(
      space,
      `printf 'Merge\\n\\nGreenline-Change: ${PLANNING}\\n' | git merge --no-ff -F /dev/stdin ${GROUND}`,
    );
    expect(piped.code).toBe(2);
    expect(piped.err).toContain("the merge's message file /dev/stdin is no file the door can read");
    const nowhere = guard(space, `git merge --no-ff -F missing.txt ${GROUND}`);
    expect(nowhere.code).toBe(2);
    expect(nowhere.err).toContain(
      "the merge's message file missing.txt is no file the door can read",
    );
    // A file standing before the command but written by it would be read as it was: it is not read at all.
    writeFileSync(join(space.root, "msg.txt"), "Merge\n");
    const same = guard(
      space,
      `printf 'Merge\\n\\nGreenline-Change: ${PLANNING}\\n' > msg.txt && git merge --no-ff -F msg.txt ${GROUND}`,
    );
    expect(same.code).toBe(2);
    expect(same.err).toContain("the merge's message file msg.txt is written by the same command");
    expect(same.err).toContain("; landing-words");
    writeFileSync(join(space.root, "staged.txt"), message);
    const copied = guard(space, `cp staged.txt msg.txt && git merge --no-ff -F msg.txt ${GROUND}`);
    expect(copied.code).toBe(2);
    expect(copied.err).toContain("the merge's message file msg.txt is written by the same command");
    // The words naming the base, saved on the planning change's branch, lift the merge with its file.
    expect(checkout(space, GROUND).code).toBe(0);
    ownerSaid(space, "Merge it.");
    space.write(
      `ledger/${PLANNING}.md`,
      planning("done", ['landing: "merge into main: Merge it."']),
    );
    const saved = saveRecords(space);
    expect(saved.code, saved.err).toBe(0);
    expect(checkout(space, "main").code).toBe(0);
    const lifted = guard(space, `git merge --no-ff -F ${file} ${GROUND}`);
    expect(lifted.code, lifted.err).toBe(0);
  });
});
