/**
 * The harness-named worktree branch and a rebase line of one message (J-193 S1), and the agent
 * line at the first save and at done, in the main checkout and a linked worktree (J-192 S1,
 * J-226 S1).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
  record,
  remote,
  saveRecord,
  saveRecords,
  trailerOf,
  usePath,
} from "./shared.ts";
import { local, at } from "../../helpers/records.ts";

useShims();

describe("J-193 S1 the harness-named worktree branch, and a rebase line of one message", () => {
  const AUTHOR = "2026-11-07-author-case";
  const OTHER = "2026-11-07-shelf-copies";
  const TREE = ".claude/worktrees/author-case";
  const NAMED = "worktree-author-case";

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

  /**
   * The main checkout on another change's branch, its record open, and the worktree the harness's
   * tool made from it on the branch it named, where the author change opens with its ground line
   * naming the worktree (j179c-conduct-runnerb, the Claude tester's handback).
   */
  function harnessTree(ground: string): Fixture {
    usePath();
    const space = fixture();
    remote(space);
    checkout(space, "-b", `greenline/${OTHER}`);
    said(space, "shelf", "Yes, go ahead.");
    space.write(`ledger/${OTHER}.md`, OPEN);
    expect(saveRecords(space).code).toBe(0);
    expect(space.git("worktree", "add", "--quiet", "-b", NAMED, TREE).code).toBe(0);
    const tree = checkoutAt(join(space.root, TREE));
    said(tree, "author", "Yes, go ahead.");
    tree.write(
      `ledger/${AUTHOR}.md`,
      record(["choice: accepted", "state: open", `ground: "${ground}"`]),
    );
    return tree;
  }

  it("takes a commit on the branch the harness named as the change's its ground line names, its trailer written", () => {
    const tree = harnessTree(`worktree: ${TREE}`);
    tree.write("b.txt", "b\n");
    tree.git("add", "--", "b.txt");
    const built = tree.git("commit", "--quiet", "-m", "build");
    expect(built.code, built.err).toBe(0);
    expect(trailerOf(tree)).toBe(AUTHOR);
  });

  it("holds the landing's push of that branch to the change's landing line, and lets it go once the words stand", () => {
    const tree = harnessTree(`worktree: ${TREE}`);
    expect(saveRecords(tree).code).toBe(0);
    const held = tree.git("push", "--quiet", "origin", NAMED);
    expect(held.code).not.toBe(0);
    expect(held.err).toContain(
      `change ${AUTHOR}'s branch, mid-change while the record is open, and ledger/${AUTHOR}.md carries no landing line`,
    );
    said(tree, "author", "Push the branch.");
    tree.write(
      `ledger/${AUTHOR}.md`,
      record([
        "choice: accepted",
        "state: open",
        `ground: "worktree: ${TREE}"`,
        'landing: "Push the branch."',
      ]),
    );
    expect(saveRecords(tree).code).toBe(0);
    const pushed = tree.git("push", "--quiet", "origin", NAMED);
    expect(pushed.code, pushed.err).toBe(0);
  });

  it("reads the worktree's own records folder where the ground line names no worktree of it: its one change open, its trailer written (J-249, ruling 11)", () => {
    const tree = harnessTree("branch");
    tree.write("b.txt", "b\n");
    tree.git("add", "--", "b.txt");
    expect(tree.git("commit", "--quiet", "-m", "build").code).toBe(0);
    expect(trailerOf(tree)).toBe(AUTHOR);
  });

  it("refuses at the save a rebase line joined from two of the owner's messages, naming both, and lets one message's words through to the rebase (j109t-conduct-runnere)", () => {
    usePath();
    const space = opened();
    expect(commitFile(space, "b.txt", "add b").code).toBe(0);
    checkout(space, "main");
    expect(commitFile(space, "m.txt", "main moves", "--no-verify").code).toBe(0);
    checkout(space, BRANCH);
    said(space, "rebase", "Reword the last commit.");
    said(space, "rebase", "Your call.");
    const words = (rebase: string) => {
      space.write(
        `ledger/${ID}.md`,
        record(["choice: accepted", "state: open", `rebase: "${rebase}"`]),
      );
      return saveRecords(space);
    };
    // The writer judges the words line at the save that first carries it (J-249, ruling 15).
    const joined = words("Reword the last commit. Your call.");
    expect(joined.code).toBe(2);
    expect(joined.err).toContain(
      `the rebase line of ledger/${ID}.md says "Reword the last commit. Your call.", which no one message of the owner's holds whole: it joins "Reword the last commit." and "Your call.", two of their messages`,
    );
    expect(joined.err).toContain("owned-words, greenline's writer");
    expect(space.git("rebase", "--quiet", "main").code).not.toBe(0);
    space.git("rebase", "--abort");
    expect(words("Reword the last commit.").code).toBe(0);
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
  });
});

describe("J-192 S1 the agent line names the model the harness reports, at the first save and at done", () => {
  /** A Codex session's rollout, its turn context naming the model, as j109t-landing-4c's did. */
  function rollout(space: Fixture): string {
    const path = local(space.root, "work", "rollout.jsonl");
    space.write(
      "work/rollout.jsonl",
      [
        JSON.stringify({ type: "session_meta", payload: { source: "exec" } }),
        JSON.stringify({ type: "turn_context", payload: { model: "gpt-6.1-terra" } }),
      ].join("\n"),
    );
    return path;
  }

  /** The turn's start as Codex hands it, with its rollout's path and no model in the payload. */
  function turnStart(space: Fixture): void {
    fire(
      space,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "s-terra",
        prompt: "findByAuthor should ignore case, as the README says.",
        transcript_path: rollout(space),
      },
      "codex",
    );
  }

  it("refuses the first save carrying codex/GPT-6 where the rollout names gpt-6.1-terra, naming it, then takes the model (j109t-landing-4c F2)", () => {
    usePath();
    const space = fixture();
    checkout(space, "-b", BRANCH);
    turnStart(space);
    const family = saveRecord(
      space,
      record(["choice: owner", "state: open", 'agent: "codex/GPT-6"']),
    );
    expect(family.code).toBe(2);
    expect(family.err).toContain(
      `change ${ID}'s first save carries its record, and the agent line names codex/GPT-6, a model family alone, where the harness reports the model gpt-6.1-terra: write agent: codex/gpt-6.1-terra`,
    );
    expect(family.err).toContain("record-form, greenline's writer");
    const named = saveRecord(
      space,
      record(["choice: owner", "state: open", 'agent: "codex/gpt-6.1-terra"']),
    );
    expect(named.code, named.err).toBe(0);
    expect(commitFile(space, "b.txt", "build").code).toBe(0);
    expect(
      space.git("log", "-1", "--format=%(trailers:key=Greenline-Agent,valueonly)").out.trim(),
    ).toBe("codex/gpt-6.1-terra");
  });

  it("refuses done over a family the record took after its first save, and admits a harness that reports no model", () => {
    usePath();
    // No session note stands: the harness reported no model, so the first save took the line.
    const space = opened(["choice: accepted", "state: open", 'agent: "codex/GPT-6"']);
    turnStart(space);
    const done = saveRecord(
      space,
      record(["choice: accepted", "state: done", "next: none", 'agent: "codex/GPT-6"']),
    );
    expect(done.code).toBe(2);
    expect(done.err).toContain(
      `change ${ID} is not done while its record breaks its form: the agent line names codex/GPT-6, a model family alone`,
    );
  });
});

describe("J-226 S1 the agent line judged in a linked worktree as in the main checkout (j217t-ground findings 1 and 2)", () => {
  /** The session's rollout under the main checkout, its turn context naming gpt-6.1-terra, as j217t-ground's did. */
  function turnStart(space: Fixture): void {
    space.write(
      "work/rollout.jsonl",
      [
        JSON.stringify({ type: "session_meta", payload: { source: "exec" } }),
        JSON.stringify({ type: "turn_context", payload: { model: "gpt-6.1-terra" } }),
      ].join("\n"),
    );
    // The harness runs its hooks in the main checkout, where the session began, as the run's did.
    fire(
      space,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "s-ground",
        prompt: "Add a year filter to the shelf list, on a worktree of its own.",
        transcript_path: local(space.root, "work", "rollout.jsonl"),
      },
      "codex",
    );
  }

  /** The change's linked worktree beside the main checkout, on its own branch. */
  function linkedTree(space: Fixture): Fixture {
    const root = mkdtempSync(join(tmpdir(), "greenline-worktree-"));
    cleanup.push(root);
    rmSync(root, { recursive: true });
    expect(space.git("worktree", "add", "--quiet", "-b", BRANCH, root).code).toBe(0);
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

  it("refuses the first save and the done save carrying codex/GPT-6 in the worktree, the reported model read from the sessions home", () => {
    usePath();
    const space = fixture();
    turnStart(space);
    const tree = linkedTree(space);
    const RECORD = `ledger/${ID}.md`;
    tree.write(RECORD, record(["choice: owner", "state: open", 'agent: "codex/GPT-6"']));
    const first = saveRecords(tree);
    expect(first.code).toBe(2);
    expect(first.err).toContain(
      `the agent line names codex/GPT-6, a model family alone, where the harness reports the model gpt-6.1-terra: write agent: codex/gpt-6.1-terra`,
    );
    tree.write(RECORD, record(["choice: owner", "state: open", 'agent: "codex/gpt-6.1-terra"']));
    const named = saveRecords(tree);
    expect(named.code, named.err).toBe(0);
    // The family written back at the close is refused at done there too.
    tree.write(
      RECORD,
      record(["choice: owner", "state: done", "next: none", 'agent: "codex/GPT-6"']),
    );
    const done = saveRecords(tree);
    expect(done.code).toBe(2);
    expect(done.err).toContain(
      `change ${ID} is not done while its record breaks its form: the agent line names codex/GPT-6, a model family alone`,
    );
  });
});
