import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { runAttachCli, runSendCli, runShareCli } from "../../../src/shell/cli/remote.ts";
import { background, changeRecord, onBranch, runOn, saveOn } from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  firstMachine,
  localLeaks,
  remoteHistory,
  remoteRefs,
  storeGit,
  world,
  type Machine,
  type World,
} from "../../helpers/remote.ts";

/**
 * What the remote holds at each level, by a scan of every ref and every
 * blob of every commit it holds (J-254, rulings 16 and 18; the overseer's
 * read): at `off` nothing until the person's send; at `claims` the claim
 * alone; at `records` the claim at once and the twin only once its record
 * carries the owner's yes.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";

/** The main the remote held before the machine's work: what `artifactsFrom` pushed. */
function attached() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const before = remoteHistory(at.artifacts);
  expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
  return { at, a, before };
}

/** The paths of the remote's history the machine's work added, each with its blobs. */
function added(
  at: World,
  before: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, readonly string[]> {
  return new Map(
    [...remoteHistory(at.artifacts)].flatMap(([path, ids]) => {
      const fresh = [...ids].filter((id) => !(before.get(path)?.has(id) ?? false)).sort();
      return fresh.length === 0 ? [] : [[path, fresh] as const];
    }),
  );
}

/** The blob ids a path held over a twin's whole history in the store. */
function storeBlobs(machine: Machine, twin: string, path: string): readonly string[] {
  const commits = storeGit(machine, "rev-list", twin)
    .split("\n")
    .filter((line) => line !== "");
  return [
    ...new Set(
      commits.flatMap((commit) => {
        const entry = storeGit(machine, "ls-tree", commit, "--", path).trim();
        const id = /^\d+ blob ([0-9a-f]+)\t/.exec(entry)?.[1];
        return id === undefined ? [] : [id];
      }),
    ),
  ].sort();
}

describe("J-254 S1 the scan of the remote at each level", () => {
  it("holds nothing new at off until the person's send", () => {
    const { at, a, before } = attached();
    expect(runOn(a, runShareCli, ["--level", "off"]).code).toBe(0);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    background(a);
    expect(remoteRefs(at.artifacts)).toEqual(["refs/heads/main"]);
    expect([...added(at, before).keys()]).toEqual([]);
  });

  it("holds the claim alone at claims: one file, no record's prose", () => {
    const { at, a, before } = attached();
    expect(runOn(a, runShareCli, ["--level", "claims"]).code).toBe(0);
    onBranch(a, "feature", ID, changeRecord(ID, true));
    background(a);
    expect(remoteRefs(at.artifacts)).toEqual(["refs/heads/claim/feature", "refs/heads/main"]);
    expect([...added(at, before).keys()].sort()).toEqual(["claim.json"]);
  });

  it("at records holds the claim and main before the yes, and the twin's whole history only after it", () => {
    const { at, a, before } = attached();
    onBranch(a, "feature", ID, changeRecord(ID, false));
    background(a);
    expect(remoteRefs(at.artifacts)).toEqual(["refs/heads/claim/feature", "refs/heads/main"]);
    // main carries the code's address the attach recorded, and the claim its one file; no record.
    expect([...added(at, before).keys()].sort()).toEqual(["claim.json", "pairing.json"]);
    saveOn(a, `ledger/${ID}.md`, changeRecord(ID, true));
    background(a);
    expect(remoteRefs(at.artifacts)).toEqual([
      "refs/heads/claim/feature",
      "refs/heads/main",
      "refs/heads/twin/feature",
    ]);
    const after = added(at, before);
    expect([...after.keys()].sort()).toEqual(["claim.json", `ledger/${ID}.md`, "pairing.json"]);
    // What left is the twin's history as this store holds it, and nothing else of the record.
    expect(after.get(`ledger/${ID}.md`)).toEqual(
      storeBlobs(a, "refs/heads/twin/feature", `ledger/${ID}.md`),
    );
    expect(runOn(a, runSendCli).code).toBe(0);
  });
});
