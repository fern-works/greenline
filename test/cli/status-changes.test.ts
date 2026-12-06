import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { ok } from "../../src/commons/result.ts";
import { runBriefCli } from "../../src/shell/cli/brief.ts";
import { runCheckCli } from "../../src/shell/cli/check.ts";
import type { CodeVerdict, SinceCheckView } from "../../src/core/status.ts";
import { parseFacts, serializeFacts, type CheckFacts } from "../../src/core/facts.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { listFilesRecursive } from "../../src/shell/fs/walk.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";
import { execGit, local, save, recordsAt, at } from "../helpers/records.ts";

/**
 * `greenline status` reads changes (S6): the changes view on real
 * repositories, its exit code, its JSON and its resume view, with the check
 * facts `greenline check` writes.
 */

const VERSION = "0.1.0";
const installation = fixtureInstallation();
const cleanup: string[] = [];

interface Repository {
  readonly root: string;
  readonly git: (...args: string[]) => string;
  /** Write files, stage everything and commit with this message. */
  readonly commit: (message: string, files: Readonly<Record<string, string>>) => void;
  readonly write: (path: string, text: string) => void;
}

/**
 * A commit this checkout did not make, as a fetch brings one: written by git's plumbing, so git's log of the branch
 * names no commit made here and late binding leaves it raw (J-252, ruling 23), where one made here is bound late.
 */
function arrive(
  { git, write }: Pick<Repository, "git" | "write">,
  message: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [path, text] of Object.entries(files)) write(path, text);
  git("add", "--all");
  git("update-ref", "HEAD", git("commit-tree", git("write-tree"), "-p", "HEAD", "-m", message));
}

/** A real repository with greenline installed and committed, before any change record. */
function repository(): Repository {
  const root = mkdtempSync(join(tmpdir(), "status-changes-"));
  cleanup.push(root);
  const git = (...args: string[]): string =>
    execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  git("init", "--quiet");
  const write = (path: string, text: string): void => {
    const at = placeIn(root, path);
    mkdirSync(join(at, ".."), { recursive: true });
    writeFileSync(at, text);
  };
  const commit = (message: string, files: Readonly<Record<string, string>>): void => {
    for (const [path, text] of Object.entries(files)) write(path, text);
    git("add", "--all");
    git("commit", "--quiet", "-m", message);
  };
  write("a.txt", "a\n");
  const rec = new RecordingWriter();
  if (
    runCli(["init", "--yes"], rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installation,
    }) !== 0
  )
    throw new Error(`init failed: ${rec.err}`);
  commit("install greenline", {});
  return { root, git, commit, write };
}

function record(
  state: string,
  extra: readonly string[] = [],
  body: readonly string[] = [],
): string {
  return [
    "---",
    "mode: quick",
    "choice: accepted",
    'why: "a typo"',
    `state: ${state}`,
    // A done record states what landed (J-168 S1), and carries the lines the agent writes (J-176 S1).
    ...(state === "done"
      ? [
          'yes: "Yes, fix it."',
          "floors: none",
          "ground: branch",
          'agent: "claude-code/opus"',
          "skills: [frame, build, verify, close]",
          'outcome: "The typo is fixed."',
        ]
      : []),
    ...extra,
    "---",
    "",
    ...body,
  ].join("\n");
}

const QUICK_BODY = [
  "## frame",
  "x",
  "## plan",
  "x",
  "## anticipate",
  "none at quick",
  "## build",
  "x",
  "## review",
  "none at quick",
  "## verify",
  "x",
  "## close",
  "x",
];
const ledger = (id: string): string => `ledger/${id}.md`;

/**
 * A path a test names, where it stands: a record's, under `ledger/` or
 * `plans/`, in the records folder; a working file's, under `work/`, in the
 * store's local folder (J-250, ruling 21); any other in the repository.
 */
function placeIn(root: string, path: string): string {
  if (/^(?:ledger|plans|visuals)\//.test(path)) return recordsAt(root, path);
  if (path.startsWith("work/")) return local(root, "work", path.slice("work/".length));
  return at(root, path);
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function status(root: string, ...args: string[]): Run {
  const rec = new RecordingWriter();
  const code = runCli(["status", ...args], rec.writer, VERSION, {
    cwd: root,
    version: VERSION,
    installation,
    environment: {},
  });
  return { code, out: rec.out, err: rec.err };
}

async function check(root: string, ...argv: string[]): Promise<number> {
  const rec = new RecordingWriter();
  return runCheckCli(argv, rec.writer, {
    cwd: root,
    installation: () => ok(installation),
    environment: process.env,
    stdio: "ignore",
  });
}

/** Every file under the root, `.git` included, with the hash of its bytes. */
function snapshot(root: string): ReadonlyMap<string, string> {
  return new Map(
    listFilesRecursive(root).map((file) => [
      file,
      createHash("sha256")
        .update(readFileSync(join(root, file)))
        .digest("hex"),
    ]),
  );
}

afterEach(() => {
  for (const root of cleanup.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("greenline status reads changes", () => {
  it("S6 a repository with no change records reports none and no finding, and exits zero", () => {
    const { root } = repository();
    const result = status(root);
    expect(result.code).toBe(0);
    expect(result.out).toContain("changes: none recorded");
    expect(result.err).not.toMatch(/GL04/);
    const json = JSON.parse(status(root, "--json").out);
    expect(json.changes).toMatchObject({
      view: "list",
      findings: 0,
      notices: 0,
      unclaimed: { kind: "not-read" },
    });
  });

  it("S6 and J-93 S3 a repository whose owner commits by hand shows it on the history line, a nudge with no code, and exits zero", () => {
    const repo = repository();
    const { root, commit } = repo;
    commit("open the change", { [ledger("2026-10-04-typo")]: record("open") });
    commit("a fix\n\nGreenline-Change: 2026-10-04-typo", { "src/fix.ts": "f\n" });
    // A commit by hand that this checkout did not make; one made here after the change opened is bound late.
    arrive(repo, "by hand", { "src/hand.ts": "h\n" });
    const result = status(root);
    expect(result.code).toBe(0);
    expect(result.err).not.toContain("GL0453");
    expect(result.out).toContain(
      "history: 1 commit since the first change record, on the first parent and not merges, touches code and belongs to no change",
    );
    const json = JSON.parse(status(root, "--json").out);
    expect(json.ok).toBe(true);
    expect(json.changes.unclaimed).toMatchObject({ kind: "known", count: 1 });
    expect(json.changes.current[0]).toMatchObject({
      id: "2026-10-04-typo",
      reading: "judged",
      step: "frame",
    });
    expect(json.changes.current[0].commits.files).toEqual(["src/fix.ts"]);
  });

  it("S6 a finding fails status with its code, and a notice alone does not", () => {
    const { root, commit } = repository();
    commit("broken", { [ledger("2026-10-04-broken")]: "no front matter\n" });
    const broken = status(root);
    expect(broken.code).toBe(1);
    expect(broken.err).toContain("  the change record '2026-10-04-broken' does not parse");
    const { root: quiet, commit: commitQuiet } = repository();
    commitQuiet("done", { [ledger("2026-10-04-done")]: record("done", [], QUICK_BODY) });
    const notice = status(quiet);
    expect(notice.err).toContain("; warning GL0456");
    expect(notice.code).toBe(0);
  });

  it("S6 a check run before the code moved is a notice naming the files, and one on the final code is not", async () => {
    const { root, commit, write } = repository();
    commit("open", { [ledger("2026-10-04-typo")]: record("open") });
    expect(await check(root, "--", process.execPath, "-e", "")).toBe(0);
    const final = status(root, "--json");
    expect(JSON.parse(final.out).changes.current[0].checks[0]).toMatchObject({
      outcome: "passed",
      code: { kind: "final" },
    });
    expect(final.out).not.toContain("GL0451");
    write("a.txt", "changed after the check\n");
    write("new.txt", "n\n");
    const moved = status(root);
    expect(moved.code).toBe(0);
    expect(moved.err).toContain(
      "of '2026-10-04-typo' again on the final code: the code moved after it last ran",
    );
    expect(moved.err).toContain("a.txt, new.txt changed");
    // J-144 S3: the notice says what to do first, and its code follows the words, never leading them.
    expect(moved.err).toMatch(
      /^ {2}run the check '[^\n]*' of '2026-10-04-typo' again on the final code: [^\n]*; warning GL0451 \(ledger\/2026-10-04-typo\.md\)$/m,
    );
    expect(moved.err).not.toMatch(/^\s*(?:WARNING|ERROR|warning|error) GL\d+/m);
  });

  it("S6 a done change whose latest check failed fails status", async () => {
    const { root, commit } = repository();
    commit("done", { [ledger("2026-10-04-typo")]: record("done", [], QUICK_BODY) });
    expect(
      await check(
        root,
        "--change",
        "2026-10-04-typo",
        "--",
        process.execPath,
        "-e",
        "process.exit(3)",
      ),
    ).toBe(3);
    const result = status(root);
    expect(result.code).toBe(1);
    expect(result.err).toContain("  the done change '2026-10-04-typo' ended with the check");
  });

  it("S6 status writes nothing in the repository, its index and object store included", async () => {
    const { root, commit, write } = repository();
    commit("open", { [ledger("2026-10-04-typo")]: record("open") });
    commit("done", { [ledger("2026-10-03-old")]: record("done", [], QUICK_BODY) });
    expect(await check(root, "--", process.execPath, "-e", "")).toBe(0);
    write("a.txt", "moved\n");
    // Same bytes, older time: a read that refreshed the index would rewrite it.
    utimesSync(join(root, "AGENTS.md"), new Date(2020, 0, 1), new Date(2020, 0, 1));
    const before = snapshot(root);
    status(root);
    status(root, "--all", "--json");
    status(root, "--change", "2026-10-04-typo");
    expect(snapshot(root)).toEqual(before);
  });

  it("J-249 a record a snapshot deleted on the twin is a notice naming it, GL0455, until it stands in the records folder again (ruling 20)", () => {
    const { root, commit } = repository();
    commit("open", {
      [ledger("2026-10-04-gone")]: record("open"),
      [ledger("2026-10-04-typo")]: record("open"),
    });
    const text = readFileSync(placeIn(root, ledger("2026-10-04-gone")), "utf8");
    rmSync(placeIn(root, ledger("2026-10-04-gone")));
    // A session's end snapshot commits the deletion with no word to anyone.
    expect(save(root, ["--snapshot"]).code).toBe(0);
    const notice = JSON.parse(status(root, "--json").out).diagnostics.filter(
      (note: { code: string }) => note.code === "GL0455",
    );
    expect(notice).toEqual([
      expect.objectContaining({ severity: "warning", path: "ledger/2026-10-04-gone.md" }),
    ]);
    writeFileSync(placeIn(root, ledger("2026-10-04-gone")), text);
    expect(status(root, "--json").out).not.toContain("GL0455");
  });

  it("S6 a ledger folder that cannot be read is a finding, and the view says it is unavailable", () => {
    const { root, commit } = repository();
    commit("open", { [ledger("2026-10-04-typo")]: record("open") });
    const folder = recordsAt(root, "ledger");
    chmodSync(folder, 0o000);
    try {
      const result = status(root);
      expect(result.code).toBe(1);
      expect(result.err).toContain("; error GL0401");
      expect(result.err).toContain("make the folder readable");
      expect(result.out).toContain(
        "changes: unavailable (the ledger or the plans folder cannot be read)",
      );
    } finally {
      chmodSync(folder, 0o755);
    }
  });

  it("S6 --change shows one change's resume view, and an unknown change is refused", () => {
    const { root, commit } = repository();
    commit("stopped", {
      [ledger("2026-10-04-typo")]: record(
        "stopped",
        ['next: "build: finish the fix"'],
        ["## frame", "a typo"],
      ),
    });
    const resume = status(root, "--change", "2026-10-04-typo");
    expect(resume.code).toBe(0);
    expect(resume.out).toContain("change 2026-10-04-typo (ledger/2026-10-04-typo.md)");
    expect(resume.out).toContain("  next: build: finish the fix");
    expect(resume.out).toContain("  step reached: build");
    expect(resume.out).not.toContain("house rulings");
    const json = JSON.parse(status(root, "--change", "2026-10-04-typo", "--json").out);
    expect(json.changes).toMatchObject({
      view: "resume",
      change: { id: "2026-10-04-typo", step: "build" },
    });
    const unknown = status(root, "--change", "2026-10-04-nothing");
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain(
      "  no change record '2026-10-04-nothing' in ledger/; error GL0001 (ledger)",
    );
    expect(status(root, "--change", "README").code).toBe(1);
    expect(status(root, "--all", "--change", "2026-10-04-typo").code).toBe(2);
  });

  it("J-73 S4 status prints the situation above the changes and carries it in its JSON; the resume view prints none", () => {
    const { root, commit } = repository();
    commit("open", {
      [ledger("2026-10-14-typo")]: record("stopped", ['next: "build: finish the fix"']),
      "CONTRIBUTING.md": "# Contributing\n",
      "src/app.ts": "export {};\n",
    });
    const text = status(root).out;
    expect(text.indexOf("situation\n")).toBeGreaterThan(-1);
    expect(text.indexOf("situation\n")).toBeLessThan(text.indexOf("changes\n"));
    expect(text).toContain("  change records: 1\n");
    expect(text).toContain("  knowledge homes: CONTRIBUTING.md\n");
    expect(text).toContain("  languages: typescript (src/)\n");
    expect(text).toContain("    2026-10-14-typo  stopped, next build: finish the fix  quick (");
    const json = JSON.parse(status(root, "--json").out);
    expect(json.situation).toMatchObject({
      commits: { kind: "known", count: 2 },
      records: { kind: "known", count: 1 },
      homes: [{ kind: "contributing", path: "CONTRIBUTING.md" }],
      languages: { kind: "known", languages: [{ language: "typescript", roots: ["src/"] }] },
      stoppedElsewhere: { kind: "known", changes: [] },
    });
    expect(json.changes.current[0].next).toBe("build: finish the fix");
    const resume = status(root, "--change", "2026-10-14-typo", "--json");
    expect(JSON.parse(resume.out).situation).toBeUndefined();
  });

  it("J-271 S1 passes on the owner's planning mode below careful, a GL0407 warning naming the floor (ruling 3)", () => {
    const { root, commit } = repository();
    commit("the plan", {
      [ledger("2026-10-14-plan")]: [
        "---",
        "mode: regular",
        "choice: owner",
        'why: "the login"',
        "state: open",
        "plan: 2026-10-01-login",
        "---",
        "",
      ].join("\n"),
    });
    const owned = status(root);
    expect(owned.code, owned.err).toBe(0);
    expect(owned.err).toMatch(
      /the planning change '2026-10-14-plan' runs under 'regular', the mode the owner named \(choice: owner\), and a planning change runs under careful, its floor: .*; warning GL0407 \(ledger\/2026-10-14-plan\.md\)/,
    );
  });

  it("J-84 S3 the owner's override at a ticket's open and the owner's planning mode below careful keep their codes, each remedy keeping the owner's choice", () => {
    const { root, commit } = repository();
    commit("the plan", {
      "plans/2026-10-01-login/tickets.md": [
        "---",
        "status: complete",
        "---",
        "",
        "## T1",
        "",
        'intent: "the form"',
        "scope:",
        "  - src/form.ts",
        "acceptance:",
        '  - "it renders"',
        "mode: careful",
        "",
      ].join("\n"),
      [ledger("2026-10-14-plan")]: [
        "---",
        "mode: regular",
        "choice: owner",
        "proposed: careful",
        'why: "the login"',
        "state: open",
        "plan: 2026-10-01-login",
        "---",
        "",
      ].join("\n"),
      [ledger("2026-10-14-t1")]: [
        "---",
        "mode: quick",
        "choice: owner",
        "proposed: careful",
        'why: "the form"',
        "state: open",
        "plan: 2026-10-01-login",
        "ticket: T1",
        "---",
        "",
      ].join("\n"),
    });
    const owned = status(root);
    expect(owned.code).toBe(1);
    expect(owned.err).toContain(
      "  the ticket 'T1' of the plan '2026-10-01-login' opened under 'quick', the mode the owner named as it opened (choice: owner)",
    );
    expect(owned.err).toContain("the owner's override stands");
    expect(owned.err).toContain(
      "  the planning change '2026-10-14-plan' runs under 'regular', the mode the owner named (choice: owner)",
    );
    expect(owned.err).toContain("the owner's choice stands");
    expect(owned.err).not.toContain("correct the record's mode");
  });

  it("J-73 S4 and J-93 S3 the four prose rules: two findings fail status with their codes, two nudges carry none", () => {
    const { root, commit } = repository();
    commit("the plan", {
      "plans/2026-10-01-login/tickets.md": [
        "---",
        "status: complete",
        "---",
        "",
        "## T1",
        "",
        'intent: "the form"',
        "scope:",
        "  - src/form.ts",
        "acceptance:",
        '  - "it renders"',
        "mode: quick",
        "",
      ].join("\n"),
      [ledger("2026-10-14-plan")]: record("open", ["plan: 2026-10-01-login"]),
      [ledger("2026-10-14-t1")]: [
        "---",
        "mode: regular",
        "choice: accepted",
        'why: "the form"',
        "state: open",
        "plan: 2026-10-01-login",
        "ticket: T1",
        "---",
        "",
      ].join("\n"),
    });
    const failing = status(root);
    expect(failing.code).toBe(1);
    expect(failing.err).toContain("  the ticket 'T1' of the plan '2026-10-01-login'");
    expect(failing.err).toContain("  the planning change '2026-10-14-plan'");

    const { root: quiet, commit: commitQuiet, write: writeQuiet } = repository();
    commitQuiet("done", {
      [ledger("2026-10-14-done")]: record("done", [], QUICK_BODY),
      [ledger("2026-10-14-took")]: [
        "---",
        "mode: quick",
        "choice: standing",
        'why: "a typo"',
        "state: open",
        "---",
        "",
      ].join("\n"),
    });
    writeQuiet("work/2026-10-14-done/notes.md", "notes\n");
    const notices = status(quiet);
    expect(notices.code).toBe(0);
    expect(notices.err).not.toMatch(/GL0457|GL0458/);
    expect(notices.out).toContain("its working files remain in its working folder");
    expect(notices.out).toContain(
      "it took the mode 'quick' without waiting (choice: standing), and the proceed setting 'none' does not allow it",
    );
    expect(notices.out).toContain(
      "a standing choice applies only where the proceed setting admits the mode, so have the owner choose the mode",
    );
  });
});

describe("J-218 S1 a record's link to a folder of its change cites the files under it", () => {
  const id = "2026-11-09-members";
  const runs = [
    "interface/20261109T120000000Z-a1b2c3.json",
    "interface/20261109T121500000Z-d4e5f6.json",
  ];
  /** A done change whose folder keeps the interface check's runs, its verify section linking what is given, and a green check on the final code. */
  async function done(links: string): Promise<Run> {
    const { root, commit } = repository();
    const body = QUICK_BODY.map((line, at) => (at === 11 ? links : line));
    commit("done", {
      [ledger(id)]: record("done", [], body),
      ...Object.fromEntries(runs.map((run) => [`ledger/${id}/${run}`, "{}\n"])),
    });
    expect(await check(root, "--change", id, "--", process.execPath, "-e", "process.exit(0)")).toBe(
      0,
    );
    return status(root);
  }

  it("J-218 S1 a done record linking the interface check's runs all at once as the folder's link, as the lint advises, passes status with no GL0405", async () => {
    const result = await done(`The [interface check](${id}/interface/) ran twice.`);
    expect(result.err).not.toContain("GL0405");
    expect(result.code, result.err).toBe(0);
  });

  it("J-218 S1 a link to a file, or to a directory, that is not in the folder still fails status with GL0405", async () => {
    const result = await done(
      `The [interface check](${id}/interface/) ran twice; [the review](${id}/review-1.md) and [its notes](${id}/notes/) are not kept; [a prefix](${id}/interf) is no directory.`,
    );
    expect(result.code).toBe(1);
    for (const file of ["interf", "notes", "review-1.md"])
      expect(result.err).toContain(
        `the record of '${id}' links to '${id}/${file}', which is not in its folder: restore the file, or correct the link; error GL0405`,
      );
    expect(result.err.match(/GL0405/g)).toHaveLength(3);
  });
});

describe("J-84 S1 the close's commits and checks", () => {
  it("J-84 S1 and J-93 S3 a commit bound to the change claims it, and one bound to none is named on the history line with the way to bind it", () => {
    const { root, commit, git, write } = repository();
    commit("open the change", { [ledger("2026-10-16-letters")]: record("open") });
    commit(
      "add the letter\n\nGreenline-Change: 2026-10-16-letters\nCo-Authored-By: Agent <agent@example.com>",
      { "src/letter.ts": "l\n" },
    );
    expect(status(root).out).toContain(
      "history: every commit since the first change record belongs to a change",
    );
    expect(JSON.parse(status(root, "--json").out).changes.current[0].commits.files).toEqual([
      "src/letter.ts",
    ]);
    // Its typed line apart from the trailers, in a commit this checkout did not make.
    arrive(
      { git, write },
      "add the fine\n\nGreenline-Change: 2026-10-16-letters\n\nCo-Authored-By: Agent <agent@example.com>",
      { "src/fine.ts": "f\n" },
    );
    const apart = status(root);
    expect(apart.code).toBe(0);
    expect(apart.out).toContain(
      `history: 1 commit since the first change record, on the first parent and not merges, touches code and belongs to no change: ${git("rev-parse", "--short=7", "HEAD")}. A change's commits are bound to its record at each commit by greenline's git hooks, and a typed 'Greenline-Change' line binds nothing; bind a commit made with no hook with 'greenline bind <commit> --change <id>'`,
    );
  });

  it("J-84 S1 a done change whose red check ran again green on the final code passes status, and one left red fails it", async () => {
    const { root, commit } = repository();
    commit("done", { [ledger("2026-10-16-letters")]: record("done", [], QUICK_BODY) });
    const run = (): Promise<number> =>
      check(
        root,
        "--change",
        "2026-10-16-letters",
        "--",
        process.execPath,
        "-e",
        "process.exit(require('fs').existsSync('fixed.txt') ? 0 : 1)",
      );
    expect(await run()).toBe(1);
    const red = status(root);
    expect(red.code).toBe(1);
    expect(red.err).toContain("; error GL0404");
    commit("the fix\n\nGreenline-Change: 2026-10-16-letters", { "fixed.txt": "f\n" });
    expect(await run()).toBe(0);
    const green = status(root);
    expect(green.err).not.toMatch(/GL0404|GL0451/);
    expect(green.code).toBe(0);
  });

  it("J-84 S2 a fact removed from between two runs is GL0459's notice, and the removal turns no red green", async () => {
    const { root, commit } = repository();
    commit("done", { [ledger("2026-10-16-letters")]: record("done", [], QUICK_BODY) });
    const id = "2026-10-16-letters";
    const node = process.execPath;
    expect(await check(root, "--change", id, "--", node, "-e", "process.exit(1)")).toBe(1);
    expect(await check(root, "--change", id, "--", node, "-e", "")).toBe(0);
    const folder = recordsAt(root, "ledger", id, "checks");
    const [first] = [...listFilesRecursive(folder)].sort();
    rmSync(join(folder, first ?? ""));
    const after = status(root);
    expect(after.err).toContain(
      `  restore the check facts '${first ?? ""}' of '${id}' from history where they were committed, and say in the record what they held: '${listFilesRecursive(folder)[0] ?? ""}' follows them and they are not in the folder`,
    );
    expect(after.code).toBe(0);
  });

  it("J-84 S2 a probe recorded by mistake fails a done change until check --probe marks it, and then status passes", async () => {
    const { root, commit } = repository();
    const id = "2026-10-16-letters";
    commit("done", { [ledger(id)]: record("done", [], QUICK_BODY) });
    const node = process.execPath;
    expect(await check(root, "--change", id, "--", node, "-e", "process.exit(1)")).toBe(1);
    expect(await check(root, "--change", id, "--", node, "-e", "")).toBe(0);
    expect(status(root).err).toContain("; error GL0404");
    const folder = recordsAt(root, "ledger", id, "checks");
    const [probe] = [...listFilesRecursive(folder)].sort();
    expect(await check(root, "--change", id, "--probe", probe ?? "")).toBe(0);
    const marked = status(root);
    expect(marked.err).not.toMatch(/GL0404|GL0451|GL0459/);
    expect(marked.code).toBe(0);
  });
});

describe("J-89 S1 the briefs on a real repository", () => {
  it("J-89 S1 status lists the brief greenline brief wrote, and a brief written by hand fails it with GL0408", () => {
    const { root, commit, write } = repository();
    const id = "2026-10-18-retry";
    commit("open the change", {
      [ledger(id)]: [
        "---",
        "mode: careful",
        "choice: accepted",
        'why: "retry the deadline"',
        "state: open",
        "---",
        "",
        "## frame",
        "x",
        "## plan",
        "- The retry stops at the deadline.",
        "",
      ].join("\n"),
    });
    const rec = new RecordingWriter();
    expect(
      runBriefCli(
        ["--change", id, "--step", "review", "--round", "1", "--intent", "Stop at the deadline."],
        rec.writer,
        { cwd: root, installation: () => ok(installation) },
      ),
    ).toBe(0);
    // The brief is a local file of the change's working folder (J-250, ruling 13).
    expect(rec.out).toBe(`${local(root, "work", id, "brief-review-1.md")}\n`);
    expect(rec.err).toContain("start the agent with this path and nothing else");
    const listed = status(root, "--change", id);
    expect(listed.code).toBe(0);
    expect(listed.out).toContain(
      "briefs greenline brief wrote: brief-review-1.md; the close names each, never by a link, since the tidy removes them",
    );
    expect(JSON.parse(status(root, "--json", "--change", id).out).changes.change.briefs).toEqual([
      { file: "brief-review-1.md", step: "review", round: 1 },
    ]);
    write(`work/${id}/brief-review-2.md`, "# The second reviewer's brief\n");
    const refused = status(root);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(
      `  the brief 'brief-review-2.md' of '${id}' carries no mark of greenline brief on its first line`,
    );
  });
});

describe("J-89 S2 the commits since the last recorded check on a real repository", () => {
  const node = process.execPath;
  const since = (root: string, id: string): SinceCheckView | null =>
    JSON.parse(status(root, "--json", "--change", id).out).changes.change.sinceCheck;

  it("J-89 S2 the short form records the open change's step, and the resume view counts the commits of code after it, the tested code's own commit and a record's left out", async () => {
    const { root, commit, write, git } = repository();
    const id = "2026-10-18-letters";
    commit("open the change\n\nGreenline-Change: 2026-10-18-letters", {
      [ledger(id)]: record("open", [], ["## frame", "x", "## plan", "x", ""]),
    });
    write("src/letter.ts", "l\n");
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    const [facts] = listFilesRecursive(recordsAt(root, "ledger", id, "checks"));
    expect(
      JSON.parse(readFileSync(recordsAt(root, "ledger", id, "checks", facts ?? ""), "utf8")).step,
    ).toBe("build");
    commit("add the letter\n\nGreenline-Change: 2026-10-18-letters", {});
    commit("the record\n\nGreenline-Change: 2026-10-18-letters", {
      [ledger(id)]: record(
        "open",
        [],
        ["## frame", "x", "## plan", "x", "## build", "the letter", ""],
      ),
    });
    expect(since(root, id)).toMatchObject({ kind: "counted", commits: 0 });
    expect(status(root, "--change", id).out).not.toContain("since the last recorded check");
    commit("add the fine\n\nGreenline-Change: 2026-10-18-letters", { "src/fine.ts": "f\n" });
    commit("add the stamp\n\nGreenline-Change: 2026-10-18-letters", { "src/stamp.ts": "s\n" });
    const resumed = status(root, "--change", id);
    expect(resumed.code).toBe(0);
    expect(resumed.out).toContain("  2 commits since the last recorded check, started ");
    expect(resumed.err).not.toContain("since the last recorded check");
    expect(since(root, id)).toMatchObject({ kind: "counted", commits: 2 });
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    expect(since(root, id)).toMatchObject({ kind: "counted", commits: 0 });
    git("checkout", "--quiet", "--detach", "HEAD~3");
    expect(since(root, id)).toMatchObject({ kind: "unknown" });
  });
});

describe("J-250 S1 a check is current while the code's tree is equal", () => {
  const node = process.execPath;
  const since = (root: string, id: string): SinceCheckView | null =>
    JSON.parse(status(root, "--json", "--change", id).out).changes.change.sinceCheck;

  it("keeps a check current after a rewrite that keeps the content, a squash's and a rebase's alike, and counts no commit since", async () => {
    const { root, commit, write, git } = repository();
    const id = "2026-11-23-letters";
    commit("open the change\n\nGreenline-Change: 2026-11-23-letters", {
      [ledger(id)]: record("open", [], ["## frame", "x", "## plan", "x", ""]),
    });
    write("src/letter.ts", "l\n");
    commit("add the letter\n\nGreenline-Change: 2026-11-23-letters", {});
    write("src/fine.ts", "f\n");
    commit("add the fine\n\nGreenline-Change: 2026-11-23-letters", {});
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    expect(since(root, id)).toMatchObject({ kind: "counted", commits: 0 });
    // The two commits squashed into one that holds the same tree: the commit the check ran on is gone.
    git("reset", "--soft", "HEAD~2");
    git(
      "commit",
      "--quiet",
      "-m",
      "add the letter and the fine\n\nGreenline-Change: 2026-11-23-letters",
    );
    expect(since(root, id)).toMatchObject({ kind: "counted", commits: 0 });
    const current = JSON.parse(status(root, "--json").out).changes.current[0].checks[0];
    expect(current).toMatchObject({ code: { kind: "final" } });
    // A commit of code after it moves it, and the count is not given where history cannot say.
    commit("add the stamp\n\nGreenline-Change: 2026-11-23-letters", { "src/stamp.ts": "s\n" });
    expect(since(root, id)).toMatchObject({ kind: "unknown" });
  });
});

describe("J-229 S1 the practice's files are not the code a check ran on", () => {
  const node = process.execPath;
  const id = "2026-11-10-find-by-year";

  /** A tree id that holds the practice's files: the working tree whole, as a check recorded before J-229 named it. */
  function treeBefore(root: string): string {
    const index = join(mkdtempSync(join(tmpdir(), "status-index-")), "index");
    cleanup.push(join(index, ".."));
    const env = { ...process.env, GIT_INDEX_FILE: index };
    const git = (...args: string[]): string =>
      execGit("git", args, { cwd: root, encoding: "utf8", env }).trim();
    git("add", "--all");
    return git("write-tree");
  }

  /** The one fact of the change's checks, its tree replaced by the tree given. */
  function rewriteTree(root: string, tree: string): void {
    const folder = recordsAt(root, "ledger", id, "checks");
    const [file] = listFilesRecursive(folder);
    const path = join(folder, file ?? "");
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.replace(/"tree": "[0-9a-f]+"/, `"tree": "${tree}"`));
  }

  it("a check run while a sync's files stand uncommitted reads on the final code once the change's code alone is committed, the run's close", async () => {
    const { root, commit, write, git } = repository();
    commit("open the change", { [ledger(id)]: record("open") });
    // What the sync left: the block and a skill rewritten, nothing of it committed.
    write("AGENTS.md", `${readFileSync(join(root, "AGENTS.md"), "utf8")}\nthe 0.2.0 block\n`);
    const skill = listFilesRecursive(join(root, ".agents", "skills"))[0] ?? "";
    write(join(".agents", "skills", skill), "the skill as 0.2.0 writes it\n");
    write("src/shelf.js", "export const findByYear = () => [];\n");
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    git("add", "src/shelf.js");
    git(
      "commit",
      "--quiet",
      "-m",
      "feat: find by year\n\nGreenline-Change: 2026-11-10-find-by-year",
    );
    const read = status(root);
    expect(read.err).not.toContain("GL0451");
    expect(read.out).not.toContain("the code moved after");
    // A commit of the installed files alone is no commit of code since the check; one of code is.
    const since = (): SinceCheckView | null =>
      JSON.parse(status(root, "--json", "--change", id).out).changes.change.sinceCheck;
    expect(since()).toMatchObject({ kind: "counted", commits: 0 });
    git("add", "AGENTS.md", ".agents");
    git("commit", "--quiet", "-m", "the installation, by hand");
    expect(since()).toMatchObject({ kind: "counted", commits: 0 });
    expect(JSON.parse(status(root, "--json").out).changes.current[0].checks[0]).toMatchObject({
      code: { kind: "final" },
    });
    // A file of the code edited after the check still moves it, named alone.
    write("src/shelf.js", "export const findByYear = () => [1];\n");
    const line = status(root)
      .err.split("\n")
      .find((entry) => entry.includes("GL0451"));
    expect(line).toContain("the code moved after it last ran, src/shelf.js changed");
    expect(line).not.toContain(".agents/");
    expect(line).not.toContain("AGENTS.md");
  });

  it("a fact recorded before this version, its tree holding the practice's files, reads as moved once with the sentence that says why, and a rerun settles it", async () => {
    const { root, commit } = repository();
    commit("open the change", { [ledger(id)]: record("open") });
    commit("feat: find by year\n\nGreenline-Change: 2026-11-10-find-by-year", {
      "src/shelf.js": "export const findByYear = () => [];\n",
    });
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    rewriteTree(root, treeBefore(root));
    const moved = status(root);
    expect(moved.err).toMatch(
      /the code moved after it last ran, no file of the code differs \(counted from [0-9a-f]{12}\): the run's tree held files no commit of the code holds, as a check recorded before this version or a run on uncommitted work leaves it; warning GL0451/,
    );
    expect(status(root, "--change", id).out).toMatch(
      /^ {6}the code moved after it: no file of the code differs \(counted from [0-9a-f]{12}\): the run's tree held files no commit of the code holds/m,
    );
    // The words name no practice file.
    expect(moved.err.split("; warning GL0451")[0]).not.toContain("AGENTS.md");
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    const settled = status(root);
    expect(settled.err).not.toContain("GL0451");
    expect(settled.out).not.toContain("the code moved after");
  });
});

describe("J-292 ruling 3 a check stands across the team install where no file of the code changed (j287c-personal-install note 2)", () => {
  const node = process.execPath;
  const id = "2026-11-30-find-by-year";

  /** One CLI run in the repository. */
  function cli(root: string, ...args: string[]): Run {
    const rec = new RecordingWriter();
    const code = runCli(args, rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installation,
      environment: {},
    });
    return { code, out: rec.out, err: rec.err };
  }

  /** The change's one check fact's file, as `greenline check` wrote it. */
  function factPath(root: string): string {
    const folder = recordsAt(root, "ledger", id, "checks");
    return join(folder, listFilesRecursive(folder)[0] ?? "");
  }

  /** The change's one check fact, read by the facts' own parser. */
  function fact(root: string): CheckFacts {
    const read = parseFacts(readFileSync(factPath(root), "utf8"), factPath(root));
    if (read._tag === "err") throw new Error(JSON.stringify(read.error.issues));
    return read.value;
  }

  /**
   * A repository whose team tracks AGENTS.md, greenline installed for this
   * clone alone, a change open with its code committed and its check run
   * on that code.
   */
  async function checkedOnPersonal(): Promise<Repository> {
    const root = mkdtempSync(join(tmpdir(), "status-personal-"));
    cleanup.push(root);
    const git = (...args: string[]): string =>
      execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
        cwd: root,
        encoding: "utf8",
      }).trim();
    git("init", "--quiet");
    const write = (path: string, text: string): void => {
      const place = placeIn(root, path);
      mkdirSync(join(place, ".."), { recursive: true });
      writeFileSync(place, text);
    };
    const commit = (message: string, files: Readonly<Record<string, string>>): void => {
      for (const [path, text] of Object.entries(files)) write(path, text);
      git("add", "--all");
      git("commit", "--quiet", "-m", message);
    };
    commit("the team's code", { "a.txt": "a\n", "AGENTS.md": "# The team's agents\n" });
    const installed = cli(root, "init", "--personal", "--yes");
    expect(installed.code, installed.err).toBe(0);
    commit("open the change", { [ledger(id)]: record("open") });
    commit(`feat: find by year\n\nGreenline-Change: ${id}`, {
      "src/shelf.js": "export const findByYear = () => [];\n",
    });
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    return { root, git, commit, write };
  }

  // SAFETY: --json prints the envelope the output contract owns; the verdict read is asserted.
  const verdict = (root: string): CodeVerdict =>
    JSON.parse(status(root, "--json").out).changes.current[0].checks[0].code as CodeVerdict;

  it("records in the check's fact the key of the practice files its code's tree left out", async () => {
    const { root } = await checkedOnPersonal();
    expect(fact(root).practice).toMatch(/^[0-9a-f]{16}$/);
    expect(verdict(root)).toEqual({ kind: "final" });
  });

  it("reads the check on the final code after init --team, where no file of the code changed", async () => {
    const { root } = await checkedOnPersonal();
    const team = cli(root, "init", "--team");
    expect(team.code, team.err).toBe(0);
    // The team's install wrote its block into the tracked AGENTS.md, a practice file under the team's layout alone.
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toContain("greenline:managed begin");
    expect(fact(root).practice).not.toBe("");
    const read = status(root);
    expect(read.err).not.toContain("GL0451");
    expect(read.out).not.toContain("the code moved after");
    expect(verdict(root)).toEqual({ kind: "final" });
    expect(
      JSON.parse(status(root, "--json", "--change", id).out).changes.change.sinceCheck,
    ).toMatchObject({ kind: "counted", commits: 0 });
  });

  it("still reads the check as moved after init --team where a file of the code changed, naming it alone", async () => {
    const { root, write } = await checkedOnPersonal();
    expect(cli(root, "init", "--team").code).toBe(0);
    write("src/shelf.js", "export const findByYear = () => [1];\n");
    const line = status(root)
      .err.split("\n")
      .find((entry) => entry.includes("GL0451"));
    expect(line).toContain("the code moved after it last ran, src/shelf.js changed");
    expect(line).not.toContain("AGENTS.md");
  });

  it("reads an open change's check run on uncommitted code on the final code after init --team, and after the code is committed", async () => {
    const root = mkdtempSync(join(tmpdir(), "status-personal-"));
    cleanup.push(root);
    const git = (...args: string[]): string =>
      execGit("git", ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args], {
        cwd: root,
        encoding: "utf8",
      }).trim();
    git("init", "--quiet");
    const write = (path: string, text: string): void => {
      const place = placeIn(root, path);
      mkdirSync(join(place, ".."), { recursive: true });
      writeFileSync(place, text);
    };
    write("a.txt", "a\n");
    write("AGENTS.md", "# The team's agents\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "the team's code");
    expect(cli(root, "init", "--personal", "--yes").code).toBe(0);
    write(ledger(id), record("open"));
    // The code written and checked before any commit holds it.
    write("src/shelf.js", "export const findByYear = () => [];\n");
    expect(await check(root, "--", node, "-e", "")).toBe(0);
    expect(cli(root, "init", "--team").code).toBe(0);
    const read = status(root);
    expect(read.err).not.toContain("GL0451");
    expect(verdict(root)).toEqual({ kind: "final" });
    git("add", "src/shelf.js");
    git("commit", "--quiet", "--no-verify", "-m", `feat: find by year\n\nGreenline-Change: ${id}`);
    expect(status(root).err).not.toContain("GL0451");
    expect(verdict(root)).toEqual({ kind: "final" });
    // A file of the code changed after the check still moves it.
    write("src/shelf.js", "export const findByYear = () => [2];\n");
    expect(status(root).err).toContain("src/shelf.js changed");
  });

  it("reads a fact that records no key under the practice files as they stand, so it reads as moved after init --team", async () => {
    const { root } = await checkedOnPersonal();
    // A fact as one written before records no key.
    writeFileSync(factPath(root), serializeFacts({ ...fact(root), practice: undefined }));
    expect(readFileSync(factPath(root), "utf8")).not.toContain('"practice"');
    expect(cli(root, "init", "--team").code).toBe(0);
    expect(status(root).err).toContain("GL0451");
  });
});

describe("J-229 S1 the resume view prints the lacking line", () => {
  const id = "2026-11-10-find-by-year";
  // The record of j217c-workspace-010 as 0.1.0 left it at its build: no yes, ground, agent or floors line.
  const older = (state: string): string =>
    [
      "---",
      "mode: regular",
      "choice: accepted",
      'why: "The desk needs the books published in a range of years, oldest first."',
      `state: ${state}`,
      'next: "build: the owner reads the red tests, then write findByYear and run npm test through greenline check"',
      "---",
      "",
      "## frame",
      "",
      "The ask.",
      "",
    ].join("\n");

  it("prints the line for the run's 0.1.0 record, the yes apart and the older form named, and none for a done record", () => {
    const { root, commit } = repository();
    commit("open the change", { [ledger(id)]: older("open") });
    const resumed = status(root, "--change", id);
    expect(resumed.code).toBe(0);
    expect(resumed.out).toMatch(
      /^record lacks: floors, ground and agent now; .*; the yes now, the owner's words that answered your proposal, never yours: .*; the record has no line at all for floors, ground and agent, the form of a record written before this version: the owner's two ways are to complete it as ordinary work, or to close the change and open it again$/m,
    );
    // The plain status prints the same line, from the same reader.
    const plain = status(root)
      .out.split("\n")
      .find((line) => line.startsWith("record lacks:"));
    expect(resumed.out.split("\n")).toContain(plain);
    commit("close it", { [ledger(id)]: older("done") });
    expect(status(root, "--change", id).out).not.toContain("record lacks:");
  });
});
