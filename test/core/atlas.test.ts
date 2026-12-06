/**
 * The atlas's files and its facts (J-147 S1; J-253, ruling 13): one file for
 * each page, the layers and each refresh, read into one atlas with a file
 * that does not read named and left out; the major-change reading and its
 * words, and the atlas line the mirror and status print, the map read by its
 * content and no commit counted.
 */
import { describe, expect, it } from "vitest";
import { err, ok } from "../../src/commons/result.ts";
import {
  assembleAtlas,
  atlasLine,
  atlasPageOf,
  atlasPagePath,
  majorChange,
  majorWords,
  parseAtlasLayers,
  parseAtlasPage,
  parseAtlasRefresh,
  type MajorFacts,
} from "../../src/core/atlas.ts";

const PAGE = {
  schema: "greenline.atlas-page/v1",
  title: "Loans",
  layer: "core",
  summary: "Lends a book.",
  files: ["src/loans/"],
  read: "2026-10-28",
  calls: [],
};

const REFRESH = {
  schema: "greenline.atlas-refresh/v1",
  change: "2026-10-28-loans",
  whole: false,
  pages: ["loans"],
  greenline: "0.2.0",
  cost: "one agent, four minutes",
};

const NONE: MajorFacts = {
  newModules: [],
  modelPaths: [],
  spanned: [],
  drifting: 0,
  pages: 6,
};

describe("J-253 ruling 13 the atlas holds one file for each page", () => {
  it("reads a page, the layers and a refresh, each from its own file, the cost kept", () => {
    expect(parseAtlasPage(JSON.stringify(PAGE), "p")._tag).toBe("ok");
    expect(
      parseAtlasLayers(JSON.stringify({ schema: "greenline.atlas-layers/v1", layers: [] }), "l")
        ._tag,
    ).toBe("ok");
    const refresh = parseAtlasRefresh(JSON.stringify(REFRESH), "r");
    expect(refresh._tag === "ok" ? refresh.value.cost : undefined).toBe("one agent, four minutes");
  });

  it("reads the content greenline stamps, and refuses a page that names a commit to count from", () => {
    const content = { "src/loans/": "a".repeat(40) };
    const stamped = parseAtlasPage(
      JSON.stringify({ ...PAGE, content, drawn: "b".repeat(40) }),
      "p",
    );
    expect(stamped._tag === "ok" ? stamped.value.content : undefined).toEqual(content);
    expect(parseAtlasPage(JSON.stringify({ ...PAGE, commit: "0123abc" }), "p")._tag).toBe("err");
    expect(parseAtlasPage("{", "p")._tag).toBe("err");
  });

  it("names a page's file by the subsystem, and reads the subsystem back from it", () => {
    expect(atlasPagePath("loans")).toBe("visuals/atlas/pages/loans.json");
    expect(atlasPageOf("visuals/atlas/pages/loans.json")).toBe("loans");
    expect(atlasPageOf("visuals/atlas/layers.json")).toBeUndefined();
  });

  it("assembles the atlas from its files, a file that does not read and a page whose layer or calls stand nowhere named and left out", () => {
    const page = parseAtlasPage(JSON.stringify(PAGE), "p");
    const caller = parseAtlasPage(
      JSON.stringify({ ...PAGE, title: "Desk", calls: ["loans"] }),
      "q",
    );
    const lost = parseAtlasPage(JSON.stringify({ ...PAGE, calls: ["members"] }), "r");
    const elsewhere = parseAtlasPage(JSON.stringify({ ...PAGE, layer: "edge" }), "s");
    if (page._tag !== "ok" || caller._tag !== "ok" || lost._tag !== "ok" || elsewhere._tag !== "ok")
      throw new Error("the pages read");
    const read = assembleAtlas({
      layers: ok(["entry", "core"]),
      pages: new Map([
        ["loans", page],
        ["desk", caller],
        ["lost", lost],
        ["elsewhere", elsewhere],
        ["broken", parseAtlasPage("{", "visuals/atlas/pages/broken.json")],
      ]),
      refreshes: [parseAtlasRefresh(JSON.stringify(REFRESH), "r")],
    });
    expect(read.atlas.subsystems.map((subsystem) => subsystem.name)).toEqual(["desk", "loans"]);
    expect(read.atlas.refreshes).toHaveLength(1);
    expect(read.unread.map((unread) => unread.path)).toEqual([
      "visuals/atlas/pages/broken.json",
      "visuals/atlas/pages/elsewhere.json",
      "visuals/atlas/pages/lost.json",
    ]);
    expect(assembleAtlas({ pages: new Map(), refreshes: [] }).atlas.layers).toEqual([]);
    void err;
  });
});

describe("J-147 S1 the major change since the map", () => {
  it("reads nothing below the thresholds", () => {
    expect(majorChange(NONE)).toBeUndefined();
    expect(majorChange({ ...NONE, drifting: 1, spanned: ["loans"] })).toBeUndefined();
  });

  it("names each fact in the row's order: a module, a shape, a span, a third of the pages, and counts no commit since the map (J-253, ruling 13)", () => {
    expect(
      majorChange({ ...NONE, newModules: ["billing"], modelPaths: ["db/schema.sql"] }),
    ).toEqual({
      kind: "module",
      module: "billing",
    });
    expect(majorChange({ ...NONE, modelPaths: ["db/schema.sql"] })).toEqual({
      kind: "model",
      path: "db/schema.sql",
    });
    expect(majorChange({ ...NONE, spanned: ["loans", "members"] })).toEqual({
      kind: "span",
      subsystems: ["loans", "members"],
    });
    expect(majorChange({ ...NONE, drifting: 2 })).toEqual({ kind: "pages", drifting: 2, pages: 6 });
    expect(majorChange({ ...NONE, pages: 0 })).toBeUndefined();
  });

  it("says each fact in the owner's words", () => {
    expect(majorWords({ kind: "module", module: "billing" })).toBe(
      "a new top-level module, billing/, holds code",
    );
    expect(majorWords({ kind: "span", subsystems: ["loans", "members"] })).toBe(
      "this change spans loans and members",
    );
    expect(majorWords({ kind: "pages", drifting: 2, pages: 6 })).toBe(
      "2 of the atlas's 6 pages drift",
    );
  });
});

describe("J-147 S1 the atlas line", () => {
  it("says none, and a major change since the map as a fact, never an offer", () => {
    expect(atlasLine({ pages: 0, drifting: 0, map: null })).toBe("atlas: none");
    expect(
      atlasLine({
        pages: 0,
        drifting: 0,
        map: null,
        major: { kind: "module", module: "billing" },
      }),
    ).toBe(
      "atlas: none; a major change since the map: a new top-level module, billing/, holds code",
    );
  });

  it("counts the pages and the drifting ones, names the map's tier by its content, the major change and the pages the close refreshes", () => {
    expect(atlasLine({ pages: 4, drifting: 1, map: "drifting" })).toBe(
      "atlas: 4 pages, 1 drifting; map drifting",
    );
    expect(atlasLine({ pages: 4, drifting: 1, map: "fresh" })).toBe(
      "atlas: 4 pages, 1 drifting; map current",
    );
    expect(atlasLine({ pages: 1, drifting: 0, map: null })).toBe("atlas: 1 page, 0 drifting");
    expect(
      atlasLine({
        pages: 4,
        drifting: 2,
        map: "drifting",
        major: { kind: "pages", drifting: 2, pages: 4 },
        touched: ["loans", "map"],
      }),
    ).toBe(
      "atlas: 4 pages, 2 drifting; map drifting; a major change since the map: 2 of the atlas's 4 pages drift; this change touched loans, map: the close refreshes them",
    );
  });
});

describe("J-147 the atlas line past the close's three pages", () => {
  it("leaves the pages past the close's three to the owner's ask", () => {
    expect(
      atlasLine({
        pages: 6,
        drifting: 4,
        map: null,
        touched: ["a", "b", "c", "d"],
      }),
    ).toBe(
      "atlas: 6 pages, 4 drifting; this change touched 4 pages, more than the three the close refreshes: the rest wait for the owner's ask",
    );
  });
});
