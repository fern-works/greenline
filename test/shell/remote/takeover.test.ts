import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import {
  runHandleCli,
  runTakeoverCli,
  type PeopleEnvironment,
} from "../../../src/shell/cli/people.ts";
import {
  runAttachCli,
  runFetchCli,
  runSendCli,
  runShareCli,
} from "../../../src/shell/cli/remote.ts";
import { recordsHere } from "../../../src/shell/store.ts";
import { runStatus } from "../../../src/shell/cli/status.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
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
  branchesOf,
  firstMachine,
  git,
  localLeaks,
  on,
  otherMachine,
  storeGit,
  world,
  type Machine,
  type World,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import { follow } from "../../helpers/records.ts";

/**
 * The takeover and the saves set aside (J-255, rulings 9, 18, 19 and 25):
 * the person's own act, refused under each harness's marks with the command
 * for the person and held by the guard in an agent's shell call; one
 * atomic push the remote takes only where neither its claim nor its twin
 * moved after the fetch, which then moves the claim; and the old holder's
 * machine at its next fetch, which names who took the twin over and sets
 * its saves the remote's twin lacks aside under their own name at
 * `records`, or keeps them on the machine with a line at `claims`.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";

/** Each harness's marks, as its shell tool sets them. */
const MARKS: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ["Claude Code", { CLAUDECODE: "1" }],
  ["an agent named by AI_AGENT", { AI_AGENT: "goose/1.0" }],
  ["Codex", { CODEX_THREAD_ID: "t-1" }],
];

/** A command of the person's own on a machine. */
function person(
  machine: Machine,
  cli: typeof runTakeoverCli,
  argv: readonly string[],
  extra: Partial<PeopleEnvironment> = {},
) {
  const writer = new RecordingWriter();
  const code = on(machine, () =>
    cli(argv, writer.writer, { cwd: machine.root, environment: {}, ...extra }),
  );
  return { code, out: writer.out, err: writer.err };
}

/** Ann holds feature's claim and twin on the remote; Bea's clone is on feature too, her claim not made. */
function annHoldsFeature() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  git(a.root, "config", "user.name", "Ann");
  git(b.root, "config", "user.name", "Bea");
  for (const machine of [a, b])
    expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
  onBranch(a, "feature", ID, changeRecord(ID, true));
  expect(runOn(a, runSendCli).out).toContain("claim: made");
  const own = "2026-11-25-bea-own";
  onBranch(b, "feature", own, changeRecord(own, true));
  expect(background(b)).toMatchObject({ kind: "done", claim: "elsewhere" });
  return { at, a, b };
}

/** The remote's claim and twin of feature, by their commits. */
function remoteState(at: World): string {
  const branches = branchesOf(at.artifacts);
  return `${branches.get("claim/feature") ?? ""} ${branches.get("twin/feature") ?? ""}`;
}

/** The holder the remote's claim of feature names. */
function remoteHolder(at: World): { name: string; clone: string } {
  return JSON.parse(git(at.artifacts, "show", "claim/feature:claim.json")).holder;
}

describe("J-255 S1 the takeover is the person's own act (ruling 9)", () => {
  it.each(MARKS)(
    "is refused under %s's marks with the command for the person, and changes nothing",
    (_, marks) => {
      const { at, b } = annHoldsFeature();
      const before = remoteState(at);
      for (const [cli, argv, verb] of [
        [runTakeoverCli, ["feature"], "takeover"],
        [runHandleCli, ["bea"], "handle"],
      ] as const) {
        const ran = person(b, cli, argv, { environment: marks });
        expect(ran.code).toBe(1);
        expect(ran.err).toBe(
          `greenline ${verb}: greenline ${verb} ${argv.join(" ")} is the owner's act, ${verb === "takeover" ? "the takeover of another person's twin claim" : "the claim of the name this person writes under"}, and an agent never runs it: tell the owner what it does, and they run it in a terminal of their own: greenline ${verb} ${argv.join(" ")}\n`,
        );
      }
      expect(remoteState(at)).toBe(before);
    },
  );

  it.each(["claude-code", "codex"])(
    "is held by the guard in an agent's shell call on %s",
    (harness) => {
      const { b } = annHoldsFeature();
      const settings = join(b.root, ".greenline.json");
      writeFileSync(
        settings,
        readFileSync(settings, "utf8").replace('"adapters": false', '"adapters": true'),
      );
      for (const command of [
        "greenline takeover feature",
        "env -u CLAUDECODE greenline takeover feature",
        "greenline handle",
        "npx greenline handle bea",
      ]) {
        const writer = new RecordingWriter();
        const code = on(b, () =>
          runEventCli(["--harness", harness], writer.writer, {
            cwd: b.root,
            stdin: () =>
              JSON.stringify({
                hook_event_name: "PreToolUse",
                session_id: "s-takeover",
                tool_name: "Bash",
                tool_input: { command },
              }),
            modes: () => ["quick", "regular", "careful"],
          }),
        );
        expect(code, command).toBe(2);
        expect(writer.err, command).toContain("owners-act, greenline's harness hook");
      }
    },
  );
});

describe("J-255 S1 the takeover's one guarded push (ruling 18)", () => {
  it("moves the claim to the new holder on top of the fetched tip, the twin as it stood", () => {
    const { at, a, b } = annHoldsFeature();
    const [claimBefore, twinBefore] = remoteState(at).split(" ");
    const taken = person(b, runTakeoverCli, ["feature"]);
    expect(taken.err).toBe("");
    expect(taken.code).toBe(0);
    expect(taken.out).toContain(
      "taken over: the twin claim of feature, from Ann (no handle claimed), now held by Bea (no handle claimed)",
    );
    const [claimAfter, twinAfter] = remoteState(at).split(" ");
    expect(twinAfter).toBe(twinBefore);
    expect(git(at.artifacts, "rev-parse", "claim/feature^").trim()).toBe(claimBefore);
    expect(claimAfter).not.toBe(claimBefore);
    expect(remoteHolder(at)).toEqual({
      name: "Bea",
      clone: on(b, () => recordsHere(b.root)?.name),
    });
    // The commit names who took it over and when, and quotes no words.
    expect(git(at.artifacts, "log", "-1", "--format=%s", "claim/feature").trim()).toMatch(
      /^greenline: the twin claim of feature taken over at \S+ by b-\w{4}$/,
    );
    // Bea's twin then takes the remote's, and her claim holds: no line says another holds it.
    expect(background(b)).toMatchObject({ kind: "done", claim: "held" });
    expect(storeGit(b, "show", `twin/feature:ledger/${ID}.md`)).toContain(`the prose of ${ID}`);
    expect(statusOf(b)).not.toMatch(/^claim: /m);
    void a;
  });

  it.each(["twin", "claim"] as const)(
    "is refused and changes nothing where the remote's %s moved after the fetch",
    (moved) => {
      const { at, a, b } = annHoldsFeature();
      let after = "";
      const ran = person(b, runTakeoverCli, ["feature"], {
        at: () => {
          // Ann's machine sends between Bea's fetch and her push.
          if (moved === "twin")
            saveOn(a, "ledger/2026-11-25-late.md", changeRecord("2026-11-25-late", true));
          else writeFileSync(join(a.root, "more.js"), "export {};\n");
          expect(runOn(a, runSendCli).code).toBe(0);
          after = remoteState(at);
        },
      });
      expect(ran.code).toBe(1);
      expect(ran.err).toBe(
        "greenline takeover: the artifacts remote's twin claim or twin of feature moved after this fetch, so nothing was taken over and nothing changed; run 'greenline takeover feature' again, which reads them anew\n",
      );
      expect(remoteState(at)).toBe(after);
      expect(remoteHolder(at).name).toBe("Ann");
    },
  );

  it("is refused and deletes nothing where the remote's twin appeared after a fetch that found none", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    const b = otherMachine(at, "b");
    git(a.root, "config", "user.name", "Ann");
    git(b.root, "config", "user.name", "Bea");
    for (const machine of [a, b])
      expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
    // Ann sends her claim alone, at claims, so the remote holds no twin of feature yet.
    expect(runOn(a, runShareCli, ["--level", "claims"]).code).toBe(0);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    background(a);
    expect(branchesOf(at.artifacts).has("twin/feature")).toBe(false);
    onBranch(b, "feature", "2026-11-25-bea-own", changeRecord("2026-11-25-bea-own", true));
    const ran = person(b, runTakeoverCli, ["feature"], {
      at: () => {
        // Ann's twin reaches the remote between Bea's fetch and her push.
        git(a.root, "config", "--local", "greenline.share", "records");
        expect(runOn(a, runSendCli).code).toBe(0);
      },
    });
    expect(ran.code).toBe(1);
    expect(ran.err).toContain(
      "moved after this fetch, so nothing was taken over and nothing changed",
    );
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(
      storeGit(a, "rev-parse", "twin/feature").trim(),
    );
    expect(remoteHolder(at).name).toBe("Ann");
  });

  it("moves the claim alone where the fetch found no twin, the push carrying no command for the twin", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    const b = otherMachine(at, "b");
    git(a.root, "config", "user.name", "Ann");
    git(b.root, "config", "user.name", "Bea");
    for (const machine of [a, b])
      expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
    expect(runOn(a, runShareCli, ["--level", "claims"]).code).toBe(0);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    background(a);
    expect(branchesOf(at.artifacts).has("twin/feature")).toBe(false);
    onBranch(b, "feature", "2026-11-25-bea-own", changeRecord("2026-11-25-bea-own", true));
    // The remote notes every command a push sends it, its old and new ids and its ref.
    const commands = join(at.dir, "commands.txt");
    const hook = join(at.artifacts, "hooks", "pre-receive");
    writeFileSync(hook, `#!/bin/sh\ncat >> "${commands}"\nexit 0\n`);
    chmodSync(hook, 0o755);
    const ran = person(b, runTakeoverCli, ["feature"]);
    expect(ran.err).toBe("");
    expect(ran.code).toBe(0);
    expect(remoteHolder(at).name).toBe("Bea");
    const refs = readFileSync(commands, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => line.split(" ")[2]);
    expect(refs).toEqual(["refs/heads/claim/feature"]);
    expect(branchesOf(at.artifacts).has("twin/feature")).toBe(false);
  });

  it("names a takeover the remote declines with git's words, not as a moved tip, and changes nothing", () => {
    const { at, b } = annHoldsFeature();
    const hook = join(at.artifacts, "hooks", "pre-receive");
    writeFileSync(
      hook,
      '#!/bin/sh\nwhile read old new ref; do\n  case "$ref" in refs/heads/claim/*) echo "claims are protected" >&2; exit 1 ;; esac\ndone\nexit 0\n',
    );
    chmodSync(hook, 0o755);
    const before = remoteState(at);
    const ran = person(b, runTakeoverCli, ["feature"]);
    expect(ran.code).toBe(1);
    expect(ran.err).toMatch(
      /^greenline takeover: the artifacts remote refused the takeover of feature: .*claims are protected.*; nothing was forced\n$/,
    );
    expect(remoteState(at)).toBe(before);
  });

  it("is refused at the level off with the level's name, outside a checkout of the branch, and where the clone holds it", () => {
    const { a, b } = annHoldsFeature();
    git(b.root, "config", "--local", "greenline.share", "off");
    expect(person(b, runTakeoverCli, ["feature"]).err).toContain(
      "this checkout's level is off, which sends nothing, so a takeover, a push of the claim, is refused",
    );
    git(b.root, "config", "--local", "--unset", "greenline.share");
    expect(person(b, runTakeoverCli, ["other"]).err).toContain(
      "a takeover runs from a checkout of other",
    );
    expect(person(a, runTakeoverCli, ["feature"]).err).toBe(
      "greenline takeover: this clone holds the twin claim of feature already\n",
    );
  });
});

describe("J-255 S1 the old holder's saves are set aside under their own name (ruling 19)", () => {
  it("names who took the twin over at its next fetch, and sends the saves the remote's twin lacks to the set-aside name", () => {
    const { at, a, b } = annHoldsFeature();
    // A save of Ann's the remote's twin lacks, made before the takeover reaches her.
    saveOn(a, "ledger/2026-11-25-unsent.md", changeRecord("2026-11-25-unsent", true));
    const tip = storeGit(a, "rev-parse", "twin/feature").trim();
    expect(person(b, runTakeoverCli, ["feature"]).code).toBe(0);
    const twinOnRemote = branchesOf(at.artifacts).get("twin/feature");
    expect(background(a)).toMatchObject({ kind: "done", claim: "taken" });
    const clone = on(a, () => recordsHere(a.root)?.name ?? "");
    const aside = `aside/feature/ann-${clone}`;
    expect(branchesOf(at.artifacts).get(aside)).toBe(tip);
    // Nothing of Ann's twin went over the remote's twin, and her records folder stays as it is.
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(twinOnRemote);
    expect(storeGit(a, "rev-parse", "twin/feature").trim()).toBe(tip);
    expect(statusOf(a)).toMatch(
      new RegExp(
        `^taken over: Bea \\(no handle claimed\\) took over the twin claim of feature on \\S+; this clone's saves the remote's twin lacked stand on the artifacts remote as ${aside}, and its later saves go there; the records folder stays as it is; 'greenline takeover feature', which the owner runs in their own terminal, takes it back\\.$`,
        "m",
      ),
    );
    // A later save goes to the same name.
    saveOn(a, "ledger/2026-11-25-later.md", changeRecord("2026-11-25-later", true));
    background(a);
    expect(branchesOf(at.artifacts).get(aside)).toBe(
      storeGit(a, "rev-parse", "twin/feature").trim(),
    );
  });

  it("names the takeover and sets the saves aside at the next fetch while the old holder works on another branch", () => {
    const { at, a, b } = annHoldsFeature();
    saveOn(a, "ledger/2026-11-25-unsent.md", changeRecord("2026-11-25-unsent", true));
    const tip = storeGit(a, "rev-parse", "twin/feature").trim();
    git(a.root, "switch", "--quiet", "main");
    // Ann's next command follows the code's branch to main.
    on(a, () => follow(a.root));
    expect(person(b, runTakeoverCli, ["feature"]).code).toBe(0);
    expect(background(a)).toMatchObject({ kind: "done" });
    const clone = on(a, () => recordsHere(a.root)?.name ?? "");
    expect(branchesOf(at.artifacts).get(`aside/feature/ann-${clone}`)).toBe(tip);
    expect(statusOf(a)).toMatch(
      /^taken over: Bea \(no handle claimed\) took over the twin claim of feature on \S+; this clone's saves the remote's twin lacked stand on the artifacts remote as aside\/feature\/ann-\S+, and its later saves go there;/m,
    );
  });

  it("leaves another checkout's taken claim to that checkout, whose level and name its saves keep", () => {
    const { at, a, b } = annHoldsFeature();
    saveOn(a, "ledger/2026-11-25-unsent.md", changeRecord("2026-11-25-unsent", true));
    const side = join(a.root, "..", "a-side");
    git(a.root, "worktree", "add", "--quiet", "-b", "other", side);
    dirs.push(side);
    on(a, () => follow(side));
    expect(person(b, runTakeoverCli, ["feature"]).code).toBe(0);
    const sideMachine = { ...a, root: side };
    expect(background(sideMachine)).toMatchObject({ kind: "done" });
    expect(
      [...branchesOf(at.artifacts).keys()].filter((name) => name.startsWith("aside/")),
    ).toEqual([]);
    background(a);
    const clone = on(a, () => recordsHere(a.root)?.name ?? "");
    expect(
      [...branchesOf(at.artifacts).keys()].filter((name) => name.startsWith("aside/")),
    ).toEqual([`aside/feature/ann-${clone}`]);
  });

  it("keeps the saves on the machine at claims, with a line that says so", () => {
    const { at, a, b } = annHoldsFeature();
    expect(runOn(a, runShareCli, ["--level", "claims"]).code).toBe(0);
    saveOn(a, "ledger/2026-11-25-unsent.md", changeRecord("2026-11-25-unsent", true));
    expect(person(b, runTakeoverCli, ["feature"]).code).toBe(0);
    background(a);
    expect([...branchesOf(at.artifacts).keys()].some((name) => name.startsWith("aside/"))).toBe(
      false,
    );
    expect(statusOf(a)).toMatch(
      /^taken over: Bea \(no handle claimed\) took over the twin claim of feature on \S+; this clone's saves the remote's twin lacks stay on this machine, since this checkout's level sends no records; at records they leave as aside\/feature\/ann-\S+; the records folder stays as it is;/m,
    );
  });

  it("lists each record of the taken twin with the author its own commits name, not the twin's new holder", () => {
    const { a, b } = annHoldsFeature();
    expect(person(b, runTakeoverCli, ["feature"]).code).toBe(0);
    background(b);
    background(a);
    const listed = on(a, () =>
      runStatus(
        {
          cwd: a.root,
          version: "0.0.0-test",
          installation: fixtureInstallation(),
          environment: {},
        },
        { view: "list", all: false, others: true },
      ),
    );
    expect(listed.others?.changes.map((change) => [change.id, change.author.name]).sort()).toEqual([
      ["2026-11-25-bea-own", "Bea"],
      [ID, "Ann"],
    ]);
  });

  it("is taken back by a takeover like any other", () => {
    const { at, a, b } = annHoldsFeature();
    expect(person(b, runTakeoverCli, ["feature"]).code).toBe(0);
    background(a);
    expect(runOn(a, runFetchCli).code).toBe(0);
    const back = person(a, runTakeoverCli, ["feature"]);
    expect(back.err).toBe("");
    expect(remoteHolder(at).name).toBe("Ann");
    background(a);
    expect(statusOf(a)).not.toMatch(/^taken over: /m);
  });
});
