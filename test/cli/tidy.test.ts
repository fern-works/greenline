import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contractFailure } from "../../src/core/contract.ts";
import { parseArgs } from "../../src/shell/cli/args.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { execGit, local, at } from "../helpers/records.ts";
import { recordsHere } from "../../src/shell/store.ts";
import { RecordingWriter } from "../helpers/writer.ts";

/** `greenline tidy` through the CLI (J-73 S4): its flags, its envelope, its exit codes and its lock. */

const VERSION = "0.1.0";
const installation = fixtureInstallation();
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repository(): string {
  const root = mkdtempSync(join(tmpdir(), "tidy-cli-"));
  roots.push(root);
  mkdirSync(join(root, ".git"), { recursive: true });
  const rec = new RecordingWriter();
  if (
    runCli(["init", "--yes"], rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installation,
    }) !== 0
  )
    throw new Error(`init failed: ${rec.err}`);
  return root;
}

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    // A record's old place is taken to the records folder (J-249, ruling 19).
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(at(root, path), text);
  }
}

const record = (state: string, extra: readonly string[] = []): string =>
  [
    "---",
    "mode: quick",
    "choice: accepted",
    'why: "w"',
    `state: ${state}`,
    ...extra,
    "---",
    "",
  ].join("\n");

/** One run of the CLI: its exit code and both streams. */
interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function tidy(root: string, ...args: string[]): Run {
  const rec = new RecordingWriter();
  const code = runCli(["tidy", ...args], rec.writer, VERSION, {
    cwd: root,
    version: VERSION,
    installation,
  });
  return { code, out: rec.out, err: rec.err };
}

describe("J-73 S4 greenline tidy through the CLI", () => {
  it("J-73 S4 tidy is a command with --change and --json, and a --change that is no change id is a usage error", () => {
    const parsed = parseArgs(["tidy", "--change", "2026-10-14-a", "--json"], VERSION);
    expect(parsed).toMatchObject({
      kind: "run",
      request: { command: "tidy", json: true, tidy: { change: "2026-10-14-a" } },
    });
    expect(parseArgs(["tidy"], VERSION)).toMatchObject({
      kind: "run",
      request: { command: "tidy", tidy: { change: undefined } },
    });
    const traversal = parseArgs(["tidy", "--change", "../.."], VERSION);
    expect(traversal.kind).toBe("usage-error");
    expect(traversal.kind === "usage-error" ? traversal.message : "").toContain(
      "'../..' is not a change id",
    );
    const help = parseArgs(["--help"], VERSION);
    expect(help.kind === "help" ? help.text : "").toContain("tidy");
    const root = repository();
    expect(tidy(root, "--change", "../..").code).toBe(2);
  });

  it("J-73 S4 tidy removes a done change's folder, reports it in the text and the envelope, and exits zero", () => {
    const root = repository();
    write(root, {
      "ledger/2026-10-14-done.md": record("done"),
      "ledger/2026-10-14-open.md": record("open"),
      "work/2026-10-14-done/brief-review-1.md": "brief\n",
      "work/2026-10-14-open/brief-review-1.md": "brief\n",
    });
    // Tidy names each working folder by its whole path in the store's local folder (J-250, ruling 21).
    const done = local(root, "work", "2026-10-14-done");
    const open = local(root, "work", "2026-10-14-open");
    const text = tidy(root);
    expect(text.code).toBe(0);
    expect(text.out).toContain("greenline tidy\n");
    expect(text.out).toContain(`  removed ${done}/\n`);
    expect(text.out).toContain(`  kept ${open}/: the change is open`);
    expect(text.err).toBe("");
    expect(existsSync(local(root, "work", "2026-10-14-done"))).toBe(false);
    expect(existsSync(local(root, "work", "2026-10-14-open/brief-review-1.md"))).toBe(true);
    // The writer lock is released.
    expect(existsSync(local(root, "workspaceLock"))).toBe(false);

    write(root, { "work/2026-10-14-done/again.md": "again\n" });
    const json = tidy(root, "--change", "2026-10-14-done", "--json");
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out)).toEqual({
      schemaVersion: 1,
      command: "tidy",
      ok: true,
      effects: [{ kind: "remove", path: done }],
      diagnostics: [],
      tidy: { removed: [done], kept: [] },
    });
  });

  it("J-73 S4 a refusal is a GL0470 error naming the folder and why, and exits one with nothing removed", () => {
    const root = repository();
    write(root, {
      "ledger/2026-10-14-stopped.md": record("stopped", ['next: "build: carry on"']),
      "work/2026-10-14-stopped/brief-review-1.md": "brief\n",
    });
    const stopped = local(root, "work", "2026-10-14-stopped");
    const run = tidy(root, "--change", "2026-10-14-stopped", "--json");
    expect(run.code).toBe(1);
    const envelope = JSON.parse(run.out);
    expect(envelope).toMatchObject({ ok: false, effects: [] });
    expect(envelope.diagnostics).toEqual([
      {
        code: "GL0470",
        severity: "error",
        message: `kept ${stopped}/: the change is stopped, and its working files serve it until it is done or dropped`,
      },
    ]);
    expect(envelope.tidy.kept).toEqual([
      {
        path: stopped,
        reason: { kind: "unfinished", state: "stopped" },
        refused: true,
        message:
          "the change is stopped, and its working files serve it until it is done or dropped",
      },
    ]);
    expect(existsSync(local(root, "work", "2026-10-14-stopped/brief-review-1.md"))).toBe(true);
  });

  it("prints a refused folder's kept line once, on its GL0470 error alone (J-276, ruling 3)", () => {
    const root = repository();
    write(root, {
      "ledger/2026-10-14-stopped.md": record("stopped", ['next: "build: carry on"']),
      "work/2026-10-14-stopped/brief-review-1.md": "brief\n",
    });
    const stopped = local(root, "work", "2026-10-14-stopped");
    const run = tidy(root, "--change", "2026-10-14-stopped");
    expect(run.code).toBe(1);
    const line = `kept ${stopped}/: the change is stopped`;
    expect(`${run.out}${run.err}`.split(line).length - 1).toBe(1);
    expect(run.err).toContain(line);
  });

  it("J-73 S4 tidy needs a greenline workspace and waits for no other writer", () => {
    const bare = mkdtempSync(join(tmpdir(), "tidy-cli-bare-"));
    roots.push(bare);
    mkdirSync(join(bare, ".git"));
    const outside = tidy(bare, "--json");
    expect(outside.code).toBe(1);
    expect(JSON.parse(outside.out).diagnostics[0].code).toBe("GL0101");

    const root = repository();
    write(root, {
      "ledger/2026-10-14-done.md": record("done"),
      "work/2026-10-14-done/a.md": "a\n",
    });
    // Another writer holds the store's write lock (J-250, ruling 21).
    writeFileSync(local(root, "workspaceLock"), "4242\n");
    const locked = tidy(root, "--json");
    expect(locked.code).toBe(1);
    expect(JSON.parse(locked.out).diagnostics[0].code).toBe("GL0123");
    expect(existsSync(local(root, "work", "2026-10-14-done/a.md"))).toBe(true);
  });

  it("J-250 S1 a working files' folder that is a link out of the store's local folder is refused before the writer lock, so nothing is written or removed through it", () => {
    const root = repository();
    const outside = mkdtempSync(join(tmpdir(), "tidy-cli-outside-"));
    roots.push(outside);
    write(outside, { "2026-10-14-done/precious.txt": "precious\n" });
    write(root, { "ledger/2026-10-14-done.md": record("done") });
    rmSync(local(root, "work"), { recursive: true, force: true });
    symlinkSync(outside, local(root, "work"));
    const working = local(root, "work");
    const run = tidy(root, "--json");
    expect(run.code).toBe(1);
    expect(JSON.parse(run.out).diagnostics).toEqual([
      {
        code: "GL0470",
        severity: "error",
        message: `kept ${working}/: it is a link, a mount of another file system, or resolves outside the store's local folder: tidy removes nothing through it`,
      },
    ]);
    expect(readdirSync(outside)).toEqual(["2026-10-14-done"]);
    expect(existsSync(join(outside, "2026-10-14-done/precious.txt"))).toBe(true);
  });

  it("J-73 S4 with the installation payload unavailable, tidy refuses with GL0140 like every write and removes nothing", () => {
    const root = repository();
    write(root, {
      "ledger/2026-10-14-done.md": record("done"),
      "work/2026-10-14-done/a.md": "a\n",
    });
    const failure = contractFailure("installation.json", [{ path: "skills", message: "missing" }]);
    if (failure._tag !== "err") throw new Error("a failure was expected");
    const rec = new RecordingWriter();
    const code = runCli(["tidy", "--json"], rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installationError: failure.error,
    });
    expect(code).toBe(1);
    expect(JSON.parse(rec.out).diagnostics.map((item: { code: string }) => item.code)).toContain(
      "GL0140",
    );
    expect(existsSync(local(root, "work", "2026-10-14-done/a.md"))).toBe(true);
  });

  it("J-73 S4 with nothing to remove, tidy says so and exits zero", () => {
    const root = repository();
    const run = tidy(root);
    expect(run.code).toBe(0);
    expect(run.out).toContain("  nothing to remove\n");
  });
});

describe("J-114 S3 tidy --worktree removes a done change's worktree on the owner's word", () => {
  /** A repository whose change works in a worktree of its own: the main checkout, the worktree and the change. */
  interface Grounded {
    readonly root: string;
    readonly tree: string;
    readonly id: string;
  }

  /** A real repository whose change works in a worktree of its own, at `.worktrees/<id>`. */
  function grounded(state: string): Grounded {
    const root = mkdtempSync(join(tmpdir(), "tidy-worktree-"));
    roots.push(root);
    const git = (cwd: string, ...args: string[]): string =>
      execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
        cwd,
        encoding: "utf8",
      });
    git(root, "init", "--quiet", "-b", "main");
    const rec = new RecordingWriter();
    if (
      runCli(["init", "--yes"], rec.writer, VERSION, {
        cwd: root,
        version: VERSION,
        installation,
      }) !== 0
    )
      throw new Error(`init failed: ${rec.err}`);
    git(root, "add", ".");
    git(root, "commit", "--quiet", "--no-verify", "-m", "the workspace");
    const id = "2026-10-25-grounded";
    git(root, "worktree", "add", "--quiet", "-b", `greenline/${id}`, `.worktrees/${id}`);
    const tree = join(root, ".worktrees", id);
    write(tree, {
      [`ledger/${id}.md`]: record(state, [`ground: "worktree: .worktrees/${id}"`]),
    });
    git(tree, "add", ".");
    git(tree, "commit", "--quiet", "--no-verify", "-m", "the record");
    return { root, tree, id };
  }

  it("removes a clean worktree of a done change, run from the main checkout, and keeps the branch", () => {
    const { root, tree, id } = grounded("done");
    // An ignored working file is no uncommitted work.
    write(tree, { [`work/${id}/note.md`]: "x\n" });
    const run = tidy(root, "--change", id, "--worktree");
    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain(`  removed the worktree .worktrees/${id}\n`);
    expect(existsSync(tree)).toBe(false);
    const branches = execFileSync("git", ["branch", "--list", `greenline/${id}`], {
      cwd: root,
      encoding: "utf8",
    });
    expect(branches).toContain(`greenline/${id}`);
    // Run again, it finds none to remove and refuses nothing.
    const json = tidy(root, "--change", id, "--worktree", "--json");
    expect(json.code, json.err).toBe(0);
    expect(JSON.parse(json.out).tidy.worktree).toEqual({
      path: null,
      removed: false,
      reason: `no worktree has greenline/${id} checked out, so there is none to remove`,
    });
  });

  it("saves the worktree's records folder and then removes it, its unsaved file on its twin (J-253, ruling 15)", () => {
    const { root, tree, id } = grounded("done");
    const here = recordsHere(tree);
    if (here === undefined) throw new Error("the worktree has no records folder");
    mkdirSync(join(here.folder, "ledger", id), { recursive: true });
    writeFileSync(join(here.folder, "ledger", id, "notes.md"), "kept at the tidy\n");
    const run = tidy(root, "--change", id, "--worktree");
    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain(`  removed the records folder ${here.folder}, saved first\n`);
    expect(existsSync(here.folder)).toBe(false);
    const saved = execFileSync(
      "git",
      [
        "--git-dir",
        join(here.store, "repo.git"),
        "show",
        `twin/greenline/${id}:ledger/${id}/notes.md`,
      ],
      { encoding: "utf8" },
    );
    expect(saved).toBe("kept at the tidy\n");
  });

  it("names a records file a door refused with its refusal and exits non-zero, the worktree removed all the same (J-276, ruling 3)", () => {
    const { root, tree, id } = grounded("done");
    const here = recordsHere(tree);
    if (here === undefined) throw new Error("the worktree has no records folder");
    mkdirSync(join(here.folder, "ledger", id), { recursive: true });
    writeFileSync(join(here.folder, "ledger", id, "notes.md"), "kept at the tidy\n");
    const broken = "2026-10-25-broken";
    writeFileSync(
      join(here.folder, "ledger", `${broken}.md`),
      "---\nmode: quick\nstate: nonsense\n---\n",
    );
    const run = tidy(root, "--change", id, "--worktree");
    expect(run.code).not.toBe(0);
    expect(existsSync(tree)).toBe(false);
    expect(run.out).toContain(`  removed the worktree .worktrees/${id}\n`);
    expect(run.out).toContain(
      `  removed the records folder ${here.folder}, saved first but for the file a door refused, as each error names\n`,
    );
    expect(run.out).not.toContain(`${here.folder}, saved first\n`);
    const kept = join(here.store, "local", "released", here.name, "ledger", `${broken}.md`);
    expect(run.err).toContain(`kept ${kept}, which a door refused to save: `);
    expect(run.err).toContain("; error GL0470");
    expect(readFileSync(kept, "utf8")).toBe("---\nmode: quick\nstate: nonsense\n---\n");
  });

  it("prints a kept worktree's line once, on its GL0470 error alone (J-276, ruling 3)", () => {
    const dirty = grounded("done");
    write(dirty.tree, { "src/new.ts": "export {};\n" });
    const kept = tidy(dirty.root, "--change", dirty.id, "--worktree");
    const line = `kept the worktree .worktrees/${dirty.id}: it holds uncommitted work`;
    expect(`${kept.out}${kept.err}`.split(line).length - 1).toBe(1);
    expect(kept.err).toContain(line);
  });

  it("refuses a worktree with uncommitted work, an open change's and the one tidy runs in, and --worktree without --change", () => {
    const dirty = grounded("done");
    write(dirty.tree, { "src/new.ts": "export {};\n" });
    const kept = tidy(dirty.root, "--change", dirty.id, "--worktree");
    expect(kept.code).not.toBe(0);
    expect(kept.err).toContain(
      `kept the worktree .worktrees/${dirty.id}: it holds uncommitted work (?? src/`,
    );
    expect(existsSync(dirty.tree)).toBe(true);
    const open = grounded("open");
    const unfinished = tidy(open.root, "--change", open.id, "--worktree");
    expect(unfinished.err).toContain(
      "the change is open, and its worktree serves it until it is done or dropped",
    );
    expect(existsSync(open.tree)).toBe(true);
    const inside = grounded("done");
    const own = tidy(inside.tree, "--change", inside.id, "--worktree");
    expect(own.err).toContain("tidy runs in that worktree; run it from the main checkout");
    expect(existsSync(inside.tree)).toBe(true);
    const bare = tidy(inside.root, "--worktree");
    expect(bare.code).not.toBe(0);
    expect(bare.err).toContain("--worktree names the change whose worktree goes");
  });

  // J-228 S1, j201t-linear-visuals F14: the worktree keeps an open copy of a record the main checkout holds done.
  it("removes a clean worktree left with an open copy of a record the checkout tidy runs in holds done, and keeps the branch", () => {
    const { root, tree, id } = grounded("open");
    write(root, { [`ledger/${id}.md`]: record("done") });
    const run = tidy(root, "--change", id, "--worktree");
    expect(run.out).toContain(`  removed the worktree .worktrees/${id}\n`);
    expect(existsSync(tree)).toBe(false);
    expect(
      execFileSync("git", ["branch", "--list", `greenline/${id}`], { cwd: root, encoding: "utf8" }),
    ).toContain(`greenline/${id}`);
  });

  it("keeps a left worktree that holds uncommitted work, and a change open in both checkouts", () => {
    const dirty = grounded("open");
    write(dirty.root, { [`ledger/${dirty.id}.md`]: record("done") });
    write(dirty.tree, { "src/new.ts": "export {};\n" });
    const kept = tidy(dirty.root, "--change", dirty.id, "--worktree");
    expect(kept.err).toContain(
      `kept the worktree .worktrees/${dirty.id}: it holds uncommitted work (?? src/`,
    );
    expect(existsSync(dirty.tree)).toBe(true);
    const both = grounded("open");
    write(both.root, { [`ledger/${both.id}.md`]: record("open") });
    const open = tidy(both.root, "--change", both.id, "--worktree");
    expect(open.err).toContain(
      "the change is open, and its worktree serves it until it is done or dropped",
    );
    expect(existsSync(both.tree)).toBe(true);
  });
});

describe("J-118 S1 greenline tidy --discussion through the CLI", () => {
  const TALK = "2026-10-21-offline-mode";
  const talk = (state: string, extra: readonly string[]): string =>
    ["---", 'idea: "offline"', `state: ${state}`, ...extra, "---", ""].join("\n");

  it("parses --discussion, refuses it beside --change or --worktree, and refuses a name that is no discussion id", () => {
    expect(parseArgs(["tidy", "--discussion", TALK], VERSION)).toMatchObject({
      kind: "run",
      request: { command: "tidy", tidy: { change: undefined, discussion: TALK } },
    });
    for (const argv of [
      ["tidy", "--discussion", TALK, "--change", "2026-10-14-a"],
      ["tidy", "--discussion", TALK, "--worktree"],
      ["tidy", "--discussion", "../.."],
    ]) {
      const parsed = parseArgs(argv, VERSION);
      expect(parsed.kind, argv.join(" ")).toBe("usage-error");
    }
  });

  it("removes a declined discussion's working files and reports them, and refuses an open one's with GL0470", () => {
    const root = repository();
    write(root, {
      [`ledger/discussions/${TALK}.md`]: talk("declined", [
        'reason: "online-only"',
        'words: "drop it"',
      ]),
      [`work/${TALK}/research-1/page.html`]: "x\n",
    });
    const removed = tidy(root, "--discussion", TALK, "--json");
    expect(removed.code, removed.err).toBe(0);
    expect(JSON.parse(removed.out)).toMatchObject({
      command: "tidy",
      ok: true,
      tidy: { removed: [local(root, "work", TALK)], kept: [] },
    });
    expect(existsSync(local(root, "work", TALK))).toBe(false);
    write(root, {
      [`ledger/discussions/${TALK}.md`]: talk("open", []),
      [`work/${TALK}/a.txt`]: "x\n",
    });
    const open = tidy(root, "--discussion", TALK);
    expect(open.code).not.toBe(0);
    expect(open.err).toContain(
      `  kept ${local(root, "work", TALK)}/: the discussion is open, and its working files serve it until it is declined, promoted or merged; error GL0470`,
    );
    expect(existsSync(local(root, "work", TALK))).toBe(true);
  });
});
