/**
 * pre-commit, prepare-commit-msg and commit-msg (J-93 S3), a check declared in a directory
 * satisfying the close and a trailer git cannot write stopping the commit (J-98 S1).
 */
import { spawn, spawnSync } from "node:child_process";
import { at } from "../../helpers/records.ts";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { HOOKS_ON } from "../../../src/core/manifest.ts";
import {
  changeCommitIds,
  commitState,
  type BindingEvent,
  type BindingLine,
} from "../../../src/core/binding.ts";
import { bindCommit } from "../../../src/shell/binder.ts";
import {
  bindingTable,
  codeCommits,
  noteAppended,
  bindingCommitsOf,
  recordHeld,
  scopedTable,
} from "../../../src/shell/bindings.ts";
import { appendBindings, withWriterLock } from "../../../src/shell/writer.ts";
import { checkoutTwin } from "../../../src/shell/records.ts";
import { runBindCli, runBindingsCli } from "../../../src/shell/cli/bindings.ts";
import { runHookCli } from "../../../src/shell/cli/hook.ts";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { commitTreeId } from "../../../src/shell/code-tree.ts";
import { changeReader, pushedChange, unfinishedRecordsAt } from "../../../src/shell/hooks.ts";
import { changeTouched } from "../../../src/shell/visuals.ts";
import { recordsHere, refValueOf } from "../../../src/shell/store.ts";
import { fixtureInstallation, fixtureSkills } from "../../fixtures/corpus.ts";
import {
  bindCommitTo,
  checked,
  bindingLines,
  maskRecord,
  nextCommand,
  recordTrailer,
} from "../../helpers/bindings.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import {
  useShims,
  BRANCH,
  checkout,
  cleanup,
  closed,
  commitFile,
  FEATURE,
  fire,
  fixture,
  type Fixture,
  ID,
  manifest,
  noChange,
  OPEN,
  opened,
  originalPath,
  type Ran,
  realGit,
  record,
  remote,
  saveRecord,
  saveRecords,
  trailerOf,
  usePath,
  writeFact,
} from "./shared.ts";

useShims();

describe("J-93 S3 pre-commit, prepare-commit-msg and commit-msg", () => {
  it("refuses a commit on the change's branch before the record stands, and before it carries a choice", () => {
    usePath();
    const space = fixture();
    space.git("checkout", "--quiet", "-b", BRANCH);
    const before = commitFile(space, "b.txt", "too early");
    expect(before.code).not.toBe(0);
    expect(before.err).toContain(
      `the change waits for the owner's yes: the branch is change ${ID}'s and ledger/${ID}.md stands neither staged nor in the working tree`,
    );
    space.write(`ledger/${ID}.md`, record(["state: open"]));
    const unchosen = space.git("commit", "--quiet", "-m", "still too early");
    expect(unchosen.code).not.toBe(0);
    expect(unchosen.err).toContain(`ledger/${ID}.md carries no choice line`);
  });

  it("writes the record's and the change's trailers beside the harness's line once the yes stands, and refuses another change's", () => {
    usePath();
    const space = opened();
    const ok = commitFile(space, "b.txt", "add b", "-m", "Co-Authored-By: A <a@example.com>");
    expect(ok.code, ok.err).toBe(0);
    expect(maskRecord(space.git("log", "-1", "--format=%B").out.trim())).toBe(
      `add b\n\nCo-Authored-By: A <a@example.com>\nGreenline-Record: <record>\nGreenline-Change: ${ID}`,
    );
    const foreign = commitFile(space, "c.txt", "add c", "-m", "Greenline-Change: 2026-10-19-other");
    expect(foreign.code).not.toBe(0);
    expect(foreign.err).toContain("the message carries 'Greenline-Change: 2026-10-19-other'");
  });

  it("J-114 S3 writes the agent's trailer above the record's and the change's where the record states the agent, and moves the change's below them", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open", "agent: claude-code/opus"]);
    const ok = commitFile(space, "b.txt", "feat: add b", "-m", "Co-Authored-By: A <a@example.com>");
    expect(ok.code, ok.err).toBe(0);
    expect(maskRecord(space.git("log", "-1", "--format=%B").out.trim())).toBe(
      `feat: add b\n\nCo-Authored-By: A <a@example.com>\nGreenline-Agent: claude-code/opus\nGreenline-Record: <record>\nGreenline-Change: ${ID}`,
    );
    const carried = commitFile(space, "c.txt", "feat: add c", "-m", `Greenline-Change: ${ID}`);
    expect(carried.code, carried.err).toBe(0);
    expect(maskRecord(space.git("log", "-1", "--format=%B").out.trim())).toBe(
      `feat: add c\n\nGreenline-Agent: claude-code/opus\nGreenline-Record: <record>\nGreenline-Change: ${ID}`,
    );
    const stated = commitFile(
      space,
      "d.txt",
      "feat: add d",
      "-m",
      `Greenline-Agent: codex/sol\nGreenline-Change: ${ID}`,
    );
    expect(stated.code, stated.err).toBe(0);
    expect(maskRecord(space.git("log", "-1", "--format=%B").out.trim())).toBe(
      `feat: add d\n\nGreenline-Agent: codex/sol\nGreenline-Record: <record>\nGreenline-Change: ${ID}`,
    );
    const plain = opened();
    expect(commitFile(plain, "b.txt", "feat: add b").code).toBe(0);
    expect(maskRecord(plain.git("log", "-1", "--format=%B").out.trim())).toBe(
      `feat: add b\n\nGreenline-Record: <record>\nGreenline-Change: ${ID}`,
    );
  });

  it("J-129 S3 orders the trailer block on real git: a co-author trailer before, between or after the greenline ones ends above them, the record's above the change's, the change's last, once", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open", "agent: claude-code/sonnet"]);
    const coauthor = "Co-Authored-By: A <a@example.com>";
    const agent = "Greenline-Agent: claude-code/sonnet";
    const change = `Greenline-Change: ${ID}`;
    const block = `${coauthor}\n${agent}\nGreenline-Record: <record>\n${change}`;
    const cases: readonly (readonly [string, string])[] = [
      ["before.txt", coauthor],
      ["between.txt", `${agent}\n${coauthor}\n${change}`],
      ["after.txt", `${agent}\n${change}\n${coauthor}`],
      ["twice.txt", `${change}\n${coauthor}\n${change}`],
    ];
    for (const [file, trailers] of cases) {
      const ran = commitFile(space, file, `feat: add ${file}`, "-m", "The body.", "-m", trailers);
      expect(ran.code, ran.err).toBe(0);
      expect(maskRecord(space.git("log", "-1", "--format=%B").out.trim()), file).toBe(
        `feat: add ${file}\n\nThe body.\n\n${block}`,
      );
    }
  });

  it("writes the trailer under --no-verify too, and on the one open change of a branch that is not the default", () => {
    usePath();
    const space = opened();
    expect(commitFile(space, "b.txt", "skip the checks", "--no-verify").code).toBe(0);
    expect(trailerOf(space)).toBe(ID);
    const feature = fixture();
    checkout(feature, "-b", "feature");
    expect(saveRecord(feature, OPEN).code).toBe(0);
    expect(commitFile(feature, "f.txt", "build on a feature branch").code).toBe(0);
    expect(trailerOf(feature)).toBe(ID);
  });

  it("where a remote exists, never takes the default branch for a change's: no trailer there, and the commit refused as no change's (J-102 S1)", () => {
    usePath();
    const main = fixture();
    remote(main);
    main.write(`ledger/${ID}.md`, record(["state: open"]));
    const ran = commitFile(main, "m.txt", "build on main");
    expect(ran.code).not.toBe(0);
    expect(ran.err).toContain(noChange("main"));
    const bypass = main.git("commit", "--quiet", "--no-verify", "-m", "build on main");
    expect(bypass.code, bypass.err).toBe(0);
    expect(trailerOf(main)).toBe("");
  });

  it("lets a ticket's commit on its planning change's branch carry the ticket's trailer, and writes it for the open ticket", () => {
    usePath();
    const planning = "2026-10-19-login";
    const space = fixture();
    checkout(space, "-b", `greenline/${planning}`);
    space.write(
      `ledger/${planning}.md`,
      record(["choice: accepted", "state: open", "plan: 2026-10-01-login"]),
    );
    space.write(
      "ledger/2026-10-19-t1.md",
      record(["choice: accepted", "state: open", "plan: 2026-10-01-login", "ticket: T1"]),
    );
    expect(saveRecords(space).code).toBe(0);
    expect(commitFile(space, "a0.txt", "plan the login").code).toBe(0);
    expect(trailerOf(space)).toBe("2026-10-19-t1");
    const own = commitFile(
      space,
      "a1.txt",
      "first ticket",
      "-m",
      "Greenline-Change: 2026-10-19-t1",
    );
    expect(own.code, own.err).toBe(0);
    expect(trailerOf(space)).toBe("2026-10-19-t1");
    const lead = commitFile(
      space,
      "a2.txt",
      "the plan's own",
      "-m",
      `Greenline-Change: ${planning}`,
    );
    expect(lead.code, lead.err).toBe(0);
    expect(trailerOf(space)).toBe(planning);
    const foreign = commitFile(
      space,
      "a3.txt",
      "another's",
      "-m",
      "Greenline-Change: 2026-10-19-zz",
    );
    expect(foreign.code).not.toBe(0);
  });

  it("writes the trailer and refuses another change's in a linked worktree, whose message file git names whole", () => {
    usePath();
    const space = fixture();
    const tree = mkdtempSync(join(tmpdir(), "greenline-worktree-"));
    cleanup.push(tree);
    rmSync(tree, { recursive: true });
    expect(space.git("worktree", "add", "--quiet", "-b", BRANCH, tree).code).toBe(0);
    const linked: Fixture = {
      root: tree,
      git: (...args) => {
        const ran = spawnSync(
          "git",
          ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args],
          {
            cwd: tree,
            encoding: "utf8",
          },
        );
        return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
      },
      write: (path, text) => {
        mkdirSync(join(tree, path, ".."), { recursive: true });
        writeFileSync(at(tree, path), text);
      },
      read: (path) => readFileSync(at(tree, path), "utf8"),
    };
    expect(saveRecord(linked, OPEN).code).toBe(0);
    const ran = commitFile(linked, "w.txt", "in the worktree");
    expect(ran.code, ran.err).toBe(0);
    expect(trailerOf(linked)).toBe(ID);
    const foreign = commitFile(
      linked,
      "b.txt",
      "another's",
      "-m",
      "Greenline-Change: 2026-10-19-zz",
    );
    expect(foreign.code).not.toBe(0);
  });

  it("refuses at the save a done over a red check, over a declared check with no run, and allows it over green (J-249, ruling 17)", () => {
    usePath();
    const space = fixture({
      manifest: manifest(HOOKS_ON, [{ name: "unit", command: "pnpm run test", dir: "." }]),
    });
    checkout(space, "-b", BRANCH);
    expect(saveRecord(space, OPEN).code).toBe(0);
    const done = (): Ran =>
      saveRecord(
        space,
        record(["choice: accepted", "state: done", 'outcome: "The change landed."']),
      );
    const absent = done();
    expect(absent.code).toBe(2);
    expect(absent.err).toContain(
      "greenline check recorded no run of the declared check 'unit' (pnpm run test)",
    );
    expect(absent.err).toMatch(/; done-checks, greenline's writer\n/);
    const red = writeFact(space, ["pnpm", "run", "test"], 1, "10");
    const failing = done();
    expect(failing.code).toBe(2);
    expect(failing.err).toContain(`exited 1 (ledger/${ID}/checks/${red})`);
    writeFact(space, ["pnpm", "run", "test"], 0, "11");
    const close = done();
    expect(close.code, close.err).toBe(0);
  });
});

describe("J-98 S1 a check declared in a directory satisfies the close by its runs there", () => {
  it("refuses at the save a done over a run at the root, and lets it through over a green run recorded in the check's directory", () => {
    usePath();
    const space = fixture({
      manifest: manifest(HOOKS_ON, [{ name: "web", command: "npm test", dir: "apps/web" }]),
    });
    checkout(space, "-b", BRANCH);
    expect(saveRecord(space, OPEN).code).toBe(0);
    const done = (): Ran =>
      saveRecord(
        space,
        record(["choice: accepted", "state: done", 'outcome: "The change landed."']),
      );
    writeFact(space, ["npm", "test"], 0, "10");
    const atRoot = done();
    expect(atRoot.code).toBe(2);
    expect(atRoot.err).toContain("no run of the declared check 'web' (npm test in apps/web)");
    writeFact(space, ["npm", "test"], 0, "11", { check: "web", dir: "apps/web" });
    const close = done();
    expect(close.code, close.err).toBe(0);
  });
});

describe("J-98 S1 a trailer git cannot write stops the commit", () => {
  it("prints git's failure on stderr and exits non-zero, so no commit of the change goes without its trailer", () => {
    usePath();
    const space = opened();
    const broken = mkdtempSync(join(tmpdir(), "greenline-broken-git-"));
    cleanup.push(broken);
    // A git that refuses to rewrite a message file, and runs every other command as the real one.
    writeFileSync(
      join(broken, "git"),
      [
        "#!/bin/sh",
        'if [ "$1" = "interpret-trailers" ] && [ "$2" = "--in-place" ]; then',
        '  echo "fatal: could not write the message" 1>&2',
        "  exit 128",
        "fi",
        `exec "${realGit}" "$@"`,
        "",
      ].join("\n"),
    );
    chmodSync(join(broken, "git"), 0o755);
    const message = join(space.root, ".git", "COMMIT_EDITMSG");
    writeFileSync(message, "add b\n");
    process.env["PATH"] = [broken, originalPath].join(":");
    const writer = new RecordingWriter();
    const code = runHookCli(["prepare-commit-msg", message], writer.writer, {
      cwd: space.root,
      stdin: () => "",
    });
    expect(code).toBe(1);
    expect(writer.err).toContain(
      `the commit stopped because git could not write 'Greenline-Change: ${ID}' into its message: fatal: could not write the message`,
    );
    expect(readFileSync(message, "utf8")).toBe("add b\n");
  });
});

/** git's answer, trimmed. */
function rev(space: Fixture, ...args: string[]): string {
  return space.git("rev-parse", ...args).out.trim();
}

/** The latest line of a kind among the change's bindings. */
function lastOf(space: Fixture, kind: string, change = ID): BindingLine {
  const line = bindingLines(space.root, change)
    .filter((each) => each.kind === kind)
    .at(-1);
  if (line === undefined) throw new Error(`no ${kind} line among change ${change}'s bindings`);
  return line;
}

/** Each code commit's state as the index answers it, read fresh. */
function stateOf(space: Fixture, commit = "HEAD"): string {
  const hash = rev(space, commit);
  const [found] = codeCommits(space.root, ["--no-walk", hash]);
  if (found === undefined) throw new Error(`git read no commit ${hash}`);
  return commitState(bindingTable(space.root, true), found, recordHeld(space.root)).state;
}

/** Run the prepare-commit-msg hook on a message file of its own, as git would at a commit it then never makes. */
function prepareOnly(space: Fixture, text: string): string {
  const message = join(space.root, ".git", "ABANDONED_MSG");
  writeFileSync(message, text);
  const writer = new RecordingWriter();
  expect(
    runHookCli(["prepare-commit-msg", message, "message"], writer.writer, {
      cwd: space.root,
      stdin: () => "",
    }),
    writer.err,
  ).toBe(0);
  return readFileSync(message, "utf8");
}

describe("J-252 the binder: the record's commit first, the three trailers and the failure table", () => {
  it("names the record's commit in the message between the agent's and the change's line, the change's last, and the record's prepared line names the commit's tree, parent and patch", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open", "agent: claude-code/opus"], false);
    const parent = rev(space, "HEAD");
    const ran = commitFile(
      space,
      "b.txt",
      "feat: add b",
      "-m",
      "Co-Authored-By: A <a@example.com>",
    );
    expect(ran.code, ran.err).toBe(0);
    expect(maskRecord(space.git("log", "-1", "--format=%B").out.trim())).toBe(
      `feat: add b\n\nCo-Authored-By: A <a@example.com>\nGreenline-Agent: claude-code/opus\nGreenline-Record: <record>\nGreenline-Change: ${ID}`,
    );
    const prepared = lastOf(space, "prepared");
    expect(prepared.tree).toBe(rev(space, "HEAD^{tree}"));
    expect(prepared.parents).toEqual([parent]);
    expect(prepared.patch).toMatch(/^[0-9a-f]{40}$/);
    expect(prepared.by).toBe("binder");
    // The hook writes no code's tree, which would cost a commit the payload's load; the command that names the commit writes it.
    expect(prepared.code).toBeNull();
    // A hook's reading, with no git process and before any command, ties the commit the hooks saw made.
    expect(changeCommitIds(bindingTable(space.root, false), ID)).toEqual([rev(space, "HEAD")]);
    const recordCommit = recordTrailer(space.root);
    expect(bindingTable(space.root, true).records.get(recordCommit ?? "")).toContain(prepared.id);
    expect(stateOf(space)).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
    // The next command's bound line names the commit, its code's tree as a check's currency reads it, and the patch;
    // the check wrote none (ruling 28).
    expect(bindingLines(space.root, ID).some((each) => each.kind === "bound")).toBe(false);
    nextCommand(space.root);
    const bound = lastOf(space, "bound");
    expect(bound.of).toBe(prepared.id);
    expect(bound.commit).toBe(rev(space, "HEAD"));
    const code = commitTreeId(space.root, rev(space, "HEAD"));
    expect(bound.code).toBe(code.kind === "tree" ? code.id : "unknown");
    expect(bound.patch).toBe(prepared.patch);
  });

  it("binds a commit under --no-verify, and names the tree git builds in its own index under commit -a and a commit of named paths", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "skip the checks", "--no-verify").code).toBe(0);
    expect(lastOf(space, "prepared").tree).toBe(rev(space, "HEAD^{tree}"));
    space.write("a.txt", "changed with -a\n");
    space.write("c.txt", "staged\n");
    space.git("add", "c.txt");
    space.write("c.txt", "staged, then changed\n");
    const all = space.git("commit", "--quiet", "-a", "-m", "every tracked change");
    expect(all.code, all.err).toBe(0);
    expect(lastOf(space, "prepared").tree).toBe(rev(space, "HEAD^{tree}"));
    space.write("a.txt", "a by its path\n");
    space.write("d.txt", "d\n");
    space.git("add", "d.txt");
    const named = space.git("commit", "--quiet", "-m", "a alone", "--", "a.txt");
    expect(named.code, named.err).toBe(0);
    expect(lastOf(space, "prepared").tree).toBe(rev(space, "HEAD^{tree}"));
    expect(space.git("diff", "--cached", "--name-only").out.trim()).toBe("d.txt");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("names, under an amend, the parent the commit before the one replaced, and the repairer's rebound line names the new commit", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    const base = rev(space, "HEAD");
    expect(commitFile(space, "b.txt", "first try").code).toBe(0);
    const replaced = rev(space, "HEAD");
    space.write("b.txt", "b, amended\n");
    space.git("add", "b.txt");
    const amended = space.git("commit", "--quiet", "--amend", "-m", "the amended commit");
    expect(amended.code, amended.err).toBe(0);
    const prepared = lastOf(space, "prepared");
    expect(prepared.parents).toEqual([base]);
    expect(prepared.tree).toBe(rev(space, "HEAD^{tree}"));
    const rebound = lastOf(space, "rebound");
    expect(rebound.commit).toBe(rev(space, "HEAD"));
    expect(rebound.from).toBe(replaced);
    // An amend that keeps its message keeps its record trailer, and the rebound line is its one repair.
    const kept = space.git("commit", "--quiet", "--amend", "--no-edit");
    expect(kept.code, kept.err).toBe(0);
    expect(lastOf(space, "rebound").commit).toBe(rev(space, "HEAD"));
    expect(stateOf(space)).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("names both parents of a merge's conclusion", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "on the change").code).toBe(0);
    space.git("branch", "side", "HEAD~1");
    checkout(space, "side");
    expect(commitFile(space, "s.txt", "on the side").code).toBe(0);
    checkout(space, BRANCH);
    const merged = space.git("merge", "--quiet", "--no-ff", "-m", "take the side", "side");
    expect(merged.code, merged.err).toBe(0);
    expect(lastOf(space, "prepared").parents).toEqual([rev(space, "HEAD^1"), rev(space, "HEAD^2")]);
    expect(checked(space.root).faults).toEqual([]);
  });

  it("leaves alone a message that already names a record's commit, as a rebase's replay and a cherry-pick carry one", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    const before = bindingLines(space.root, ID).length;
    const named = `Greenline-Record: ${"a".repeat(40)}`;
    expect(commitFile(space, "b.txt", "carried", "-m", named).code).toBe(0);
    expect(space.git("log", "-1", "--format=%B").out.trim()).toBe(`carried\n\n${named}`);
    expect(bindingLines(space.root, ID)).toHaveLength(before);
    expect(stateOf(space)).toBe("loose");
  });

  it("goes on unbound in its usual time while another process holds the store's lock, writes no line, and is bound late at the next command", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    const here = recordsHere(space.root);
    if (here === undefined) throw new Error("no records folder");
    const before = bindingLines(space.root, ID).length;
    const lock = join(here.store, "local", "writer.lock");
    writeFileSync(lock, `${String(process.pid)}\n`);
    try {
      const started = Date.now();
      const ran = commitFile(space, "b.txt", "while the lock is held");
      expect(ran.code, ran.err).toBe(0);
      expect(Date.now() - started).toBeLessThan(20_000);
    } finally {
      rmSync(lock, { force: true });
    }
    expect(recordTrailer(space.root)).toBeUndefined();
    expect(trailerOf(space)).toBe(ID);
    expect(bindingLines(space.root, ID)).toHaveLength(before);
    expect(stateOf(space)).toBe("raw");
    nextCommand(space.root);
    const late = lastOf(space, "late");
    expect(late.commit).toBe(rev(space, "HEAD"));
    expect(late.by).toBe("command");
    expect(stateOf(space)).toBe("late");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("leaves a prepared line where git never made the commit, and the next commit with the same tree and parent finishes it under the same record", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    const abandoned = prepareOnly(space, "the commit git never made\n");
    const recordCommit = /^Greenline-Record: ([0-9a-f]{40})$/m.exec(abandoned)?.[1];
    expect(recordCommit).toMatch(/^[0-9a-f]{40}$/);
    const prepared = lastOf(space, "prepared");
    const ran = space.git("commit", "--quiet", "-m", "the commit made after all");
    expect(ran.code, ran.err).toBe(0);
    expect(recordTrailer(space.root)).toBe(recordCommit);
    expect(bindingLines(space.root, ID).filter((line) => line.kind === "void")).toEqual([]);
    expect(lastOf(space, "prepared").id).toBe(prepared.id);
    nextCommand(space.root);
    expect(lastOf(space, "bound").of).toBe(prepared.id);
    expect(lastOf(space, "bound").commit).toBe(rev(space, "HEAD"));
    expect(checked(space.root).faults).toEqual([]);
  });

  it("voids a prepared line whose commit was never made where the next commit has another tree, and binds that commit on its own", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    const abandoned = prepareOnly(space, "the commit git never made\n");
    const first = /^Greenline-Record: ([0-9a-f]{40})$/m.exec(abandoned)?.[1];
    const prepared = lastOf(space, "prepared");
    space.write("c.txt", "c\n");
    space.git("add", "c.txt");
    const ran = space.git("commit", "--quiet", "-m", "another tree");
    expect(ran.code, ran.err).toBe(0);
    const recordCommit = recordTrailer(space.root);
    expect(recordCommit).not.toBe(first);
    expect(lastOf(space, "void").of).toBe(prepared.id);
    expect(lastOf(space, "prepared").tree).toBe(rev(space, "HEAD^{tree}"));
    expect(stateOf(space)).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("leaves a state the next command repairs where the binder stops at each point between the two commits", () => {
    usePath();
    const points = [
      "before the record's commit",
      "after the record's commit",
      "after the code's commit",
    ] as const;
    for (const point of points) {
      const space = opened(["choice: accepted", "state: open"], false);
      const change = changeReader(space.root)(BRANCH);
      if (change === undefined) throw new Error("no change open");
      space.write("b.txt", `b ${point}\n`);
      space.git("add", "b.txt");
      const stop = new Error(`stopped ${point}`);
      if (point === "before the record's commit") {
        // Killed once the pending note is written and before the twin's ref moves: git aborts the commit.
        expect(
          bindCommit(
            space.root,
            change,
            BRANCH,
            {},
            {
              options: {
                beforeMove: () => {
                  throw stop;
                },
              },
            },
          ),
        ).toBeUndefined();
        expect(bindingLines(space.root, ID).filter((line) => line.kind === "prepared")).toEqual([]);
      } else if (point === "after the record's commit") {
        // Killed once the twin's ref moved and before the note names the record: git aborts the commit.
        expect(
          bindCommit(
            space.root,
            change,
            BRANCH,
            {},
            {
              options: {
                at: (reached) => {
                  if (reached === "moved") throw stop;
                },
              },
            },
          ),
        ).toBeUndefined();
        expect(
          bindingLines(space.root, ID).filter((line) => line.kind === "prepared"),
        ).toHaveLength(1);
      } else {
        // The code commit is made and the hooks' note of it is lost.
        expect(space.git("commit", "--quiet", "-m", "made, its note lost").code).toBe(0);
        const binder = join(recordsHere(space.root)?.store ?? "", "local", "binder");
        rmSync(binder, { recursive: true, force: true });
      }
      if (point !== "after the code's commit")
        expect(space.git("commit", "--quiet", "-m", `made ${point}`).code).toBe(0);
      nextCommand(space.root);
      expect(stateOf(space), point).toBe("bound");
      expect(checked(space.root).faults, point).toEqual([]);
      const open = bindingLines(space.root, ID).filter(
        (line) =>
          line.kind === "prepared" &&
          !bindingLines(space.root, ID).some(
            (other) => (other.kind === "bound" || other.kind === "void") && other.of === line.id,
          ),
      );
      expect(open, point).toEqual([]);
    }
  });

  it("binds each commit a rebase with --apply replays, whose hook does not run, with no trailer changed, and after a squash", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "one").code).toBe(0);
    expect(commitFile(space, "c.txt", "two").code).toBe(0);
    const messages = space.git("log", "-2", "--format=%B").out;
    checkout(space, "main");
    space.write("m.txt", "m\n");
    space.git("add", "m.txt");
    expect(space.git("commit", "--quiet", "--no-verify", "-m", "main moves").code).toBe(0);
    checkout(space, BRANCH);
    const rebased = space.git("rebase", "--quiet", "--apply", "main");
    expect(rebased.code, rebased.err).toBe(0);
    expect(space.git("log", "-2", "--format=%B").out).toBe(messages);
    for (const commit of ["HEAD", "HEAD~1"]) expect(stateOf(space, commit), commit).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
    const squashed = spawnSync(
      "git",
      ["-c", "user.name=F", "-c", "user.email=f@example.com", "rebase", "--quiet", "-i", "HEAD~2"],
      {
        cwd: space.root,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_SEQUENCE_EDITOR: "sed -i.bak -e '2s/^pick/squash/'",
          GIT_EDITOR: "true",
        },
      },
    );
    expect(squashed.status, squashed.stderr).toBe(0);
    expect(rev(space, "HEAD~1")).toBe(rev(space, "main"));
    expect(lastOf(space, "rebound").commit).toBe(rev(space, "HEAD"));
    expect(stateOf(space)).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("rebinds by its patch a commit a rewrite made where no hook ran, before any command named the commit it replaced", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "bound by its trailer alone").code).toBe(0);
    const prepared = lastOf(space, "prepared");
    // main moves by git's plumbing, so no checkout starts the follower, a command, before the rewrite.
    const plumb = (args: readonly string[], input?: string): string =>
      spawnSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
        cwd: space.root,
        encoding: "utf8",
        input,
        env: { ...process.env, GIT_INDEX_FILE: join(space.root, ".git", "plumb.index") },
      }).stdout.trim();
    plumb(["read-tree", "main"]);
    const blob = plumb(["hash-object", "-w", "--stdin"], "m\n");
    plumb(["update-index", "--add", "--cacheinfo", `100644,${blob},m.txt`]);
    const moved = plumb(["commit-tree", plumb(["write-tree"]), "-p", "main", "-m", "main moves"]);
    plumb(["update-ref", "refs/heads/main", moved]);
    // No hook runs the rebase: no binder, no repairer's pair.
    usePath({ greenline: false });
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
    usePath();
    expect(stateOf(space)).toBe("raw");
    nextCommand(space.root);
    const rebound = lastOf(space, "rebound");
    expect(rebound.commit).toBe(rev(space, "HEAD"));
    expect(rebound.of).toBe(prepared.id);
    expect(stateOf(space)).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("ties a commit this checkout did not make to the branch's change as a guess, and greenline bind binds it by hand", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    arrive(space, "b.txt");
    expect(stateOf(space)).toBe("raw");
    nextCommand(space.root);
    expect(lastOf(space, "guess").commit).toBe(rev(space, "HEAD"));
    expect(stateOf(space)).toBe("guess");
    const writer = new RecordingWriter();
    expect(runBindCli(["HEAD"], writer.writer, space.root), writer.err).toBe(0);
    expect(writer.out).toContain(`to change ${ID}, by hand`);
    expect(stateOf(space)).toBe("late");
    expect(lastOf(space, "late").by).toBe("hand");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("names in greenline status --change each of the change's commits with its binding's state: bound, a guess and loose", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "bound").code).toBe(0);
    const bound = rev(space, "--short=7", "HEAD");
    arrive(space, "c.txt");
    const guessed = rev(space, "--short=7", "HEAD");
    expect(
      commitFile(
        space,
        "d.txt",
        "names a record not here",
        "-m",
        `Greenline-Record: ${"e".repeat(40)}`,
      ).code,
    ).toBe(0);
    const loose = rev(space, "--short=7", "HEAD");
    const writer = new RecordingWriter();
    runCli(["status", "--change", ID], writer.writer, "0.3.0", {
      cwd: space.root,
      version: "0.3.0",
      installation: fixtureInstallation({ skills: fixtureSkills }),
    });
    expect(writer.out).toContain(`commits: 3 of change ${ID}, each with its binding\n`);
    expect(writer.out).toContain(`  ${bound} bound\n`);
    expect(writer.out).toContain(
      `  ${guessed} a guess, tied to change ${ID} by branch and time; greenline bind confirms it\n`,
    );
    expect(writer.out).toContain(
      `  ${loose} loose: it names the record's commit eeeeeeeeeeee, which this store does not hold yet\n`,
    );
  });

  it("counts a change opened on the default branch from the HEAD it opened at, never an earlier commit (J-276, ruling 5)", () => {
    usePath();
    const space = fixture({ strict: false });
    expect(commitFile(space, "early.txt", "before the change").code).toBe(0);
    const early = rev(space, "--short=7", "HEAD");
    const saved = saveRecord(space, record(["choice: accepted", "state: open"]));
    expect(saved.code, saved.err).toBe(0);
    expect(commitFile(space, "late.txt", "the change's work").code).toBe(0);
    const late = rev(space, "--short=7", "HEAD");
    const writer = new RecordingWriter();
    runCli(["status", "--change", ID], writer.writer, "0.3.0", {
      cwd: space.root,
      version: "0.3.0",
      installation: fixtureInstallation({ skills: fixtureSkills }),
    });
    expect(writer.out).toContain(`commits: 1 of change ${ID}, each with its binding\n`);
    expect(writer.out).toContain(`  ${late} `);
    expect(writer.out).not.toContain(`  ${early} `);
  });

  it("fails greenline bindings --check, naming the commit, where a code commit's tree is not the tree its record's commit named", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "bound").code).toBe(0);
    const bound = rev(space, "HEAD");
    space.write("c.txt", "c\n");
    space.git("add", "c.txt");
    // A message reused whole keeps the record trailer, and the commit's tree is another.
    expect(space.git("commit", "--quiet", "-C", bound).code).toBe(0);
    const reused = rev(space, "HEAD");
    const writer = new RecordingWriter();
    expect(runBindingsCli(["--check"], writer.writer, space.root)).toBe(1);
    expect(writer.out).toContain(
      `${reused}: the commit ${reused.slice(0, 12)} names the record commit`,
    );
    expect(writer.out).toContain("do not hold");
    expect(runBindCli([reused], new RecordingWriter().writer, space.root)).toBe(0);
    const again = new RecordingWriter();
    expect(runBindingsCli(["--check"], again.writer, space.root), again.out).toBe(0);
    expect(again.out).toContain("each code commit has the tree its record's commit named");
  });
});

/** A commit on the parent given with one file added, made by git's plumbing, so no hook and no reflog entry of a commit sees it. */
function plumbedCommit(space: Fixture, parent: string, path: string): string {
  const plumb = (args: readonly string[], input?: string): string =>
    spawnSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: space.root,
      encoding: "utf8",
      input,
      env: { ...process.env, GIT_INDEX_FILE: join(space.root, ".git", "plumb.index") },
    }).stdout.trim();
  plumb(["read-tree", parent]);
  const blob = plumb(["hash-object", "-w", "--stdin"], `${path}\n`);
  plumb(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`]);
  return plumb(["commit-tree", plumb(["write-tree"]), "-p", parent, "-m", `${path} arrives`]);
}

/** Move main by git's plumbing, so no checkout starts the follower, a command, before what follows. */
function moveMain(space: Fixture, path: string): void {
  space.git("update-ref", "refs/heads/main", plumbedCommit(space, "main", path));
}

/** A commit this checkout did not make, arrived on the branch by a reset as a pull's fast-forward would bring it. */
function arrive(space: Fixture, path: string): string {
  const arrived = plumbedCommit(space, "HEAD", path);
  expect(space.git("reset", "--quiet", "--hard", arrived).code).toBe(0);
  return arrived;
}

/** A second change, open and saved on a branch of its own cut from main. */
const OTHER = "2026-10-19-other";
function openOther(space: Fixture): void {
  checkout(space, "-b", `greenline/${OTHER}`, "main");
  space.write(`ledger/${OTHER}.md`, record(["choice: accepted", "state: open"]));
  expect(saveRecords(space).code).toBe(0);
}

describe("J-252 the correction round: rulings 20 to 29", () => {
  it("ruling 21 and 20: a cherry-pick across changes is bound to this branch's change, its carried trailers replaced, and the source's change keeps its own commit alone", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "x.txt", "the fix of the first change").code).toBe(0);
    const source = rev(space, "HEAD");
    const sourceRecord = recordTrailer(space.root);
    openOther(space);
    const picked = space.git("cherry-pick", source);
    expect(picked.code, picked.err).toBe(0);
    const message = space.git("log", "-1", "--format=%B").out;
    expect(message).toContain(`Greenline-Change: ${OTHER}`);
    expect(message).not.toContain(`Greenline-Change: ${ID}`);
    expect(recordTrailer(space.root)).not.toBe(sourceRecord);
    expect(lastOf(space, "prepared", OTHER).tree).toBe(rev(space, "HEAD^{tree}"));
    nextCommand(space.root);
    const table = bindingTable(space.root, true);
    expect(changeCommitIds(table, OTHER)).toEqual([rev(space, "HEAD")]);
    expect(changeCommitIds(table, ID)).toEqual([source]);
    expect(checked(space.root).faults).toEqual([]);
  });

  it("ruling 20: an abandoned prepared line of one change is never finished by a commit on another change's branch", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    prepareOnly(space, "the commit git never made\n");
    const abandoned = lastOf(space, "prepared");
    space.git("stash", "--quiet");
    openOther(space);
    space.git("stash", "pop", "--quiet");
    space.git("add", "b.txt");
    // The same tree and parents, made with no hook on the other change's branch.
    usePath({ greenline: false });
    expect(space.git("commit", "--quiet", "-m", "the same index elsewhere").code).toBe(0);
    usePath();
    nextCommand(space.root);
    const table = bindingTable(space.root, true);
    expect(changeCommitIds(table, ID)).toEqual([]);
    expect(
      bindingLines(space.root, ID).filter(
        (each) => each.kind === "bound" && each.of === abandoned.id,
      ),
    ).toEqual([]);
  });

  it("ruling 22: an amend that changed content where the repair did not run is rebound to the change its record names, and never stays raw", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "first").code).toBe(0);
    const prepared = lastOf(space, "prepared");
    space.write("b.txt", "b, amended where no hook runs\n");
    space.git("add", "b.txt");
    usePath({ greenline: false });
    expect(space.git("commit", "--quiet", "--amend", "--no-edit").code).toBe(0);
    usePath();
    expect(stateOf(space)).toBe("raw");
    nextCommand(space.root);
    const rebound = lastOf(space, "rebound");
    expect(rebound.commit).toBe(rev(space, "HEAD"));
    expect(rebound.of).toBe(prepared.id);
    expect(stateOf(space)).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("ruling 23: a commit pulled from a teammate is never bound late, and a commit made under a busy lock stays late through a branch switch", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    remote(space);
    expect(space.git("push", "--quiet", "origin", BRANCH).code).toBe(0);
    const mate = mkdtempSync(join(tmpdir(), "greenline-teammate-"));
    cleanup.push(mate);
    const url = space.git("remote", "get-url", "origin").out.trim();
    const theirs = (...args: string[]): Ran => {
      const ran = spawnSync(
        "git",
        ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
        {
          cwd: mate,
          encoding: "utf8",
        },
      );
      return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
    };
    expect(theirs("clone", "--quiet", "--branch", BRANCH, url, ".").code).toBe(0);
    writeFileSync(join(mate, "t.txt"), "the teammate's\n");
    theirs("add", "t.txt");
    expect(theirs("commit", "--quiet", "-m", "a teammate's commit").code).toBe(0);
    expect(theirs("push", "--quiet", "origin", BRANCH).code).toBe(0);
    const pulled = space.git("pull", "--quiet", "--ff-only", "origin", BRANCH);
    expect(pulled.code, pulled.err).toBe(0);
    nextCommand(space.root);
    expect(
      bindingLines(space.root, ID).some(
        (each) => each.kind === "late" && each.commit === rev(space, "HEAD"),
      ),
    ).toBe(false);
    expect(stateOf(space)).not.toBe("late");
    // A commit this checkout made while the lock was held, then a switch away and back before any other command.
    const here = recordsHere(space.root);
    if (here === undefined) throw new Error("no records folder");
    const lock = join(here.store, "local", "writer.lock");
    writeFileSync(lock, `${String(process.pid)}\n`);
    try {
      expect(commitFile(space, "busy.txt", "made under a busy lock").code).toBe(0);
    } finally {
      rmSync(lock, { force: true });
    }
    const busy = rev(space, "HEAD");
    checkout(space, "main");
    checkout(space, BRANCH);
    nextCommand(space.root);
    expect(stateOf(space, busy)).toBe("late");
  });

  it("ruling 24: a rewrite of a guessed commit leaves its new commit a guess", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    arrive(space, "g.txt");
    nextCommand(space.root);
    expect(stateOf(space)).toBe("guess");
    moveMain(space, "m.txt");
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
    nextCommand(space.root);
    expect(stateOf(space)).toBe("guess");
    expect(changeCommitIds(bindingTable(space.root, true), ID)).toEqual([]);
  });

  it("ruling 25: a commit whose patch is past the binder's bound is bound with no patch in its line", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    space.write("large.txt", "a line of the large file\n".repeat(400_000));
    space.git("add", "large.txt");
    const ran = space.git("commit", "--quiet", "-m", "a large file");
    expect(ran.code, ran.err).toBe(0);
    expect(lastOf(space, "prepared").patch).toBeNull();
    expect(stateOf(space)).toBe("bound");
  });

  it("ruling 26: a commit git no longer holds is skipped, so the change's touched files stand", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "src/loans/a.js", "the loan").code).toBe(0);
    nextCommand(space.root);
    space.write("src/loans/a.js", "the loan, amended\n");
    space.git("add", "src/loans/a.js");
    expect(space.git("commit", "--quiet", "--amend", "--no-edit").code).toBe(0);
    nextCommand(space.root);
    space.git("reflog", "expire", "--expire=now", "--all");
    space.git("gc", "--quiet", "--prune=now");
    expect(changeCommitIds(bindingTable(space.root, true), ID).length).toBeGreaterThan(1);
    expect(changeTouched(space.root, ID)).toContain("src/loans/a.js");
  });

  it("ruling 28: greenline bindings --check writes no line and judges every branch", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    usePath({ greenline: false });
    expect(commitFile(space, "u.txt", "made with no hook").code).toBe(0);
    usePath();
    const before = bindingLines(space.root, ID).length;
    expect(checked(space.root).faults).toEqual([]);
    expect(bindingLines(space.root, ID)).toHaveLength(before);
    // A reused record on another branch is judged though HEAD is not there.
    expect(commitFile(space, "b.txt", "bound").code).toBe(0);
    const bound = rev(space, "HEAD");
    space.git("branch", "elsewhere");
    space.git("checkout", "--quiet", "elsewhere");
    space.write("c.txt", "c\n");
    space.git("add", "c.txt");
    expect(space.git("commit", "--quiet", "-C", bound).code).toBe(0);
    const reused = rev(space, "HEAD");
    space.git("checkout", "--quiet", BRANCH);
    expect(checked(space.root).faults.map((fault) => fault.commit)).toEqual([reused]);
  });

  it("ruling 29: two commands at once write each line once", async () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    usePath({ greenline: false });
    expect(commitFile(space, "one.txt", "one").code).toBe(0);
    expect(commitFile(space, "two.txt", "two").code).toBe(0);
    usePath();
    const run = (): Promise<number> =>
      new Promise((done) => {
        // Each is a command's late binding, as two of greenline's commands start it side by side.
        const binder = pathToFileURL(
          join(import.meta.dirname, "../../../src/shell/binder.ts"),
        ).href;
        const script = `import { bindLate } from ${JSON.stringify(binder)}; bindLate(process.cwd());`;
        const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
          cwd: space.root,
          env: process.env,
          stdio: "ignore",
        });
        child.on("exit", (code) => done(code ?? -1));
      });
    const codes = await Promise.all([run(), run()]);
    expect(codes).toEqual([0, 0]);
    const named = bindingLines(space.root, ID).flatMap((each) =>
      each.commit === null ? [] : [each.commit],
    );
    expect(named.length).toBeGreaterThan(0);
    expect(new Set(named).size).toBe(named.length);
  });
});

/** A repository of the team's own with greenline installed personally, through `greenline init --personal`. */
function personalSpace(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "greenline-personal-binding-"));
  cleanup.push(root);
  const git = (...args: string[]): Ran => {
    const ran = spawnSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    });
    return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
  };
  git("init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "# shelf\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "the team's code");
  const writer = new RecordingWriter();
  const init = runCli(
    ["init", "--personal", "--yes", "--targets", "claude-code"],
    writer.writer,
    "0.3.0",
    {
      cwd: root,
      version: "0.3.0",
      installation: fixtureInstallation({ skills: fixtureSkills }),
    },
  );
  expect(init, writer.err + writer.out).toBe(0);
  expect(git("config", "--local", "--get", "greenline.personal").out.trim()).toBe("true");
  return {
    root,
    git,
    write: (path, text) => {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(at(root, path), text);
    },
    read: (path) => readFileSync(at(root, path), "utf8"),
  };
}

/** Every file under a folder with its size and time, to tell what a step wrote. */
function filesUnder(folder: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const walk = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else found.set(path, `${String(stat.size)}:${String(stat.mtimeMs)}`);
    }
  };
  walk(folder);
  return found;
}

/** Change ID opened, built and closed done on the feature branch, then change OTHER opened on the same branch and built. */
interface TwoInARow {
  readonly space: Fixture;
  readonly first: string;
  readonly second: string;
}

function twoInARow(): TwoInARow {
  usePath();
  const space = fixture({ strict: false });
  checkout(space, "-b", FEATURE);
  expect(saveRecord(space, OPEN).code).toBe(0);
  expect(commitFile(space, "a.js", "the first change's work").code).toBe(0);
  const first = rev(space, "HEAD");
  nextCommand(space.root);
  writeFact(space, ["node", "-e", "0"], 0, "10");
  const close = saveRecord(space, closed("done"));
  expect(close.code, close.err).toBe(0);
  space.write(`ledger/${OTHER}.md`, record(["choice: accepted", "state: open"]));
  expect(saveRecords(space).code).toBe(0);
  expect(commitFile(space, "b.js", "the second change's work").code).toBe(0);
  const second = rev(space, "HEAD");
  nextCommand(space.root);
  const table = bindingTable(space.root, true);
  expect(changeCommitIds(table, ID)).toEqual([first]);
  expect(changeCommitIds(table, OTHER)).toEqual([second]);
  moveMain(space, "m.txt");
  return { space, first, second };
}

/** The commits every local branch holds. */
function onBranches(space: Fixture): ReadonlySet<string> {
  return new Set(space.git("rev-list", "--branches").out.trim().split("\n"));
}

describe("J-252 the second correction round: rulings 30 to 34", () => {
  it("ruling 30: a rebase of a branch holding a done change's commit and an open change's keeps each commit its own change's, by the repairer", () => {
    const { space } = twoInARow();
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
    nextCommand(space.root);
    const table = bindingTable(space.root, true);
    const branches = onBranches(space);
    expect(changeCommitIds(table, ID).filter((commit) => branches.has(commit))).toEqual([
      rev(space, "HEAD~1"),
    ]);
    expect(changeCommitIds(table, OTHER).filter((commit) => branches.has(commit))).toEqual([
      rev(space, "HEAD"),
    ]);
    expect(lastOf(space, "rebound", ID).commit).toBe(rev(space, "HEAD~1"));
    expect(checked(space.root).faults).toEqual([]);
  });

  it("ruling 30: where the repair did not run, the next command rebinds the done change's copy by its carried record", () => {
    const { space } = twoInARow();
    usePath({ greenline: false });
    const rebased = space.git("rebase", "--quiet", "main");
    usePath();
    expect(rebased.code, rebased.err).toBe(0);
    nextCommand(space.root);
    const table = bindingTable(space.root, true);
    const branches = onBranches(space);
    expect(changeCommitIds(table, ID).filter((commit) => branches.has(commit))).toEqual([
      rev(space, "HEAD~1"),
    ]);
    expect(changeCommitIds(table, OTHER).filter((commit) => branches.has(commit))).toEqual([
      rev(space, "HEAD"),
    ]);
  });

  it("ruling 31: a rebase of a branch stacked on another change's branch leaves the copies of that change's commits a guess, and that change keeps its own", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "a.js", "the first change's work").code).toBe(0);
    const first = rev(space, "HEAD");
    checkout(space, "-b", `greenline/${OTHER}`);
    space.write(`ledger/${OTHER}.md`, record(["choice: accepted", "state: open"]));
    expect(saveRecords(space).code).toBe(0);
    expect(commitFile(space, "b.js", "the stacked change's work").code).toBe(0);
    nextCommand(space.root);
    moveMain(space, "m.txt");
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
    nextCommand(space.root);
    const table = bindingTable(space.root, true);
    expect(changeCommitIds(table, OTHER)).not.toContain(rev(space, "HEAD~1"));
    expect(stateOf(space, "HEAD~1")).toBe("guess");
    expect(stateOf(space, "HEAD")).toBe("bound");
    expect(changeCommitIds(table, ID)).toEqual([first]);
  });

  it("ruling 23: a commit git's cherry-pick fast-forwards to, logged in lower case, is never bound late", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    const theirs = plumbedCommit(space, "HEAD", "t.txt");
    const picked = space.git("cherry-pick", "--ff", theirs);
    expect(picked.code, picked.err).toBe(0);
    expect(rev(space, "HEAD")).toBe(theirs);
    expect(space.git("reflog", "-1", "--format=%gs").out.trim()).toBe("cherry-pick: fast-forward");
    nextCommand(space.root);
    expect(stateOf(space)).toBe("guess");
  });

  it("ruling 23: a teammate's commit a pull merged and a rebase then flattened is a guess, never bound late", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    remote(space);
    expect(space.git("push", "--quiet", "origin", BRANCH).code).toBe(0);
    const mate = mkdtempSync(join(tmpdir(), "greenline-teammate-"));
    cleanup.push(mate);
    const url = space.git("remote", "get-url", "origin").out.trim();
    const theirs = (...args: string[]): number =>
      spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
        cwd: mate,
        encoding: "utf8",
      }).status ?? -1;
    expect(theirs("clone", "--quiet", "--branch", BRANCH, url, ".")).toBe(0);
    writeFileSync(join(mate, "t.txt"), "the teammate's\n");
    theirs("add", "t.txt");
    expect(theirs("commit", "--quiet", "-m", "a teammate's commit")).toBe(0);
    expect(theirs("push", "--quiet", "origin", BRANCH)).toBe(0);
    expect(commitFile(space, "l.txt", "the change's own").code).toBe(0);
    const pulled = space.git("pull", "--quiet", "--no-rebase", "--no-edit", "origin", BRANCH);
    expect(pulled.code, pulled.err).toBe(0);
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
    nextCommand(space.root);
    const flattened = space.git("log", "-1", "--format=%H", "--grep=teammate").out.trim();
    expect(stateOf(space, flattened)).toBe("guess");
    expect(changeCommitIds(bindingTable(space.root, true), ID)).not.toContain(flattened);
  });

  it("ruling 32: a door finds no change for a commit on a branch no change is open on, though a done change's abandoned prepared line names its tree and parent", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    remote(space);
    expect(space.git("push", "--quiet", "origin", "main").code).toBe(0);
    space.write("b.txt", "b\n");
    space.git("add", "b.txt");
    prepareOnly(space, "the commit git never made\n");
    // The change is closed done with no commit of its own; its prepared line stays open.
    writeFact(space, ["node", "-e", "0"], 0, "10");
    const close = saveRecord(space, closed("done"));
    expect(close.code, close.err).toBe(0);
    checkout(space, "-b", "feature-x");
    expect(space.git("commit", "--quiet", "-m", "the same index on another branch").code).toBe(0);
    expect(space.git("log", "-1", "--format=%B").out).not.toContain("Greenline-Record");
    expect(pushedChange(space.root, "HEAD")).toBeUndefined();
  });

  it("ruling 33: the repairer leaves a rewritten commit's patch out of its line past the binder's bound", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    space.write("large.txt", "a line of the large file\n".repeat(400_000));
    space.git("add", "large.txt");
    expect(space.git("commit", "--quiet", "-m", "a large file").code).toBe(0);
    const amended = space.git("commit", "--quiet", "--amend", "-m", "a large file, reworded");
    expect(amended.code, amended.err).toBe(0);
    const rebound = lastOf(space, "rebound");
    expect(rebound.commit).toBe(rev(space, "HEAD"));
    expect(rebound.patch).toBeNull();
  });

  it("ruling 34: what a commit writes to the store's derived files is bounded by the change in hand, however many lines the store holds", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    const here = recordsHere(space.root);
    if (here === undefined) throw new Error("no records folder");
    // Three thousand lines of another change on this checkout's twin, as a store that bound many commits holds.
    const elsewhere = "2026-10-01-elsewhere";
    const events: BindingEvent[] = Array.from({ length: 3000 }, (_, step) => ({
      kind: "prepared",
      change: elsewhere,
      at: new Date(Date.UTC(2026, 9, 1, 0, 0, step)).toISOString(),
      by: "binder",
      branch: `greenline/${elsewhere}`,
      tree: "a".repeat(40),
      code: null,
      parents: ["b".repeat(40)],
      patch: "c".repeat(40),
      commit: null,
      of: null,
      from: null,
    }));
    const twin = checkoutTwin(space.root, here);
    const seeded = withWriterLock(here.store, (held) => {
      const parent = refValueOf(here.store, `refs/heads/${twin}`) ?? "";
      const appended = appendBindings(held, twin, events, { here });
      if (appended._tag === "ok") noteAppended(held, parent, appended.value);
      return appended._tag;
    });
    expect(seeded).toEqual({ _tag: "ok", value: "ok" });
    const derived = join(here.store, "local", "derived");
    const before = filesUnder(derived);
    const seededBytes = [...before.keys()].reduce((sum, path) => sum + statSync(path).size, 0);
    expect(seededBytes).toBeGreaterThan(500_000);
    expect(commitFile(space, "b.txt", "a commit in a large store").code).toBe(0);
    const written = [...filesUnder(derived)].filter(([path, stamp]) => before.get(path) !== stamp);
    const bytes = written.reduce((sum, [path]) => sum + statSync(path).size, 0);
    expect(written.length).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(64 * 1024);
    // A hook's reading of the commit's change, by its record, takes the change's own file alone.
    const trailer = recordTrailer(space.root) ?? "";
    expect(changeCommitIds(scopedTable(space.root, { records: [trailer] }), ID)).toEqual([
      rev(space, "HEAD"),
    ]);
    expect(stateOf(space)).toBe("bound");
  });

  it("ruling 34: a hook's reading of one change still takes a later hand's binding of its commit to another change", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "bound to the first change").code).toBe(0);
    nextCommand(space.root);
    const commit = rev(space, "HEAD");
    expect(bindingCommitsOf(space.root, ID, false)).toEqual([commit]);
    space.write(`ledger/${OTHER}.md`, record(["choice: accepted", "state: open"]));
    expect(saveRecords(space).code).toBe(0);
    bindCommitTo(space.root, OTHER, commit);
    expect(bindingCommitsOf(space.root, ID, false)).toEqual([]);
    expect(bindingCommitsOf(space.root, OTHER, false)).toEqual([commit]);
  });
});

describe("J-252 the binder on a personal install", () => {
  it("after greenline init --personal, a commit carries no trailer of greenline's, is bound in the artifacts alone, and greenline bindings --check passes", () => {
    usePath();
    const space = personalSpace();
    const root = space.root;
    checkout(space, "-b", BRANCH);
    expect(saveRecord(space, OPEN).code).toBe(0);
    const ran = commitFile(space, "b.txt", "feat: add b");
    expect(ran.code, ran.err).toBe(0);
    expect(space.git("log", "-1", "--format=%B").out.trim()).toBe("feat: add b");
    expect(stateOf(space)).toBe("bound");
    nextCommand(root);
    expect(lastOf(space, "bound").commit).toBe(rev(space, "HEAD"));
    const check = new RecordingWriter();
    expect(runBindingsCli(["--check"], check.writer, root), check.out).toBe(0);
  });

  it("ruling 27: finds a pushed commit's change by its binding, so the guard holds and lifts an agent's push as on a team install", () => {
    usePath();
    const asked = 'landing: "Push it straight to main."';
    const verdicts = (space: Fixture): readonly number[] => {
      // A forge's remote, its pushes landing in a bare repository through git's own URL rewrite.
      const bare = mkdtempSync(join(tmpdir(), "greenline-forge-"));
      cleanup.push(bare);
      spawnSync("git", ["init", "--quiet", "--bare", bare]);
      const url = "https://github.com/example/shelf.git";
      space.git("remote", "add", "origin", url);
      space.git("config", `url.${bare}.insteadOf`, url);
      expect(space.git("push", "--quiet", "origin", "main").code).toBe(0);
      checkout(space, "-b", BRANCH);
      expect(saveRecord(space, record(["choice: accepted", "state: open", asked])).code).toBe(0);
      expect(commitFile(space, "b.txt", "build").code).toBe(0);
      expect(pushedChange(space.root, "HEAD")).toBe(ID);
      expect(unfinishedRecordsAt(space.root, "HEAD")).toEqual([{ id: ID, state: "open" }]);
      const push = (): number =>
        fire(space, {
          hook_event_name: "PreToolUse",
          session_id: "push-1",
          tool_name: "Bash",
          tool_input: { command: "git push origin HEAD:main" },
          cwd: space.root,
        }).code;
      const open = push();
      writeFact(space, ["node", "-e", "0"], 0, "10");
      expect(saveRecord(space, closed("done", [asked])).code).toBe(0);
      const unsaid = push();
      fire(space, {
        hook_event_name: "UserPromptSubmit",
        session_id: "push-1",
        prompt: "Push it straight to main.",
      });
      return [open, unsaid, push()];
    };
    const team = verdicts(fixture({ strict: false }));
    expect(team.at(-1)).toBe(0);
    expect(verdicts(personalSpace())).toEqual(team);
  });
});

describe("J-273 S1 no commit or merge of a personal install keeps a greenline trailer", () => {
  const typed = `feat: add b\n\nGreenline-Change: ${ID}\nGreenline-Agent: claude-code/opus`;
  const took = (err: string): number =>
    err.split("\n").filter((line) => line.startsWith("greenline took the ")).length;

  /** An editor git runs that writes a message carrying the change's trailer, as a person types one. */
  const editor = (): string => {
    const folder = mkdtempSync(join(tmpdir(), "greenline-editor-"));
    cleanup.push(folder);
    const path = join(folder, "edit.sh");
    writeFileSync(path, `#!/bin/sh\nprintf 'feat: typed\\n\\nGreenline-Change: ${ID}\\n' > "$1"\n`);
    chmodSync(path, 0o755);
    return path;
  };

  /** A -F merge of the change's branch into main, its message file carrying the change's trailers. */
  const merged = (space: Fixture): Ran => {
    checkout(space, "main");
    const file = join(space.root, ".git", "merge-message.txt");
    writeFileSync(
      file,
      `Merge ${ID} into main\n\nGreenline-Agent: claude-code/opus\nGreenline-Change: ${ID}\n`,
    );
    return space.git("merge", "--no-ff", "-F", file, BRANCH);
  };

  it("takes the typed trailers out of a -m commit, an editor's commit and a -F merge, saying so once each, and the commit stays bound", () => {
    usePath();
    const space = personalSpace();
    checkout(space, "-b", BRANCH);
    expect(saveRecord(space, OPEN).code).toBe(0);
    const ran = commitFile(space, "b.txt", typed);
    expect(ran.code, ran.err).toBe(0);
    expect(space.git("log", "-1", "--format=%B").out.trim()).toBe("feat: add b");
    expect(took(ran.err), ran.err).toBe(1);
    expect(ran.err).toContain(
      "greenline took the 'Greenline-Change' and 'Greenline-Agent' trailers out of this message, since a personal install's commits carry no greenline trailer, greenline's prepare-commit-msg hook",
    );
    expect(stateOf(space)).toBe("bound");
    // A person's message, typed in the editor after prepare-commit-msg ran, is held at commit-msg.
    space.write("c.txt", "c\n");
    space.git("add", "c.txt");
    const editing = spawnSync(
      "git",
      ["-c", "user.name=F", "-c", "user.email=f@example.com", "commit", "--quiet"],
      { cwd: space.root, encoding: "utf8", env: { ...process.env, GIT_EDITOR: editor() } },
    );
    const edited = { code: editing.status ?? -1, err: editing.stderr };
    expect(edited.code, edited.err).toBe(0);
    expect(space.git("log", "-1", "--format=%B").out.trim()).toBe("feat: typed");
    expect(edited.err).toContain("trailer out of this message");
    expect(edited.err).toContain("greenline's commit-msg hook");
    // A plain message is left as it stands, and the hook says nothing.
    const plain = commitFile(space, "d.txt", "feat: add d\n\nCo-Authored-By: A <a@example.com>");
    expect(plain.code, plain.err).toBe(0);
    expect(took(plain.err)).toBe(0);
    expect(space.git("log", "-1", "--format=%B").out.trim()).toBe(
      "feat: add d\n\nCo-Authored-By: A <a@example.com>",
    );
    const merge = merged(space);
    expect(merge.code, merge.err).toBe(0);
    expect(space.git("log", "-1", "--format=%P").out.trim().split(" ")).toHaveLength(2);
    expect(space.git("log", "-1", "--format=%B").out.trim()).toBe(`Merge ${ID} into main`);
    expect(took(merge.err), merge.err).toBe(1);
    expect(space.git("log", "--format=%B", "main").out).not.toMatch(/greenline-/i);
  });

  it("takes a typed trailer out in a linked worktree too, which holds none of the install's untracked files", () => {
    usePath();
    const space = personalSpace();
    const folder = mkdtempSync(join(tmpdir(), "greenline-personal-worktree-"));
    cleanup.push(folder);
    const tree = join(folder, "tree");
    expect(space.git("worktree", "add", "--quiet", "-b", "feature", tree).code).toBe(0);
    writeFileSync(join(tree, "e.txt"), "e\n");
    const inTree = (...args: string[]): Ran => {
      const ran = spawnSync(
        "git",
        ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args],
        { cwd: tree, encoding: "utf8" },
      );
      return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
    };
    inTree("add", "e.txt");
    const ran = inTree("commit", "--quiet", "-m", typed);
    expect(ran.code, ran.err).toBe(0);
    expect(took(ran.err), ran.err).toBe(1);
    expect(inTree("log", "-1", "--format=%B").out.trim()).toBe("feat: add b");
  });

  it("on a team's install, the same commit and merge keep every trailer they carry", () => {
    usePath();
    const space = fixture({ strict: false });
    checkout(space, "-b", BRANCH);
    expect(saveRecord(space, OPEN).code).toBe(0);
    const ran = commitFile(space, "b.txt", typed);
    expect(ran.code, ran.err).toBe(0);
    expect(took(ran.err)).toBe(0);
    expect(trailerOf(space)).toBe(ID);
    expect(space.git("log", "-1", "--format=%B").out).toContain(
      "Greenline-Agent: claude-code/opus",
    );
    const merge = merged(space);
    expect(merge.code, merge.err).toBe(0);
    expect(took(merge.err)).toBe(0);
    expect(trailerOf(space)).toBe(ID);
  });
});

/** The store's folder of the bindings index of a fixture. */
function indexOf(space: Fixture): string {
  const here = recordsHere(space.root);
  if (here === undefined) throw new Error("no records folder");
  return join(here.store, "local", "derived", "bindings");
}

/** A stacked branch: change ID open on its branch with a commit, change OTHER cut from it with a commit and closed done. */
function stacked(space: Fixture): void {
  remote(space);
  expect(space.git("push", "--quiet", "origin", "main").code).toBe(0);
  checkout(space, "-b", BRANCH);
  expect(saveRecord(space, OPEN).code).toBe(0);
  expect(commitFile(space, "a.js", "the first change's work").code).toBe(0);
  checkout(space, "-b", `greenline/${OTHER}`);
  space.write(`ledger/${OTHER}.md`, record(["choice: accepted", "state: open"]));
  expect(saveRecords(space).code).toBe(0);
  expect(commitFile(space, "b.js", "the stacked change's work").code).toBe(0);
  nextCommand(space.root);
  writeFact(space, ["node", "-e", "0"], 0, "10");
  space.write(`ledger/${OTHER}.md`, closed("done"));
  expect(saveRecords(space).code).toBe(0);
  moveMain(space, "m.txt");
}

describe("J-252 the third correction round: rulings 31, 32 and 35", () => {
  it("ruling 35: a change's file that could not be written leaves the twin's stamp behind, so the next command reads its lines again", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "a.txt", "a first commit").code).toBe(0);
    nextCommand(space.root);
    const changes = join(indexOf(space), "changes");
    chmodSync(changes, 0o555);
    try {
      expect(commitFile(space, "b.txt", "a commit whose index write fails").code).toBe(0);
    } finally {
      chmodSync(changes, 0o755);
    }
    expect(lastOf(space, "prepared").tree).toBe(rev(space, "HEAD^{tree}"));
    expect(stateOf(space)).toBe("bound");
    expect(checked(space.root).faults).toEqual([]);
  });

  it("ruling 35: a record's key that could not be written is written again by the next command, so a hook's reading finds the record", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "a.txt", "a first commit").code).toBe(0);
    nextCommand(space.root);
    const records = join(indexOf(space), "records");
    chmodSync(records, 0o555);
    try {
      expect(commitFile(space, "b.txt", "a commit whose key write fails").code).toBe(0);
    } finally {
      chmodSync(records, 0o755);
    }
    nextCommand(space.root);
    const trailer = recordTrailer(space.root) ?? "";
    expect(changeCommitIds(scopedTable(space.root, { records: [trailer] }), ID)).toContain(
      rev(space, "HEAD"),
    );
  });

  it("ruling 35: an index whose changes' files are gone while its stamps stand is read again from the twins, not trusted", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "a commit").code).toBe(0);
    nextCommand(space.root);
    rmSync(join(indexOf(space), "changes"), { recursive: true, force: true });
    nextCommand(space.root);
    expect(bindingCommitsOf(space.root, ID, false)).toEqual([rev(space, "HEAD")]);
  });

  it("ruling 35: greenline bindings --check reads the lines from the twins and leaves the index rebuilt", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "b.txt", "a commit").code).toBe(0);
    nextCommand(space.root);
    const file = join(indexOf(space), "changes", `${ID}.json`);
    rmSync(file);
    expect(checked(space.root).faults).toEqual([]);
    expect(readFileSync(file, "utf8")).toContain(rev(space, "HEAD"));
  });

  it("ruling 35: what a process read of the index is kept for one reading, so a commit made after a reading is in the next", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "a.txt", "a first commit").code).toBe(0);
    const first = rev(space, "HEAD");
    expect(bindingCommitsOf(space.root, ID, false)).toEqual([first]);
    expect(commitFile(space, "b.txt", "a second commit").code).toBe(0);
    expect(bindingCommitsOf(space.root, ID, false)).toEqual([first, rev(space, "HEAD")]);
  });

  it("rulings 31 and 32: on a personal install a stacked branch's rebased copy of an open change's commit is a guess of that change, and its push is held", () => {
    usePath();
    const space = personalSpace();
    stacked(space);
    // The stacked branch's lines name two changes, no one change's push (J-272, ruling 2).
    expect(pushedChange(space.root, "HEAD")).toBeNull();
    const rebased = space.git("rebase", "--quiet", "main");
    expect(rebased.code, rebased.err).toBe(0);
    const copy = rev(space, "HEAD~1");
    const [found] = codeCommits(space.root, ["--no-walk", copy]);
    if (found === undefined) throw new Error("no copy");
    const state = commitState(bindingTable(space.root, true), found, () => false);
    expect(state.state === "guess" ? state.change : state.state).toBe(ID);
    expect(changeCommitIds(bindingTable(space.root, true), ID)).not.toContain(copy);
    expect(unfinishedRecordsAt(space.root, copy)).toEqual([{ id: ID, state: "open" }]);
    expect(pushedChange(space.root, "HEAD")).toBeUndefined();
  });

  it("ruling 31: where the repair did not run, the next command makes the copy a guess of the change it was copied from by its patch", () => {
    usePath();
    const space = personalSpace();
    stacked(space);
    usePath({ greenline: false });
    const rebased = space.git("rebase", "--quiet", "main");
    usePath();
    expect(rebased.code, rebased.err).toBe(0);
    nextCommand(space.root);
    const copy = rev(space, "HEAD~1");
    const [found] = codeCommits(space.root, ["--no-walk", copy]);
    if (found === undefined) throw new Error("no copy");
    const state = commitState(bindingTable(space.root, true), found, () => false);
    expect(state.state === "guess" ? state.change : state.state).toBe(ID);
    expect(pushedChange(space.root, "HEAD")).toBeUndefined();
  });

  it("ruling 31: a commit this checkout made is bound late to the open change before any match to another change's commit", () => {
    usePath();
    const space = opened(["choice: accepted", "state: open"], false);
    expect(commitFile(space, "x.txt", "the first change's fix").code).toBe(0);
    const source = rev(space, "HEAD");
    openOther(space);
    usePath({ greenline: false });
    expect(space.git("cherry-pick", source).code).toBe(0);
    usePath();
    nextCommand(space.root);
    const [found] = codeCommits(space.root, ["--no-walk", rev(space, "HEAD")]);
    if (found === undefined) throw new Error("no pick");
    const state = commitState(bindingTable(space.root, true), found, () => false);
    expect(state.state).toBe("late");
    expect(state.state === "late" ? state.change : "").toBe(OTHER);
  });
});
