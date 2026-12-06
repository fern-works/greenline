/**
 * The records landing (J-282, rulings 2 and 3; N-77, section 16, statement
 * 6): a change that reaches done with no commit a line ties to it, a
 * picture, a map or a decision kept alone, lands its twin into the
 * artifacts' `main` at the save that sets it done, as a landing of its own
 * kind, its `landed` line naming no commit; a kill between the save's
 * commit and the landing is landed by the next command. A change with code
 * commits still lands only with its code: its twin waits, the status says
 * its records wait on that landing, and a records-only change whose twin
 * holds such a change's record waits on that landing too. A branch made
 * from the base starts its twin from the artifacts' `main`, so only a
 * stacked branch's twin holds another change's record, and the status on
 * the base names a done change whose records wait elsewhere (J-289,
 * rulings 2 and 3).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ok } from "../../src/commons/result.ts";
import { runEventCli } from "../../src/shell/cli/event.ts";
import { runLandCli } from "../../src/shell/cli/land.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { runSettleCli } from "../../src/shell/cli/settle.ts";
import { recordsOwed } from "../../src/shell/records-owed.ts";
import { readyRecords } from "../../src/shell/save.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import { parseBindingLines, type BindingLine } from "../../src/core/binding.ts";
import { recordsHere, refValueOf, storeFolderPath } from "../../src/shell/store.ts";
import { picturesDocument } from "../../src/shell/inspect/visuals.ts";
import { treeFiles } from "../../src/shell/writer.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { bindCommitTo } from "../helpers/bindings.ts";
import { startSaveEntry } from "../helpers/cli.ts";
import { recordsFile, recordsOf, save, secondClone, writeRecords } from "../helpers/records.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-28-loan-picture";
const CODE = "2026-11-28-loan-code";
const OTHER = "2026-11-28-loan-other";

function git(root: string, ...args: string[]): string {
  const ran = spawnSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
  return ran.stdout.trim();
}

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-records-landing-"));
  dirs.push(root);
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(
    join(root, ".greenline.json"),
    `${JSON.stringify({ format: 1, targets: ["claude-code"] })}\n`,
  );
  recordsOf(root);
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "start");
  return root;
}

/** A quick change's record, open or done with every line its mode owes. */
function record(id: string, state: "open" | "done"): string {
  const done = state === "done";
  return [
    "---",
    "mode: quick",
    `state: ${state}`,
    `why: "the change ${id}"`,
    "choice: owner",
    ...(done
      ? [
          "floors: none",
          "ground: branch",
          'agent: "claude-code/opus"',
          "skills: [frame, build, verify, close]",
          'outcome: "A picture of how a loan moves through the shelf."',
        ]
      : []),
    "---",
    "",
    "## frame",
    "",
    "keep a picture of how a loan moves",
    "",
    ...(done
      ? [
          "## plan",
          "",
          "one picture",
          "",
          "## anticipate",
          "",
          "none at quick",
          "",
          "## build",
          "",
          "the picture kept",
          "",
          "## review",
          "",
          "none at quick",
          "",
          "## verify",
          "",
          "the picture reads",
          "",
          "## close",
          "",
          "the picture kept, nothing to land",
          "",
        ]
      : []),
  ].join("\n");
}

function ready(root: string): void {
  const manifest = workspaceSettings(root);
  if (manifest === undefined) throw new Error("no settings");
  const done = readyRecords({
    root,
    manifest,
    line: () => fixtureInstallation().modes,
    installation: () => fixtureInstallation(),
  });
  if (done._tag === "err") throw done.error;
}

/** What a command's follow did, by its kind. */
function readyOutcome(root: string): string {
  const manifest = workspaceSettings(root);
  if (manifest === undefined) throw new Error("no settings");
  const done = readyRecords({
    root,
    manifest,
    line: () => fixtureInstallation().modes,
    installation: () => fixtureInstallation(),
  });
  if (done._tag === "err") throw done.error;
  return done.value.follow.kind;
}

/** `greenline status` as the CLI prints it, in text or as its envelope. */
function status(root: string, json = false): string {
  const writer = new RecordingWriter();
  runCli(["status", ...(json ? ["--json"] : [])], writer.writer, "0.0.0", {
    cwd: root,
    version: "0.0.0",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

/** `greenline status --change <id>` as the CLI prints it. */
function statusOf(root: string, id: string): string {
  const writer = new RecordingWriter();
  runCli(["status", "--change", id], writer.writer, "0.0.0", {
    cwd: root,
    version: "0.0.0",
    installation: fixtureInstallation(),
  });
  return writer.out;
}

/** The files the artifacts' main holds. */
function mainFiles(root: string): readonly string[] {
  const store = recordsHere(root)?.store ?? "";
  return [...treeFiles(store, refValueOf(store, "refs/heads/main") ?? "").keys()];
}

/** A settle's exit and its error stream. */
interface Settled {
  readonly code: number;
  readonly err: string;
}

/** `greenline settle DECISIONS.md` as the CLI runs it. */
function settle(root: string): Settled {
  const writer = new RecordingWriter();
  const code = runSettleCli(["DECISIONS.md"], writer.writer, {
    cwd: root,
    installation: () => ok(fixtureInstallation()),
  });
  return { code, err: writer.err };
}

/** The landed lines of a change on the artifacts' main. */
function landedOnMain(root: string, id: string): readonly BindingLine[] {
  const store = recordsHere(root)?.store ?? "";
  const shown = spawnSync(
    "git",
    ["--git-dir", storeFolderPath(store, "repository"), "show", `main:ledger/${id}/bindings.jsonl`],
    { encoding: "utf8" },
  );
  return parseBindingLines(shown.status === 0 ? shown.stdout : "").filter(
    (line) => line.kind === "landed",
  );
}

/** A records-only change kept on its own branch: the record opened, its picture and its decision written. */
function keptOnBranch(root: string, branch = "pictures"): void {
  git(root, "switch", "--quiet", "-c", branch);
  ready(root);
  writeRecords(root, `ledger/${ID}.md`, record(ID, "open"));
  expect(save(root).code).toBe(0);
  writeRecords(
    root,
    `visuals/${ID}/loan.visual.json`,
    JSON.stringify({
      schema: "greenline.visual/v1",
      title: "How a loan moves",
      form: "sequence",
      skill: "diagram-design",
      change: ID,
      commit: git(root, "rev-parse", "HEAD"),
      files: [],
      made: "2026-11-28",
      summary: "How a loan moves through the shelf.",
    }),
  );
  writeRecords(root, `visuals/${ID}/loan.md`, "# How a loan moves\n");
  writeRecords(root, "DECISIONS.md", "# Decisions\n\n- Loans move through the shelf in order\n");
}

describe(
  "J-282 a change that reaches done with no code commit lands its records",
  { timeout: 120_000 },
  () => {
    it("lands its twin into main at the done save, its landed line naming no commit", () => {
      const root = workspace();
      keptOnBranch(root);
      expect(mainFiles(root)).not.toContain(`ledger/${ID}.md`);
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      const saved = save(root);
      expect(saved.code, saved.err).toBe(0);
      expect(saved.out).toContain(
        `landed: change ${ID} made no code commit, so its records landed on the artifacts' main at the save that set it done`,
      );
      // The picture, the decision and the record reach main, so a checkout of the default branch reads them.
      expect(mainFiles(root)).toEqual(
        expect.arrayContaining([`ledger/${ID}.md`, `visuals/${ID}/loan.md`, "DECISIONS.md"]),
      );
      // Another checkout on the default branch shows the picture in the inspector.
      const other = secondClone(root);
      dirs.push(dirname(other));
      expect(picturesDocument(other).pictures.items.map((item) => item.path)).toContain(
        `visuals/${ID}/loan.md`,
      );
      const store = recordsHere(root)?.store ?? "";
      const landed = landedOnMain(root, ID);
      expect(landed).toHaveLength(1);
      expect(landed[0]).toMatchObject({ how: "records", commit: null });
      expect(recordsOwed(store)).toEqual([]);
      // The status names the landing and that nothing is to land.
      const status = statusOf(root, ID);
      expect(status).toContain(
        `landing: nothing to land: change ${ID} made no code commit, and its records are on the artifacts' main`,
      );
      // The owner's word names no commit of it.
      const writer = new RecordingWriter();
      const head = git(root, "rev-parse", "main");
      expect(
        runLandCli([head, "--change", ID], writer.writer, {
          cwd: root,
          installation: () => ok(fixtureInstallation()),
        }),
      ).toBe(2);
      expect(writer.err).toContain(`change ${ID} made no code commit`);
    });

    it.each(["moved", "merge-built", "merge-moved", "landing-merged"] as const)(
      "lands at the next command after a kill at %s, between the done save's commit and its landed line",
      async (point) => {
        const root = workspace();
        keptOnBranch(root);
        writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
        const killed = await startSaveEntry(root, ["save"], {
          env: { GREENLINE_WRITER_STOP_AT: point },
        });
        expect(killed.signal, killed.err).toBe("SIGKILL");
        expect(landedOnMain(root, ID)).toEqual([]);
        const store = recordsHere(root)?.store ?? "";
        expect(recordsOwed(store).map((each) => each.change)).toEqual([ID]);
        // The next command's follow lands it, though no code ref moved.
        const again = await startSaveEntry(root, ["follow"]);
        expect(again.code, again.err).toBe(0);
        expect(mainFiles(root)).toContain(`ledger/${ID}.md`);
        expect(landedOnMain(root, ID)).toHaveLength(1);
        expect(recordsOwed(store)).toEqual([]);
      },
      120_000,
    );

    it("keeps the twin of a change with code commits waiting, and the status says the records wait on the landing", () => {
      const root = workspace();
      git(root, "switch", "--quiet", "-c", "feature");
      ready(root);
      writeRecords(root, `ledger/${CODE}.md`, record(CODE, "open"));
      expect(save(root).code).toBe(0);
      writeFileSync(join(root, "b.txt"), "b\n");
      git(root, "add", "b.txt");
      git(root, "commit", "--quiet", "-m", "the code of the change");
      bindCommitTo(root, CODE);
      writeRecords(root, `ledger/${CODE}.md`, record(CODE, "done"));
      const saved = save(root);
      expect(saved.code, saved.err).toBe(0);
      expect(saved.out).not.toContain("landed:");
      expect(mainFiles(root)).not.toContain(`ledger/${CODE}.md`);
      expect(statusOf(root, CODE)).toContain(
        "its records wait on the code's landing to reach the artifacts' main",
      );
      // The code lands, and the line no longer says the records wait.
      git(root, "switch", "--quiet", "main");
      git(root, "merge", "--quiet", "--no-ff", "-m", "Merge the feature", "feature");
      ready(root);
      const landed = statusOf(root, CODE);
      expect(landed).toContain(`landed: change ${CODE} landed on main`);
      expect(landed).not.toContain("its records wait on the code's landing");
    });

    it("lands a records-only change again when it is set done again, with a new landed line", () => {
      const root = workspace();
      keptOnBranch(root);
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      expect(save(root).code).toBe(0);
      expect(landedOnMain(root, ID)).toHaveLength(1);
      // Mended: set open, a second picture, done again.
      writeRecords(root, `ledger/${ID}.md`, record(ID, "open"));
      expect(save(root).code).toBe(0);
      writeRecords(root, `visuals/${ID}/return.md`, "# How a book returns\n");
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      const again = save(root);
      expect(again.code, again.err).toBe(0);
      expect(again.out).toContain(`landed: change ${ID} made no code commit`);
      expect(mainFiles(root)).toContain(`visuals/${ID}/return.md`);
      expect(landedOnMain(root, ID)).toHaveLength(2);
    });

    it("holds a twin back once a change landed by its records gains code, so its record and that code reach main only with their landing", () => {
      const root = workspace();
      keptOnBranch(root);
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      expect(save(root).code).toBe(0);
      expect(landedOnMain(root, ID)).toHaveLength(1);
      // Set open again, and given code on its branch, bound to it.
      writeRecords(root, `ledger/${ID}.md`, record(ID, "open"));
      expect(save(root).code).toBe(0);
      writeFileSync(join(root, "d.txt"), "d\n");
      git(root, "add", "d.txt");
      git(root, "commit", "--quiet", "-m", "the picture's change gains code");
      bindCommitTo(root, ID);
      // Another records-only change set done on the same twin waits on that code.
      writeRecords(root, `ledger/${OTHER}.md`, record(OTHER, "open"));
      expect(save(root).code).toBe(0);
      writeRecords(root, `ledger/${OTHER}.md`, record(OTHER, "done"));
      const saved = save(root);
      expect(saved.code, saved.err).toBe(0);
      expect(saved.out).toContain(
        `landing: change ${OTHER} made no code commit; the branch pictures holds code the default branch lacks`,
      );
      expect(mainFiles(root)).not.toContain(`ledger/${OTHER}.md`);
      // Set done again with its code, its records wait on that code's landing.
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      expect(save(root).code).toBe(0);
      expect(statusOf(root, ID)).toContain(
        "its records wait on the code's landing to reach the artifacts' main",
      );
    });

    it("lands a change that waited on a records-only change's record in the same follow that lands that change", () => {
      const root = workspace();
      // The map's change opened on its own branch, not done yet, the branch holding a commit main lacks.
      git(root, "switch", "--quiet", "-c", "map");
      ready(root);
      writeRecords(root, `ledger/${OTHER}.md`, record(OTHER, "open"));
      expect(save(root).code).toBe(0);
      writeFileSync(join(root, "m.txt"), "m\n");
      git(root, "add", "m.txt");
      git(root, "commit", "--quiet", "-m", "a commit of no change");
      // The picture's branch is stacked on the map's, its twin cut from the folder's tip and holding the open record (J-289, ruling 2).
      git(root, "switch", "--quiet", "-c", "pictures");
      ready(root);
      // Main takes that commit since, so the picture's branch holds no code main lacks.
      git(root, "branch", "--quiet", "-f", "main", "map");
      writeRecords(root, `ledger/${ID}.md`, record(ID, "open"));
      expect(save(root).code).toBe(0);
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      expect(save(root).out).toContain(
        `its twin holds the record of change ${OTHER}, which has not landed`,
      );
      // The base names the picture's change, done and waiting on another change's landing (J-289, ruling 3).
      git(root, "switch", "--quiet", "main");
      ready(root);
      expect(status(root)).toContain(
        `done on other branches, not landed: ${ID} on pictures, it made no code commit, and its records wait on another change's landing to reach the artifacts' main\n`,
      );
      // The map's change set done on its own twin lands, then the picture's after it.
      git(root, "switch", "--quiet", "map");
      ready(root);
      writeRecords(root, `ledger/${OTHER}.md`, record(OTHER, "done"));
      const done = save(root);
      expect(done.code, done.err).toBe(0);
      expect(landedOnMain(root, OTHER)).toHaveLength(1);
      expect(landedOnMain(root, ID)).toHaveLength(1);
      const store = recordsHere(root)?.store ?? "";
      expect(recordsOwed(store)).toEqual([]);
    });

    it("leaves main unmerged where both changed the decisions book, refuses a settle that would carry an open change's record, then settles and lands", () => {
      const root = workspace();
      keptOnBranch(root);
      expect(save(root).code).toBe(0);
      // Main changes the book apart, the folder on the default branch's twin for it.
      git(root, "switch", "--quiet", "main");
      ready(root);
      writeRecords(root, "DECISIONS.md", "# Decisions\n\n- Loans are kept a fortnight\n");
      expect(save(root).code).toBe(0);
      git(root, "switch", "--quiet", "pictures");
      ready(root);
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      const saved = save(root);
      expect(saved.code, saved.err).toBe(0);
      expect(saved.out).toContain(
        `landing: change ${ID}'s records are not landed: main and twin/pictures are left unmerged`,
      );
      expect(landedOnMain(root, ID)).toEqual([]);
      // A code change opened on the same twin since: the settle would carry its record to main, so it is refused.
      writeRecords(root, `ledger/${CODE}.md`, record(CODE, "open"));
      writeRecords(
        root,
        "DECISIONS.md",
        "# Decisions\n\n- Loans move through the shelf in the order they were made\n- Loans are kept a fortnight\n",
      );
      expect(save(root).code).toBe(0);
      const refused = settle(root);
      expect(refused.code).toBe(2);
      expect(refused.err).toContain(
        `its twin holds the record of change ${CODE}, which has not landed`,
      );
      // The code change dropped, the settle merges, and the next command writes the line.
      writeRecords(
        root,
        `ledger/${CODE}.md`,
        record(CODE, "open").replace("state: open", "state: dropped"),
      );
      expect(save(root).code).toBe(0);
      const settled = settle(root);
      expect(settled.code, settled.err).toBe(0);
      ready(root);
      expect(landedOnMain(root, ID)).toHaveLength(1);
      expect(mainFiles(root)).toContain(`ledger/${ID}.md`);
    });

    it("J-289 lands at its done save a change on a branch made from main while the folder is on a change with code's twin, its twin cut from main with the unsaved records (ruling 2)", () => {
      const root = workspace();
      git(root, "switch", "--quiet", "-c", "feature");
      ready(root);
      writeRecords(root, `ledger/${CODE}.md`, record(CODE, "open"));
      expect(save(root).code).toBe(0);
      writeFileSync(join(root, "b.txt"), "b\n");
      git(root, "add", "b.txt");
      git(root, "commit", "--quiet", "-m", "the code of the change");
      bindCommitTo(root, CODE);
      ready(root);
      // The decision's record and the book written unsaved while the folder is on the feature's twin.
      writeRecords(root, `ledger/${ID}.md`, record(ID, "open"));
      writeRecords(root, "DECISIONS.md", "# Decisions\n\n- A loan lasts three weeks\n");
      // The decision's branch is made from main with the code still on the feature's branch, as in the run j287c-others-claimsb.
      git(root, "switch", "--quiet", "-c", "pictures", "main");
      const followed = readyOutcome(root);
      expect(followed).toBe("cut");
      const store = recordsHere(root)?.store ?? "";
      const pictures = [
        ...treeFiles(store, refValueOf(store, "refs/heads/twin/pictures") ?? "").keys(),
      ];
      // The twin starts from main: the unsaved records carried, the feature's record left on its own twin.
      expect(pictures).toEqual(expect.arrayContaining([`ledger/${ID}.md`, "DECISIONS.md"]));
      expect(pictures).not.toContain(`ledger/${CODE}.md`);
      expect(existsSync(recordsFile(root, `ledger/${CODE}.md`))).toBe(false);
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      const saved = save(root);
      expect(saved.code, saved.err).toBe(0);
      expect(saved.out).toContain(
        `landed: change ${ID} made no code commit, so its records landed on the artifacts' main at the save that set it done`,
      );
      expect(mainFiles(root)).toEqual(expect.arrayContaining([`ledger/${ID}.md`, "DECISIONS.md"]));
      expect(mainFiles(root)).not.toContain(`ledger/${CODE}.md`);
      expect(landedOnMain(root, ID)).toEqual([
        expect.objectContaining({ how: "records", commit: null }),
      ]);
      expect(recordsOwed(store)).toEqual([]);
      // The code lands on its own later, its record with it.
      git(root, "switch", "--quiet", "main");
      git(root, "merge", "--quiet", "--no-ff", "-m", `Merge ${CODE}`, "feature");
      ready(root);
      expect(mainFiles(root)).toContain(`ledger/${CODE}.md`);
      expect(landedOnMain(root, CODE)).toHaveLength(1);
    });

    it("waits on its branch's code the default branch lacks, another change's commit whose record its twin does not hold, and lands once that code lands", () => {
      const root = workspace();
      // A commit on the branch, bound to a change whose record another checkout keeps, before this change is open there.
      git(root, "switch", "--quiet", "-c", "feature");
      ready(root);
      writeFileSync(join(root, "c.txt"), "c\n");
      git(root, "add", "c.txt");
      git(root, "commit", "--quiet", "-m", "the other change's code");
      bindCommitTo(root, OTHER);
      // The picture's branch is made from the feature, so it holds that code.
      keptOnBranch(root);
      writeRecords(root, `ledger/${ID}.md`, record(ID, "done"));
      const saved = save(root);
      expect(saved.code, saved.err).toBe(0);
      expect(saved.out).toContain(
        `landing: change ${ID} made no code commit; the branch pictures holds code the default branch lacks, so its records wait on that code's landing to reach the artifacts' main`,
      );
      expect(mainFiles(root)).not.toContain(`ledger/${ID}.md`);
      git(root, "switch", "--quiet", "main");
      ready(root);
      // The base names it waiting on the code its branch holds, as the store's note says (J-289, ruling 3).
      expect(status(root)).toContain(
        `done on other branches, not landed: ${ID} on pictures, its records wait on its code's landing to reach the artifacts' main\n`,
      );
      git(root, "merge", "--quiet", "--no-ff", "-m", "Merge the feature", "feature");
      ready(root);
      expect(mainFiles(root)).toContain(`ledger/${ID}.md`);
      expect(landedOnMain(root, ID)).toHaveLength(1);
    });
  },
);

describe(
  "J-289 the base names a done change waiting elsewhere (ruling 3)",
  { timeout: 120_000 },
  () => {
    /** A change with a bound code commit on its own branch, set done and saved there. */
    function doneWithCode(
      root: string,
      branch: string,
      id: string,
      file: string,
      extra = "",
    ): void {
      git(root, "switch", "--quiet", "-c", branch, "main");
      ready(root);
      writeRecords(root, `ledger/${id}.md`, record(id, "open"));
      expect(save(root).code).toBe(0);
      writeFileSync(join(root, file), `${id}\n`);
      git(root, "add", file);
      git(root, "commit", "--quiet", "-m", `the code of ${id}`);
      bindCommitTo(root, id);
      writeRecords(
        root,
        `ledger/${id}.md`,
        record(id, "done").replace("state: done", `state: done${extra}`),
      );
      const saved = save(root);
      expect(saved.code, saved.err).toBe(0);
    }

    it("names on main a done change whose records wait on its code and one whose landing was declined, the opening carrying them, and neither off the base", () => {
      const root = workspace();
      doneWithCode(root, "feature", CODE, "b.txt");
      doneWithCode(root, "other", OTHER, "c.txt", '\nlanding: "declined: leave it for the review"');
      // Off the base the situation names neither.
      expect(status(root)).not.toContain("done on other branches");
      git(root, "switch", "--quiet", "main");
      ready(root);
      const text = status(root);
      expect(text).toContain(
        `  done on other branches, not landed: ${CODE} on feature, its records wait on its code's landing to reach the artifacts' main; ${OTHER} on other, its landing was declined on the owner's words, so its records stay off the artifacts' main\n`,
      );
      const envelope = z
        .object({
          situation: z.object({
            doneElsewhere: z.array(
              z.object({ id: z.string(), branch: z.string(), waits: z.string() }),
            ),
          }),
        })
        .passthrough()
        .parse(JSON.parse(status(root, true)));
      expect(envelope.situation.doneElsewhere).toEqual([
        { id: CODE, branch: "feature", waits: "code" },
        { id: OTHER, branch: "other", waits: "declined" },
      ]);
      // The turn's opening on main carries each.
      const event = new RecordingWriter();
      runEventCli(["--harness", "claude-code"], event.writer, {
        cwd: root,
        stdin: () => JSON.stringify({ hook_event_name: "SessionStart", session_id: "s1" }),
      });
      expect(event.out).toContain(
        `done elsewhere: ${CODE} on feature, done and not landed; its records wait on its code's landing to reach the artifacts' main`,
      );
      expect(event.out).toContain(
        `done elsewhere: ${OTHER} on other, done and not landed; its landing was declined on the owner's words, so its records stay off the artifacts' main`,
      );
      // The code lands, and main names it no more.
      git(root, "merge", "--quiet", "--no-ff", "-m", `Merge ${CODE}`, "feature");
      ready(root);
      const after = status(root);
      expect(after).toContain(`not landed: ${OTHER} on other`);
      expect(after).not.toContain(`${CODE} on feature`);
    });
  },
);
