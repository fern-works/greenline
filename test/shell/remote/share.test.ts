import { z } from "zod";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  runAttachCli,
  runExportCli,
  runSendCli,
  runShareCli,
} from "../../../src/shell/cli/remote.ts";
import { shareFirst, type ShareStep } from "../../../src/shell/share.ts";
import { workspaceSettings } from "../../../src/shell/settings.ts";
import { commitOnMain, mergeTwin, withWriterLock } from "../../../src/shell/writer.ts";
import {
  follow,
  recordsFile,
  saveUnchecked,
  secondClone,
  writeRecords,
} from "../../helpers/records.ts";
import { background, runOn, statusOf } from "../../helpers/remote-acts.ts";
import {
  localLeaks,
  branchesOf,
  firstMachine,
  forgeTool,
  git,
  on,
  remoteFiles,
  storeGit,
  otherMachine,
  storeOf,
  world,
  type World,
  type Machine,
  scanned,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/** A folder for the PATH that holds git alone, so the forge's tool on this machine is never reached. */
function gitAlone(folders: string[]): string {
  const bin = mkdtempSync(join(tmpdir(), "greenline-git-alone-"));
  folders.push(bin);
  symlinkSync(realGit(), join(bin, "git"));
  return bin;
}

/** The git the tests run, by its whole path. */
function realGit(): string {
  return execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
}

/**
 * The first share (J-254, rulings 5 and 27): what would leave shown and
 * nothing sent before the owner's choice; the artifacts remote created
 * private through the forge's own tool, its visibility read back, or its
 * address printed where no forge tool is on the path; the same-readers
 * check; all of it, or from now with one commit of the knowledge on a
 * `main` that starts at the pair's first commit. The forge's tool is a
 * fixture on the path, and the forge's addresses lead to disk.
 */

const dirs: string[] = [];
const saved = { path: process.env["PATH"], config: process.env["GIT_CONFIG_GLOBAL"] };
afterEach(() => {
  // No file of a store's local folder reaches any remote or bundle the test made (the claim).
  expect(localLeaks()).toEqual([]);
  process.env["PATH"] = saved.path;
  if (saved.config === undefined) delete process.env["GIT_CONFIG_GLOBAL"];
  else process.env["GIT_CONFIG_GLOBAL"] = saved.config;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-20-limit-logins";
const OLD = "2026-10-01-first-change";
const LATE = "2026-11-24-another-machine";

/** The pair's signature a machine's settings carry. */
function signatureOf(machine: Machine): string {
  return z
    .object({ pair: z.object({ signature: z.string() }) })
    .parse(JSON.parse(readFileSync(join(machine.root, ".greenline.json"), "utf8"))).pair.signature;
}

/** The world a machine stands in, its code remote beside it. */
function worldOf(machine: Machine): World {
  const dir = join(machine.root, "..");
  return { dir, code: join(dir, "code.git"), artifacts: join(dir, "code-greenline.git") };
}

function record(id: string, yes = true): string {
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
    `the prose of ${id}`,
    "",
  ].join("\n");
}

function share(machine: Machine, argv: readonly string[]) {
  const writer = new RecordingWriter();
  const code = on(machine, () => runShareCli(argv, writer.writer, { cwd: machine.root }));
  return { code, out: writer.out, err: writer.err };
}

/**
 * A machine whose code's origin is a GitHub address that leads to disk, the
 * forge's tool on the path as a fixture, the code's visibility given.
 */
function onTheForge(codeVisibility = "PRIVATE") {
  const at = world(dirs);
  const machine = firstMachine(at);
  const forge = join(at.dir, "forge");
  mkdirSync(join(forge, "acme"), { recursive: true });
  const config = join(at.dir, "gitconfig");
  writeFileSync(config, `[url "${forge}/"]\n\tinsteadOf = https://github.com/\n`);
  process.env["GIT_CONFIG_GLOBAL"] = config;
  git(machine.root, "remote", "set-url", "origin", "https://github.com/acme/shelf.git");
  writeFileSync(join(forge, "acme", "shelf.git.visibility"), `${codeVisibility}\n`);
  const tool = forgeTool(at.dir, forge);
  process.env["PATH"] = `${tool.bin}:${saved.path ?? ""}`;
  const artifacts = join(forge, "acme", "shelf-greenline.git");
  scanned(artifacts);
  return { machine, artifacts, calls: tool.calls };
}

/** A machine's records: an old change landed on main with its yes, a document, and a twin of a change since. */
function withHistory(machine: Machine): void {
  on(machine, () => {
    writeRecords(machine.root, `ledger/${OLD}.md`, record(OLD));
    writeRecords(machine.root, "visuals/documents/guide.md", "# The guide\n");
    writeRecords(machine.root, "DECISIONS.md", "# Decisions\n\nkeep the shelf sorted\n");
    saveUnchecked(machine.root);
    commitOnMain(
      storeOf(machine),
      [{ path: "visuals/atlas/pages/big.bin", content: "x".repeat(4096) }],
      "a big page",
    );
  });
  git(machine.root, "switch", "--quiet", "-c", "feature");
  on(machine, () => {
    follow(machine.root);
    writeRecords(machine.root, `ledger/${ID}.md`, record(ID));
    saveUnchecked(machine.root);
  });
}

describe("J-254 S1 the first share shows what would leave and sends nothing before the owner's choice", () => {
  it("shows the count of changes, their dates and the largest files", () => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    const shown = share(machine, []);
    expect(shown.err).toBe("");
    const [view = "", choice = ""] = shown.out.split("\n");
    expect(view).toMatch(
      /^share: 2 changes would leave, dated 2026-10-01 to 2026-11-20; the largest files: visuals\/atlas\/pages\/big\.bin 4\.0 KB, pairing\.json \d+ bytes, ledger\/2026-10-01-first-change\.md \d+ bytes, ledger\/2026-11-20-limit-logins\.md \d+ bytes, DECISIONS\.md \d+ bytes$/,
    );
    expect(choice).toBe(
      "share: nothing is sent before the owner's choice: 'greenline share --all' sends all of it, and 'greenline share --from-now' sends the knowledge as it stands and no earlier change",
    );
    expect(existsSync(artifacts)).toBe(false);
  });

  it("prints the address to create by hand and stops where no forge tool is on the path", () => {
    const { machine, artifacts } = onTheForge();
    // A path of git alone: no forge tool, the machine's own above all, is ever reached from a test.
    process.env["PATH"] = gitAlone(dirs);
    const stopped = share(machine, ["--all"]);
    expect(stopped.code).toBe(1);
    expect(stopped.err).toBe(
      "greenline share: no forge tool on the path creates the artifacts remote, so nothing was sent; create https://github.com/acme/shelf-greenline.git as a private repository by hand, then run 'greenline share --all' again\n",
    );
    expect(existsSync(artifacts)).toBe(false);
  });
});

describe("J-254 S1 on the owner's yes the artifacts remote is created private and the records sent", () => {
  it("creates the remote private through the forge's tool, reads its visibility back, and sends all of it", () => {
    const { machine, artifacts, calls } = onTheForge();
    withHistory(machine);
    const done = share(machine, ["--all"]);
    expect(done.err).toBe("");
    expect(done.out).toContain(
      "shared: https://github.com/acme/shelf-greenline.git, created private through the forge's own tool; the code is private and the artifacts remote private",
    );
    expect(readFileSync(calls, "utf8")).toContain("repo create acme/shelf-greenline --private");
    expect(readFileSync(calls, "utf8")).toContain(
      "repo view acme/shelf-greenline --json visibility",
    );
    expect([...branchesOf(artifacts).keys()].sort()).toEqual([
      "claim/feature",
      "main",
      "twin/feature",
    ]);
    expect(remoteFiles(artifacts).has(`ledger/${OLD}.md`)).toBe(true);
    // The sent main starts at the pair's first commit.
    expect(git(artifacts, "rev-list", "--max-parents=0", "main").trim()).toBe(signatureOf(machine));
  });

  it("refuses a public artifacts remote for a private code remote, sending nothing", () => {
    const { machine, artifacts } = onTheForge();
    git(machine.root, "init", "--quiet", "--bare", "-b", "main", artifacts);
    writeFileSync(`${artifacts}.visibility`, "PUBLIC\n");
    const refused = share(machine, ["--all"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toBe(
      "greenline share: the artifacts remote acme/shelf-greenline is public and the code's acme/shelf is private, so the artifacts would be read by people who cannot read the code; make acme/shelf-greenline private and share again\n",
    );
    expect(branchesOf(artifacts).size).toBe(0);
    // A send refuses it too.
    const writer = new RecordingWriter();
    on(machine, () => {
      storeGit(machine, "remote", "add", "origin", "https://github.com/acme/shelf-greenline.git");
      return runSendCli([], writer.writer, { cwd: machine.root });
    });
    expect(writer.err).toContain("is public and the code's acme/shelf is private");
    expect(branchesOf(artifacts).size).toBe(0);
  });

  it("asks where the forge cannot read the readers, and sends on --same-readers", () => {
    const at = world(dirs);
    const machine = firstMachine(at);
    git(at.dir, "init", "--quiet", "--bare", "-b", "main", at.artifacts);
    const asked = share(machine, ["--all"]);
    expect(asked.code).toBe(1);
    expect(asked.err).toContain(
      "the forge's tool cannot read whether " +
        at.artifacts +
        " is as private as the code, so nothing is sent; the owner, sure that no one reads it who cannot read the code, runs it again with --same-readers in a terminal of their own",
    );
    expect(branchesOf(at.artifacts).size).toBe(0);
    const done = share(machine, ["--all", "--same-readers"]);
    expect(done.err).toBe("");
    expect(done.out).toContain("the owner's word that the readers are the same");
    expect(branchesOf(at.artifacts).has("main")).toBe(true);
  });

  it("from now sends one commit of the knowledge on the pair's first commit, and keeps the earlier history", () => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    const done = share(machine, ["--from-now"]);
    expect(done.err).toBe("");
    expect(done.out).toContain(
      "from now: main begins again at the pair's first commit with the knowledge as it stands; the earlier history stays in this store as refs/kept/main-1, which send never pushes",
    );
    // The sent main: the pair's first commit and one commit of the knowledge, no change's record.
    expect(git(artifacts, "rev-list", "--count", "main").trim()).toBe("2");
    const sent = git(artifacts, "ls-tree", "-r", "--name-only", "main");
    expect(sent).toContain("visuals/documents/guide.md");
    expect(sent).toContain("DECISIONS.md");
    expect(sent).toContain("pairing.json");
    expect(sent).not.toContain("ledger/");
    // The sent main starts at the pair's first commit.
    expect(git(artifacts, "rev-list", "--max-parents=0", "main").trim()).toBe(signatureOf(machine));
    // The twin cut before the share is built again on the new main with its own work alone (ruling 32):
    // its change's record leaves, and no earlier change's in any commit.
    expect(done.out).toContain(
      "rebuilt: twin/feature on the new main, its own work in one commit, its old tip kept as refs/kept/twin/feature-1",
    );
    expect(branchesOf(artifacts).has("twin/feature")).toBe(true);
    const ledger = [...remoteFiles(artifacts).keys()].filter((path) => path.startsWith("ledger/"));
    expect(ledger).toEqual([`ledger/${ID}.md`]);
    expect(storeGit(machine, "rev-parse", "refs/kept/main-1").trim()).toMatch(/^[0-9a-f]{40}$/);
    expect(storeGit(machine, "rev-parse", "refs/kept/twin/feature-1").trim()).toMatch(
      /^[0-9a-f]{40}$/,
    );
    // The records folder on the rebuilt twin holds no earlier change's record.
    expect(existsSync(on(machine, () => recordsFile(machine.root, `ledger/${OLD}.md`)))).toBe(
      false,
    );
    expect(existsSync(on(machine, () => recordsFile(machine.root, `ledger/${ID}.md`)))).toBe(true);
    // A bundle of the rebuilt twin carries no kept history either.
    const bundle = join(artifacts, "..", "rebuilt.bundle");
    scanned(bundle, "bundle");
    const writer = new RecordingWriter();
    const exported = on(machine, () =>
      runExportCli(["--out", bundle], writer.writer, { cwd: machine.root }),
    );
    expect(writer.err).toBe("");
    expect(exported).toBe(0);
  });

  it("from now on a remote that holds branches keeps the earlier history and takes the remote's main", () => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    git(machine.root, "switch", "--quiet", "main");
    expect(share(machine, ["--all"]).code).toBe(0);
    const remoteMain = git(artifacts, "rev-parse", "main").trim();
    // A second machine whose store holds work of its own shares from now.
    const other = otherMachine(worldOf(machine), "b");
    git(other.root, "remote", "set-url", "origin", "https://github.com/acme/shelf.git");
    on(other, () => {
      writeRecords(other.root, `ledger/${LATE}.md`, record(LATE));
      saveUnchecked(other.root);
    });
    const done = share(other, ["--from-now"]);
    expect(done.err).toBe("");
    expect(done.out).toContain(
      "from now: this store's main takes the remote's main as its own; the earlier history stays in this store as refs/kept/main-1, which send never pushes",
    );
    expect(storeGit(other, "rev-parse", "refs/heads/main").trim()).toBe(remoteMain);
    expect(remoteFiles(artifacts).has(`ledger/${LATE}.md`)).toBe(false);
  });

  it("from now brings no earlier change's record with a twin that merged the old main", () => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    // main gains another change's record after the twin was cut, and the twin merges main.
    on(machine, () => {
      commitOnMain(
        storeOf(machine),
        [{ path: `ledger/${LATE}.md`, content: record(LATE) }],
        "landed later",
      );
      withWriterLock(storeOf(machine), (held) => mergeTwin(held, "twin/feature", "main"));
    });
    expect(storeGit(machine, "show", `refs/heads/twin/feature:ledger/${LATE}.md`)).toContain(LATE);
    const done = share(machine, ["--from-now"]);
    expect(done.err).toBe("");
    const ledger = [...remoteFiles(artifacts).keys()].filter((path) => path.startsWith("ledger/"));
    expect(ledger).toEqual([`ledger/${ID}.md`]);
    // The rebuilt twin is one commit on the new main.
    expect(git(artifacts, "rev-list", "--count", "main..twin/feature").trim()).toBe("1");
  });

  it.each(["begun", "named", "main", "twin"] as const)(
    "from now killed after %s leaves a store that sends nothing, and the rerun finishes",
    (step: ShareStep) => {
      const { machine, artifacts } = onTheForge();
      withHistory(machine);
      const manifest = on(machine, () => workspaceSettings(machine.root));
      if (manifest === undefined) throw new Error("the settings do not read");
      try {
        on(machine, () =>
          shareFirst(machine.root, manifest, "from-now", false, undefined, (at) => {
            if (at === step) throw new Error(`killed after ${at}`);
          }),
        );
      } catch {
        // The kill.
      }
      background(machine);
      on(machine, () => follow(machine.root));
      expect(branchesOf(artifacts).size).toBe(0);
      if (step !== "begun") {
        const sent = runOn(machine, runSendCli, ["--same-readers"]);
        expect(sent.code).toBe(1);
        expect(sent.err).toContain("a share from now began here and has not finished");
        expect(statusOf(machine)).toContain("a share from now began here and has not finished");
      }
      expect(branchesOf(artifacts).size).toBe(0);
      const done = share(machine, ["--from-now"]);
      expect(done.err).toBe("");
      expect(git(artifacts, "rev-list", "--count", "main").trim()).toBe("2");
      const ledger = [...remoteFiles(artifacts).keys()].filter((path) =>
        path.startsWith("ledger/"),
      );
      expect(ledger).toEqual([`ledger/${ID}.md`]);
      expect(statusOf(machine)).not.toContain("a share from now began here");
    },
  );

  it("from now begins a second checkout's holding twin again, so the branch's twin it joins leaves", () => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    // A second checkout under the one home on the held branch saves a record of its own on its holding twin.
    const second = secondClone(machine.root, "feature");
    dirs.push(join(second, ".."));
    const other: Machine = { name: "second", home: machine.home, root: second };
    on(other, () => {
      follow(second);
      writeRecords(second, `ledger/${LATE}.md`, record(LATE));
      saveUnchecked(second);
    });
    expect(
      storeGit(machine, "for-each-ref", "--format=%(refname)", "refs/heads/detached/"),
    ).not.toBe("");
    expect(share(machine, ["--from-now"]).err).toBe("");
    // The first checkout leaves the branch, and the second's holding twin is joined into the branch's twin.
    git(machine.root, "switch", "--quiet", "-c", "elsewhere");
    on(machine, () => follow(machine.root));
    on(other, () => follow(second));
    expect(storeGit(machine, "show", `refs/heads/twin/feature:ledger/${LATE}.md`)).toContain(LATE);
    const done = background(other);
    expect(done.kind === "done" ? done.held["twin/feature"] : done.kind).toBeUndefined();
    expect(git(artifacts, "show", `twin/feature:ledger/${LATE}.md`)).toContain(LATE);
    const ledger = [...remoteFiles(artifacts).keys()].filter((path) => path.startsWith("ledger/"));
    expect(ledger.sort()).toEqual([`ledger/${LATE}.md`, `ledger/${ID}.md`].sort());
  });

  it("refuses a second share from now once the store names its remote", () => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    expect(share(machine, ["--from-now"]).code).toBe(0);
    const tips = branchesOf(artifacts);
    const again = share(machine, ["--from-now"]);
    expect(again.code).toBe(1);
    expect(again.err).toContain(
      "this store names its artifacts remote already, so its history is not begun again",
    );
    expect(branchesOf(artifacts)).toEqual(tips);
    expect(() => storeGit(machine, "rev-parse", "--verify", "refs/kept/main-2")).toThrow();
  });

  it("refuses an internal artifacts remote for a private code remote, reading private below internal below public", () => {
    const { machine, artifacts } = onTheForge();
    git(machine.root, "init", "--quiet", "--bare", "-b", "main", artifacts);
    writeFileSync(`${artifacts}.visibility`, "INTERNAL\n");
    const refused = share(machine, ["--all"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(
      "the artifacts remote acme/shelf-greenline is internal and the code's acme/shelf is private",
    );
    expect(branchesOf(artifacts).size).toBe(0);
  });

  it("refuses to send where the created remote reads back not private", () => {
    const { machine, artifacts } = onTheForge();
    process.env["GH_FIXTURE_CREATES"] = "PUBLIC";
    try {
      const refused = share(machine, ["--all"]);
      expect(refused.code).toBe(1);
      expect(refused.err).toContain(
        "the forge reads acme/shelf-greenline as public, not private, so nothing is sent",
      );
    } finally {
      delete process.env["GH_FIXTURE_CREATES"];
    }
    expect(branchesOf(artifacts).size).toBe(0);
  });

  it.each([
    ["a day after the last reading", "2026-01-01T00:00:00.000Z"],
    ["where the last reading's time does not read", "not a time"],
    ["where the last reading's time lies ahead", "2999-01-01T00:00:00.000Z"],
  ])("holds everything in the background where the artifacts read above the code %s", (_, at) => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    expect(share(machine, ["--all"]).code).toBe(0);
    const before = git(artifacts, "rev-parse", "main").trim();
    writeFileSync(`${artifacts}.visibility`, "PUBLIC\n");
    const note = join(storeOf(machine), "local", "transport.json");
    const read = z
      .looseObject({ readers: z.looseObject({}) })
      .parse(JSON.parse(readFileSync(note, "utf8")));
    writeFileSync(note, JSON.stringify({ ...read, readers: { ...read.readers, at } }));
    on(machine, () =>
      commitOnMain(
        storeOf(machine),
        [{ path: "visuals/documents/later.md", content: "later\n" }],
        "later",
      ),
    );
    background(machine);
    expect(git(artifacts, "rev-parse", "main").trim()).toBe(before);
    expect(statusOf(machine)).toContain("is public and the code's acme/shelf is private");
  });

  it("refuses to attach a public artifacts remote for a private code remote", () => {
    const { machine, artifacts } = onTheForge();
    withHistory(machine);
    expect(share(machine, ["--all"]).code).toBe(0);
    writeFileSync(`${artifacts}.visibility`, "PUBLIC\n");
    storeGit(machine, "remote", "remove", "origin");
    const writer = new RecordingWriter();
    const code = on(machine, () => runAttachCli([], writer.writer, { cwd: machine.root }));
    expect(code).toBe(1);
    expect(writer.err).toContain("is public and the code's acme/shelf is private");
    expect(() => storeGit(machine, "config", "remote.origin.url")).toThrow();
  });
});
