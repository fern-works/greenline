/**
 * `greenline settle <file>...` on a store (J-265, rulings 2 to 4; Q-18):
 * two twins that changed one record apart are left unmerged, the status
 * names the pair, the file and the command, and once the record is written
 * as it should stand and saved, the command merges the pair at once with
 * this checkout's text for that file, whichever side of the merge this
 * checkout's twin is; the other twin's text is printed by the command the
 * settle gives. Shown for a pair the follow left, a holding twin's join, a
 * twin left unmerged with the remote's and a landing settled from the
 * change's checkout with no checkout of the default branch. A routine save
 * settles nothing, and the step J-253 built still merges a pair.
 */
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAttachCli, runSendCli } from "../../../src/shell/cli/remote.ts";
import { runSettleCli } from "../../../src/shell/cli/settle.ts";
import { openingText } from "../../../src/shell/records.ts";
import { folderTwinOf, recordsHere } from "../../../src/shell/store.ts";
import { unmergedTwins } from "../../../src/shell/unmerged.ts";
import { bindCommitTo, bindingLines } from "../../helpers/bindings.ts";
import { readRecords, save, secondClone, writeRecords } from "../../helpers/records.ts";
import { background, runOn, saveOn, statusOf as remoteStatus } from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  firstMachine,
  git as remoteGit,
  localLeaks,
  otherMachine,
  storeGit,
  world,
} from "../../helpers/remote.ts";
import {
  FILE,
  ID,
  SHARED,
  followLeft,
  git,
  land,
  onTwin,
  parentsOf,
  ready,
  record,
  settle,
  shownBy as otherText,
  storeOfRoot,
  tip,
  workspace as made,
} from "../../helpers/settle.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const workspace = (): string => made(dirs);

describe("J-265 ruling 2 a pair the follow left, settled with this checkout's text", () => {
  it("names the pair, the file and the command, and merges it at once with the text saved here", () => {
    const root = workspace();
    followLeft(root);
    const before = [tip(root, "twin/feature"), tip(root, "twin/other")];
    const repository = join(storeOfRoot(root), "repo.git");
    expect(openingText(root, undefined)).toContain(
      `twin: twin/feature and twin/other are left unmerged: both changed ${FILE}; git --git-dir "${repository}" show twin/other:${FILE} prints twin/other's text; write it in the records folder as it should stand, save it, and run greenline settle ${FILE} from this checkout, which merges the two keeping this checkout's text.`,
    );
    const merged = record(SHARED, " by its title and by its year");
    writeRecords(root, FILE, merged);
    const first = save(root);
    expect(first.code, first.err).toBe(0);
    // A routine save settles nothing: the pair stays unmerged at the next command.
    ready(root);
    expect(parentsOf(root, "twin/feature")).toHaveLength(1);
    expect(openingText(root, undefined)).toContain("are left unmerged");
    const saved = tip(root, "twin/feature");
    const run = settle(root, [FILE]);
    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    expect(parentsOf(root, "twin/feature")).toEqual([saved, before[1]]);
    expect(onTwin(root, "twin/feature", FILE)).toBe(merged);
    expect(readRecords(root, FILE)).toBe(merged);
    const at = tip(root, "twin/feature") ?? "";
    expect(run.out).toContain(
      `settled: twin/other merged into twin/feature at ${at.slice(0, 12)}, keeping twin/feature's text of ${FILE}`,
    );
    // The other twin's text is reachable from the merge's commit, by the command the settle gives.
    expect(otherText(run.out)).toBe(record(SHARED, " by its title"));
    expect(unmergedTwins(storeOfRoot(root))).toEqual({});
    expect(openingText(root, undefined)).not.toContain("left unmerged");
    // The next command merges nothing again.
    ready(root);
    expect(tip(root, "twin/feature")).toBe(at);
  });

  it("still merges a pair once the file reads the same on both twins, as J-253 built it", () => {
    const root = workspace();
    followLeft(root);
    writeRecords(root, FILE, record(SHARED, " by its title"));
    expect(save(root).code).toBe(0);
    ready(root);
    expect(parentsOf(root, "twin/feature")).toHaveLength(2);
    expect(openingText(root, undefined)).not.toContain("left unmerged");
  });

  it("refuses a file unsaved, and one no pair names, changing nothing", () => {
    const root = workspace();
    followLeft(root);
    const before = [tip(root, "twin/feature"), tip(root, "twin/other")];
    writeRecords(root, FILE, record(SHARED, " by both"));
    const unsaved = settle(root, [FILE]);
    expect(unsaved.code).toBe(2);
    expect(unsaved.err).toContain(
      `greenline settle: the records folder holds ${FILE} unsaved; save it with greenline save, then settle it`,
    );
    const unnamed = settle(root, ["ledger/2026-11-24-none.md"]);
    expect(unnamed.code).toBe(2);
    expect(unnamed.err).toContain(
      "greenline settle: no pair left unmerged with twin/feature names ledger/2026-11-24-none.md",
    );
    expect([tip(root, "twin/feature"), tip(root, "twin/other")]).toEqual(before);
    expect(readRecords(root, FILE)).toBe(record(SHARED, " by both"));
    expect(openingText(root, undefined)).toContain("are left unmerged");
  });
});

describe("J-265 ruling 2 a holding twin's join, settled from the second checkout", () => {
  it("merges the holding twin into the branch's twin with the second checkout's text, and the folder takes the branch's twin", () => {
    const first = workspace();
    const second = secondClone(first);
    dirs.push(dirname(second));
    writeRecords(first, FILE, record(SHARED));
    expect(save(first).code).toBe(0);
    ready(second);
    writeRecords(second, FILE, record(SHARED, " by its title"));
    expect(save(second).code).toBe(0);
    const holding = `detached/${recordsHere(second)?.name ?? ""}`;
    writeRecords(first, FILE, record(SHARED, " by its year"));
    expect(save(first).code).toBe(0);
    const theirs = tip(first, "main");
    git(first, "switch", "--quiet", "-c", "elsewhere");
    ready(first);
    ready(second);
    expect(openingText(second, undefined)).toContain(
      `twin: ${holding} and main are left unmerged: both changed ${FILE}`,
    );
    const merged = record(SHARED, " by its title and by its year");
    writeRecords(second, FILE, merged);
    expect(save(second).code).toBe(0);
    const own = tip(second, holding);
    const run = settle(second, [FILE]);
    expect(run.err).toBe("");
    expect(parentsOf(second, "main")).toEqual([theirs, own]);
    expect(onTwin(second, "main", FILE)).toBe(merged);
    expect(otherText(run.out)).toBe(record(SHARED, " by its year"));
    ready(second);
    expect(folderTwinOf(storeOfRoot(second), recordsHere(second)?.name ?? "")).toBe("main");
    expect(openingText(second, undefined)).not.toContain("left unmerged");
    expect(readRecords(second, FILE)).toBe(merged);
  });
});

describe("J-265 ruling 2 a landing settled from the change's checkout, with no checkout of the default branch", () => {
  it("keeps the change's text on main, and the next command writes the landed line", () => {
    const root = workspace();
    writeRecords(root, FILE, record(SHARED));
    expect(save(root).code).toBe(0);
    git(root, "switch", "--quiet", "-c", "feature");
    ready(root);
    writeRecords(root, `ledger/${ID}.md`, record(ID));
    writeRecords(root, FILE, record(SHARED, " by feature"));
    expect(save(root).code).toBe(0);
    writeFileSync(join(root, "b.txt"), "b\n");
    git(root, "add", "b.txt");
    git(root, "commit", "--quiet", "-m", "build b");
    bindCommitTo(root, ID);
    // main's twin changes the record too, from a second checkout of the default branch that then goes.
    const second = secondClone(root, "main");
    dirs.push(dirname(second));
    ready(second);
    writeRecords(second, FILE, record(SHARED, " by main"));
    expect(save(second).code).toBe(0);
    rmSync(dirname(second), { recursive: true, force: true });
    // The default branch takes the change's commits, and the change's checkout stays on its branch.
    git(root, "branch", "-f", "main", "feature");
    ready(root);
    expect(bindingLines(root, ID).filter((line) => line.kind === "landed")).toEqual([]);
    expect(openingText(root, undefined)).toContain(
      `twin: main and twin/feature are left unmerged: both changed ${FILE}; git --git-dir "${join(storeOfRoot(root), "repo.git")}" show main:${FILE} prints main's text; write it in the records folder as it should stand, save it, and run greenline settle ${FILE} from this checkout`,
    );
    const refused = land(root, [git(root, "rev-parse", "main"), "--change", ID]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(`run greenline settle ${FILE} from this checkout`);
    const merged = record(SHARED, " by feature and by main");
    writeRecords(root, FILE, merged);
    expect(save(root).code).toBe(0);
    const run = settle(root, [FILE]);
    expect(run.err).toBe("");
    expect(run.out).toContain(`keeping twin/feature's text of ${FILE}`);
    expect(onTwin(root, "main", FILE)).toBe(merged);
    expect(onTwin(root, "main", `ledger/${ID}.md`)).toBe(record(ID));
    expect(otherText(run.out)).toBe(record(SHARED, " by main"));
    expect(run.out).toContain(
      `landing: change ${ID}'s landed line is owed: the next command writes it where greenline found the landing, and greenline land ${git(root, "rev-parse", "main").slice(0, 12)} --change ${ID} writes it on the owner's word`,
    );
    ready(root);
    expect(bindingLines(root, ID).filter((line) => line.kind === "landed")).toHaveLength(1);
    expect(openingText(root, undefined)).not.toContain("left unmerged");
  });
});

describe("J-265 ruling 2 a twin left unmerged with the remote's, settled and then sent", () => {
  it("merges the remote's main into this store's with this checkout's text, and the send leaves it", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    artifactsFrom(at, a);
    const b = otherMachine(at, "b");
    for (const machine of [a, b])
      expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
    saveOn(a, "DECISIONS.md", "# a's\n");
    expect(runOn(a, runSendCli).code).toBe(0);
    saveOn(b, "DECISIONS.md", "# b's\n");
    background(b);
    expect(remoteStatus(b)).toContain(
      "twin: main and origin/main are left unmerged: both changed DECISIONS.md",
    );
    saveOn(b, "DECISIONS.md", "# a's and b's\n");
    const run = runOn(b, runSettleCli, ["DECISIONS.md"]);
    expect(run.err).toBe("");
    expect(run.out).toContain("keeping main's text of DECISIONS.md");
    expect(storeGit(b, "show", "main:DECISIONS.md")).toBe("# a's and b's\n");
    expect(runOn(b, runSendCli).code).toBe(0);
    expect(remoteGit(at.artifacts, "show", "main:DECISIONS.md")).toBe("# a's and b's\n");
    expect(localLeaks()).toEqual([]);
  });
});
