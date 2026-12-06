import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GIT_HOOK_NAMES } from "../../../src/core/git-hooks.ts";
import { runHookCli } from "../../../src/shell/cli/hook.ts";
import {
  runAttachCli,
  runFetchCli,
  runRedactCli,
  runSendCli,
  runShareCli,
} from "../../../src/shell/cli/remote.ts";
import { journalOwner } from "../../../src/shell/owner-words.ts";
import { workspaceSettings } from "../../../src/shell/settings.ts";
import { runTransport, transportOwed } from "../../../src/shell/transport.ts";
import { commitOnMain } from "../../../src/shell/writer.ts";
import { follow, save, saveUnchecked, writeRecords } from "../../helpers/records.ts";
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
  remoteFiles,
  remoteRefs,
  scanned,
  storeGit,
  storeOf,
  world,
  type Machine,
  type World,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * The overseer's correction round of J-254 S1 (rulings 24 and 28 to 36): a
 * discussion's words held at the writer; a twin from a typed address or a
 * bundle never taken into main; the level failing closed; a redaction on
 * more than one machine; a claim known by what it names; a twin left
 * unmerged named as such; an https address through git's own rewrite; no
 * git hook starting a transport; and a transport started while another
 * runs carried by the running one.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";
const SECRET = `ledger/${ID}/token.txt`;

function settingsOf(machine: Machine) {
  const manifest = on(machine, () => workspaceSettings(machine.root));
  if (manifest === undefined) throw new Error("the settings do not read");
  return manifest;
}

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

const DISCUSSION = (state: string, words?: string): string =>
  [
    "---",
    'idea: "Let the app work on a train"',
    `state: ${state}`,
    ...(state === "parked" ? ['revisit: "in the spring"'] : []),
    ...(words === undefined ? [] : [`words: "${words}"`]),
    "---",
    "",
    "## frame",
    "",
    "- Q1 [purpose] Is it for commuters?",
    "",
  ].join("\n");

describe("J-254 S1 ruling 30: a discussion's words are the owner's at the writer", () => {
  it("refuses a discussion's move whose words no message of the owner's holds, and saves one whose words one does", () => {
    const machine = firstMachine(world(dirs));
    const path = `ledger/discussions/${ID}.md`;
    on(machine, () => {
      writeRecords(machine.root, path, DISCUSSION("open"));
      expect(save(machine.root).code).toBe(0);
      journalOwner(machine.root, "s1", ["Park it until the spring."], new Date().toISOString());
      writeRecords(machine.root, path, DISCUSSION("parked", "Let us drop it"));
      const refused = save(machine.root);
      expect(refused.code).toBe(2);
      expect(refused.err).toContain("discussion-words, greenline's writer");
      writeRecords(machine.root, path, DISCUSSION("parked", "Park it until the spring."));
      expect(save(machine.root).code).toBe(0);
    });
  });
});

describe("J-254 S1 ruling 33: a twin from a typed address or a bundle reaches main only by its landing", () => {
  it("reads a fetched sibling's main and never merges it into this store's", () => {
    const { at, a, b } = twoAttached();
    const sibling = join(at.dir, "sibling.git");
    git(at.dir, "clone", "--quiet", "--bare", at.artifacts, sibling);
    scanned(sibling);
    // The sibling's main gains a commit of its own.
    const work = join(at.dir, "sibling-work");
    git(at.dir, "clone", "--quiet", sibling, work);
    writeFileSync(join(work, "foreign.md"), "foreign\n");
    git(work, "add", "foreign.md");
    git(work, "commit", "--quiet", "-m", "the sibling's own");
    git(work, "push", "--quiet", "origin", "main");
    expect(runOn(b, runFetchCli, [sibling]).code).toBe(0);
    on(b, () => follow(b.root));
    expect(storeGit(b, "ls-tree", "-r", "--name-only", "refs/heads/main")).not.toContain(
      "foreign.md",
    );
    expect(runOn(b, runSendCli).code).toBe(0);
    expect(remoteFiles(at.artifacts).has("foreign.md")).toBe(false);
    void a;
  });
});

describe("J-254 S1 ruling 34: the level fails closed", () => {
  it("sends nothing at a word that is no level, and the status names it", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    git(a.root, "config", "--local", "greenline.share", "everything");
    onBranch(a, "feature", ID, changeRecord(ID, true));
    background(a);
    expect(remoteRefs(at.artifacts)).toEqual(["refs/heads/main"]);
    expect(statusOf(a)).toContain(
      "level: 'everything' is no sharing level, so nothing is sent; 'greenline share --level' sets off, claims or records",
    );
    expect(on(a, () => transportOwed(a.root, settingsOf(a)))).toBe(false);
  });

  it("reads the level through git, an included file's among them", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    const included = join(at.dir, "level.gitconfig");
    writeFileSync(included, "[greenline]\n\tshare = claims\n");
    git(a.root, "config", "--local", "include.path", included);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    background(a);
    expect(remoteRefs(at.artifacts)).toEqual(["refs/heads/claim/feature", "refs/heads/main"]);
  });
});

/** A machine attached and sending, its twin holding a secret written by mistake and sent. */
function leaked(at: World, machine: Machine): void {
  onBranch(machine, "feature", ID, changeRecord(ID, true));
  saveOn(machine, SECRET, "sk-live-not-for-sharing\n");
  expect(runOn(machine, runSendCli).out).toMatch(/^sent: .*twin\/feature/m);
  expect(remoteFiles(at.artifacts).has(SECRET)).toBe(true);
}

describe("J-254 S1 ruling 35: a redaction on more than one machine", () => {
  it("refuses a path the remote's main holds, read after a fetch", () => {
    const { at, a, b } = twoAttached();
    leaked(at, a);
    on(b, () =>
      commitOnMain(
        storeOf(b),
        [
          { path: `ledger/${ID}.md`, content: changeRecord(ID, true) },
          { path: SECRET, content: "landed\n" },
        ],
        "landed elsewhere",
      ),
    );
    expect(runOn(b, runSendCli).out).toMatch(/^sent: .*main/m);
    const refused = runOn(a, runRedactCli, [SECRET]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`the artifacts remote's main already holds ${SECRET}`);
  });

  it("sends a rewrite only over a twin the remote holds, at a level that sends twins", () => {
    const { at, a } = twoAttached();
    leaked(at, a);
    expect(runOn(a, runShareCli, ["--level", "claims"]).code).toBe(0);
    const before = branchesOf(at.artifacts).get("twin/feature");
    const held = runOn(a, runRedactCli, [SECRET, "--send"]);
    expect(held.out).toContain("the rewrite is refused");
    expect(held.out).toContain("the level claims sends no twin");
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(before);
  });

  it("refuses to send a rewrite where the remote holds no such twin", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    saveOn(a, SECRET, "secret\n");
    const ran = runOn(a, runRedactCli, [SECRET, "--send"]);
    expect(ran.out).toContain("the artifacts remote holds no twin/feature");
    expect(branchesOf(at.artifacts).has("twin/feature")).toBe(false);
  });

  it("has another machine that holds the old history send none of it, naming the step, and the note reach the remote's main", () => {
    const { at, a, b } = twoAttached();
    leaked(at, a);
    // b takes the old history: the branch, a fetch and its follow.
    git(a.root, "push", "--quiet", "origin", "feature");
    git(b.root, "fetch", "--quiet", "origin");
    git(b.root, "switch", "--quiet", "feature");
    expect(runOn(b, runFetchCli).code).toBe(0);
    on(b, () => follow(b.root));
    expect(
      storeGit(b, "log", "--format=%H", "refs/heads/twin/feature", "--", SECRET).trim(),
    ).not.toBe("");
    const old = branchesOf(at.artifacts).get("twin/feature") ?? "";
    expect(runOn(a, runRedactCli, [SECRET, "--send"]).out).toContain("the rewrite is sent");
    const sentNote = runOn(a, runSendCli);
    expect(sentNote.code).toBe(0);
    expect(remoteFiles(at.artifacts).has(`redactions/${old}.json`), sentNote.out).toBe(true);
    const rewritten = branchesOf(at.artifacts).get("twin/feature");
    saveOn(b, `ledger/${ID}/notes.md`, "b's own notes\n");
    const done = background(b);
    expect(done.kind === "done" ? done.held["twin/feature"] : undefined).toEqual([
      `history a redaction rewrote: run 'greenline redact ${SECRET} --twin twin/feature' here`,
    ]);
    expect(branchesOf(at.artifacts).get("twin/feature")).toBe(rewritten);
    expect(git(at.artifacts, "log", "--format=%H", "twin/feature", "--", SECRET).trim()).toBe("");
    expect(statusOf(b)).toContain(`run 'greenline redact ${SECRET} --twin twin/feature' here`);
  });
});

describe("J-254 S1 ruling 36: a claim known by what it names, and a twin left unmerged named", () => {
  it("knows a claim whose note this clone lost as its own by what the claim's commit names", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    expect(runOn(a, runSendCli).out).toContain("claim: made");
    storeGit(a, "update-ref", "-d", "refs/claims/feature");
    saveOn(a, `ledger/${ID}/notes.md`, "more\n");
    const sent = runOn(a, runSendCli);
    expect(sent.out).not.toContain("another clone holds");
    expect(statusOf(a)).not.toContain("claim: another clone holds");
  });

  it("names a main left unmerged with the remote's, never a lost race, and starts no transport again", () => {
    const { a, b } = twoAttached();
    on(a, () => commitOnMain(storeOf(a), [{ path: "DECISIONS.md", content: "# a's\n" }], "a"));
    expect(runOn(a, runSendCli).code).toBe(0);
    on(b, () => commitOnMain(storeOf(b), [{ path: "DECISIONS.md", content: "# b's\n" }], "b"));
    const done = background(b);
    expect(done.kind === "done" ? done.lost : undefined).toEqual([]);
    expect(done.kind === "done" ? done.held["main"] : undefined).toEqual([
      `left unmerged with origin/main: DECISIONS.md changed on both; git --git-dir "${join(storeOf(b), "repo.git")}" show origin/main:DECISIONS.md prints origin/main's text; greenline settle DECISIONS.md, run from a checkout of the default branch once each is saved as it should stand, merges them keeping that checkout's text`,
    ]);
    expect(on(b, () => transportOwed(b.root, settingsOf(b)))).toBe(false);
  });
});

describe("J-254 S1 an https address, through git's own rewrite to disk", () => {
  it("attaches by the address derived from an https origin", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    const forge = join(at.dir, "forge");
    mkdirSync(join(forge, "acme"), { recursive: true });
    const config = join(at.dir, "gitconfig");
    writeFileSync(config, `[url "${forge}/"]\n\tinsteadOf = https://github.com/\n`);
    const saved = process.env["GIT_CONFIG_GLOBAL"];
    process.env["GIT_CONFIG_GLOBAL"] = config;
    try {
      git(at.dir, "clone", "--quiet", "--bare", at.code, join(forge, "acme", "shelf.git"));
      git(a.root, "remote", "set-url", "origin", "https://github.com/acme/shelf.git");
      const artifacts = join(forge, "acme", "shelf-greenline.git");
      git(at.dir, "init", "--quiet", "--bare", "-b", "main", artifacts);
      scanned(artifacts);
      storeGit(a, "push", "--quiet", artifacts, "main");
      const ran = runOn(a, runAttachCli, ["--same-readers"]);
      expect(ran.err).toBe("");
      expect(ran.out).toContain(
        "attached: the artifacts remote https://github.com/acme/shelf-greenline.git, derived from the code's origin",
      );
    } finally {
      if (saved === undefined) delete process.env["GIT_CONFIG_GLOBAL"];
      else process.env["GIT_CONFIG_GLOBAL"] = saved;
    }
  });
});

describe("J-254 S1 no git hook starts a transport", () => {
  it("starts none, and reaches no remote, at any hook the install registers", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    const settings = join(a.root, ".greenline.json");
    writeFileSync(
      settings,
      git(a.root, "show", "HEAD:.greenline.json").replace('"git": false', '"git": true'),
    );
    onBranch(a, "feature", ID, changeRecord(ID, true));
    const message = join(at.dir, "message.txt");
    writeFileSync(message, "a commit\n");
    const head = git(a.root, "rev-parse", "HEAD").trim();
    const args = {
      "pre-commit": [],
      "prepare-commit-msg": [message, "message"],
      "commit-msg": [message],
      "reference-transaction": ["committed"],
      "pre-rebase": ["main"],
      "post-rewrite": ["amend"],
      "pre-push": ["origin", at.code],
      "post-checkout": [head, head, "1"],
    };
    const before = remoteRefs(at.artifacts).map(
      (ref) => `${ref} ${git(at.artifacts, "rev-parse", ref).trim()}`,
    );
    for (const name of GIT_HOOK_NAMES) {
      const starts: (readonly string[])[] = [];
      on(a, () =>
        runHookCli([name, ...args[name]], new RecordingWriter().writer, {
          cwd: a.root,
          stdin: () => "",
          start: (started) => starts.push(started),
        }),
      );
      for (const started of starts) expect(started, name).toEqual(["follow"]);
      if (name === "post-checkout") expect(starts).toEqual([["follow"]]);
      expect(
        remoteRefs(at.artifacts).map(
          (ref) => `${ref} ${git(at.artifacts, "rev-parse", ref).trim()}`,
        ),
        name,
      ).toEqual(before);
    }
  });
});

describe("J-254 S1 one transport for a store at a time, and the next carried by the running one", () => {
  it("leaves a transport started while another runs to the running one, which sends what came since", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
    let nested: string | undefined;
    on(a, () =>
      runTransport({
        root: a.root,
        manifest: settingsOf(a),
        explicit: false,
        at: (point, ref) => {
          if (point !== "before-push" || ref !== "main" || nested !== undefined) return;
          // A command's save lands while this transport runs, and its own transport finds the store's held.
          commitOnMain(
            storeOf(a),
            [{ path: "visuals/documents/later.md", content: "later\n" }],
            "later",
          );
          nested = background(a).kind;
        },
      }),
    );
    expect(nested).toBe("busy");
    expect(git(at.artifacts, "ls-tree", "-r", "--name-only", "main")).toContain(
      "visuals/documents/later.md",
    );
  });
});

void saveUnchecked;
