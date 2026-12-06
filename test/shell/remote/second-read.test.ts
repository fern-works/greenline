import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  runAttachCli,
  runFetchCli,
  runRedactCli,
  runSendCli,
} from "../../../src/shell/cli/remote.ts";
import { bindCommitTo } from "../../helpers/bindings.ts";
import { follow } from "../../helpers/records.ts";
import {
  background,
  changeRecord,
  onBranch,
  runOn,
  saveOn,
  statusOf,
} from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  firstMachine,
  git,
  localLeaks,
  on,
  otherMachine,
  remoteRefs,
  scanned,
  storeGit,
  world,
  type Machine,
} from "../../helpers/remote.ts";

/**
 * The overseer's second read of J-254 S1 (rulings 35 and 37): a redaction
 * known by the first commit it rewrote, on a machine that holds a commit
 * below the old tip and at a landing; a landing that takes the remote's own
 * twin of the change's branch before a twin from another source; and three
 * readings that fail closed: a level git cannot read, and an attach whose
 * fetch fails after the proof.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";
const OTHER = "2026-11-25-another-change";
const SECRET = `ledger/${ID}/token.txt`;

/** Two machines attached to one artifacts remote. */
function twoAttached() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  for (const machine of [a, b])
    expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
  return { at, a, b };
}

/** A change's code on its branch, committed and bound to the change, after its record was saved there. */
function codeOf(machine: Machine): string {
  writeFileSync(join(machine.root, "login.js"), "export const limit = 5;\n");
  git(machine.root, "add", "login.js");
  git(machine.root, "commit", "--quiet", "-m", "limit the logins");
  return on(machine, () => bindCommitTo(machine.root, ID));
}

/** The code's feature merged into main on one machine, pushed, and pulled on another. */
function landedOn(from: Machine, to: Machine): void {
  git(from.root, "switch", "--quiet", "main");
  git(from.root, "merge", "--quiet", "--ff-only", "feature");
  git(from.root, "push", "--quiet", "origin", "main");
  git(to.root, "switch", "--quiet", "main");
  git(to.root, "pull", "--quiet", "--ff-only");
}

/**
 * a's twin holds a secret sent to the remote; b takes that twin at its first
 * commit with the secret; a saves once more on it and redacts it with the
 * send, so b holds a commit below a's old tip and not the old tip itself.
 */
function redactedBelow() {
  const { at, a, b } = twoAttached();
  onBranch(a, "feature", ID, changeRecord(ID, true));
  codeOf(a);
  saveOn(a, SECRET, "sk-live-not-for-sharing\n");
  expect(runOn(a, runSendCli).out).toMatch(/^sent: .*twin\/feature/m);
  git(a.root, "push", "--quiet", "origin", "feature");
  git(b.root, "fetch", "--quiet", "origin");
  git(b.root, "switch", "--quiet", "feature");
  expect(runOn(b, runFetchCli).code).toBe(0);
  on(b, () => follow(b.root));
  const below = storeGit(b, "rev-parse", "refs/remotes/origin/twin/feature").trim();
  expect(storeGit(b, "merge-base", "--is-ancestor", below, "refs/heads/twin/feature")).toBe("");
  saveOn(a, `ledger/${ID}/notes.md`, "a's notes after the secret\n");
  const old = storeGit(a, "rev-parse", "refs/heads/twin/feature").trim();
  expect(old).not.toBe(below);
  expect(storeGit(a, "merge-base", "--is-ancestor", below, old)).toBe("");
  const sent = runOn(a, runRedactCli, [SECRET, "--send"]);
  expect(sent.out).toContain("the rewrite is sent");
  return { at, a, b, below };
}

describe("J-254 S1 ruling 35: a redaction known by the first commit it rewrote", () => {
  it("holds a twin that grew on a commit below the old tip, and the remote's twin never takes it in", () => {
    const { at, b } = redactedBelow();
    saveOn(b, `ledger/${ID}/b-notes.md`, "b's own notes\n");
    const done = background(b);
    expect(done.kind === "done" ? done.held["twin/feature"] : undefined).toEqual([
      `history a redaction rewrote: run 'greenline redact ${SECRET} --twin twin/feature' here`,
    ]);
    expect(git(at.artifacts, "log", "--all", "--format=%H", "--", SECRET).trim()).toBe("");
    expect(statusOf(b)).toContain(`run 'greenline redact ${SECRET} --twin twin/feature' here`);
  });

  it("sends the note on main in the redaction's own act", () => {
    const { at } = redactedBelow();
    expect(git(at.artifacts, "ls-tree", "-r", "--name-only", "main")).toMatch(
      /^redactions\/[0-9a-f]{40}\.json$/m,
    );
  });

  it("lands no stale twin into main, so the path never reaches the remote's main", () => {
    const { at, a, b } = redactedBelow();
    // b reads the note at its fetch, then the code's landing arrives.
    expect(runOn(b, runFetchCli).code).toBe(0);
    landedOn(a, b);
    on(b, () => follow(b.root));
    expect(storeGit(b, "log", "--format=%H", "refs/heads/main", "--", SECRET).trim()).toBe("");
    runOn(b, runSendCli);
    expect(statusOf(b)).toContain(`run 'greenline redact ${SECRET} --twin twin/feature' here`);
    expect(git(at.artifacts, "log", "--all", "--format=%H", "--", SECRET).trim()).toBe("");
  });
});

describe("J-254 S1 ruling 35: a landing held by the remote's own twin names the step that works", () => {
  it("says the machine that redacted sends the remote's twin, never a redaction of a fetched twin here", () => {
    const { at, a, b } = twoAttached();
    onBranch(a, "feature", ID, changeRecord(ID, true));
    codeOf(a);
    saveOn(a, SECRET, "sk-live-not-for-sharing\n");
    expect(runOn(a, runSendCli).out).toMatch(/^sent: .*twin\/feature/m);
    // a redacts and keeps the rewrite here; its next send carries the note on main and holds the twin.
    expect(runOn(a, runRedactCli, [SECRET]).out).toContain("the rewrite is kept on this machine");
    git(a.root, "switch", "--quiet", "main");
    on(a, () => follow(a.root));
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(git(at.artifacts, "ls-tree", "-r", "--name-only", "main")).toMatch(/^redactions\//m);
    // b fetches, reads the note, and the code's landing arrives with only the remote's stale twin of the branch.
    expect(runOn(b, runFetchCli).code).toBe(0);
    git(a.root, "merge", "--quiet", "--ff-only", "feature");
    git(a.root, "push", "--quiet", "origin", "main");
    git(b.root, "pull", "--quiet", "--ff-only");
    on(b, () => follow(b.root));
    expect(storeGit(b, "log", "--format=%H", "refs/heads/main", "--", SECRET).trim()).toBe("");
    const status = statusOf(b);
    expect(status).toContain(
      `held: origin/twin/feature still holds history a redaction rewrote, so the landing of ${ID} waits: the machine that redacted sends it with 'greenline redact ${SECRET} --send'.`,
    );
    expect(status).not.toContain("--twin origin/");
  });
});

describe("J-254 S1 ruling 37: a landing takes the remote's own twin before any other source's", () => {
  it("brings no other change's record from a typed address's twin of the same branch", () => {
    const { at, a, b } = twoAttached();
    onBranch(a, "feature", ID, changeRecord(ID, true));
    codeOf(a);
    expect(runOn(a, runSendCli).out).toMatch(/^sent: .*twin\/feature/m);
    // A sibling of the remote whose twin of the branch holds another change's record.
    const sibling = join(at.dir, "sibling.git");
    git(at.dir, "clone", "--quiet", "--bare", at.artifacts, sibling);
    scanned(sibling);
    const work = join(at.dir, "sibling-work");
    git(at.dir, "clone", "--quiet", "--branch", "twin/feature", sibling, work);
    writeFileSync(join(work, "ledger", `${OTHER}.md`), changeRecord(OTHER, true));
    git(work, "add", "ledger");
    git(work, "commit", "--quiet", "-m", "another change's record");
    git(work, "push", "--quiet", "origin", "twin/feature");
    expect(runOn(b, runFetchCli, [sibling]).code).toBe(0);
    expect(runOn(b, runFetchCli).code).toBe(0);
    landedOn(a, b);
    on(b, () => follow(b.root));
    const main = storeGit(b, "ls-tree", "-r", "--name-only", "refs/heads/main");
    expect(main).toContain(`ledger/${ID}.md`);
    expect(main).not.toContain(`ledger/${OTHER}.md`);
  });
});

describe("J-254 S1 ruling 37: what cannot be read fails closed", () => {
  it("sends nothing where git cannot read the level", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    const included = join(at.dir, "broken.gitconfig");
    writeFileSync(included, "[greenline\n\tshare = records\n");
    git(a.root, "config", "--local", "include.path", included);
    background(a);
    expect(remoteRefs(at.artifacts)).toEqual(["refs/heads/main"]);
  });

  it("leaves no remote and no override named where an attach's fetch fails after the proof", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    // A branch the remote names whose commit it does not hold: the proof answers, the fetch does not.
    const broken = join(at.artifacts, "refs", "heads", "broken");
    writeFileSync(broken, `${"1".repeat(40)}\n`);
    for (const argv of [["--same-readers"], [at.artifacts, "--same-readers"]]) {
      const ran = runOn(a, runAttachCli, argv);
      expect(ran.code, ran.out).toBe(1);
      expect(() => storeGit(a, "config", "--get", "remote.origin.url")).toThrow();
      expect(() => git(a.root, "config", "--get", "greenline.artifacts")).toThrow();
    }
    rmSync(broken);
  });
});
