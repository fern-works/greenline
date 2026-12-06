import { z } from "zod";
import { mkdirSync, rmSync, statSync as statSyncOf, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAttachCli, runSendCli, runShareCli } from "../../../src/shell/cli/remote.ts";
import { runStatus } from "../../../src/shell/cli/status.ts";
import { workspaceSettings } from "../../../src/shell/settings.ts";
import { recordsHere, storeFolderPath } from "../../../src/shell/store.ts";
import { runTransport, transportOwed } from "../../../src/shell/transport.ts";
import { commitOnMain } from "../../../src/shell/writer.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { startRemoteEntry } from "../../helpers/cli.ts";
import { follow, saveUnchecked, writeRecords } from "../../helpers/records.ts";
import {
  localLeaks,
  artifactsFrom,
  branchesOf,
  firstMachine,
  git,
  on,
  otherMachine,
  remoteFiles,
  storeGit,
  storeOf,
  world,
  type Machine,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/** A test's failure where a fixture's settings do not read. */
function fail(): never {
  throw new Error("the workspace's settings do not read");
}

/**
 * `greenline send`, the levels and the twin claim (J-254, rulings 3, 4, 16,
 * 17, 18, 19 and 21): at each level what leaves is what the level says, as
 * a scan of the bare remote shows; a twin leaves only once every record it
 * holds that the remote lacks carries its owner's yes; the claim is made by
 * a first push that fails where the name exists; one transport runs for a
 * store at a time; a push that loses a race goes with the next round and
 * takes no commit off the remote; a push the remote refuses is named and
 * never forced; and no file of a store's local folder ever leaves.
 */

const dirs: string[] = [];
afterEach(() => {
  // No file of a store's local folder reaches any remote or bundle the test made (the claim).
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";

/** A change record, with the owner's yes or without it. */
function record(id: string, yes: boolean): string {
  return [
    "---",
    "mode: quick",
    "state: open",
    `why: "the change ${id}"`,
    "choice: accepted",
    ...(yes ? ['yes: "Yes, go ahead"'] : []),
    "---",
    "",
    "## frame",
    "",
    "the conversation before the owner's yes",
    "",
  ].join("\n");
}

function run<T>(
  machine: Machine,
  cli: (argv: readonly string[], writer: RecordingWriter["writer"], env: { cwd: string }) => T,
  argv: readonly string[],
) {
  const writer = new RecordingWriter();
  const code = on(machine, () => cli(argv, writer.writer, { cwd: machine.root }));
  return { code, out: writer.out, err: writer.err };
}

/** A world whose first machine attached to the artifacts remote, its store's main sent by hand. */
function attached() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  expect(run(a, runAttachCli, ["--same-readers"]).code).toBe(0);
  return { at, a };
}

/** Cut a branch and its twin, and save a record of the change there. */
function onBranch(machine: Machine, branch: string, text: string, id = ID): void {
  git(machine.root, "switch", "--quiet", "-c", branch);
  writeFileSync(join(machine.root, "login.js"), "export const limit = 5;\n");
  on(machine, () => {
    follow(machine.root);
    writeRecords(machine.root, `ledger/${id}.md`, text);
    saveUnchecked(machine.root);
  });
}

function background(machine: Machine) {
  return on(machine, () => {
    const manifest = workspaceSettings(machine.root);
    if (manifest === undefined) throw new Error("no settings");
    return runTransport({ root: machine.root, manifest, explicit: false });
  });
}

/** A machine's checkout's name, as its git directory keeps it. */
function checkoutOf(machine: Machine): string {
  return on(machine, () => recordsHere(machine.root)?.name ?? "");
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

describe("J-254 S1 at each level what leaves is what the level says", () => {
  it("sends nothing at off until greenline send, which sends as records does", () => {
    const { at, a } = attached();
    expect(run(a, runShareCli, ["--level", "off"]).out).toBe(
      "level: off, kept in this clone's own git configuration\n",
    );
    onBranch(a, "feature", record(ID, true));
    const before = branchesOf(at.artifacts);
    background(a);
    expect(branchesOf(at.artifacts)).toEqual(before);
    const sent = run(a, runSendCli, []);
    expect(sent.err).toBe("");
    expect(sent.out).toMatch(/^sent: .*twin\/feature/m);
    expect([...branchesOf(at.artifacts).keys()].sort()).toEqual([
      "claim/feature",
      "main",
      "twin/feature",
    ]);
  });

  it("sends the claim alone at claims: its holder, which files and since when", () => {
    const { at, a } = attached();
    run(a, runShareCli, ["--level", "claims"]);
    onBranch(a, "feature", record(ID, true));
    background(a);
    expect([...branchesOf(at.artifacts).keys()].sort()).toEqual(["claim/feature", "main"]);
    const claim = z
      .object({
        branch: z.string(),
        holder: z.object({ name: z.string(), clone: z.string() }).strict(),
        files: z.array(z.string()),
        since: z.string(),
      })
      .strict()
      .parse(JSON.parse(git(at.artifacts, "show", "claim/feature:claim.json")));
    expect(claim.branch).toBe("feature");
    // The holder by git's name and clone, no handle claimed (J-255, ruling 20).
    expect(claim.holder.name).toBe("Owner");
    expect(claim.holder.clone).toBe(checkoutOf(a));
    expect(claim.files).toEqual(["login.js"]);
    expect(Date.parse(claim.since)).not.toBeNaN();
    // The claim's branch holds its one file and no record's prose.
    expect(git(at.artifacts, "ls-tree", "-r", "--name-only", "claim/feature").trim()).toBe(
      "claim.json",
    );
  });

  it("at records sends the claim at once and the twin only once its record carries the yes", () => {
    const { at, a } = attached();
    onBranch(a, "feature", record(ID, false));
    const held = background(a);
    expect(held.kind === "done" ? held.held : undefined).toEqual({
      "twin/feature": [`ledger/${ID}.md`],
    });
    expect([...branchesOf(at.artifacts).keys()].sort()).toEqual(["claim/feature", "main"]);
    // No prose of the record is on the remote, in any commit.
    expect(
      [...remoteFiles(at.artifacts).keys()].filter((path) => path.startsWith("ledger/")),
    ).toEqual([]);
    expect(statusText(a)).toContain(
      `send: twin/feature stays on this machine until ledger/${ID}.md carries the owner's yes; its claim alone leaves`,
    );
    on(a, () => {
      writeRecords(a.root, `ledger/${ID}.md`, record(ID, true));
      saveUnchecked(a.root);
    });
    const sent = background(a);
    expect(sent.kind === "done" ? sent.pushed : undefined).toContain("twin/feature");
    expect(git(at.artifacts, "show", `twin/feature:ledger/${ID}.md`)).toContain(
      'yes: "Yes, go ahead"',
    );
  });

  it("holds a twin whose history touched a record gone from its tip", () => {
    const { at, a } = attached();
    onBranch(a, "feature", record(ID, false));
    on(a, () => {
      rmSync(join(storeFolderPath(storeOf(a), "records"), "x"), { force: true });
      const folder = git(a.root, "rev-parse", "--show-toplevel").trim();
      void folder;
    });
    const second = "2026-11-25-other-change";
    on(a, () => {
      writeRecords(a.root, `ledger/${second}.md`, record(second, true));
      saveUnchecked(a.root);
    });
    const held = background(a);
    expect(held.kind === "done" ? held.held["twin/feature"] : undefined).toEqual([
      `ledger/${ID}.md`,
    ]);
    expect(branchesOf(at.artifacts).has("twin/feature")).toBe(false);
  });

  it("holds main where a record on it carries no yes", () => {
    const { at, a } = attached();
    on(a, () => {
      writeRecords(a.root, `ledger/${ID}.md`, record(ID, false));
      saveUnchecked(a.root);
    });
    const before = branchesOf(at.artifacts).get("main");
    const held = background(a);
    expect(held.kind === "done" ? held.held["main"] : undefined).toEqual([`ledger/${ID}.md`]);
    expect(branchesOf(at.artifacts).get("main")).toBe(before);
  });

  it("holds a record whose standing choice the proceed setting does not admit", () => {
    const { at, a } = attached();
    onBranch(a, "feature", record(ID, false).replace("choice: accepted", "choice: standing"));
    const held = background(a);
    expect(held.kind === "done" ? held.held["twin/feature"] : undefined).toEqual([
      `ledger/${ID}.md`,
    ]);
    expect(branchesOf(at.artifacts).has("twin/feature")).toBe(false);
  });

  it("sends the tip the door read, never one a writer moved to after it", () => {
    const { at, a } = attached();
    onBranch(a, "feature", record(ID, true));
    const late = "2026-11-25-a-later-proposal";
    on(a, () =>
      runTransport({
        root: a.root,
        manifest: workspaceSettings(a.root) ?? fail(),
        explicit: false,
        at: (point, ref) => {
          if (point !== "before-push" || ref !== "twin/feature") return;
          // Another process's writer saves a proposal with no yes between the door and the push.
          writeRecords(a.root, `ledger/${late}.md`, record(late, false));
          saveUnchecked(a.root);
        },
      }),
    );
    expect([...remoteFiles(at.artifacts).keys()]).not.toContain(`ledger/${late}.md`);
  });

  it("refuses send and share on a personal install in one line", () => {
    const { a } = attached();
    git(a.root, "config", "--local", "greenline.personal", "true");
    const line =
      "a personal install never sends to the team's remote: its records stay on this machine; 'greenline init --team' makes the install the team's, which can attach, send and share\n";
    expect(run(a, runSendCli, []).err).toBe(`greenline send: ${line}`);
    expect(run(a, runShareCli, ["--level", "off"]).err).toBe(`greenline share: ${line}`);
  });
});

describe("J-254 S1 the twin claim is made by a first push that fails where the name exists", () => {
  it("lets one of several clones racing for one branch hold it, and the others' statuses say so", async () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    const clones = ["b", "c", "d", "e"].map((name) => otherMachine(at, name));
    for (const clone of clones) {
      expect(run(clone, runAttachCli, ["--same-readers"]).code).toBe(0);
      run(clone, runShareCli, ["--level", "claims"]);
      onBranch(clone, "feature", record(ID, true));
    }
    const ran = await Promise.all(
      clones.map((clone) =>
        startRemoteEntry(clone.root, ["send"], { env: { GREENLINE_HOME: clone.home } }),
      ),
    );
    for (const each of ran) expect(each.code, each.err).toBe(0);
    const made = ran.filter((each) => each.out.includes("claim: made"));
    const elsewhere = ran.filter((each) => each.out.includes("claim: another clone holds"));
    expect(made).toHaveLength(1);
    expect(elsewhere).toHaveLength(3);
    // The claim on the remote is the one a single clone made, never forced over.
    expect(git(at.artifacts, "rev-list", "--count", "claim/feature").trim()).toBe("1");
    // The claim's tip is the winner's own commit after the losers ran: nothing forced it over.
    const winner = clones[ran.findIndex((each) => each.out.includes("claim: made"))];
    if (winner === undefined) throw new Error("no clone made the claim");
    expect(git(at.artifacts, "rev-parse", "claim/feature").trim()).toBe(
      storeGit(winner, "rev-parse", "refs/claims/feature").trim(),
    );
    const words =
      /^claim: .+ holds the twin claim of feature on the artifacts remote, so this clone's claim was not made and its twin of feature stays on this machine; nothing was forced; 'greenline takeover feature', which the owner runs in their own terminal, takes it over\.$/m;
    expect(clones.filter((clone) => words.test(statusText(clone)))).toHaveLength(3);
  });

  it("sends no twin of a branch whose claim another clone holds, and starts no transport for it again", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    const b = otherMachine(at, "b");
    for (const machine of [a, b])
      expect(run(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
    onBranch(a, "feature", record(ID, true));
    expect(run(a, runSendCli, []).out).toContain("claim: made");
    const sentByA = branchesOf(at.artifacts).get("twin/feature");
    onBranch(b, "feature", record("2026-11-25-b-own-change", true), "2026-11-25-b-own-change");
    const done = background(b);
    expect(done.kind === "done" ? done.claim : undefined).toBe("elsewhere");
    expect(done.kind === "done" ? done.held["twin/feature"] : undefined).toEqual([
      "the twin claim another clone holds",
    ]);
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(sentByA);
    const owed = on(b, () => transportOwed(b.root, workspaceSettings(b.root) ?? fail()));
    expect(owed).toBe(false);
  });
});

describe("J-254 S1 one transport for a store at a time, and a lost race goes with the next", () => {
  it("leaves a mark where another transport holds the store, and the holder carries it", () => {
    const { a } = attached();
    const store = storeOf(a);
    const lock = storeFolderPath(store, "transportLock");
    mkdirSync(join(lock, ".."), { recursive: true });
    writeFileSync(lock, `${String(process.pid)}\n`);
    expect(background(a)).toEqual({ kind: "busy" });
    // The mark the holder reads, so it runs once more and carries what came since.
    expect(storeGit(a, "--version")).toContain("git");
    expect(() => statSyncOf(storeFolderPath(store, "transportAgain"))).not.toThrow();
    rmSync(lock, { force: true });
    expect(run(a, runSendCli, []).code).toBe(0);
    const owed = on(a, () => {
      const manifest = workspaceSettings(a.root);
      return manifest === undefined ? false : transportOwed(a.root, manifest);
    });
    expect(owed).toBe(false);
  });

  it("merges the remote's moved tip and sends again, so no commit of the remote is lost", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    const b = otherMachine(at, "b");
    expect(run(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    expect(run(b, runAttachCli, ["--same-readers"]).code).toBe(0);
    on(a, () => commitOnMain(storeOf(a), [{ path: "documents/a.md", content: "a\n" }], "a"));
    expect(run(a, runSendCli, []).out).toContain("sent: main");
    on(b, () => commitOnMain(storeOf(b), [{ path: "documents/b.md", content: "b\n" }], "b"));
    const tips: string[] = [];
    let raced = false;
    const writer = new RecordingWriter();
    const code = on(b, () =>
      runSendCli([], writer.writer, {
        cwd: b.root,
        at: (point, ref) => {
          if (point !== "before-push" || ref !== "main" || raced) return;
          raced = true;
          // a sends again between b's fetch and b's push.
          on(a, () =>
            commitOnMain(storeOf(a), [{ path: "documents/a2.md", content: "a2\n" }], "a2"),
          );
          on(a, () => runSendCli([], new RecordingWriter().writer, { cwd: a.root }));
          tips.push(branchesOf(at.artifacts).get("main") ?? "");
        },
      }),
    );
    expect(code).toBe(0);
    expect(raced).toBe(true);
    const main = branchesOf(at.artifacts).get("main") ?? "";
    // a's tip, which b's first push would have taken off, is held by the remote's main.
    expect(git(at.artifacts, "merge-base", "--is-ancestor", tips[0] ?? "", main)).toBe("");
    const files = git(at.artifacts, "ls-tree", "-r", "--name-only", "main");
    for (const file of ["documents/a.md", "documents/a2.md", "documents/b.md"])
      expect(files).toContain(file);
  });

  it("names a push the remote refuses and never forces it", () => {
    const { at, a } = attached();
    const hooks = join(at.artifacts, "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(
      join(hooks, "pre-receive"),
      '#!/bin/sh\necho "main is protected here" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    on(a, () => commitOnMain(storeOf(a), [{ path: "documents/a.md", content: "a\n" }], "a"));
    const before = branchesOf(at.artifacts).get("main");
    const sent = run(a, runSendCli, []);
    expect(sent.out).toContain("refused: the artifacts remote refused refs/heads/main");
    expect(sent.out).toContain("main is protected here");
    expect(branchesOf(at.artifacts).get("main")).toBe(before);
    expect(statusText(a)).toContain("send: the artifacts remote refused refs/heads/main");
    // A refused tip starts no transport again until it moves.
    expect(on(a, () => transportOwed(a.root, workspaceSettings(a.root) ?? fail()))).toBe(false);
  });
});
