/**
 * The hold while no change is open, on pre-commit and the harness hook, the local landing's close
 * and a standing choice (J-102 S1), the mirror's progress line at a turn's start (J-107 S3) and a
 * discussion's commit admitted while no change is open (J-118 S1).
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOOKS_ON } from "../../../src/core/manifest.ts";
import { runEventCli, type EventEnvironment } from "../../../src/shell/cli/event.ts";
import { parseModes, type ModesDefinition } from "../../../src/core/modes.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { recordsAt, local, at } from "../../helpers/records.ts";
import {
  useShims,
  BRANCH,
  checkout,
  commitFile,
  fire,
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
  type ToolPayload,
  trailerOf,
  usePath,
  writeTo,
} from "./shared.ts";

useShims();

/** A record under the mode given, with the lines given. */
function recordUnder(mode: string, lines: readonly string[]): string {
  return record(lines, mode);
}

describe("J-102 S1 pre-commit holds a workspace while no change is open on the branch HEAD names", () => {
  it("refuses a commit on the default branch with no record, naming the fact and the remedy, and lets the change's commit through once its record is saved", () => {
    usePath();
    const space = fixture();
    const refused = commitFile(space, "b.txt", "before any record");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(`${noChange("main")}, greenline's pre-commit hook\n`);
    expect(space.git("log", "-1", "--format=%s").out.trim()).toBe("start");
    expect(saveRecord(space, OPEN).code).toBe(0);
    space.git("reset", "--quiet", "--", "b.txt");
    const opening = commitFile(space, "b.txt", "the change's first commit");
    expect(opening.code, opening.err).toBe(0);
    expect(trailerOf(space)).toBe(ID);
  });

  it("refuses a commit on another branch with no record, and on the default branch of a repository with a remote, a record open there or not", () => {
    usePath();
    const feature = fixture();
    feature.git("checkout", "--quiet", "-b", "feature");
    const refused = commitFile(feature, "b.txt", "on a feature branch");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(`${noChange("feature")}`);
    const main = fixture();
    remote(main);
    expect(commitFile(main, "b.txt", "on main").err).toContain(noChange("main"));
    main.write(`ledger/${ID}.md`, OPEN);
    const opened = commitFile(main, "c.txt", "build on main");
    expect(opened.code).not.toBe(0);
    expect(opened.err).toContain(`${noChange("main")}`);
  });

  it("lets the owner's --no-verify through, and a commit with no workspace or with the git hooks off", () => {
    usePath();
    const space = fixture();
    const bypass = commitFile(space, "b.txt", "the owner's bypass", "--no-verify");
    expect(bypass.code, bypass.err).toBe(0);
    expect(trailerOf(space)).toBe("");
    const off = fixture({ manifest: manifest({ git: false, adapters: true }) });
    expect(commitFile(off, "b.txt", "hooks off").code).toBe(0);
    const none = fixture();
    rmSync(join(none.root, ".greenline.json"));
    expect(commitFile(none, "b.txt", "no workspace").code).toBe(0);
  });

  it("leaves the landing's merge alone: a merge commit, and a conflicted one concluded with git commit", () => {
    usePath();
    // The owner's words name the base, which the merge commit's hook reads (J-148 S2).
    const words = ["choice: accepted", "state: open", 'landing: "merge into main: land it"'];
    const space = opened(words);
    remote(space);
    space.write("a.txt", "the change's a\n");
    space.git("add", "a.txt");
    expect(space.git("commit", "--quiet", "-m", "change a").code).toBe(0);
    checkout(space, "main");
    const merged = space.git("merge", "--quiet", "--no-ff", "-m", "land the change", BRANCH);
    expect(merged.code, merged.err).toBe(0);
    const conflicted = opened(words);
    remote(conflicted);
    conflicted.write("a.txt", "the change's a\n");
    conflicted.git("add", "a.txt");
    expect(conflicted.git("commit", "--quiet", "-m", "change a").code).toBe(0);
    checkout(conflicted, "main");
    conflicted.write("a.txt", "main's a\n");
    conflicted.git("add", "a.txt");
    expect(conflicted.git("commit", "--quiet", "--no-verify", "-m", "main moves").code).toBe(0);
    expect(conflicted.git("merge", "--quiet", "-m", "land the change", BRANCH).code).not.toBe(0);
    conflicted.write("a.txt", "both\n");
    conflicted.git("add", "a.txt");
    const concluded = conflicted.git("commit", "--quiet", "--no-edit");
    expect(concluded.code, concluded.err).toBe(0);
    expect(conflicted.git("log", "-1", "--format=%P").out.trim().split(" ")).toHaveLength(2);
  });
});

describe("J-102 S1 the local landing's close on the default branch of a repository with a remote", () => {
  it("saves the close of the change merged into main, and refuses a plain commit after it", () => {
    usePath();
    const space = opened([
      "choice: accepted",
      "state: open",
      'landing: "merge it into main, the owner"',
    ]);
    // A remote that is no forge: a bare repository, so the landing merges locally.
    remote(space);
    expect(commitFile(space, "b.txt", "build").code).toBe(0);
    checkout(space, "main");
    const merged = space.git("merge", "--quiet", "--no-ff", "-m", "land the change", BRANCH);
    expect(merged.code, merged.err).toBe(0);
    const close = saveRecord(
      space,
      record([
        "choice: accepted",
        "state: done",
        'outcome: "The change landed."',
        'landing: "merge it into main, the owner"',
      ]),
    );
    expect(close.code, close.err).toBe(0);
    const after = commitFile(space, "c.txt", "after the close");
    expect(after.code).not.toBe(0);
    expect(after.err).toContain(`${noChange("main")}`);
  });
});

describe("J-102 S1 a standing choice is the owner's yes only where proceed admits the record's mode", () => {
  /** A fixture on the change's branch under the proceed setting given, its record written and staged. */
  function standing(proceed: string, mode: string): Ran {
    const space = fixture({ manifest: manifest(HOOKS_ON, [], proceed) });
    space.git("checkout", "--quiet", "-b", BRANCH);
    space.write(`ledger/${ID}.md`, recordUnder(mode, ["choice: standing", "state: open"]));
    return commitFile(space, "s.txt", "build under a standing choice");
  }

  it("refuses the commit under proceed none, naming the setting", () => {
    usePath();
    const refused = standing("none", "quick");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `the change waits for the owner's yes, since ledger/${ID}.md says choice: standing, which proceed none does not allow; wait for the yes and write the choice line owner or accepted; standing-choice, greenline's pre-commit hook`,
    );
  });

  it("refuses a mode slower than the one proceed names, and allows the mode it names and a faster one", () => {
    usePath();
    expect(standing("quick", "careful").err).toContain(
      "says choice: standing, which proceed quick does not allow",
    );
    const named = standing("quick", "quick");
    expect(named.code, named.err).toBe(0);
    const faster = standing("careful", "regular");
    expect(faster.code, faster.err).toBe(0);
  });
});

describe("J-102 S1 the harness hook holds a workspace while no change is open", () => {
  it("refuses a write outside the homes with exit 2 and the same words, a Codex patch's paths included", () => {
    usePath();
    const space = fixture();
    const path = join(space.root, "src/a.ts");
    // The workspace is paired first, so the working folder the refusal names is the one this reads.
    const workFolder = local(space.root, "work");
    const refused = fire(space, { ...writeTo(path), cwd: space.root });
    expect(refused).toMatchObject({ code: 2, out: "" });
    expect(refused.err).toContain(
      `the write to ${path} waits, lying outside the records folder and the working files' folder ${workFolder}/: ${noChange("main")}, greenline's harness hook\n`,
    );
    const patch = (paths: readonly string[]): ToolPayload => ({
      hook_event_name: "PreToolUse",
      tool_name: "apply_patch",
      tool_input: {
        command: `*** Begin Patch\n${paths.map((file) => `*** Add File: ${file}\n+x\n`).join("")}*** End Patch\n`,
      },
      cwd: space.root,
    });
    const codex = fire(
      space,
      patch([recordsAt(space.root, `ledger/${ID}.md`), "src/a.ts"]),
      "codex",
    );
    expect(codex.code).toBe(2);
    expect(codex.err).toContain(`the write to src/a.ts waits, lying outside`);
    expect(fire(space, patch([recordsAt(space.root, `ledger/${ID}.md`)]), "codex").code).toBe(0);
    expect(existsSync(local(space.root, "work"))).toBe(false);
  });

  it("allows a write inside the homes, a read and a shell command that writes nothing, so a record can still be opened, and holds a redirect into the code", () => {
    usePath();
    const space = fixture();
    expect(fire(space, writeTo(recordsAt(space.root, `ledger/${ID}.md`))).code).toBe(0);
    expect(
      fire(space, { ...writeTo(local(space.root, "work", "notes.md")), cwd: space.root }).code,
    ).toBe(0);
    expect(
      fire(space, {
        hook_event_name: "PreToolUse",
        tool_name: "Read",
        tool_input: { file_path: join(space.root, "a.txt") },
      }).code,
    ).toBe(0);
    expect(
      fire(space, {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "cat a.txt" },
      }).code,
    ).toBe(0);
    // J-176 S1: a shell command's redirect is a write like the write tool's, held while no change is open.
    expect(
      fire(space, {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "echo x > src/a.ts" },
        cwd: space.root,
      }).code,
    ).toBe(2);
    space.write(`ledger/${ID}.md`, OPEN);
    expect(fire(space, writeTo(join(space.root, "src/a.ts"))).code).toBe(0);
  });

  it("refuses on the default branch of a repository with a remote while a record is open there, and nothing with no workspace", () => {
    usePath();
    const space = fixture();
    remote(space);
    space.write(`ledger/${ID}.md`, OPEN);
    const refused = fire(space, writeTo(join(space.root, "src/a.ts")));
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(noChange("main"));
    rmSync(join(space.root, ".greenline.json"));
    expect(fire(space, writeTo(join(space.root, "src/a.ts"))).code).toBe(0);
  });

  it("refuses a write under a standing choice proceed does not admit, and allows it where proceed admits the mode", () => {
    usePath();
    const space = fixture();
    space.git("checkout", "--quiet", "-b", BRANCH);
    space.write(`ledger/${ID}.md`, recordUnder("regular", ["choice: standing", "state: open"]));
    const refused = fire(space, writeTo(join(space.root, "src/a.ts")));
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `the write to ${join(space.root, "src/a.ts")} waits too, lying outside the records folder and the change's working folder ${local(space.root, "work", ID)}/; the change waits for the owner's yes, since ledger/${ID}.md says choice: standing, which proceed none does not allow; wait for the yes and write the choice line owner or accepted; standing-choice, greenline's harness hook\n`,
    );
    space.write(".greenline.json", manifest(HOOKS_ON, [], "quick"));
    expect(fire(space, writeTo(join(space.root, "src/a.ts"))).err).toContain(
      "which proceed quick does not allow",
    );
    space.write(".greenline.json", manifest(HOOKS_ON, [], "careful"));
    expect(fire(space, writeTo(join(space.root, "src/a.ts"))).code).toBe(0);
  });
});

describe("J-107 S3 the mirror prints the change's progress line at a turn's start", () => {
  /** A turn's start through greenline event, with the modes definition the installation gives. */
  function turn(space: Fixture, line: (() => ModesDefinition | undefined) | undefined): Ran {
    const writer = new RecordingWriter();
    const env: EventEnvironment = {
      cwd: space.root,
      stdin: () => JSON.stringify({ hook_event_name: "UserPromptSubmit" }),
    };
    const code = runEventCli(
      ["--harness", "claude-code"],
      writer.writer,
      line === undefined ? env : { ...env, line },
    );
    return { code, out: writer.out, err: writer.err };
  }

  const parsed = parseModes(
    readFileSync(join(import.meta.dirname, "../../../corpus/runtime/modes.json"), "utf8"),
    "corpus/runtime/modes.json",
  );
  const LINE = parsed._tag === "ok" ? parsed.value : undefined;

  it("counts the steps the record's mode runs and names the next one, read from the record and the line", () => {
    const space = opened();
    space.write(
      `ledger/${ID}.md`,
      [
        "---",
        "mode: quick",
        'why: "the retry"',
        "choice: accepted",
        "state: open",
        "---",
        "",
        "## frame",
        "",
        "the intent",
        "",
        "## plan",
        "",
        "the acceptance",
        "",
        "## anticipate",
        "",
        "none at quick",
        "",
        "## build",
        "",
        "## review",
        "",
        "none at quick",
        "",
        "## verify",
        "",
        "## close",
        "",
      ].join("\n"),
    );
    const ran = turn(space, () => LINE);
    expect(ran.code).toBe(0);
    expect(ran.out).toContain(
      `progress: \`${ID.replace(/^\d{4}-\d{2}-\d{2}-/, "")} · frame ✓ plan ✓ anticipate – build ▶ review – verify · close\``,
    );
  });

  it("prints no progress line where the modes definition cannot be read", () => {
    const space = opened();
    const ran = turn(space, () => undefined);
    expect(ran.out).toContain(`greenline: change ${ID}, quick, open.`);
    expect(ran.out).not.toContain("progress:");
    expect(turn(space, undefined).out).not.toContain("progress:");
  });
});

describe("J-118 S1 a discussion saved by the writer, while no change is open or beside one (J-249, ruling 17)", () => {
  const TALK = "2026-10-21-offline-mode";
  const TALK_PATH = `ledger/discussions/${TALK}.md`;
  const talk = (lines: readonly string[]): string =>
    [
      "---",
      'idea: "Let the app work on a train"',
      ...lines,
      "---",
      "",
      "## frame",
      "",
      "x",
      "",
    ].join("\n");

  it("saves a discussion and its folder with no change open, on main with no remote and with one", () => {
    usePath();
    for (const withRemote of [false, true]) {
      const space = fixture();
      if (withRemote) remote(space);
      space.write(TALK_PATH, talk(["state: open"]));
      space.write(`ledger/discussions/${TALK}/frame-research-1.md`, "a report\n");
      const saved = saveRecords(space);
      expect(saved.code, saved.err).toBe(0);
      expect(saved.out).toContain(`ledger/discussions/${TALK}.md`);
      expect(space.git("log", "-1", "--format=%s").out.trim()).toBe("start");
    }
  });

  it("refuses a code commit while no change is open, whatever discussion stands", () => {
    usePath();
    const space = fixture();
    space.write(TALK_PATH, talk(["state: open"]));
    const mixed = commitFile(space, "src/a.ts", "both");
    expect(mixed.code).not.toBe(0);
    expect(mixed.err).toContain(`${noChange("main")}`);
    expect(space.git("log", "-1", "--format=%s").out.trim()).toBe("start");
  });

  it("saves a discussion on a change's branch, before the change's yes too", () => {
    usePath();
    const space = fixture();
    checkout(space, "-b", BRANCH);
    space.write(TALK_PATH, talk(["state: open"]));
    const saved = saveRecords(space);
    expect(saved.code, saved.err).toBe(0);
  });

  it("refuses a discussion record that does not read, and a state moved without the owner's new words (S3)", () => {
    usePath();
    const space = fixture();
    space.write(TALK_PATH, "---\nidea: x\n---\n");
    const unread = saveRecords(space);
    expect(unread.code).toBe(2);
    expect(unread.err).toContain(
      `ledger/discussions/${TALK}.md does not read as a discussion record`,
    );
    expect(unread.err).toMatch(/; discussion-form, greenline's writer\n/);
    space.write(TALK_PATH, talk(["state: open"]));
    expect(saveRecords(space).code).toBe(0);
    space.write(
      TALK_PATH,
      talk(['revisit: "after the release"', "state: parked", 'words: "park it"']),
    );
    const parked = saveRecords(space);
    expect(parked.code, parked.err).toBe(0);
    space.write(
      TALK_PATH,
      talk(['reason: "online-only by design"', "state: declined", 'words: "park it"']),
    );
    const declined = saveRecords(space);
    expect(declined.code).toBe(2);
    expect(declined.err).toContain(
      `the discussion's move from parked to declined needs the owner's word: ledger/discussions/${TALK}.md keeps the words line it held before, "park it"`,
    );
    space.write(
      TALK_PATH,
      talk([
        'reason: "online-only by design"',
        "state: declined",
        'words: "drop it, we stay online"',
      ]),
    );
    const owned = saveRecords(space);
    expect(owned.code, owned.err).toBe(0);
  });

  it("lets the harness hook write the discussions folder before any yes, with no change open and with one awaiting its yes", () => {
    usePath();
    const none = fixture();
    expect(fire(none, { ...writeTo(at(none.root, TALK_PATH)), cwd: none.root })).toEqual({
      code: 0,
      out: "",
      err: "",
    });
    const waiting = fixture();
    checkout(waiting, "-b", BRANCH);
    waiting.write(`ledger/${ID}.md`, record(["state: open"]));
    expect(fire(waiting, { ...writeTo(at(waiting.root, TALK_PATH)), cwd: waiting.root }).code).toBe(
      0,
    );
  });
});
