/**
 * After a landing (J-265, rulings 6 to 8; Q-19): the status command names,
 * for a landed change, that this checkout's twin holds saves `main` lacks
 * and that the default branch no longer holds its landed commit, each with
 * its step, and neither line is built where a hook's event reads the
 * landing; `greenline land <commit> --change <id>` on such a change merges
 * its own twins again and writes a second `landed` line, the newest being
 * the landing, and where nothing moved and the commit is the same it
 * answers that the landing stands; a second landing takes no other
 * change's open record to `main`; and a second landing left unmerged keeps
 * its note until that landing's line is written.
 */
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { landingText } from "../../../src/shell/landing.ts";
import { openingText } from "../../../src/shell/records.ts";
import { recordsHere } from "../../../src/shell/store.ts";
import { unmergedTwins } from "../../../src/shell/unmerged.ts";
import { bindCommitTo, bindingLines } from "../../helpers/bindings.ts";
import { recordsAt, save, secondClone, writeRecords } from "../../helpers/records.ts";
import {
  ID,
  git,
  land,
  onTwin,
  ready,
  record,
  settle,
  statusText,
  storeOfRoot,
  tip,
  workspace,
} from "../../helpers/settle.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOTES = `ledger/${ID}/notes.md`;
const NEXT = "2026-11-25-members";

/** The change's landed lines, as the index answers them. */
function landed(root: string) {
  return bindingLines(root, ID).filter((line) => line.kind === "landed");
}

/** A change made on `feature` and landed by a local merge into main, found by the next command. */
function landedOnce(root: string): string {
  git(root, "switch", "--quiet", "-c", "feature");
  ready(root);
  writeRecords(root, `ledger/${ID}.md`, record(ID));
  expect(save(root).code).toBe(0);
  writeFileSync(join(root, "b.txt"), "b\n");
  git(root, "add", "b.txt");
  git(root, "commit", "--quiet", "-m", "build b");
  bindCommitTo(root, ID);
  git(root, "switch", "--quiet", "main");
  ready(root);
  git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature'", "feature");
  const merge = git(root, "rev-parse", "HEAD");
  ready(root);
  expect(landed(root)).toEqual([expect.objectContaining({ commit: merge })]);
  return merge;
}

describe("J-265 rulings 6 and 7 saves on the change's twin after its landing", () => {
  it("names them at the status, never where a hook reads the landing, and the owner's word lands them with a second line", () => {
    const root = workspace(dirs);
    const merge = landedOnce(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    writeRecords(root, NOTES, "after the landing\n");
    expect(save(root).code).toBe(0);
    const fact = `landed: twin/feature holds saves main lacks since change ${ID} landed at ${merge.slice(0, 7)}; greenline land ${merge.slice(0, 12)} --change ${ID}, on the owner's word, merges them into main and writes a new landed line`;
    expect(statusText(root, ID)).toContain(fact);
    // The landing's line a hook's event and the viewer read carries neither fact.
    expect(landingText(root, ID)).not.toContain("holds saves main lacks");
    const again = land(root, [merge, "--change", ID]);
    expect(again.err).toBe("");
    expect(again.code).toBe(0);
    expect(again.out).toContain(
      `landed: change ${ID} landed on main at ${merge.slice(0, 7)}, on the owner's word`,
    );
    expect(landed(root)).toHaveLength(2);
    expect(onTwin(root, "main", NOTES)).toBe("after the landing\n");
    expect(statusText(root, ID)).not.toContain("holds saves main lacks");
    // Nothing moved and the commit is the same: the landing stands.
    const stands = land(root, [merge, "--change", ID]);
    expect(stands.out).toContain("it stands as it was");
    expect(landed(root)).toHaveLength(2);
  });

  it("names at a save across a switch the twin it saved on and greenline land, where the change has landed (J-276, ruling 4)", () => {
    const root = workspace(dirs);
    const merge = landedOnce(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    // An edit the folder holds unsaved when the code switches back to main.
    writeRecords(root, NOTES, "after the landing\n");
    git(root, "switch", "--quiet", "main");
    const run = save(root);
    expect(run.code, run.err).toBe(0);
    expect(run.out).toMatch(
      new RegExp(
        `^saved \\S+ on twin/feature before the switch to main: ${NOTES}; main lacks it\\n`,
      ),
    );
    expect(run.out).toContain(
      `landed: twin/feature holds saves main lacks since change ${ID} landed at ${merge.slice(0, 7)}; greenline land ${merge.slice(0, 12)} --change ${ID}, on the owner's word, merges them into main and writes a new landed line\n`,
    );
  });

  it("names the change's twin that holds saves main lacks from a checkout on another twin", () => {
    const root = workspace(dirs);
    const merge = landedOnce(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    writeRecords(root, NOTES, "after the landing\n");
    expect(save(root).code).toBe(0);
    // The status runs from a checkout on the default branch, whose twin is no twin of the change.
    git(root, "switch", "--quiet", "main");
    ready(root);
    expect(statusText(root, ID)).toContain(
      `landed: twin/feature holds saves main lacks since change ${ID} landed at ${merge.slice(0, 7)}`,
    );
  });

  it("refuses a second landing whose twin edited another change's record that has not landed", () => {
    const root = workspace(dirs);
    writeRecords(root, `ledger/${NEXT}.md`, record(NEXT));
    expect(save(root).code).toBe(0);
    const merge = landedOnce(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    writeRecords(root, NOTES, "after the landing\n");
    writeRecords(root, `ledger/${NEXT}.md`, record(NEXT, " by feature"));
    expect(save(root).code).toBe(0);
    const refused = land(root, [merge, "--change", ID]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `twin/feature holds the record of change ${NEXT}, which has not landed, so a second landing of change ${ID} would take it to main; it reaches main with that change's own landing, and change ${ID} is landed again after it`,
    );
    expect(onTwin(root, "main", `ledger/${NEXT}.md`)).toBe(record(NEXT));
    expect(landed(root)).toHaveLength(1);
  });

  it("takes no other change's open record to main at a second landing", () => {
    const root = workspace(dirs);
    const merge = landedOnce(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    writeRecords(root, NOTES, "after the landing\n");
    writeRecords(root, `ledger/${NEXT}.md`, record(NEXT));
    expect(save(root).code).toBe(0);
    const before = onTwin(root, "main", NOTES);
    const refused = land(root, [merge, "--change", ID]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `twin/feature holds the record of change ${NEXT}, which has not landed`,
    );
    expect(onTwin(root, "main", `ledger/${NEXT}.md`)).toBeUndefined();
    expect(onTwin(root, "main", NOTES)).toBe(before);
    expect(landed(root)).toHaveLength(1);
  });
});

describe("J-265 rulings 6 and 7 a landing undone, and landed again", () => {
  it("names the commit the default branch no longer holds, and the owner's word names the new landing, which every reader takes", () => {
    const root = workspace(dirs);
    const merge = landedOnce(root);
    git(root, "reset", "--quiet", "--hard", "HEAD~1");
    ready(root);
    expect(statusText(root, ID)).toContain(
      `landed: the default branch main no longer holds ${merge.slice(0, 7)}, the commit change ${ID} landed at; once the change lands again, greenline land <commit> --change ${ID}, on the owner's word, names the new landing`,
    );
    git(root, "merge", "--quiet", "--no-ff", "-m", "Merge branch 'feature' again", "feature");
    const again = git(root, "rev-parse", "HEAD");
    ready(root);
    // The finder merges nothing more by itself.
    expect(landed(root)).toHaveLength(1);
    const word = land(root, [again, "--change", ID]);
    expect(word.err).toBe("");
    expect(landed(root).map((line) => line.commit)).toEqual([merge, again]);
    expect(landingText(root, ID)).toContain(`landed on main at ${again.slice(0, 7)}`);
    expect(statusText(root, ID)).not.toContain("no longer holds");
  });
});

describe("J-265 ruling 8 a second landing left unmerged", () => {
  const PLAN = `ledger/${ID}/plan.md`;

  /** A second landing at the landed commit left unmerged on the change's plan, which main and the change's twin changed apart. */
  function secondLeft(root: string): string {
    writeRecords(root, PLAN, "the plan\n");
    expect(save(root).code).toBe(0);
    const merge = landedOnce(root);
    writeRecords(root, PLAN, "the plan, by main\n");
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    writeRecords(root, PLAN, "the plan, by feature\n");
    expect(save(root).code).toBe(0);
    const refused = land(root, [merge, "--change", ID]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(`run greenline settle ${PLAN} from this checkout`);
    return merge;
  }

  it("keeps its note at the next command, though an older line names its commit, and its settle writes no line", () => {
    const root = workspace(dirs);
    const merge = secondLeft(root);
    ready(root);
    expect(unmergedTwins(storeOfRoot(root))["main"]).toEqual([
      expect.objectContaining({ with: "twin/feature", by: "landing", commit: merge }),
    ]);
    expect(openingText(root, undefined)).toContain("twin: main and twin/feature are left unmerged");
    writeRecords(root, PLAN, "the plan, by feature and by main\n");
    expect(save(root).code).toBe(0);
    const settled = settle(root, [PLAN]);
    expect(settled.err).toBe("");
    expect(onTwin(root, "main", PLAN)).toBe("the plan, by feature and by main\n");
    // A line names the landing's commit already, so nothing is owed and none is written.
    expect(settled.out).not.toContain("landing:");
    expect(settled.out).not.toContain("landed:");
    expect(landed(root)).toHaveLength(1);
    expect(unmergedTwins(storeOfRoot(root))).toEqual({});
  });

  it("refuses a settle of a second landing that would take another change's open record to main", () => {
    const root = workspace(dirs);
    secondLeft(root);
    // Another change's record reaches the twin after the landing was left unmerged.
    writeRecords(root, `ledger/${NEXT}.md`, record(NEXT));
    writeRecords(root, PLAN, "the plan, by feature and by main\n");
    expect(save(root).code).toBe(0);
    const before = tip(root, "main");
    const refused = settle(root, [PLAN]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `twin/feature holds the record of change ${NEXT}, which has not landed`,
    );
    expect(tip(root, "main")).toBe(before);
    expect(onTwin(root, "main", `ledger/${NEXT}.md`)).toBeUndefined();
  });

  it("names the file a records folder on main holds unsaved, and the folder to save it in", () => {
    const root = workspace(dirs);
    secondLeft(root);
    writeRecords(root, NOTES, "after the landing\n");
    writeRecords(root, PLAN, "the plan, by feature and by main\n");
    expect(save(root).code).toBe(0);
    // A second checkout on the default branch holds an edit of a file the merge would take.
    const second = secondClone(root, "main");
    dirs.push(dirname(second));
    ready(second);
    writeRecords(second, NOTES, "an edit on main, unsaved\n");
    const before = tip(root, "main");
    const refused = settle(root, [PLAN]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `main and twin/feature are not merged: the records folder ${recordsHere(second)?.folder ?? ""} holds ${NOTES} unsaved, which the merge would take; save it there with greenline save, then settle again`,
    );
    expect(tip(root, "main")).toBe(before);
  });
});

describe("J-265 ruling 12 another change's record moved out of the landed change's", () => {
  it("refuses a second landing whose twin moved a landed file into another change's folder", () => {
    const root = workspace(dirs);
    const merge = landedOnce(root);
    git(root, "switch", "--quiet", "feature");
    ready(root);
    const words = Array.from({ length: 40 }, (_, at) => `line ${String(at)} of the plan`).join(
      "\n",
    );
    writeRecords(root, NOTES, `${words}\n`);
    expect(save(root).code).toBe(0);
    expect(land(root, [merge, "--change", ID]).code).toBe(0);
    // The plan moves whole into another change's folder, which git reads as a rename.
    rmSync(recordsAt(root, NOTES));
    writeRecords(root, `ledger/${NEXT}/notes.md`, `${words}\n`);
    expect(save(root).code).toBe(0);
    const refused = land(root, [merge, "--change", ID]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(`holds the record of change ${NEXT}`);
    expect(onTwin(root, "main", NOTES)).toBe(`${words}\n`);
  });
});
