import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ok } from "../../../src/commons/result.ts";
import { runBindingsCli } from "../../../src/shell/cli/bindings.ts";
import {
  runAttachCli,
  runExportCli,
  runFetchCli,
  runSendCli,
  runShowCli,
} from "../../../src/shell/cli/remote.ts";
import { runStatus } from "../../../src/shell/cli/status.ts";
import { bindingTable } from "../../../src/shell/bindings.ts";
import { openingText } from "../../../src/shell/records.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { bindCommitTo } from "../../helpers/bindings.ts";
import { follow, recordsFile, saveUnchecked, writeRecords } from "../../helpers/records.ts";
import {
  localLeaks,
  artifactsFrom,
  branchesOf,
  firstMachine,
  git,
  on,
  otherMachine,
  storeGit,
  world,
  type Machine,
  scanned,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * What comes in (J-254, rulings 6, 14, 15 and 20): `greenline fetch` from
 * the remote, a typed address and a bundle, saying what arrived; a fetched
 * twin kept under its source's own name and read by the index, the finder,
 * `bindings --check` and `greenline show`; this machine's twin taking its
 * fetched twin at the follow; a change whose twin arrives after its code
 * found landed; unshared work said at every turn; and `greenline export`.
 */

const dirs: string[] = [];
afterEach(() => {
  // No file of a store's local folder reaches any remote or bundle the test made (the claim).
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";

function record(state = "open", yes = true): string {
  return [
    "---",
    "mode: quick",
    `state: ${state}`,
    'why: "limit the logins"',
    "choice: accepted",
    ...(yes ? ['yes: "Yes, go ahead"'] : []),
    "---",
    "",
    "## frame",
    "",
    "limit the logins to five a minute",
    "",
  ].join("\n");
}

type Cli = (
  argv: readonly string[],
  writer: RecordingWriter["writer"],
  env: { cwd: string; installation: () => ReturnType<typeof okInstallation> },
) => number;

function okInstallation() {
  return ok(fixtureInstallation());
}

function run(machine: Machine, cli: Cli, argv: readonly string[] = [], cwd = machine.root) {
  const writer = new RecordingWriter();
  const code = on(machine, () => cli(argv, writer.writer, { cwd, installation: okInstallation }));
  return { code, out: writer.out, err: writer.err };
}

function statusText(machine: Machine): string {
  return on(
    machine,
    () =>
      runStatus(
        {
          cwd: machine.root,
          version: "0.0.0-test",
          installation: fixtureInstallation(),
          environment: {},
        },
        { view: "list", all: false },
      ).text ?? "",
  );
}

/** Two machines attached to one artifacts remote. */
function twoAttached() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  expect(run(a, runAttachCli, ["--same-readers"]).code).toBe(0);
  expect(run(b, runAttachCli, ["--same-readers"]).code).toBe(0);
  return { at, a, b };
}

/** A machine's change on a branch: its code committed and bound, its record saved on the branch's twin. */
function change(machine: Machine, branch: string, text = record()): string {
  git(machine.root, "switch", "--quiet", "-c", branch);
  on(machine, () => {
    follow(machine.root);
    writeRecords(machine.root, `ledger/${ID}.md`, text);
    saveUnchecked(machine.root);
  });
  writeFileSync(join(machine.root, "login.js"), "export const limit = 5;\n");
  git(machine.root, "add", "login.js");
  git(machine.root, "commit", "--quiet", "-m", "limit the logins");
  return on(machine, () => bindCommitTo(machine.root, ID));
}

describe("J-254 S1 greenline fetch says what arrived, from the remote, an address and a bundle", () => {
  it("fetches the remote's twins under its own names and names the records that arrived", () => {
    const { a, b } = twoAttached();
    change(a, "feature");
    expect(run(a, runSendCli).out).toMatch(/^sent: .*twin\/feature/m);
    const fetched = run(b, runFetchCli);
    expect(fetched.err).toBe("");
    expect(fetched.out).toContain("origin/twin/feature");
    expect(fetched.out).toContain(`arrived: ledger/${ID}.md on origin/twin/feature`);
    // Under the remote's names, never laid over a branch of b's store.
    expect(storeGit(b, "for-each-ref", "--format=%(refname)", "refs/heads/twin/")).toBe("");
    expect(storeGit(b, "rev-parse", "refs/remotes/origin/twin/feature").trim()).toMatch(
      /^[0-9a-f]{40}$/,
    );
    expect(statusText(b)).toMatch(
      /pair: anchored; the artifacts remote .*, the other twins as fetched under a minute ago/,
    );
  });

  it("takes a twin from a typed address, proven by the pair's first commit, under a name of its own", () => {
    const { at, a, b } = twoAttached();
    change(a, "feature");
    run(a, runSendCli);
    // A fork's sibling: another remote that holds the pair's twins.
    const sibling = join(at.dir, "sibling.git");
    git(at.dir, "clone", "--quiet", "--bare", at.artifacts, sibling);
    scanned(sibling);
    const fetched = run(b, runFetchCli, [sibling]);
    expect(fetched.err).toBe("");
    expect(fetched.out).toMatch(/fetched: .*address-[0-9a-f]{8}\/twin\/feature/);
    const foreign = join(at.dir, "foreign.git");
    git(at.dir, "init", "--quiet", "--bare", foreign);
    expect(run(b, runFetchCli, [foreign]).err).toContain(
      "did not answer with the pair's first commit",
    );
  });

  it("takes in a bundle greenline export wrote, and lands the change made where only the code reached", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    const b = otherMachine(at, "b");
    // a reaches only the code: no artifacts remote stands for it.
    const code = change(a, "feature");
    const file = join(at.dir, "feature.bundle");
    scanned(file, "bundle");
    const exported = run(a, runExportCli, ["--out", file]);
    expect(exported.err).toBe("");
    expect(exported.out).toContain(`exported: twin/feature with its history to ${file}`);
    // The code lands on the default branch, and b pulls it.
    git(a.root, "switch", "--quiet", "main");
    git(a.root, "merge", "--quiet", "--ff-only", "feature");
    git(a.root, "push", "--quiet", "origin", "main");
    git(b.root, "pull", "--quiet", "--ff-only");
    expect(git(b.root, "rev-parse", "HEAD").trim()).toBe(code);
    const fetched = run(b, runFetchCli, [file]);
    expect(fetched.err).toBe("");
    expect(fetched.out).toMatch(/fetched: bundle-[0-9a-f]{8}\/twin\/feature from /);
    expect(fetched.out).toContain(`arrived: ledger/${ID}.md on bundle-`);
    // The landing is found at that command, and b's main holds the record.
    const landed = on(b, () => bindingTable(b.root, true).lines.get(ID) ?? []);
    expect(landed.some((line) => line.kind === "landed" && line.commit === code)).toBe(true);
    expect(storeGit(b, "show", `refs/heads/main:ledger/${ID}.md`)).toContain("limit the logins");
  });

  it("refuses to export a twin holding a record with no owner's yes", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    change(a, "feature", record("open", false));
    const refused = run(a, runExportCli, ["--out", join(at.dir, "x.bundle")]);
    expect(refused.code).toBe(1);
    expect(refused.err).toBe(
      `greenline export: twin/feature holds ledger/${ID}.md with no owner's yes, so it is not written to a file that leaves this machine\n`,
    );
    expect(existsSync(join(at.dir, "x.bundle"))).toBe(false);
  });
});

describe("J-254 S1 a fetched twin is read by the readers, and this machine's twin takes it", () => {
  it("reads a fetched twin in the index and in bindings --check, and shows its record", () => {
    const { a, b } = twoAttached();
    const code = change(a, "feature");
    run(a, runSendCli);
    run(b, runFetchCli);
    const lines = on(b, () => bindingTable(b.root, true).lines.get(ID) ?? []);
    expect(lines.some((line) => line.commit === code)).toBe(true);
    const check = new RecordingWriter();
    expect(
      on(b, () => runBindingsCli(["--check"], check.writer, b.root)),
      check.out,
    ).toBe(0);
    const shown = run(b, runShowCli, [ID.slice(0, 16)]);
    expect(shown.err).toBe("");
    expect(shown.out).toBe(`record: ${ID} on origin/twin/feature\n${record()}`);
    expect(run(b, runShowCli, [ID, "--twin", "origin/twin/feature"]).code).toBe(0);
    expect(run(b, runShowCli, ["2026-11-25-nothing"]).err).toContain("no record's id starts with");
  });

  it("has this machine's twin take its fetched twin at the follow, the stop's patch with it", () => {
    const { a, b } = twoAttached();
    change(a, "feature", record("stopped"));
    on(a, () => {
      writeRecords(a.root, `ledger/${ID}/shown.patch`, "diff --git a/login.js b/login.js\n");
      saveUnchecked(a.root);
    });
    git(a.root, "push", "--quiet", "origin", "feature");
    run(a, runSendCli);
    // b resumes: the code's branch first, then greenline fetch, which the follow takes in.
    git(b.root, "fetch", "--quiet", "origin");
    git(b.root, "switch", "--quiet", "feature");
    expect(run(b, runFetchCli).code).toBe(0);
    on(b, () => follow(b.root));
    expect(
      readFileSync(
        on(b, () => recordsFile(b.root, `ledger/${ID}.md`)),
        "utf8",
      ),
    ).toContain("state: stopped");
    expect(
      readFileSync(
        on(b, () => recordsFile(b.root, `ledger/${ID}/shown.patch`)),
        "utf8",
      ),
    ).toContain("diff --git");
  });

  it("finds landed a change whose twin arrives after its code", () => {
    const { a, b } = twoAttached();
    const code = change(a, "feature");
    git(a.root, "switch", "--quiet", "main");
    git(a.root, "merge", "--quiet", "--ff-only", "feature");
    git(a.root, "push", "--quiet", "origin", "main");
    // b reads the landed code first, with no twin of it yet.
    git(b.root, "pull", "--quiet", "--ff-only");
    statusText(b);
    expect(on(b, () => bindingTable(b.root, true).lines.get(ID))).toBeUndefined();
    // a's twin arrives later; the next command finds the landing.
    on(a, () => follow(a.root));
    git(a.root, "switch", "--quiet", "feature");
    on(a, () => follow(a.root));
    run(a, runSendCli);
    run(b, runFetchCli);
    statusText(b);
    const lines = on(b, () => bindingTable(b.root, true).lines.get(ID) ?? []);
    expect(lines.some((line) => line.kind === "landed" && line.commit === code)).toBe(true);
  });
});

describe("J-254 S1 unshared work is said at every turn", () => {
  it("says unshared in the opening the mirror and the status print where the remote did not answer", () => {
    const { at, b } = twoAttached();
    rmSync(at.artifacts, { recursive: true, force: true });
    expect(run(b, runFetchCli).code).toBe(1);
    const opening = on(b, () => openingText(b.root, undefined));
    expect(opening).toContain(
      `unshared: the artifacts remote ${at.artifacts} did not answer the last transport; this session works whole, and its records stay on this machine until a send reaches the remote; 'greenline export' carries the twin as a file.`,
    );
    expect(branchesOf(at.artifacts).size).toBe(0);
  });
});
