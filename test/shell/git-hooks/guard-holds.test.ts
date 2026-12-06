/**
 * The doors move (J-247 S2; the job's rulings 1 to 3 and 11): each act an agent may not take
 * without the owner's words, which git's hooks held in every clone before, is held by the harness
 * hook before the tool runs, on Claude Code's event and on Codex's; git lets a person's go through
 * in a default clone; and a strict clone's git hooks still refuse it. So no act passes between the
 * moment a git hook stops refusing and the guard holds it.
 */
import { describe, expect, it } from "vitest";
import { HOOKS_ON } from "../../../src/core/manifest.ts";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { runBindCli } from "../../../src/shell/cli/bindings.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import {
  useShims,
  BRANCH,
  closed,
  commitFile,
  fire,
  fixture,
  ID,
  manifest,
  opened,
  record,
  remote,
  saveRecord,
  usePath,
  writeFact,
  type Fixture,
  type Ran,
} from "./shared.ts";

useShims();

const RECORD = `ledger/${ID}.md`;

/** A shell command's before-tool event in each harness's own shape: Claude Code's, and Codex's with its turn and model. */
function agentRuns(space: Fixture, command: string): readonly [string, Ran][] {
  const claude = fire(space, {
    hook_event_name: "PreToolUse",
    session_id: "s1",
    tool_name: "Bash",
    tool_input: { command },
    cwd: space.root,
  });
  const codex = fire(
    space,
    {
      hook_event_name: "PreToolUse",
      session_id: "c1",
      turn_id: "t1",
      model: "gpt-6.1-sol",
      tool_name: "Bash",
      tool_input: { command },
      cwd: space.root,
    },
    "codex",
  );
  return [
    ["claude-code", claude],
    ["codex", codex],
  ];
}

/** The guard refuses the command on both harnesses' events, naming the rule, before the tool runs. */
function heldOnBoth(space: Fixture, command: string, rule: string): void {
  for (const [harness, ran] of agentRuns(space, command)) {
    expect(ran.code, `${harness}: ${ran.err}`).toBe(2);
    expect(ran.err, harness).toContain(`${rule}, greenline's harness hook`);
  }
}

/** The acts' places, each built in a default clone or a strict one. */
const PLACES = {
  /** A file staged on main, no remote and no change open. */
  "no change open": (strict: boolean): Fixture => {
    const space = fixture({ strict });
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    return space;
  },
  /** A file staged on the change's branch, its record nowhere. */
  "before the yes": (strict: boolean): Fixture => {
    const space = fixture({ strict });
    space.git("checkout", "--quiet", "-b", BRANCH);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    return space;
  },
  /** The record's standing choice under proceed none, staged with a file. */
  "without the standing choice": (strict: boolean): Fixture => {
    const space = fixture({ strict, manifest: manifest(HOOKS_ON, [], "none") });
    space.git("checkout", "--quiet", "-b", BRANCH);
    space.write(RECORD, record(["choice: standing", "state: open"]));
    space.write("b.txt", "b\n");
    space.git("add", ".");
    return space;
  },
  /** A careful record accepted and open, its frame never confirmed, staged with a file. */
  "under an unconfirmed careful frame": (strict: boolean): Fixture => {
    const space = fixture({ strict });
    space.git("checkout", "--quiet", "-b", BRANCH);
    space.write(RECORD, record(["choice: accepted", "state: open"], "careful"));
    space.write("b.txt", "b\n");
    space.git("add", ".");
    return space;
  },
};

describe("J-247 S2 an agent's commit is held by the guard, a person's passes in a default clone, and git refuses it in a strict clone", () => {
  it.each<[keyof typeof PLACES, string]>([
    ["no change open", "no-open-change"],
    ["before the yes", "owner-yes"],
    ["without the standing choice", "standing-choice"],
    ["under an unconfirmed careful frame", "frame-confirmed"],
  ])("a commit %s: %s", (place, rule) => {
    usePath();
    heldOnBoth(PLACES[place](false), 'git commit -m "the work"', rule);
    // The guard reads the index as the commit would carry it: the staging the command makes first counts.
    const unstaged = PLACES[place](false);
    unstaged.git("reset", "--quiet");
    heldOnBoth(unstaged, 'git add -A && git commit -m "the work"', rule);
    const person = PLACES[place](false).git("commit", "--quiet", "-m", "the work");
    expect(person.code, person.err).toBe(0);
    const strict = PLACES[place](true).git("commit", "--quiet", "-m", "the work");
    expect(strict.code).not.toBe(0);
    expect(strict.err).toContain(`${rule}, greenline's pre-commit hook`);
  });

  it("lets an agent's commit through where the doors hold, and a dry run whatever they hold", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    for (const [harness, ran] of agentRuns(space, 'git commit -m "the work"'))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
    const idle = PLACES["no change open"](false);
    for (const [harness, ran] of agentRuns(idle, "git commit --dry-run"))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
    // A commit of the paths it names carries HEAD and those paths alone: the record's own commit goes on.
    const careful = PLACES["under an unconfirmed careful frame"](false);
    for (const [harness, ran] of agentRuns(careful, `git commit -m "the record" -- ${RECORD}`))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
  });
});

/** The change opened on its branch with a commit of code, in a default clone or a strict one, its record holding no rebase or landing line. */
function built(strict: boolean): Fixture {
  const space = opened(["choice: accepted", "state: open"], strict);
  expect(commitFile(space, "b.txt", "build").code).toBe(0);
  return space;
}

describe("J-247 S2 an agent's push, merge, amend and rebase are held by the guard, a person's pass in a default clone, and git refuses them in a strict clone", () => {
  it("a plain push of the change's own branch without the landing words: landing-words", () => {
    usePath();
    const agent = built(false);
    remote(agent);
    heldOnBoth(agent, `git push -u origin ${BRANCH}`, "landing-words");
    heldOnBoth(agent, "git push", "landing-words");
    const person = built(false);
    remote(person);
    const pushed = person.git("push", "--quiet", "-u", "origin", BRANCH);
    expect(pushed.code, pushed.err).toBe(0);
    const strict = built(true);
    remote(strict);
    const refused = strict.git("push", "--quiet", "-u", "origin", BRANCH);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("landing-words, greenline's pre-push hook");
  });

  it("a merge of the change into the base without the landing words: landing-words", () => {
    usePath();
    const onMain = (strict: boolean): Fixture => {
      const space = built(strict);
      space.git("checkout", "--quiet", "main");
      return space;
    };
    heldOnBoth(onMain(false), `git merge --no-ff -m "land it" ${BRANCH}`, "landing-words");
    heldOnBoth(onMain(false), `git merge ${BRANCH}`, "landing-words");
    const person = onMain(false).git("merge", "--quiet", "--no-ff", "-m", "land it", BRANCH);
    expect(person.code, person.err).toBe(0);
    const strict = onMain(true).git("merge", "--quiet", "--no-ff", "-m", "land it", BRANCH);
    expect(strict.code).not.toBe(0);
    expect(strict.err).toContain("landing-words, greenline's commit-msg hook");
  });

  it("an amend without the rebase words: rebase-words", () => {
    usePath();
    heldOnBoth(built(false), "git commit --amend --no-edit", "rebase-words");
    const person = built(false).git("commit", "--quiet", "--amend", "--no-edit");
    expect(person.code, person.err).toBe(0);
    const strict = built(true).git("commit", "--quiet", "--amend", "--no-edit");
    expect(strict.code).not.toBe(0);
    expect(strict.err).toContain("rebase-words, greenline's reference-transaction hook");
  });

  it("a rebase without the rebase words: rebase-words", () => {
    usePath();
    const moved = (strict: boolean): Fixture => {
      const space = built(strict);
      space.git("checkout", "--quiet", "main");
      space.write("m.txt", "m\n");
      space.git("add", "m.txt");
      space.git("commit", "--quiet", "--no-verify", "-m", "main moves");
      space.git("checkout", "--quiet", BRANCH);
      return space;
    };
    heldOnBoth(moved(false), "git rebase main", "rebase-words");
    heldOnBoth(moved(false), `git rebase main ${BRANCH}`, "rebase-words");
    heldOnBoth(moved(false), "git pull --rebase . main", "rebase-words");
    heldOnBoth(moved(false), "git reset --soft HEAD~1", "rebase-words");
    const person = moved(false).git("rebase", "--quiet", "main");
    expect(person.code, person.err).toBe(0);
    const strict = moved(true).git("rebase", "--quiet", "main");
    expect(strict.code).not.toBe(0);
    expect(strict.err).toContain("rebase-words, greenline's pre-rebase hook");
  });

  it("lets each through on the owner's committed words, and a rebase going on or left", () => {
    usePath();
    const lifted = opened(
      [
        "choice: accepted",
        "state: open",
        'rebase: "Reword the last commit."',
        'landing: "merge into main: push the branch and merge it"',
      ],
      false,
    );
    expect(commitFile(lifted, "b.txt", "build").code).toBe(0);
    remote(lifted);
    for (const command of [
      "git commit --amend --no-edit",
      "git rebase main",
      `git push -u origin ${BRANCH}`,
      "git rebase --abort",
    ])
      for (const [harness, ran] of agentRuns(lifted, command))
        expect(ran.code, `${harness} ${command}: ${ran.err}`).toBe(0);
    lifted.git("checkout", "--quiet", "main");
    for (const [harness, ran] of agentRuns(lifted, `git merge --no-ff -m "land it" ${BRANCH}`))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
  });
});

/** The status's text in a fixture, as `greenline status` prints it. */
function statusOf(space: Fixture): string {
  const writer = new RecordingWriter();
  runCli(["status"], writer.writer, "0.0.0", {
    cwd: space.root,
    version: "0.0.0",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

describe("J-247 S2 a commit with no change line is raw, an agent's named by its harness's mark, and the status says so", () => {
  const FEATURE = "feature/find-by-author";

  /** A default clone on a branch of its own, a person's commit made there before the change opens on it. */
  function rawFirst(env: Readonly<Record<string, string>> = {}): Fixture {
    const space = fixture({ strict: false });
    space.git("checkout", "--quiet", "-b", FEATURE);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    const saved = { ...process.env };
    // The shell the tests run in may carry a harness's own marks; only the mark given stands.
    for (const key of ["CLAUDECODE", "AI_AGENT", "CODEX_THREAD_ID"]) delete process.env[key];
    Object.assign(process.env, env);
    try {
      const raw = space.git("commit", "--quiet", "-m", "a fix by hand");
      expect(raw.code, raw.err).toBe(0);
    } finally {
      for (const key of Object.keys(env)) delete process.env[key];
      Object.assign(process.env, saved);
    }
    // The change opens on the branch: its record saved on the branch's twin, no code commit made (J-249).
    const open = saveRecord(space, record(["choice: accepted", "state: open", "ground: branch"]));
    expect(open.code, open.err).toBe(0);
    return space;
  }

  it("passes a person's commit with no change open, stamps nothing on it, and names it as raw once a change opens on the branch", () => {
    usePath();
    const space = rawFirst();
    const raw = space.git("rev-parse", "--short=7", "HEAD").out.trim();
    expect(space.git("log", "-1", "--format=%B", "HEAD").out.trim()).toBe("a fix by hand");
    expect(statusOf(space)).toContain(
      `raw commits: 1 on ${FEATURE} is bound to no change, ${raw}; a raw commit is legal, and it is not tied to change ${ID}\n`,
    );
    // The mirror says it in the same words at a session's start.
    const start = fire(space, { hook_event_name: "SessionStart", session_id: "s1" });
    expect(start.out).toContain(`raw commits: 1 on ${FEATURE} is bound to no change, ${raw}`);
  });

  it("stamps the agent's line naming the harness where its shell is marked, Claude Code's and Codex's", () => {
    usePath();
    for (const [mark, harness] of [
      [{ CLAUDECODE: "1" }, "claude-code"],
      [{ AI_AGENT: "claude-code_2-1-330_agent" }, "claude-code"],
      [{ CODEX_THREAD_ID: "019a-thread" }, "codex"],
    ] as const) {
      const space = rawFirst({ GREENLINE_TEST_SHELL_MARKS: "1", ...mark });
      const raw = space.git("rev-parse", "--short=7", "HEAD").out.trim();
      expect(
        space
          .git("log", "-1", "--format=%(trailers:key=Greenline-Agent,valueonly)", "HEAD")
          .out.trim(),
      ).toBe(harness);
      expect(
        space.git("log", "-1", "--format=%(trailers:key=Greenline-Change)", "HEAD").out.trim(),
      ).toBe("");
      expect(statusOf(space)).toContain(`${raw} by an agent on ${harness}; a raw commit is legal`);
    }
  });

  it("names a commit carrying two change lines, which binds to the branch's change alone, and one bound to another change, which only a strict clone refuses at the commit", () => {
    usePath();
    const OTHER = "2026-10-20-other";
    const space = opened(["choice: accepted", "state: open"], false);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    const foreign = space.git(
      "commit",
      "--quiet",
      "-m",
      "elsewhere",
      "-m",
      `Greenline-Change: ${OTHER}`,
    );
    expect(foreign.code, foreign.err).toBe(0);
    const commit = space.git("rev-parse", "--short=7", "HEAD").out.trim();
    // A typed change line ties nothing (J-252, ruling 14): the binder bound the commit to the branch's change.
    const typed = statusOf(space);
    expect(typed).not.toContain("another change's line:");
    expect(typed).toContain(`two change lines: ${commit} names ${OTHER} and ${ID}`);
    // A commit bound to another change by hand is that change's on this branch.
    expect(runBindCli(["HEAD", "--change", OTHER], new RecordingWriter().writer, space.root)).toBe(
      0,
    );
    expect(statusOf(space)).toContain(
      `another change's line: ${commit} is bound to ${OTHER}, on ${BRANCH}, which is change ${ID}'s\n`,
    );
    // A strict clone refuses the same message at the commit.
    const strict = opened(["choice: accepted", "state: open"], true);
    strict.write("b.txt", "b\n");
    strict.git("add", "b.txt");
    const refused = strict.git(
      "commit",
      "--quiet",
      "-m",
      "elsewhere",
      "-m",
      `Greenline-Change: ${OTHER}`,
    );
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("change-trailer, greenline's commit-msg hook");
  });
});

describe("J-249 a record's claims are the writer's at the save, in a default clone too (ruling 17)", () => {
  it("refuses done over a red check at the save, in a default clone", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "build").code).toBe(0);
    writeFact(space, ["node", "-e", "1"], 1, "10");
    const done = saveRecord(space, closed("done"));
    expect(done.code).toBe(2);
    expect(done.err).toContain("done-checks, greenline's writer");
  });
});

describe("J-247 S2 after the review: the acts git's hooks read from what is merged, pushed or staged", () => {
  it("holds a pull that merges a change into the base without its landing words, as a merge", () => {
    usePath();
    const space = built(false);
    space.git("checkout", "--quiet", "main");
    heldOnBoth(space, `git pull --no-rebase . ${BRANCH}`, "landing-words");
    const strict = built(true);
    strict.git("checkout", "--quiet", "main");
    const refused = strict.git("pull", "--quiet", "--no-rebase", "--no-ff", ".", BRANCH);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("landing-words, greenline's commit-msg hook");
  });

  it("holds a push of another change's branch to that change's own landing words, never the open change's", () => {
    usePath();
    const OTHER = "greenline/2026-10-20-other";
    const space = opened(
      ["choice: accepted", "state: open", 'landing: "push the branch, the owner"'],
      false,
    );
    remote(space);
    space.git("branch", OTHER);
    heldOnBoth(space, `git push origin ${OTHER}`, "landing-words");
    for (const [harness, ran] of agentRuns(space, `git push origin ${OTHER}`))
      expect(ran.err, harness).toContain("change 2026-10-20-other's branch");
  });

  it("holds a push to the default branch of a change's commit whose record stands open as last saved, its landing words given (J-249, ruling 23)", () => {
    usePath();
    const space = opened(
      ["choice: accepted", "state: open", 'landing: "merge into main: push it to main"'],
      false,
    );
    remote(space);
    expect(commitFile(space, "b.txt", "build").code).toBe(0);
    heldOnBoth(space, "git push origin HEAD:main", "push-before-close");
  });

  it("holds filter-branch as a rebase, and reads git stage as staging", () => {
    usePath();
    heldOnBoth(built(false), "git filter-branch --msg-filter cat", "rebase-words");
    const careful = PLACES["under an unconfirmed careful frame"](false);
    careful.git("reset", "--quiet", "--", "b.txt");
    for (const [harness, ran] of agentRuns(careful, 'git commit -m "the record"'))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
    heldOnBoth(careful, 'git stage b.txt && git commit -m "the work"', "frame-confirmed");
  });
});

describe("J-247 S2 the overseer's correction: four ref moves the transaction's hook held, read into the guard's moves", () => {
  it("holds a forced rename or copy onto the change's branch, -M and -m --force", () => {
    usePath();
    const space = built(false);
    space.git("branch", "spare", "main");
    heldOnBoth(space, `git branch -M spare ${BRANCH}`, "rebase-words");
    heldOnBoth(space, `git branch -m --force spare ${BRANCH}`, "rebase-words");
    heldOnBoth(space, `git branch -C spare ${BRANCH}`, "rebase-words");
    // A plain rename onto a free name writes over nothing.
    for (const [harness, ran] of agentRuns(space, "git branch -M spare free-name"))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
  });

  it("holds a worktree made with -B over the change's branch", () => {
    usePath();
    heldOnBoth(built(false), `git worktree add -B ${BRANCH} ../elsewhere main`, "rebase-words");
  });

  it("holds a fetch or a pull whose refspec writes the change's branch off its history", () => {
    usePath();
    const space = built(false);
    heldOnBoth(space, `git fetch . +main:${BRANCH}`, "rebase-words");
    heldOnBoth(space, `git fetch . main:refs/heads/${BRANCH}`, "rebase-words");
    heldOnBoth(space, `git pull . +main:${BRANCH}`, "rebase-words");
    remote(space);
    heldOnBoth(space, `git fetch origin +main:${BRANCH}`, "rebase-words");
    for (const [harness, ran] of agentRuns(space, `git fetch origin +main:${BRANCH}`))
      expect(ran.err, harness).toContain("cannot be read before it runs");
    // A refspec that writes a remote-tracking branch, or a branch that is no change's, is let through.
    for (const command of [
      "git fetch origin main:refs/remotes/origin/main",
      "git fetch . main:spare",
    ])
      for (const [harness, ran] of agentRuns(space, command))
        expect(ran.code, `${harness} ${command}: ${ran.err}`).toBe(0);
  });

  it("holds update-ref --stdin to the open change's rebase line, its moves unread", () => {
    usePath();
    const space = built(false);
    heldOnBoth(space, "git update-ref --stdin", "rebase-words");
    for (const [harness, ran] of agentRuns(space, "git update-ref --stdin"))
      expect(ran.err, harness).toContain("its moves come on its standard input");
    heldOnBoth(built(false), "git update-ref -z --stdin", "rebase-words");
    const lifted = opened(
      ["choice: accepted", "state: open", 'rebase: "Reword the last commit."'],
      false,
    );
    for (const [harness, ran] of agentRuns(lifted, "git update-ref --stdin"))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
    const idle = fixture({ strict: false });
    for (const [harness, ran] of agentRuns(idle, "git update-ref --stdin"))
      expect(ran.code, `${harness}: ${ran.err}`).toBe(0);
  });
});
