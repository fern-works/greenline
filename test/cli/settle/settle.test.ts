/**
 * `greenline settle` as the agent runs it (J-265, rulings 3 and 9): its
 * usage, and its refusals, each of which changes nothing and says what to
 * do: a pair with a file it was not given, a file in more than one pair
 * until `--with` names one, and a pair held for redacted history, which has
 * a step of its own.
 */
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { storeFolderPath } from "../../../src/shell/store.ts";
import { unmergedTwins, type Unmerged } from "../../../src/shell/unmerged.ts";
import {
  FILE,
  SHARED,
  followLeft,
  git,
  parentsOf,
  record,
  settle,
  storeOfRoot,
  tip,
  workspace,
} from "../../helpers/settle.ts";
import { save, writeRecords } from "../../helpers/records.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const SECOND = "ledger/2026-11-24-second.md";

/** Add a pair's note as a merge would have written it. */
function noted(root: string, waiting: string, note: Unmerged): void {
  const path = storeFolderPath(storeOfRoot(root), "unmerged");
  const notes = { ...unmergedTwins(storeOfRoot(root)) };
  notes[waiting] = [...(notes[waiting] ?? []), note];
  writeFileSync(path, `${JSON.stringify(notes)}\n`);
}

describe("J-265 the command's usage", () => {
  it("prints its usage on --help, and refuses no file with it", () => {
    const root = workspace(dirs);
    const help = settle(root, ["--help"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("Usage: greenline settle <file>... [--with <twin>]");
    const none = settle(root, []);
    expect(none.code).toBe(2);
    expect(none.err).toContain("greenline settle: name the file both changed");
  });
});

describe("J-265 ruling 3 what the command refuses, changing nothing", () => {
  it("refuses a pair with a file it was not given, listing it", () => {
    const root = workspace(dirs);
    followLeft(root, [FILE, SECOND]);
    const before = tip(root, "twin/feature");
    writeRecords(root, FILE, record(SHARED, " by both"));
    expect(save(root).code).toBe(0);
    const saved = tip(root, "twin/feature");
    expect(saved).not.toBe(before);
    const refused = settle(root, [FILE]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `greenline settle: twin/feature and twin/other both changed ${SECOND} too; write it as it should stand, save it and name it: greenline settle ${SECOND} ${FILE}`,
    );
    expect(tip(root, "twin/feature")).toBe(saved);
    expect(parentsOf(root, "twin/feature")).toHaveLength(1);
    const both = settle(root, [FILE, SECOND]);
    expect(both.err).toBe("");
    expect(parentsOf(root, "twin/feature")).toHaveLength(2);
  });

  it("refuses a file in more than one pair until --with names the pair", () => {
    const root = workspace(dirs);
    followLeft(root);
    noted(root, "main", {
      with: "twin/feature",
      files: [FILE],
      by: "landing",
      change: "2026-11-24-loans",
      // A commit the default branch holds, so the note stands at the follow.
      commit: git(root, "rev-parse", "main"),
    });
    const refused = settle(root, [FILE]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `greenline settle: ${FILE} is in more than one pair, with twin/other and with main; name the pair: greenline settle ${FILE} --with <twin>`,
    );
    expect(parentsOf(root, "twin/feature")).toHaveLength(1);
    const chosen = settle(root, [FILE, "--with", "twin/other"]);
    expect(chosen.err).toBe("");
    expect(chosen.out).toContain("settled: twin/other merged into twin/feature");
    expect(parentsOf(root, "twin/feature")).toHaveLength(2);
    expect(unmergedTwins(storeOfRoot(root))["main"]).toHaveLength(1);
  });

  it("refuses files of more than one pair, so a refusal never follows a merge made", () => {
    const root = workspace(dirs);
    followLeft(root);
    const other = "ledger/2026-11-24-other.md";
    noted(root, "main", {
      with: "twin/feature",
      files: [other],
      by: "landing",
      change: "2026-11-24-loans",
      commit: git(root, "rev-parse", "main"),
    });
    writeRecords(root, other, record(SHARED, " elsewhere"));
    expect(save(root).code).toBe(0);
    const before = tip(root, "twin/feature");
    const refused = settle(root, [FILE, other]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `greenline settle: the files named are in more than one pair, with twin/other and with main; settle one pair at a time: greenline settle ${FILE}, then greenline settle ${other}`,
    );
    expect(tip(root, "twin/feature")).toBe(before);
    expect(parentsOf(root, "twin/feature")).toHaveLength(1);
  });

  it("never merges back a fetched twin that holds history a redaction rewrote", () => {
    const root = workspace(dirs);
    followLeft(root);
    const store = storeOfRoot(root);
    const old = tip(root, "twin/other") ?? "";
    // A twin fetched before a redaction here, still holding the history the redaction rewrote.
    const fetched = "refs/remotes/origin/twin/feature";
    const ran = spawnSync(
      "git",
      ["--git-dir", join(store, "repo.git"), "update-ref", fetched, old],
      { env: { ...process.env, GREENLINE_WRITER: "1" }, encoding: "utf8" },
    );
    expect(ran.status, ran.stderr).toBe(0);
    writeFileSync(
      storeFolderPath(store, "redacted"),
      `${JSON.stringify([{ first: old, old, next: old, path: "ledger/secret.txt", twin: "twin/feature" }])}\n`,
    );
    noted(root, "twin/feature", { with: fetched, files: [FILE], by: "fetch" });
    const before = tip(root, "twin/feature");
    const refused = settle(root, [FILE, "--with", "origin/twin/feature"]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      "origin/twin/feature holds history a redaction rewrote: run 'greenline redact ledger/secret.txt --twin origin/twin/feature' here, and a settle never merges it",
    );
    expect(tip(root, "twin/feature")).toBe(before);
  });

  it("answers a pair held for redacted history with its own step", () => {
    const root = workspace(dirs);
    followLeft(root);
    const token = "ledger/2026-11-24-loans/token.txt";
    noted(root, "main", {
      with: "twin/feature",
      files: [token],
      by: "redacted",
      change: "2026-11-24-loans",
    });
    const refused = settle(root, [token]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain(
      `greenline settle: ${token} is held for history a redaction rewrote, which a settle does not merge; twin/feature holds history a redaction rewrote, so the landing of 2026-11-24-loans waits: run 'greenline redact ${token} --twin twin/feature' here.`,
    );
    expect(parentsOf(root, "twin/feature")).toHaveLength(1);
  });
});
