import { z } from "zod";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { commitState } from "../../../src/core/binding.ts";
import { bindingTable, codeCommits, recordHeld } from "../../../src/shell/bindings.ts";
import { runAttachCli, runRedactCli, runSendCli } from "../../../src/shell/cli/remote.ts";
import { appendBindings, withWriterLock } from "../../../src/shell/writer.ts";
import { follow, recordsFile, saveUnchecked, writeRecords } from "../../helpers/records.ts";
import {
  localLeaks,
  artifactsFrom,
  branchesOf,
  firstMachine,
  git,
  on,
  remoteFiles,
  storeGit,
  storeOf,
  world,
  type Machine,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { existsSync } from "node:fs";

/**
 * `greenline redact` (J-254, rulings 7 and 27): a path removed from one twin
 * before its landing, sent over the old one on the owner's word in the
 * command, noted on `main`, the commits bound to the rewritten records bound
 * again by their change's id, and a path `main` already holds refused in one
 * line.
 */

const dirs: string[] = [];
afterEach(() => {
  // No file of a store's local folder reaches any remote or bundle the test made (the claim).
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";
const SECRET = `ledger/${ID}/token.txt`;
const RECORD = [
  "---",
  "mode: quick",
  "state: open",
  'why: "limit the logins"',
  "choice: owner",
  "---",
  "",
  "## frame",
  "",
  "limit the logins",
  "",
].join("\n");

function run(machine: Machine, cli: typeof runRedactCli, argv: readonly string[] = []) {
  const writer = new RecordingWriter();
  const code = on(machine, () => cli(argv, writer.writer, { cwd: machine.root }));
  return { code, out: writer.out, err: writer.err };
}

/** A machine attached and sending, its change's twin holding a secret written by mistake and sent. */
function leaked() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  expect(run(a, runAttachCli, ["--same-readers"]).code).toBe(0);
  git(a.root, "switch", "--quiet", "-c", "feature");
  on(a, () => {
    follow(a.root);
    writeRecords(a.root, `ledger/${ID}.md`, RECORD);
    writeRecords(a.root, SECRET, "sk-live-not-for-sharing\n");
    saveUnchecked(a.root);
    writeRecords(a.root, `ledger/${ID}/notes.md`, "later notes\n");
    saveUnchecked(a.root);
  });
  expect(run(a, runSendCli).out).toMatch(/^sent: .*twin\/feature/m);
  expect(remoteFiles(at.artifacts).has(SECRET)).toBe(true);
  return { at, a };
}

describe("J-254 S1 greenline redact removes a path from one twin before its landing", () => {
  it("rewrites the twin without the path, notes it on main, and keeps the remote's twin until the owner's word", () => {
    const { at, a } = leaked();
    const before = branchesOf(at.artifacts).get("twin/feature");
    const kept = run(a, runRedactCli, [SECRET]);
    expect(kept.err).toBe("");
    expect(kept.out).toMatch(
      new RegExp(
        `^redacted: ${SECRET} from 2 commits of twin/feature, now [0-9a-f]{12}, noted on main$`,
        "m",
      ),
    );
    expect(kept.out).toContain("the rewrite is kept on this machine");
    // No commit of the twin holds it, its other files and its messages stand.
    expect(storeGit(a, "log", "--format=%H", "refs/heads/twin/feature", "--", SECRET).trim()).toBe(
      "",
    );
    expect(storeGit(a, "show", `refs/heads/twin/feature:ledger/${ID}/notes.md`)).toBe(
      "later notes\n",
    );
    expect(existsSync(on(a, () => recordsFile(a.root, SECRET)))).toBe(false);
    const note = z
      .object({ twin: z.string(), path: z.string(), old: z.string(), new: z.string() })
      .parse(JSON.parse(storeGit(a, "show", `refs/heads/main:redactions/${before ?? ""}.json`)));
    expect(note).toMatchObject({ twin: "twin/feature", path: SECRET, old: before });
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(before);
  });

  it("keeps a rewrite kept on this machine through the next transport, the twin held until it is sent", () => {
    const { at, a } = leaked();
    const before = branchesOf(at.artifacts).get("twin/feature");
    expect(run(a, runRedactCli, [SECRET]).code).toBe(0);
    const sent = run(a, runSendCli);
    expect(sent.out).toContain(
      "held: twin/feature stays on this machine: a redaction waits for 'greenline redact --send'",
    );
    on(a, () => follow(a.root));
    expect(storeGit(a, "log", "--format=%H", "refs/heads/twin/feature", "--", SECRET).trim()).toBe(
      "",
    );
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(before);
  });

  it("refuses to send a rewrite over remote commits it never rewrote", () => {
    const { at, a } = leaked();
    // Another machine's commit on the remote's twin, fetched here and not taken.
    const other = join(at.dir, "other-twin");
    git(at.dir, "clone", "--quiet", "--branch", "twin/feature", at.artifacts, other);
    writeFileSync(join(other, "more.md"), "more\n");
    git(other, "add", "more.md");
    git(other, "commit", "--quiet", "-m", "another machine's save");
    git(other, "push", "--quiet", "origin", "twin/feature");
    const remoteTip = git(other, "rev-parse", "HEAD").trim();
    storeGit(a, "fetch", "--quiet", "origin");
    const refused = run(a, runRedactCli, [SECRET, "--send"]);
    expect(refused.out).toContain("the rewrite is refused");
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(remoteTip);
  });

  it("refuses the send on a personal install", () => {
    const { at, a } = leaked();
    const before = branchesOf(at.artifacts).get("twin/feature");
    git(a.root, "config", "--local", "greenline.personal", "true");
    const ran = run(a, runRedactCli, [SECRET, "--send"]);
    expect(ran.out).toContain("the rewrite is refused");
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(before);
  });

  it("sends the rewrite over the old twin on the owner's word in the command, with a lease", () => {
    const { at, a } = leaked();
    const sent = run(a, runRedactCli, [SECRET, "--send"]);
    expect(sent.err).toBe("");
    expect(sent.out).toContain("the rewrite is sent over the old twin on the artifacts remote");
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(
      storeGit(a, "rev-parse", "refs/heads/twin/feature").trim(),
    );
    expect(git(at.artifacts, "log", "--format=%H", "twin/feature", "--", SECRET).trim()).toBe("");
  });

  it("holds the rewrite's send where the twin now holds a record with no owner's yes", () => {
    const { at, a } = leaked();
    const other = "2026-11-25-another-change";
    on(a, () => {
      writeRecords(
        a.root,
        `ledger/${other}.md`,
        RECORD.replace("choice: owner", "choice: accepted"),
      );
      saveUnchecked(a.root);
    });
    const before = branchesOf(at.artifacts).get("twin/feature");
    const held = run(a, runRedactCli, [SECRET, "--send"]);
    expect(held.err).toBe("");
    expect(held.out).toContain(
      `the rewrite is held on this machine until ledger/${other}.md carries the owner's yes; nothing was sent`,
    );
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(before);
  });

  it("refuses a path main already holds in one line that says to rotate the secret", () => {
    const { a } = leaked();
    storeGit(a, "update-ref", "refs/heads/main", "refs/heads/twin/feature");
    const refused = run(a, runRedactCli, [SECRET]);
    expect(refused.code).toBe(1);
    expect(refused.err).toBe(
      `greenline redact: main already holds ${SECRET}, and its history is never rewritten; rotate the secret, since everyone who fetched main has it\n`,
    );
  });

  it("binds again by its change's id a code commit whose record trailer named a rewritten record commit", () => {
    const { a } = leaked();
    writeFileSync(join(a.root, "login.js"), "export const limit = 5;\n");
    git(a.root, "add", "login.js");
    const tree = git(a.root, "write-tree").trim();
    const parent = git(a.root, "rev-parse", "HEAD").trim();
    // The binder's prepared line, appended on the twin by a record commit, as prepare-commit-msg leaves it.
    const appended = on(a, () =>
      withWriterLock(storeOf(a), (held) =>
        appendBindings(held, "twin/feature", [
          {
            kind: "prepared",
            change: ID,
            at: new Date().toISOString(),
            by: "binder",
            branch: "feature",
            tree,
            code: null,
            parents: [parent],
            patch: null,
            commit: null,
            of: null,
            from: null,
          },
        ]),
      ),
    );
    if (appended._tag !== "ok" || appended.value._tag !== "ok") throw new Error("not appended");
    const record = appended.value.value.record;
    git(
      a.root,
      "commit",
      "--quiet",
      "-m",
      `limit the logins\n\nGreenline-Record: ${record}\nGreenline-Change: ${ID}`,
    );
    const code = git(a.root, "rev-parse", "HEAD").trim();
    const state = () =>
      on(a, () => {
        const [commit] = codeCommits(a.root, ["-1", code]);
        if (commit === undefined) throw new Error("no commit");
        return commitState(bindingTable(a.root, true), commit, recordHeld(a.root)).state;
      });
    expect(state()).toBe("bound");
    const redacted = run(a, runRedactCli, [SECRET]);
    expect(redacted.out).toContain("rebound: 1 commit bound again by their change's id");
    expect(state()).toBe("bound");
    const lines = on(a, () => bindingTable(a.root, true).lines.get(ID) ?? []);
    expect(
      lines.some(
        (line) => line.kind === "rebound" && line.commit === code && line.by === "repairer",
      ),
    ).toBe(true);
  });
});
