import { describe, expect, it } from "vitest";
import { movedRefs } from "../../../src/shell/remote.ts";

/**
 * What a fetch says arrived (J-254, ruling 6): each branch that moved, and
 * never the remote's `HEAD`, which names a branch and is no twin (the walk
 * on the candidate).
 */
describe("J-254 S1 what arrived", () => {
  it("names each branch that moved, and not the remote's HEAD", () => {
    const before = new Map([["refs/remotes/origin/main", "a".repeat(40)]]);
    const after = new Map([
      ["refs/remotes/origin/HEAD", "b".repeat(40)],
      ["refs/remotes/origin/main", "b".repeat(40)],
      ["refs/remotes/origin/twin/feature", "c".repeat(40)],
    ]);
    expect(movedRefs(before, after).map((each) => each.ref)).toEqual([
      "refs/remotes/origin/main",
      "refs/remotes/origin/twin/feature",
    ]);
  });
});
