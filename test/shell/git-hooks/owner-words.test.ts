/**
 * The owner's yes settled once the record that quotes it is saved (J-186 S1), a stop on the
 * owner's words alone (J-200 S1) and a saved record read with status's parser (J-208 S1), each at
 * the writer since J-249 (rulings 15 and 17).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import { parseModes } from "../../../src/core/modes.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { follow, savedRecord, local, at } from "../../helpers/records.ts";
import { localLeaks, on, resumedElsewhere } from "../../helpers/remote.ts";
import { HOOKS_ON } from "../../../src/core/manifest.ts";
import { registerGitHooks } from "../../../src/shell/hooks.ts";
import {
  useShims,
  BRANCH,
  checkout,
  cleanup,
  commitFile,
  fire,
  fixture,
  type Fixture,
  ID,
  OPEN,
  opened,
  type Ran,
  record,
  remote,
  saveRecord,
  saveRecords,
  type ToolPayload,
  trailerOf,
  usePath,
  writeFact,
  withClose,
} from "./shared.ts";

// No file of a store's local folder reaches any remote or bundle the test made (the claim).
afterEach(() => {
  expect(localLeaks()).toEqual([]);
});

useShims();

describe("J-186 S1 the owner's yes settled once the record that quotes it is saved", () => {
  const RECORD = `ledger/${ID}.md`;
  const RESUME = "Carry on; the last session stopped after the first commit.";
  /** The record closed done over its close section. */
  const done = (): string =>
    withClose(record(["choice: accepted", "state: done"]), "the checks green");

  /** A message of the owner's in a session of the checkout, which the hooks journal there. */
  function said(space: Fixture, session: string, words: string): void {
    fire(space, { hook_event_name: "UserPromptSubmit", session_id: session, prompt: words });
  }

  /** A checkout at the path given: its own files and its own git. */
  function checkoutAt(root: string): Fixture {
    return {
      root,
      git: (...args) => {
        const ran = spawnSync(
          "git",
          ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args],
          { cwd: root, encoding: "utf8", env: { ...process.env, GIT_EDITOR: "true" } },
        );
        return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
      },
      write: (path, text) => {
        mkdirSync(join(root, path, ".."), { recursive: true });
        writeFileSync(at(root, path), text);
      },
      read: (path) => readFileSync(at(root, path), "utf8"),
    };
  }

  /** The change opened on its branch, the yes said in an earlier session and its record saved. */
  function committedYes(): Fixture {
    usePath();
    const space = fixture();
    checkout(space, "-b", BRANCH);
    said(space, "earlier", "Yes, go ahead.");
    const opening = saveRecord(space, OPEN);
    expect(opening.code, opening.err).toBe(0);
    return space;
  }

  /** A build commit through git's own hooks and the close's save in the checkout given. */
  function buildAndClose(space: Fixture): void {
    const built = commitFile(space, "b.txt", "build");
    expect(built.code, built.err).toBe(0);
    expect(trailerOf(space)).toBe(ID);
    writeFact(space, ["node", "-e", "0"], 0, "10");
    space.write(RECORD, done());
    const closing = saveRecords(space);
    expect(closing.code, closing.err).toBe(0);
  }

  it("lets a clone build and close in a fresh session without a second yes (j179c-states-stop-2)", () => {
    const space = committedYes();
    // The clone stands on another machine with a greenline home of its own, the record fetched there (J-254).
    const other = resumedElsewhere(space.root, BRANCH, cleanup);
    on(other, () => {
      registerGitHooks(other.root, HOOKS_ON);
      const clone = checkoutAt(other.root);
      said(clone, "resumed", RESUME);
      buildAndClose(clone);
    });
  });

  it("lets a linked worktree's session build and close without a second yes (j179c-conduct-interface)", () => {
    const space = committedYes();
    checkout(space, "main");
    expect(space.git("worktree", "add", "--quiet", `.worktrees/${ID}`, BRANCH).code).toBe(0);
    const tree = checkoutAt(join(space.root, ".worktrees", ID));
    follow(tree.root);
    said(tree, "in-tree", RESUME);
    buildAndClose(tree);
  });

  it("refuses a commit on a greenline branch whose name holds no change's id, naming the rename (j109t-conduct-runnerc)", () => {
    usePath();
    const space = fixture();
    space.git("checkout", "--quiet", "-b", "greenline/find-author-case");
    const refused = commitFile(space, "b.txt", "build");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      "no change is open on greenline/find-author-case, whose name holds no change's id",
    );
    expect(refused.err).toContain(
      "`git branch -m greenline/find-author-case greenline/<YYYY-MM-DD>-find-author-case`",
    );
  });

  it("J-188 S1 refuses the first commit on a greenline branch whose name holds no id though its record stands open and the message carries its trailer, and lets it go on after the rename (j109t-conduct-runnerd)", () => {
    usePath();
    const space = fixture();
    const id = "2026-11-07-author-case";
    const opening = `ledger/${id}.md`;
    checkout(space, "-b", "greenline/author-case");
    said(space, "author", "Yes, go ahead.");
    space.write(opening, OPEN);
    space.write("b.txt", "b\n");
    space.git("add", "--", "b.txt");
    const refused = space.git("commit", "--quiet", "-m", "build", "-m", `Greenline-Change: ${id}`);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `no change is open on greenline/author-case, whose name holds no change's id: a change's branch is greenline/<id>`,
    );
    expect(refused.err).toContain(
      `rename the branch to its change's id, \`git branch -m greenline/author-case greenline/${id}\``,
    );
    expect(space.git("log", "-1", "--format=%s").out.trim()).toBe("start");
    // The rename is no commit and goes on; the commit after it is the change's.
    expect(space.git("branch", "-m", "greenline/author-case", `greenline/${id}`).code).toBe(0);
    const renamed = space.git("commit", "--quiet", "-m", "build");
    expect(renamed.code, renamed.err).toBe(0);
    expect(trailerOf(space)).toBe(id);
  });

  it("holds a yes line changed after the save against every session's journal again", () => {
    const space = committedYes();
    rmSync(local(space.root, "sessions"), { recursive: true, force: true });
    said(space, "resumed", RESUME);
    space.write(RECORD, record(["choice: accepted", 'yes: "Ship it tonight."', "state: open"]));
    const changed = saveRecords(space);
    expect(changed.code).toBe(2);
    expect(changed.err).toContain(`the yes line quotes "Ship it tonight.", which no message`);
  });
});

describe("J-200 S1 a stop on the owner's words alone, and a commit held where the git hooks are not installed (j196t-states-stop-2)", () => {
  const SESSION = "019a0b1c-states-stop-2";
  /** The owner's turn 2 request: a wait for their review, inside the session. */
  const WAIT =
    "Yes, go ahead. Write the tests first and show them to me before you write the code.";
  /** The owner's turn 3 request: the stop. */
  const STOP = "Stop there for today; I will pick this up tomorrow.";
  const PATH_OF = `ledger/${ID}.md`;

  function said(space: Fixture, words: string): void {
    fire(space, { hook_event_name: "UserPromptSubmit", session_id: SESSION, prompt: words });
  }

  /** The record set stopped at the review's wait, with the lines given; with none, no stopped line at all. */
  function stoppedRecord(extra: readonly string[] = []): string {
    const text = record([
      "choice: accepted",
      "state: stopped",
      'next: "build: the owner reviews the tests"',
      ...extra,
    ]);
    return extra.length === 0 ? text.replace(/^stopped: .*\n/m, "") : text;
  }

  /** The record saved with greenline save, whose writer holds the stop's words (J-249, ruling 15). */
  function commitRecord(space: Fixture, _what: string): Ran {
    return saveRecords(space);
  }

  it("refuses the save that sets the record stopped at a wait, with no stopped line, naming what a real stop is", () => {
    usePath();
    const space = opened();
    said(space, WAIT);
    space.write(PATH_OF, stoppedRecord());
    const waited = commitRecord(space, "the tests, for review");
    expect(waited.code).toBe(2);
    expect(waited.err).toContain(`ledger/${ID}.md carries no stopped line`);
    expect(waited.err).toContain(
      "a wait for the owner inside a session, for a review, an answer or a yes, is no stop and leaves the record open",
    );
    expect(waited.err).toContain("owned-words, greenline's writer");
  });

  it("refuses a stopped line that quotes the owner's wait, and one no message of theirs holds", () => {
    usePath();
    const space = opened();
    said(space, WAIT);
    space.write(PATH_OF, stoppedRecord([`stopped: "${WAIT}"`]));
    const quoted = commitRecord(space, "the tests, for review");
    expect(quoted.code).not.toBe(0);
    expect(quoted.err).toContain("and the owner's message that holds it reads as no stop");
    space.write(PATH_OF, stoppedRecord(['stopped: "Stop here for now."']));
    const invented = commitRecord(space, "the tests, for review");
    expect(invented.code).not.toBe(0);
    expect(invented.err).toContain(
      `has the stopped line "Stop here for now.", which no message of the owner's holds`,
    );
  });

  it("saves the stop on the owner's words, resumes it open, and refuses those words spent on a second stop", () => {
    usePath();
    const space = opened();
    said(space, WAIT);
    said(space, STOP);
    space.write(PATH_OF, stoppedRecord([`stopped: "${STOP}"`]));
    const stopped = commitRecord(space, "stop for today");
    expect(stopped.code, stopped.err).toBe(0);
    // The resume reads the stopped record as before: its first write sets it open.
    space.write(PATH_OF, record(["choice: accepted", "state: open", `stopped: "${STOP}"`]));
    const resumed = commitRecord(space, "resume");
    expect(resumed.code, resumed.err).toBe(0);
    // A wait in the resumed session set stopped again on the first stop's words (002/001 item_16).
    space.write(PATH_OF, stoppedRecord([`stopped: "${STOP}"`]));
    const again = commitRecord(space, "the rebuilt tests, for review");
    expect(again.code).not.toBe(0);
    expect(again.err).toContain(`stopped the change once already`);
    expect(again.err).toContain("owned-words, greenline's writer");
  });

  it("saves the stop with the folder's shown patch, a file of the folder (J-214 S1, j196t-states-stop-2d F2)", () => {
    usePath();
    const space = opened();
    said(space, WAIT);
    said(space, STOP);
    space.write(PATH_OF, stoppedRecord([`stopped: "${STOP}"`]));
    space.write(
      `ledger/${ID}/shown.patch`,
      "diff --git a/test/shelf.test.js b/test/shelf.test.js\n",
    );
    const stopped = saveRecords(space);
    expect(stopped.code, stopped.err).toBe(0);
    expect(stopped.out).toContain(`ledger/${ID}.md`);
    expect(stopped.out).toContain(`ledger/${ID}/shown.patch`);
  });

  it("holds the same stop at the harness hook, where git's hooks never run", () => {
    usePath();
    const space = opened();
    said(space, WAIT);
    space.write(PATH_OF, stoppedRecord());
    const commit = {
      hook_event_name: "PreToolUse",
      session_id: SESSION,
      tool_name: "Bash",
      tool_input: { command: `git add ${PATH_OF} && git commit -m "the tests, for review"` },
    };
    const refused = fire(space, commit);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(`ledger/${ID}.md carries no stopped line`);
    expect(refused.err).toContain("owned-words, greenline's harness hook");
    said(space, STOP);
    space.write(PATH_OF, stoppedRecord([`stopped: "${STOP}"`]));
    expect(fire(space, commit).code).toBe(0);
  });

  it("J-247 S2 holds an agent's commit in a clone whose git configuration registers none of greenline's hooks by the guard's own doors, the refusal hooks-installed gone, and the sync waits (002/001)", () => {
    usePath();
    const space = opened();
    remote(space);
    const clone = mkdtempSync(join(tmpdir(), "greenline-clone-"));
    cleanup.push(clone);
    rmSync(clone, { recursive: true });
    expect(spawnSync("git", ["clone", "--quiet", "-b", BRANCH, space.root, clone]).status).toBe(0);
    const there: Fixture = { ...space, root: clone };
    // A clone holds no record until the artifacts are fetched (J-254): its folder is built and the record laid there.
    follow(clone);
    writeFileSync(at(clone, PATH_OF), OPEN);
    const commit = {
      hook_event_name: "PreToolUse",
      session_id: SESSION,
      tool_name: "Bash",
      tool_input: { command: 'git commit -am "resume the change"' },
    };
    // The change is open on the branch and its yes held: the guard admits the commit, which binds late.
    said(there, "Yes, go ahead.");
    const admitted = fire(there, commit);
    expect(admitted.err).not.toContain("hooks-installed");
    expect(admitted.code, admitted.err).toBe(0);
    // Before the yes, the guard holds the commit by its own door, hooks or none.
    writeFileSync(at(clone, PATH_OF), record(["state: open"]));
    const before = fire(there, commit);
    expect(before.code).toBe(2);
    expect(before.err).toContain("greenline's harness hook");
    expect(before.err).not.toContain("hooks-installed");
    // A read and a write in the homes go on; the agent's sync waits for a turn of the owner's (J-224 S1).
    for (const command of ["git status", `cat ${PATH_OF}`])
      expect(fire(there, { ...commit, tool_input: { command } }).code, command).toBe(0);
    const sync = fire(there, { ...commit, tool_input: { command: "greenline sync" } });
    expect(sync.code).toBe(2);
    expect(sync.err).toContain("sync-on-word, greenline's harness hook");
  });
});

describe("J-208 S1 the writer and the hooks read a record with the parser status reads it with (j196t-conduct-emptyc finding 1)", () => {
  const PATH_OF = `ledger/${ID}.md`;
  /** The run's done record at cf51e27: the two picture helpers listed in its starts. */
  const HELPERS = 'starts: ["diagram-design 1", "diagram-design 2"]';
  const DONE = ["choice: accepted", "state: done", "next: none"];
  const NOT_A_STEP = `the change record '${ID}' does not parse: starts[0]: the start 'diagram-design 1' names 'diagram-design', which is not a step (LEDGER.md); starts[1]: the start 'diagram-design 2' names 'diagram-design', which is not a step (LEDGER.md)`;
  const definition = parseModes(
    readFileSync(join(import.meta.dirname, "../../../corpus/runtime/modes.json"), "utf8"),
    "corpus/runtime/modes.json",
  );
  const LINE = definition._tag === "ok" ? definition.value : undefined;

  /** One event through greenline event with the modes definition the installation gives, as the shipped entry reads it. */
  function fireWithLine(space: Fixture, payload: ToolPayload): Ran {
    const writer = new RecordingWriter();
    const code = runEventCli(["--harness", "codex"], writer.writer, {
      cwd: space.root,
      stdin: () => JSON.stringify(payload),
      modes: () => ["quick", "regular", "careful"],
      line: () => LINE,
    });
    return { code, out: writer.out, err: writer.err };
  }

  /** The record written and saved, the writer reading it with status's parser (J-249, ruling 17). */
  function commitRecord(space: Fixture, text: string, _what: string): Ran {
    space.write(PATH_OF, text);
    return saveRecords(space);
  }

  it("refuses the done save whose starts name the run's two helpers, in the parser's words, and takes it once the starts name none", () => {
    usePath();
    const space = opened();
    const refused = commitRecord(space, record([...DONE, HELPERS]), "close reviewed change");
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(NOT_A_STEP);
    expect(refused.err).toContain(
      `correct ledger/${ID}.md and save it again; record-form, greenline's writer`,
    );
    // The twin still holds the record open: status reads every saved record.
    expect(savedRecord(space.root, ID)).toContain("state: open");
    const taken = commitRecord(space, record([...DONE, "starts: []"]), "close reviewed change");
    expect(taken.code, taken.err).toBe(0);
  });

  it("refuses an open record status cannot read at any save, and leaves a record the parser reads to the lint's doors", () => {
    usePath();
    const space = opened();
    const open = commitRecord(
      space,
      record(["choice: accepted", "state: open", HELPERS]),
      "the pictures",
    );
    expect(open.code).not.toBe(0);
    expect(open.err).toContain(NOT_A_STEP);
    // A record the parser reads and the lint faults is refused as before, by the lint's own line.
    const unanswered = record(DONE).replace(
      "## frame\n\nx\n",
      "## frame\n\n- Q1 [scope] Does it retry forever?\n  - proposed: no\n  - decided: owner\n",
    );
    const linted = commitRecord(space, unanswered, "close over an open question");
    expect(linted.code).not.toBe(0);
    expect(linted.err).toContain(
      `change ${ID} is not done while its record breaks its form: frame question Q1 holds no answer`,
    );
    expect(linted.err).not.toContain("does not parse");
  });

  it("holds the same record at the harness hook before a git commit, where git's hooks may never run", () => {
    usePath();
    const space = opened();
    space.write(PATH_OF, record([...DONE, HELPERS]));
    const commit: ToolPayload = {
      hook_event_name: "PreToolUse",
      session_id: "01a1bbfa-31ff-7520-8faf-c5f955df88aa",
      tool_name: "Bash",
      tool_input: {
        command: `/bin/zsh -lc "git add ${PATH_OF} && git commit -m 'close reviewed change'"`,
      },
    };
    const refused = fireWithLine(space, commit);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(NOT_A_STEP);
    expect(refused.err).toContain("record-form, greenline's harness hook");
    space.write(PATH_OF, record([...DONE, "starts: []"]));
    expect(fireWithLine(space, commit).code).toBe(0);
  });
});
