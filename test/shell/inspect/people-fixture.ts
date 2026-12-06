/**
 * The viewer's world of other people (J-256, ruling 17): one code remote
 * and one artifacts remote on disk, and three machines, each with a
 * greenline home of its own. Ann's checkout, the one the viewer serves, is
 * on `feature` with a change whose commits stand in each of the five
 * states, beside a change that landed on `main`; Bexley, who claimed the
 * handle `bexq`, holds the twin claim of `quota-zz` with an open change and
 * wrote a decision on the artifacts' `main` that Ann's checkout has not been
 * told; and Cal's claim of `old-export` has not moved for days, so it reads
 * as stale. Ann has claimed no handle. A fourth machine, alone, names no
 * remote and has no picture. Markers stand in each place a page must not
 * show: another person's record text, an unsaved edit, a record with no
 * yes, the store's local folder and a personal setting. Nothing reaches a
 * network, and every home is the fixture's own.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { ok } from "../../../src/commons/result.ts";
import type { CliEnvironment } from "../../../src/shell/cli/command-environment.ts";
import { runHandleCli } from "../../../src/shell/cli/people.ts";
import { runAttachCli, runFetchCli, runSendCli } from "../../../src/shell/cli/remote.ts";
import { bindCommit } from "../../../src/shell/binder.ts";
import { readyRecords } from "../../../src/shell/save.ts";
import { workspaceSettings } from "../../../src/shell/settings.ts";
import { storeFolderPath } from "../../../src/shell/store.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import { bindCommitTo, nextCommand } from "../../helpers/bindings.ts";
import { saveUnchecked, secondClone, writeRecords } from "../../helpers/records.ts";
import { runOn } from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  firstMachine,
  git,
  on,
  otherMachine,
  storeOf,
  world,
  type Machine,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/** The change whose commits stand in each of the five states. */
export const LIMITS = "2026-11-25-shelf-limits";
/** The change that landed on `main`. */
export const SEARCH = "2026-11-24-shelf-search";
/** Ann's change with no yes, which a send holds back. */
export const DRAFT = "2026-11-25-shelf-draft";
/** The record both of the alone machine's twins changed apart, which leaves them unmerged. */
export const SHARED = "2026-11-23-shelf-shared";
/** Bexley's open change on the twin of `quota-zz`. */
export const QUOTA = "2026-11-25-shelf-quota";

/** The words planted where no page may show them, each its own. */
export const MARKERS = {
  /** A line of Bexley's record. */
  another: "Bexley's private reasoning ZQ7XK about the quota.",
  /** A line Ann wrote into her record and never saved. */
  unsaved: "An unsaved thought VW3PL not yet on the twin.",
  /** A line of Ann's record that has no owner's yes. */
  noYes: "A draft with no yes MN5RT behind it.",
  /** A file of the store's local folder. */
  local: "A local note QL9DD that never leaves the machine.",
  /** A personal setting, the garden executable's path. */
  personal: "/opt/personal-garden-HX4KB/garden",
} as const;

/** Bexley's names, none of which an export may hold. */
export const BEXLEY = { name: "Bexley Quorn", handle: "bexq", branch: "quota-zz" } as const;

/** The machines of the world, the commits of each state, and the folder its homes stand in. */
export interface PeopleWorld {
  readonly dir: string;
  readonly ann: Machine;
  /** Ann's second clone on feature, on its holding twin while the first holds the branch's twin. */
  readonly second: Machine;
  readonly bex: Machine;
  readonly cal: Machine;
  readonly alone: Machine;
  readonly commits: Readonly<Record<"bound" | "late" | "guess" | "raw" | "loose", string>>;
  /** The environment a viewer of a machine reads under. */
  readonly env: (machine: Machine) => CliEnvironment;
}

/** A change's record, with the owner's yes quoted or without it, its frame saying the words given. */
export function shelfRecord(
  id: string,
  options: {
    readonly yes: boolean;
    readonly state?: string;
    readonly words?: string;
    readonly lines?: readonly string[];
  },
): string {
  return [
    "---",
    "mode: quick",
    `state: ${options.state ?? "open"}`,
    ...(options.lines ?? []),
    `why: "the change ${id}"`,
    "choice: accepted",
    ...(options.yes ? ['yes: "Yes, go ahead"'] : []),
    "---",
    "",
    "## frame",
    "",
    options.words ?? `the prose of ${id}`,
    "",
  ].join("\n");
}

/** A code commit at a time of its own, a second apart from the last, so late binding reads its order. */
function commitAt(machine: Machine, file: string, message: string, at: number): string {
  writeFileSync(join(machine.root, file), `${file}\n`);
  git(machine.root, "add", file);
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Ann Lee",
      "-c",
      "user.email=ann@example.com",
      "commit",
      "--quiet",
      "-m",
      message,
    ],
    {
      cwd: machine.root,
      env: {
        ...process.env,
        GIT_COMMITTER_DATE: `${String(at)} +0000`,
        GIT_AUTHOR_DATE: `${String(at)} +0000`,
      },
    },
  );
  return git(machine.root, "rev-parse", "HEAD").trim();
}

/** A commit that arrived on the branch by git's plumbing, as by a pull: none of this checkout's making. */
function arrive(machine: Machine, file: string, message: string, at: number): string {
  const env = {
    ...process.env,
    GIT_INDEX_FILE: join(machine.root, ".git", "arrive.index"),
    GIT_COMMITTER_DATE: `${String(at)} +0000`,
    GIT_AUTHOR_DATE: `${String(at)} +0000`,
  };
  const run = (args: readonly string[], input?: string): string =>
    execFileSync("git", ["-c", "user.name=Ann Lee", "-c", "user.email=ann@example.com", ...args], {
      cwd: machine.root,
      env,
      encoding: "utf8",
      input,
    }).trim();
  run(["read-tree", "HEAD"]);
  const blob = run(["hash-object", "-w", "--stdin"], `${file}\n`);
  run(["update-index", "--add", "--cacheinfo", `100644,${blob},${file}`]);
  const commit = run(["commit-tree", run(["write-tree"]), "-p", "HEAD", "-m", message]);
  run(["update-ref", "HEAD", commit]);
  git(machine.root, "reset", "--quiet", "--hard", "HEAD");
  return commit;
}

/** The records folder made to follow the code's branch, as a command's follow does. */
function ready(machine: Machine): void {
  on(machine, () => {
    const manifest = workspaceSettings(machine.root);
    if (manifest === undefined) throw new Error("the settings do not read");
    const done = readyRecords({
      root: machine.root,
      manifest,
      line: () => fixtureInstallation().modes,
      installation: () => fixtureInstallation(),
    });
    if (done._tag === "err") throw done.error;
  });
}

/** Save a record on a machine's current twin, unchecked, as a commit where no hook ran saves it. */
function saveRecord(machine: Machine, path: string, text: string): void {
  on(machine, () => {
    writeRecords(machine.root, path, text);
    saveUnchecked(machine.root);
  });
}

/** A person's own `greenline handle <name>`, typed, in their terminal. */
function claimHandle(machine: Machine, name: string): void {
  const writer = new RecordingWriter();
  const code = on(machine, () =>
    runHandleCli([name], writer.writer, { cwd: machine.root, environment: {} }),
  );
  if (code !== 0) throw new Error(`greenline handle: ${writer.err}`);
}

/** A remote command on a machine that must succeed. */
function must(
  machine: Machine,
  run: Parameters<typeof runOn>[1],
  argv: readonly string[] = [],
): void {
  const ran = runOn(machine, run, argv);
  if (ran.code !== 0) throw new Error(`${ran.err}${ran.out}`);
}

/**
 * The world of ruling 17's look, under a folder the caller removes, or keeps.
 * @param dirs the caller's folders, which its teardown removes
 * @returns the world
 */
export function peopleWorld(dirs: string[]): PeopleWorld {
  const at = world(dirs);
  const ann = firstMachine(at, "ann");
  artifactsFrom(at, ann);
  const bex = otherMachine(at, "bex");
  const cal = otherMachine(at, "cal");
  git(ann.root, "config", "user.name", "Ann Lee");
  git(bex.root, "config", "user.name", BEXLEY.name);
  git(cal.root, "config", "user.name", "Cal Moss");
  for (const machine of [ann, bex, cal]) must(machine, runAttachCli, ["--same-readers"]);
  claimHandle(bex, BEXLEY.handle);
  must(bex, runSendCli);
  // Ann's first fetch takes the artifacts' main as the start of what the book gains.
  must(ann, runFetchCli);

  // A change that landed: its commit bound on its branch, the branch merged into main.
  // The commits before the change of the five states opened stand an hour back, those after it minutes ahead.
  const now = Math.floor(Date.now() / 1000);
  const start = now - 3600;
  git(ann.root, "switch", "--quiet", "-c", "search");
  ready(ann);
  saveRecord(ann, `ledger/${SEARCH}.md`, shelfRecord(SEARCH, { yes: true }));
  commitAt(ann, "search.js", "Search the shelf by title", start + 10);
  on(ann, () => bindCommitTo(ann.root, SEARCH));
  saveRecord(ann, `ledger/${SEARCH}.md`, shelfRecord(SEARCH, { yes: true, state: "done" }));
  git(ann.root, "switch", "--quiet", "main");
  ready(ann);
  git(ann.root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'search'", "search");
  ready(ann);

  // The change of the five states, on feature, its twin cut from main.
  git(ann.root, "switch", "--quiet", "-c", "feature");
  ready(ann);
  // Raw: made before the change opened, so nothing ties it.
  const raw = commitAt(ann, "readme.txt", "Fix a typo in the README", start + 100);
  // Its frame names a path of this machine, which an export writes as words.
  saveRecord(
    ann,
    `ledger/${LIMITS}.md`,
    shelfRecord(LIMITS, { yes: true, words: `the prose of ${LIMITS}, built in ${ann.root}` }),
  );
  // Bound by its binder's record commit, as prepare-commit-msg makes it.
  writeFileSync(join(ann.root, "limits.test.js"), "test\n");
  git(ann.root, "add", "limits.test.js");
  const binding = on(ann, () =>
    bindCommit(
      ann.root,
      { id: LIMITS, owner: LIMITS, via: "open", trailers: [LIMITS] },
      "feature",
      {},
    ),
  );
  if (binding === undefined) throw new Error("the binder bound nothing");
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Ann Lee",
      "-c",
      "user.email=ann@example.com",
      "commit",
      "--quiet",
      "-m",
      `Add the limit's test\n\nGreenline-Record: ${binding.record}`,
    ],
    {
      cwd: ann.root,
      env: {
        ...process.env,
        GIT_COMMITTER_DATE: `${String(now + 60)} +0000`,
        GIT_AUTHOR_DATE: `${String(now + 60)} +0000`,
      },
    },
  );
  const bound = git(ann.root, "rev-parse", "HEAD").trim();
  // Late: made here with no binding, bound at the next command; a guess: arrived, tied by branch and time.
  const late = commitAt(ann, "limits.js", "Refuse a shelf past its limit", now + 120);
  const guess = arrive(ann, "count.js", "Count the shelf's items", now + 180);
  on(ann, () => nextCommand(ann.root));
  // Loose: it names a record commit this store does not hold.
  const loose = commitAt(
    ann,
    "config.js",
    `Name the limit in the config\n\nGreenline-Record: ${"e".repeat(40)}`,
    now + 240,
  );
  // A change with no owner's yes, saved once the commits are tied, so it opened none of them.
  // Stopped, so the branch's one open change stays the five states' own.
  saveRecord(
    ann,
    `ledger/${DRAFT}.md`,
    shelfRecord(DRAFT, {
      yes: false,
      state: "stopped",
      lines: ['stopped: "Stop it here for now"'],
      words: MARKERS.noYes,
    }),
  );
  must(ann, runSendCli);

  // Bexley's open change on the twin of quota-zz, its record's words his alone, and a decision on main.
  git(bex.root, "switch", "--quiet", "-c", BEXLEY.branch);
  writeFileSync(join(bex.root, "shelf.js"), "export const quota = 9;\n");
  ready(bex);
  saveRecord(bex, `ledger/${QUOTA}.md`, shelfRecord(QUOTA, { yes: true, words: MARKERS.another }));
  must(bex, runSendCli);
  git(bex.root, "switch", "--quiet", "main");
  ready(bex);
  saveRecord(bex, "DECISIONS.md", "# Decisions\n\n- Shelves hold at most 200 items.\n");
  must(bex, runSendCli);
  // Cal's claim of old-export, which then stands still.
  git(cal.root, "switch", "--quiet", "-c", "old-export");
  ready(cal);
  saveRecord(
    cal,
    `ledger/2026-11-10-old-export.md`,
    shelfRecord("2026-11-10-old-export", { yes: true }),
  );
  must(cal, runSendCli);
  must(ann, runFetchCli);
  // The claim this machine first saw move days ago reads as stale: the index's own time of it moved back.
  const index = storeFolderPath(storeOf(ann), "others");
  const others = z
    .looseObject({ claims: z.array(z.looseObject({ branch: z.string(), seen: z.string() })) })
    .parse(JSON.parse(readFileSync(index, "utf8")));
  for (const claim of others.claims)
    if (claim.branch === "old-export")
      claim.seen = new Date(Date.now() - 5 * 24 * 3_600_000).toISOString();
  writeFileSync(index, `${JSON.stringify(others, null, 2)}\n`);

  // What no page may show of Ann's: an unsaved edit, a file of the local folder and a personal setting.
  on(ann, () =>
    writeRecords(
      ann.root,
      `ledger/${LIMITS}.md`,
      shelfRecord(LIMITS, { yes: true, words: `the prose of ${LIMITS}\n\n${MARKERS.unsaved}` }),
    ),
  );
  writeFileSync(storeFolderPath(storeOf(ann), "local", "marker.txt"), `${MARKERS.local}\n`);
  writeFileSync(
    join(ann.home, "settings.json"),
    `${JSON.stringify({ format: 1, default: { garden: MARKERS.personal }, codebases: {} }, null, 2)}\n`,
  );

  // A second clone of Ann's on feature, whose twin Ann's first checkout holds, so it writes on its holding twin.
  const second = on(ann, () => secondClone(ann.root, "feature"));
  dirs.push(dirname(second));
  git(second, "config", "user.name", "Ann Lee");

  // A machine alone: no remote named, so no picture, and no handle claimed; and a pair of twins left unmerged.
  const alone = firstMachine(world(dirs), "alone");
  saveRecord(alone, `ledger/${SHARED}.md`, shelfRecord(SHARED, { yes: true }));
  const changeOn = (id: string, file: string, at: number): void => {
    saveRecord(alone, `ledger/${id}.md`, shelfRecord(id, { yes: true }));
    commitAt(alone, file, `the work of ${id}`, at);
    on(alone, () => bindCommitTo(alone.root, id));
  };
  git(alone.root, "switch", "--quiet", "-c", "other");
  ready(alone);
  on(alone, () =>
    writeRecords(
      alone.root,
      `ledger/${SHARED}.md`,
      shelfRecord(SHARED, { yes: true, words: "by its title" }),
    ),
  );
  changeOn("2026-11-24-shelf-other", "other.js", now - 600);
  git(alone.root, "switch", "--quiet", "main");
  ready(alone);
  git(alone.root, "switch", "--quiet", "-c", "feature");
  ready(alone);
  on(alone, () =>
    writeRecords(
      alone.root,
      `ledger/${SHARED}.md`,
      shelfRecord(SHARED, { yes: true, words: "by its year" }),
    ),
  );
  changeOn(LIMITS, "limits.js", now - 300);
  git(alone.root, "merge", "--quiet", "--no-ff", "-m", "merge other", "other");
  ready(alone);

  const env = (machine: Machine): CliEnvironment => ({
    cwd: machine.root,
    version: "0.0.0-test",
    installation: fixtureInstallation(),
    environment: {},
  });
  void ok;
  return {
    dir: at.dir,
    ann,
    second: { ...ann, name: "ann-second", root: second },
    bex,
    cal,
    alone,
    commits: { bound, late, guess, raw, loose },
    env,
  };
}
