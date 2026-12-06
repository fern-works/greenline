/**
 * The settle of a pair of twins left unmerged, its pure half (J-265, rulings
 * 2 to 5): which side of a pair is the merge's receiver, which pair each
 * named file belongs to and every refusal, the merge's plan with this
 * checkout's text standing for each named file whichever side it is on,
 * and the step's words the status, the landing's refusal and the transport
 * say.
 */
import { describe, expect, it } from "vitest";
import {
  choosePairs,
  settlerOf,
  settleWhere,
  sidesOf,
  type PairNote,
} from "../../../src/core/settle.ts";
import { keepSide, planMerge } from "../../../src/core/twin-merge.ts";
import { unmergedStep } from "../../../src/core/mirror.ts";

const tree = (entries: Record<string, string>): ReadonlyMap<string, string> =>
  new Map(Object.entries(entries));

const SHARED = "ledger/2026-11-24-shared.md";
const OTHER = "ledger/2026-11-24-other.md";

const follow: PairNote = {
  waiting: "twin/feature",
  with: "twin/other",
  files: [SHARED],
  by: "follow",
};
const landing: PairNote = {
  waiting: "main",
  with: "twin/feature",
  files: [SHARED],
  by: "landing",
  change: "2026-11-24-loans",
  commit: "c".repeat(40),
};
const holding: PairNote = {
  waiting: "detached/shelf-ab12",
  with: "main",
  files: [SHARED],
  by: "holding",
};
const fetch: PairNote = {
  waiting: "main",
  with: "refs/remotes/origin/main",
  files: [SHARED],
  by: "fetch",
};
const redacted: PairNote = {
  waiting: "main",
  with: "twin/feature",
  files: ["ledger/2026-11-24-loans/token.txt"],
  by: "redacted",
  change: "2026-11-24-loans",
};

describe("J-265 ruling 2 the receiver of each kind of pair", () => {
  it("merges the other twin into the one that waits, and a holding twin into the branch's twin it waits on", () => {
    expect(sidesOf(follow)).toEqual({ receiving: "twin/feature", other: "twin/other" });
    expect(sidesOf(landing)).toEqual({ receiving: "main", other: "twin/feature" });
    expect(sidesOf(fetch)).toEqual({ receiving: "main", other: "refs/remotes/origin/main" });
    expect(sidesOf(holding)).toEqual({ receiving: "main", other: "detached/shelf-ab12" });
  });
});

describe("J-265 ruling 2 the merge's plan with the named files kept from one side", () => {
  const base = tree({ [SHARED]: "b0", "a.md": "a0" });
  const ours = tree({ [SHARED]: "b1", "a.md": "a0" });
  const theirs = tree({ [SHARED]: "b2", "a.md": "a2", [OTHER]: "o2" });

  it("keeps the receiver's text of a named file, taking the rest by the merge's rule", () => {
    const plan = keepSide(planMerge(base, ours, theirs), ours, theirs, {
      side: "ours",
      files: new Set([SHARED]),
    });
    expect(plan.conflicts).toEqual([]);
    expect(plan.take).toEqual([
      { path: "a.md", blob: "a2" },
      { path: OTHER, blob: "o2" },
    ]);
  });

  it("takes the other's text of a named file where this checkout's twin is the other", () => {
    const plan = keepSide(planMerge(base, ours, theirs), ours, theirs, {
      side: "theirs",
      files: new Set([SHARED]),
    });
    expect(plan.conflicts).toEqual([]);
    expect(plan.take).toEqual(
      expect.arrayContaining([
        { path: SHARED, blob: "b2" },
        { path: "a.md", blob: "a2" },
      ]),
    );
  });

  it("takes the other's deletion of a named file it kept, and leaves a conflict it was not given", () => {
    const gone = tree({ "a.md": "a0" });
    const both = tree({ [SHARED]: "b1", [OTHER]: "x1" });
    const plan = keepSide(
      planMerge(tree({ [SHARED]: "b0", [OTHER]: "x0" }), both, gone),
      both,
      gone,
      { side: "theirs", files: new Set([SHARED]) },
    );
    expect(plan.take).toEqual(expect.arrayContaining([{ path: SHARED, blob: null }]));
    expect(plan.conflicts).toEqual([OTHER]);
  });
});

describe("J-265 rulings 2 and 3 which pair a named file settles, and every refusal", () => {
  const notes = [follow, landing, holding, fetch, redacted];

  it("finds the pair this checkout's twin is on either side of, with the side its text is on", () => {
    expect(choosePairs([follow], "twin/feature", [SHARED], undefined, new Set())).toEqual({
      kind: "settle",
      pairs: [
        {
          note: follow,
          receiving: "twin/feature",
          other: "twin/other",
          keep: "ours",
          files: [SHARED],
        },
      ],
    });
    expect(choosePairs([landing], "twin/feature", [SHARED], undefined, new Set())).toEqual({
      kind: "settle",
      pairs: [
        {
          note: landing,
          receiving: "main",
          other: "twin/feature",
          keep: "theirs",
          files: [SHARED],
        },
      ],
    });
    expect(choosePairs([holding], "detached/shelf-ab12", [SHARED], undefined, new Set())).toEqual({
      kind: "settle",
      pairs: [
        {
          note: holding,
          receiving: "main",
          other: "detached/shelf-ab12",
          keep: "theirs",
          files: [SHARED],
        },
      ],
    });
  });

  it("refuses a file no pair of this checkout's twin names, saying where its pair is settled", () => {
    const refused = choosePairs([landing], "twin/elsewhere", [SHARED], undefined, new Set());
    expect(refused).toEqual({
      kind: "refused",
      message: `no pair left unmerged with twin/elsewhere names ${SHARED}; main and twin/feature name it, settled from a checkout of branch feature`,
    });
    expect(choosePairs([], "twin/feature", ["ledger/x.md"], undefined, new Set())).toEqual({
      kind: "refused",
      message: "no pair left unmerged with twin/feature names ledger/x.md",
    });
  });

  it("refuses a file the records folder holds unsaved", () => {
    expect(choosePairs([follow], "twin/feature", [SHARED], undefined, new Set([SHARED]))).toEqual({
      kind: "refused",
      message: `the records folder holds ${SHARED} unsaved; save it with greenline save, then settle it`,
    });
  });

  it("refuses a pair with a file it was not given, listing it", () => {
    const two = { ...follow, files: [OTHER, SHARED] };
    expect(choosePairs([two], "twin/feature", [SHARED], undefined, new Set())).toEqual({
      kind: "refused",
      message: `twin/feature and twin/other both changed ${OTHER} too; write it as it should stand, save it and name it: greenline settle ${OTHER} ${SHARED}`,
    });
  });

  it("refuses a pair held for redacted history, naming its own step", () => {
    const file = redacted.files[0] ?? "";
    expect(choosePairs([redacted], "twin/feature", [file], undefined, new Set())).toEqual({
      kind: "redacted",
      note: redacted,
    });
  });

  it("refuses a file in more than one pair until --with names one, then settles that one", () => {
    const refused = choosePairs([follow, landing], "twin/feature", [SHARED], undefined, new Set());
    expect(refused).toEqual({
      kind: "refused",
      message: `${SHARED} is in more than one pair, with twin/other and with main; name the pair: greenline settle ${SHARED} --with <twin>`,
    });
    const chosen = choosePairs([follow, landing], "twin/feature", [SHARED], "main", new Set());
    expect(chosen.kind === "settle" ? chosen.pairs.map((pair) => pair.note) : []).toEqual([
      landing,
    ]);
  });

  it("reads --with as the twin's shown name, a fetched twin's among them", () => {
    const chosen = choosePairs(notes, "main", [SHARED], "origin/main", new Set());
    expect(chosen.kind === "settle" ? chosen.pairs.map((pair) => pair.note) : []).toEqual([fetch]);
  });
});

describe("J-265 ruling 5 the step the status names for a pair", () => {
  const repository = "/home/o/.greenline/stores/s/repo.git";

  it("names the file, the command that prints the other twin's text and the settle from this checkout", () => {
    expect(
      unmergedStep(
        { twin: "twin/feature", with: "twin/other", files: [SHARED] },
        repository,
        "twin/feature",
      ),
    ).toBe(
      `both changed ${SHARED}; git --git-dir "${repository}" show twin/other:${SHARED} prints twin/other's text; write it in the records folder as it should stand, save it, and run greenline settle ${SHARED} from this checkout, which merges the two keeping this checkout's text`,
    );
    // This checkout's twin is the one merged in, as at a landing from the change's checkout.
    expect(
      unmergedStep(
        { twin: "main", with: "twin/feature", files: [SHARED] },
        repository,
        "twin/feature",
      ),
    ).toContain(`show main:${SHARED} prints main's text`);
  });

  it("names the checkout the pair is settled from where neither twin is this checkout's", () => {
    expect(
      unmergedStep(
        { twin: "main", with: "twin/feature", files: [SHARED] },
        repository,
        "twin/elsewhere",
      ),
    ).toBe(
      `both changed ${SHARED}; git --git-dir "${repository}" show main:${SHARED} prints main's text; in the records folder of a checkout of branch feature, write it as it should stand, save it, and run greenline settle ${SHARED} there, which merges the two keeping twin/feature's text`,
    );
    expect(settleWhere("main")).toBe("a checkout of the default branch");
    expect(settleWhere("detached/shelf-ab12")).toBe("the checkout shelf-ab12");
    // A branch whose name begins with main is a branch, never the default one or a fetched twin.
    expect(settleWhere("twin/maintenance")).toBe("a checkout of branch maintenance");
    expect(settleWhere("twin/main")).toBe("a checkout of branch main");
    expect(settlerOf(["main", "twin/maintenance"])).toBe("twin/maintenance");
    expect(settlerOf(["main", "origin/main"])).toBe("main");
  });
});
