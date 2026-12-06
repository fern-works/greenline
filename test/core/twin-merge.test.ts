/**
 * The merge of twins, its pure rule (J-253, ruling 10): a file one twin
 * alone changed is taken; a change's bindings merge by the union of their
 * lines by id, in the order written, and never conflict; a page greenline
 * can redraw that both twins changed takes the lander's version and is
 * marked for redrawing; an authored file both changed leaves the twin
 * unmerged, named. Nothing of either twin is dropped.
 */
import { describe, expect, it } from "vitest";
import { bindingLineText, type BindingLine } from "../../src/core/binding.ts";
import { mergeKindOf, planMerge, unionBindings } from "../../src/core/twin-merge.ts";

const ID = "2026-11-24-loans";
const BINDINGS = `ledger/${ID}/bindings.jsonl`;

const tree = (entries: Record<string, string>): ReadonlyMap<string, string> =>
  new Map(Object.entries(entries));

const line = (id: string, at: string): BindingLine => ({
  v: 1,
  id,
  kind: "late",
  change: ID,
  at,
  by: "command",
  branch: null,
  tree: null,
  code: null,
  parents: null,
  patch: null,
  commit: null,
  of: null,
  from: null,
  previous: null,
});

describe("J-253 ruling 10 what kind of file a merge of twins reads", () => {
  it("reads a change's bindings, a page greenline redraws with the file its mark goes in, and an authored file", () => {
    expect(mergeKindOf(BINDINGS)).toEqual({ kind: "bindings" });
    expect(mergeKindOf("visuals/atlas/pages/loans.json")).toEqual({
      kind: "page",
      mark: "visuals/atlas/pages/loans.json",
    });
    expect(mergeKindOf("visuals/subsystems/loans.md")).toEqual({
      kind: "page",
      mark: "visuals/atlas/pages/loans.json",
    });
    expect(mergeKindOf("visuals/subsystems/loans/lend.svg")).toEqual({
      kind: "page",
      mark: "visuals/subsystems/loans/lend.visual.json",
    });
    expect(mergeKindOf("visuals/map/architecture.html")).toEqual({
      kind: "page",
      mark: "visuals/map/architecture.visual.json",
    });
    expect(mergeKindOf("visuals/documents/README.md.json")).toEqual({
      kind: "page",
      mark: "visuals/documents/README.md.json",
    });
    expect(mergeKindOf("visuals/atlas/layers.json")).toEqual({ kind: "page", mark: undefined });
    expect(mergeKindOf("ledger/interface/paths/%2F.json")).toEqual({
      kind: "page",
      mark: undefined,
    });
    expect(mergeKindOf(`ledger/${ID}.md`)).toEqual({ kind: "authored" });
    expect(mergeKindOf("decisions/2026-11-24-cache.md")).toEqual({ kind: "authored" });
  });
});

describe("J-253 ruling 10 the plan of a merge of twins", () => {
  it("takes a file one twin alone changed, added or deleted, and leaves one only the receiver changed", () => {
    const plan = planMerge(
      tree({ "a.md": "1", "gone.md": "2", "kept.md": "3" }),
      tree({ "a.md": "1", "gone.md": "2", "kept.md": "4" }),
      tree({ "a.md": "5", "kept.md": "3", "new.md": "6" }),
    );
    expect(plan).toEqual({
      take: [
        { path: "a.md", blob: "5" },
        { path: "gone.md", blob: null },
        { path: "new.md", blob: "6" },
      ],
      unions: [],
      marks: [],
      conflicts: [],
    });
  });

  it("unites a change's bindings both twins appended to, and never names them a conflict", () => {
    const plan = planMerge(
      tree({ [BINDINGS]: "1" }),
      tree({ [BINDINGS]: "2" }),
      tree({ [BINDINGS]: "3" }),
    );
    expect(plan.unions).toEqual([BINDINGS]);
    expect(plan.conflicts).toEqual([]);
  });

  it("takes the lander's page where both twins redrew it and marks it, and takes a file both changed alike", () => {
    const plan = planMerge(
      tree({ "visuals/subsystems/loans.md": "1", "same.md": "1" }),
      tree({ "visuals/subsystems/loans.md": "2", "same.md": "9" }),
      tree({ "visuals/subsystems/loans.md": "3", "same.md": "9" }),
    );
    expect(plan.take).toEqual([{ path: "visuals/subsystems/loans.md", blob: "3" }]);
    expect(plan.marks).toEqual(["visuals/atlas/pages/loans.json"]);
    expect(plan.conflicts).toEqual([]);
  });

  it("names an authored file both twins changed apart, and one a twin deleted while the other changed it", () => {
    const plan = planMerge(
      tree({ [`ledger/${ID}.md`]: "1", "plans/x/plan.md": "1" }),
      tree({ [`ledger/${ID}.md`]: "2", "plans/x/plan.md": "2" }),
      tree({ [`ledger/${ID}.md`]: "3" }),
    );
    expect(plan.conflicts).toEqual([`ledger/${ID}.md`, "plans/x/plan.md"]);
  });
});

describe("J-253 ruling 10 a change's bindings united by their lines' ids", () => {
  it("keeps every line of both twins once, in the order written", () => {
    const a = line("aaaaaaaaaaaaaaaa", "2026-11-24T10:00:00.000Z");
    const b = line("bbbbbbbbbbbbbbbb", "2026-11-24T11:00:00.000Z");
    const c = line("cccccccccccccccc", "2026-11-24T10:30:00.000Z");
    const ours = [a, b].map(bindingLineText).join("");
    const theirs = [a, c].map(bindingLineText).join("");
    expect(unionBindings(ours, theirs)).toBe([a, c, b].map(bindingLineText).join(""));
    expect(unionBindings(ours, ours)).toBe(ours);
  });

  it("keeps a line that does not read, from either twin, once", () => {
    const a = line("aaaaaaaaaaaaaaaa", "2026-11-24T10:00:00.000Z");
    const united = unionBindings(`${bindingLineText(a)}not json\n`, "not json\nnor this\n");
    expect(united.split("\n").filter((each) => each !== "")).toEqual([
      bindingLineText(a).trim(),
      "not json",
      "nor this",
    ]);
  });
});
