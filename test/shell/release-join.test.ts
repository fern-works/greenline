/**
 * A removed clone's saves join the branch's twin at its release (J-296,
 * rulings 2 to 4; the runs j294c-two-clones and j295t-two-clonesb): the
 * release of a dead checkout reads its holding note before it forgets the
 * checkout, and where its holding twin holds saves the branch's twin lacks,
 * the branch's twin moves forward to them or merges them, a live folder on
 * it brought to the new tip, before the note and the rest are pruned. A
 * holding twin placed for `main` joins `main`; a branch's twin that no
 * longer stands is cut from the holding twin; a refused merge keeps the
 * holding twin and its note and names the pair where a checkout on the
 * branch's twin reads it; with no note nothing joins; a release killed
 * before its join joins at the next command. The status on the base names
 * an open change whose record stands on another twin.
 */
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { openingText } from "../../src/shell/records.ts";
import { recordsOwed } from "../../src/shell/records-owed.ts";
import { recordsHere } from "../../src/shell/store.ts";
import { unmergedTwins } from "../../src/shell/unmerged.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { startSaveEntry } from "../helpers/cli.ts";
import { readRecords, save, secondClone, writeRecords } from "../helpers/records.ts";
import {
  git,
  onTwin,
  parentsOf,
  ready,
  record,
  settle,
  storeOfRoot,
  tip,
  workspace as made,
} from "../helpers/settle.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const workspace = (): string => made(dirs);

const ID = "2026-12-02-find-by-year";
const BRANCH = `greenline/${ID}`;
const TWIN = `twin/${BRANCH}`;
const FILE = `ledger/${ID}.md`;
const PLAN = `plans/${ID}/plan.md`;

/** The checkout's name in the store. */
function nameOf(root: string): string {
  const name = recordsHere(root)?.name;
  if (name === undefined) throw new Error(`${root} has no records folder`);
  return name;
}

/** The store's map of checkouts' names. */
function mapped(store: string): readonly string[] {
  try {
    return Object.keys(
      z
        .record(z.string(), z.string())
        .parse(JSON.parse(readFileSync(join(store, "local", "checkouts.json"), "utf8"))),
    );
  } catch {
    return [];
  }
}

/** Whether one commit of the store holds another. */
function holds(store: string, tipAt: string | undefined, commit: string | undefined): boolean {
  if (tipAt === undefined || commit === undefined) return false;
  return (
    spawnSync("git", [
      "--git-dir",
      join(store, "repo.git"),
      "merge-base",
      "--is-ancestor",
      commit,
      tipAt,
    ]).status === 0
  );
}

/**
 * The run's shape: the first clone holds the change's branch, its record
 * saved there open; a second clone of the branch saves the change's plan
 * and its record, edited, on its holding twin; the first clone moves to
 * `main`, unless told to stay; the second clone is removed.
 */
function twoClones(options: { readonly stay?: boolean; readonly firstSaves?: boolean } = {}) {
  const first = workspace();
  git(first, "switch", "--quiet", "-c", BRANCH);
  ready(first);
  writeRecords(first, FILE, record(ID));
  expect(save(first).code).toBe(0);
  const second = secondClone(first, BRANCH);
  dirs.push(dirname(second));
  const name = nameOf(second);
  const holding = `detached/${name}`;
  writeRecords(second, PLAN, "# the plan\n");
  writeRecords(second, FILE, record(ID, " by its year"));
  const saved = save(second);
  expect(saved.code, saved.err).toBe(0);
  if (options.firstSaves === true) {
    writeRecords(first, `ledger/${ID}/notes.md`, "the first clone's note\n");
    expect(save(first).code).toBe(0);
  }
  const store = storeOfRoot(first);
  const own = tip(first, holding);
  expect(own).toBeDefined();
  expect(onTwin(first, TWIN, PLAN)).toBeUndefined();
  if (options.stay !== true) {
    git(first, "switch", "--quiet", "main");
    ready(first);
  }
  return { first, second, name, holding, store, own };
}

describe(
  "J-296 a removed clone's saves join the branch's twin at its release (rulings 2 and 3)",
  { timeout: 120_000 },
  () => {
    it("moves the branch's twin forward to the holding twin's saves before it prunes the dead checkout, and the holding twin and its note go (the run j294c-two-clones)", () => {
      const { first, second, name, holding, store, own } = twoClones();
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      expect(onTwin(first, TWIN, PLAN)).toBe("# the plan\n");
      expect(onTwin(first, TWIN, FILE)).toBe(record(ID, " by its year"));
      expect(holds(store, tip(first, TWIN), own)).toBe(true);
      // A move forward, no merge.
      expect(parentsOf(first, TWIN)).toHaveLength(1);
      expect(tip(first, holding)).toBeUndefined();
      expect(existsSync(join(store, "local", "holding", name))).toBe(false);
      expect(mapped(store)).not.toContain(name);
      expect(existsSync(join(store, "records", name))).toBe(false);
    });

    it("merges the holding twin's saves where the branch's twin moved since, keeping both", () => {
      const { first, second, holding } = twoClones({ firstSaves: true });
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      expect(parentsOf(first, TWIN)).toHaveLength(2);
      expect(onTwin(first, TWIN, PLAN)).toBe("# the plan\n");
      expect(onTwin(first, TWIN, `ledger/${ID}/notes.md`)).toBe("the first clone's note\n");
      expect(tip(first, holding)).toBeUndefined();
    });

    it("brings a live folder on the branch's twin to the new tip, where the first clone never left the branch", () => {
      const { first, second, holding } = twoClones({ stay: true });
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      expect(onTwin(first, TWIN, PLAN)).toBe("# the plan\n");
      expect(readRecords(first, PLAN)).toBe("# the plan\n");
      expect(readRecords(first, FILE)).toBe(record(ID, " by its year"));
      expect(tip(first, holding)).toBeUndefined();
    });

    it("cuts the branch's twin from the holding twin where it no longer stands", () => {
      const { first, second, holding, store, own } = twoClones();
      const removed = spawnSync(
        "git",
        ["--git-dir", join(store, "repo.git"), "update-ref", "-d", `refs/heads/${TWIN}`],
        // The twin goes as the clean-up removes it, by greenline's writer.
        { encoding: "utf8", env: { ...process.env, GREENLINE_WRITER: "1" } },
      );
      expect(removed.stderr).toBe("");
      expect(tip(first, TWIN)).toBeUndefined();
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      expect(holds(store, tip(first, TWIN), own)).toBe(true);
      expect(onTwin(first, TWIN, PLAN)).toBe("# the plan\n");
      expect(tip(first, holding)).toBeUndefined();
    });

    it("joins nothing with no holding note, and the holding twin stays", () => {
      const { first, second, name, holding, own } = twoClones();
      rmSync(join(storeOfRoot(first), "local", "holding", name));
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      expect(onTwin(first, TWIN, PLAN)).toBeUndefined();
      expect(tip(first, holding)).toBe(own);
    });

    it("keeps the holding twin and its note where the merge is refused, names the pair on the branch's twin, and a settle there joins them", () => {
      const first = workspace();
      git(first, "switch", "--quiet", "-c", BRANCH);
      ready(first);
      writeRecords(first, FILE, record(ID));
      expect(save(first).code).toBe(0);
      const second = secondClone(first, BRANCH);
      dirs.push(dirname(second));
      const name = nameOf(second);
      const holding = `detached/${name}`;
      writeRecords(second, FILE, record(ID, " by its year"));
      expect(save(second).code).toBe(0);
      writeRecords(first, FILE, record(ID, " by its title"));
      expect(save(first).code).toBe(0);
      const theirs = tip(first, TWIN);
      git(first, "switch", "--quiet", "main");
      ready(first);
      const store = storeOfRoot(first);
      const own = tip(first, holding);
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      // The release went on: the checkout is forgotten and its folder gone.
      expect(mapped(store)).not.toContain(name);
      expect(existsSync(join(store, "records", name))).toBe(false);
      // Nothing joined: the branch's twin as it was, the holding twin, its note and the pair kept.
      expect(tip(first, TWIN)).toBe(theirs);
      expect(tip(first, holding)).toBe(own);
      expect(readFileSync(join(store, "local", "holding", name), "utf8").trim()).toBe(TWIN);
      expect(unmergedTwins(store)[holding]).toEqual([{ with: TWIN, files: [FILE], by: "holding" }]);
      // A checkout on the branch's twin reads the pair, and settles it there.
      git(first, "switch", "--quiet", BRANCH);
      ready(first);
      expect(openingText(first, undefined)).toContain(
        `twin: ${holding} and ${TWIN} are left unmerged: both changed ${FILE}`,
      );
      const merged = record(ID, " by its title and by its year");
      writeRecords(first, FILE, merged);
      expect(save(first).code).toBe(0);
      const before = tip(first, TWIN);
      const run = settle(first, [FILE]);
      expect(run.err).toBe("");
      expect(parentsOf(first, TWIN)).toEqual([before, own]);
      expect(onTwin(first, TWIN, FILE)).toBe(merged);
      // The clean-up at the next follow the code owes removes the holding twin the branch's twin now holds, and its note.
      git(first, "commit", "--quiet", "--allow-empty", "-m", "the next commit");
      ready(first);
      expect(tip(first, holding)).toBeUndefined();
      expect(existsSync(join(store, "local", "holding", name))).toBe(false);
      expect(openingText(first, undefined)).not.toContain("left unmerged");
    });

    it("keeps the pair where a folder on the branch's twin holds the file unsaved, so a forward move is refused, and the next follow keeps it named (the falsifier's C2)", () => {
      const { first, second, name, holding, store, own } = twoClones({ stay: true });
      const theirs = tip(first, TWIN);
      writeRecords(first, FILE, record(ID, " by its title"));
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      expect(tip(first, TWIN)).toBe(theirs);
      expect(tip(first, holding)).toBe(own);
      expect(existsSync(join(store, "local", "holding", name))).toBe(true);
      expect(unmergedTwins(store)[holding]).toEqual([{ with: TWIN, files: [FILE], by: "holding" }]);
      git(first, "commit", "--quiet", "--allow-empty", "-m", "the next commit");
      ready(first);
      expect(unmergedTwins(store)[holding]).toEqual([{ with: TWIN, files: [FILE], by: "holding" }]);
      expect(openingText(first, undefined)).toContain(
        `twin: ${holding} and ${TWIN} are left unmerged: both changed ${FILE}`,
      );
    });

    it("joins at the next command a release killed before its join whose worktree git pruned since (the review's F1)", async () => {
      const { first, second, name, holding, store } = twoClones();
      rmSync(dirname(second), { recursive: true, force: true });
      const killed = await startSaveEntry(first, ["follow"], {
        env: { GREENLINE_WRITER_STOP_AT: "release-kept" },
      });
      expect(killed.signal, killed.err).toBe("SIGKILL");
      // Another release or a folder's build prunes the moved folder's worktree meanwhile.
      spawnSync("git", ["--git-dir", join(store, "repo.git"), "worktree", "prune"]);
      expect(existsSync(join(store, "repo.git", "worktrees", name))).toBe(false);
      const again = await startSaveEntry(first, ["follow"]);
      expect(again.code, again.err).toBe(0);
      expect(onTwin(first, TWIN, PLAN)).toBe("# the plan\n");
      expect(tip(first, holding)).toBeUndefined();
      expect(existsSync(join(store, "local", "holding", name))).toBe(false);
      expect(mapped(store)).not.toContain(name);
    });

    it("joins a removed clone's saves past a dead holder of the branch's twin whose own release stopped, reading no file of its folder moved aside as unsaved (the second falsifier's C1)", () => {
      const { first, second, name, holding, store } = twoClones({ stay: true });
      const third = secondClone(first, "main");
      dirs.push(dirname(third));
      // The first clone, holder of the branch's twin, is removed too, and its release stops: a file of its folder cannot be read.
      const folder = recordsHere(first)?.folder ?? "";
      const locked = join(folder, "plans", "locked.md");
      writeRecords(first, "plans/locked.md", "unreadable\n");
      chmodSync(locked, 0o000);
      const aside = join(
        store,
        "local",
        "aside",
        `released-${nameOf(first)}`,
        "plans",
        "locked.md",
      );
      try {
        rmSync(first, { recursive: true, force: true });
        rmSync(dirname(second), { recursive: true, force: true });
        ready(third);
        expect(onTwin(third, TWIN, PLAN)).toBe("# the plan\n");
        expect(onTwin(third, TWIN, FILE)).toBe(record(ID, " by its year"));
        expect(tip(third, holding)).toBeUndefined();
        expect(unmergedTwins(store)[holding]).toBeUndefined();
        expect(mapped(store)).not.toContain(name);
      } finally {
        chmodSync(existsSync(aside) ? aside : locked, 0o644);
      }
    });

    it.each(["release-kept", "merge-moved", "release-joined"] as const)(
      "a kill at the release's point %s leaves a state the next command joins whole",
      async (point) => {
        // The merge's point is met where the branch's twin moved since the holding twin was placed.
        const { first, second, name, holding, store } = twoClones({
          firstSaves: point === "merge-moved",
        });
        rmSync(dirname(second), { recursive: true, force: true });
        const killed = await startSaveEntry(first, ["follow"], {
          env: { GREENLINE_WRITER_STOP_AT: point },
        });
        expect(killed.signal, killed.err).toBe("SIGKILL");
        if (point === "release-kept") {
          // Stopped before its join, the release leaves the note and the map's entry.
          expect(existsSync(join(store, "local", "holding", name))).toBe(true);
          expect(mapped(store)).toContain(name);
          expect(onTwin(first, TWIN, PLAN)).toBeUndefined();
        }
        const again = await startSaveEntry(first, ["follow"]);
        expect(again.code, again.err).toBe(0);
        expect(onTwin(first, TWIN, PLAN)).toBe("# the plan\n");
        expect(tip(first, holding)).toBeUndefined();
        expect(existsSync(join(store, "local", "holding", name))).toBe(false);
        expect(mapped(store)).not.toContain(name);
      },
      120_000,
    );
  },
);

describe(
  "J-296 a records landing a removed clone owed (ruling 2; J-282, ruling 2)",
  { timeout: 120_000 },
  () => {
    /** The change's record set done, its sections whole, with no code commit of its own. */
    const done = (): string =>
      [
        "---",
        "mode: quick",
        "state: done",
        `why: "the change ${ID}"`,
        "choice: owner",
        "floors: none",
        "ground: branch",
        'agent: "claude-code/opus"',
        "skills: [frame, build, verify, close]",
        'outcome: "A book is found by its year."',
        "---",
        "",
        "## frame",
        "",
        "find a book by its year",
        "",
        "## plan",
        "",
        "one search",
        "",
        "## anticipate",
        "",
        "none at quick",
        "",
        "## build",
        "",
        "the search built",
        "",
        "## review",
        "",
        "none at quick",
        "",
        "## verify",
        "",
        "the search finds",
        "",
        "## close",
        "",
        "the search kept",
        "",
      ].join("\n");

    it("is owed on the branch's twin the holding twin's saves joined, so it is read there once the holding twin goes", () => {
      const first = workspace();
      git(first, "switch", "--quiet", "-c", BRANCH);
      ready(first);
      // The branch holds code the default branch lacks, so a records landing waits on it.
      writeFileSync(join(first, "b.txt"), "b\n");
      git(first, "add", "b.txt");
      git(first, "commit", "--quiet", "-m", "other code");
      writeRecords(first, FILE, record(ID));
      expect(save(first).code).toBe(0);
      const second = secondClone(first, BRANCH);
      dirs.push(dirname(second));
      const holding = `detached/${nameOf(second)}`;
      writeRecords(second, FILE, done());
      const saved = save(second);
      expect(saved.code, saved.err).toBe(0);
      const store = storeOfRoot(first);
      expect(recordsOwed(store).map((each) => [each.change, each.twin])).toEqual([[ID, holding]]);
      git(first, "switch", "--quiet", "main");
      ready(first);
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      expect(tip(first, holding)).toBeUndefined();
      expect(onTwin(first, TWIN, FILE)).toBe(done());
      expect(recordsOwed(store).map((each) => [each.change, each.twin])).toEqual([[ID, TWIN]]);
    });
  },
);

describe("J-296 a holding twin placed for main joins main (ruling 3)", { timeout: 120_000 }, () => {
  it("joins a removed clone's saves on its holding twin for main to main, a folder on main brought to them", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    const holding = `detached/${nameOf(second)}`;
    writeRecords(second, PLAN, "# the plan\n");
    expect(save(second).code).toBe(0);
    expect(onTwin(first, "main", PLAN)).toBeUndefined();
    rmSync(dirname(second), { recursive: true, force: true });
    ready(first);
    expect(onTwin(first, "main", PLAN)).toBe("# the plan\n");
    expect(readRecords(first, PLAN)).toBe("# the plan\n");
    expect(tip(first, holding)).toBeUndefined();
  });
});

describe(
  "J-296 the base names an open change on another twin (ruling 4)",
  { timeout: 120_000 },
  () => {
    /** `greenline status` as the CLI prints it. */
    function status(root: string, json = false): string {
      const writer = new RecordingWriter();
      runCli(["status", ...(json ? ["--json"] : [])], writer.writer, "0.0.0", {
        cwd: root,
        version: "0.0.0",
        installation: fixtureInstallation(),
      });
      return writer.out;
    }

    it("names the joined open change in the situation, the JSON and the opening on main, and not off the base", () => {
      const { first, second } = twoClones();
      rmSync(dirname(second), { recursive: true, force: true });
      ready(first);
      const words = `${ID} on ${BRANCH}, its record saved on that branch's twin; it resumes on ${BRANCH}, switched to first`;
      expect(status(first)).toContain(`  open on other branches: ${words}\n`);
      const envelope = z
        .object({
          situation: z.object({
            openOnTwins: z.array(z.object({ id: z.string(), branch: z.string() })),
          }),
        })
        .passthrough()
        .parse(JSON.parse(status(first, true)));
      expect(envelope.situation.openOnTwins).toEqual([{ id: ID, branch: BRANCH }]);
      const event = new RecordingWriter();
      runEventCli(["--harness", "claude-code"], event.writer, {
        cwd: first,
        stdin: () => JSON.stringify({ hook_event_name: "SessionStart", session_id: "s1" }),
      });
      expect(event.out).toContain(`open elsewhere: ${words}`);
      // Off the base, on a branch of its own, the situation names none.
      git(first, "switch", "--quiet", "-c", "other");
      ready(first);
      expect(status(first)).not.toContain("open on other branches");
    });
  },
);
