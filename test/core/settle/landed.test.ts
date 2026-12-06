/**
 * A change landed twice (J-265, ruling 7; Q-19): the newest `landed` line is
 * the change's landing, in the product's reader and in what greenline/readers
 * exports; an earlier line still ties its commit to the change.
 */
import { describe, expect, it } from "vitest";
import {
  commitLines,
  landedLine,
  mergeTables,
  type BindingLine,
} from "../../../src/core/binding.ts";
import * as readers from "../../../src/readers/index.ts";

const CHANGE = "2026-11-25-loans";

const landed = (id: string, at: string, commit: string): BindingLine => ({
  v: 1,
  id,
  kind: "landed",
  change: CHANGE,
  at,
  by: "finder",
  branch: "main",
  tree: "a".repeat(40),
  code: null,
  parents: ["b".repeat(40)],
  patch: null,
  commit,
  of: null,
  from: null,
  previous: null,
  how: "word",
});

describe("J-265 ruling 7 the newest landed line is the landing", () => {
  const first = landed("0000000000000001", "2026-11-25T10:00:00.000Z", "c".repeat(40));
  const second = landed("0000000000000002", "2026-11-25T11:00:00.000Z", "d".repeat(40));
  // Two twins' lines read in either order, as a store's twins are.
  const table = mergeTables([
    { lines: new Map([[CHANGE, [second]]]), records: new Map() },
    { lines: new Map([[CHANGE, [first]]]), records: new Map() },
  ]);

  it("reads the newest line as the change's landing, here and in the readers' export", () => {
    expect(landedLine(table, CHANGE)).toEqual(second);
    expect(readers.landedLine(table, CHANGE)).toEqual(second);
  });

  it("keeps the earlier line's commit tied to the change", () => {
    expect(commitLines(table).get("c".repeat(40))?.change).toBe(CHANGE);
    expect(commitLines(table).get("d".repeat(40))?.change).toBe(CHANGE);
  });
});
