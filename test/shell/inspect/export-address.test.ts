import { h } from "preact";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BindingsView } from "../../../src/shell/inspect/app/bindings.ts";
import { BINDINGS_FIELDS } from "../../../src/shell/inspect/app/origin-fixtures.ts";
import {
  exportHolds,
  herePath,
  linkHeld,
  moveTo,
  shownAt,
} from "../../../src/shell/inspect/app/location.ts";
import { draw } from "./draw.ts";

/*
 * A static export's address (J-256, ruling 9): the page keeps its path after
 * `#`, and nothing moves it to a page the export leaves out, whether a link,
 * a fold or a key asks.
 */

/** The page the app stands on, as a static export opened from its folder. */
interface PageStub {
  hash: string;
  replaced: string[];
  replace: (to: string) => void;
}

let page: PageStub;

beforeEach(() => {
  page = {
    hash: "#/changes",
    replaced: [],
    replace(to) {
      this.replaced.push(to);
      this.hash = to;
    },
  };
  Object.assign(globalThis, {
    document: { documentElement: { dataset: { export: "static" } } },
    location: page,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "document");
  Reflect.deleteProperty(globalThis, "location");
});

describe("a static export's address", () => {
  it("draws only the words that it is not held for an address it does not hold, typed or shared", () => {
    for (const typed of ["/catalogue", "/practice/settings", "/people", "/knowledge/decisions"])
      expect(shownAt(typed), typed).toEqual({ held: false, path: typed });
    expect(shownAt("/changes")).toEqual({ held: true, place: { page: "changes" } });
    // An address that names no page stays the not-found page.
    expect(shownAt("/nowhere/at/all")).toEqual({ held: true, place: undefined });
  });

  it("reads an address's leading slashes and dot segments as its path, never as a host", () => {
    for (const hash of ["#//people", "#/.//people", "#/x/..//catalogue", "#/%2e//interface"]) {
      page.hash = hash;
      const path = herePath();
      expect(shownAt(path), hash).toEqual({ held: false, path });
    }
    expect(exportHolds("//people")).toBe(false);
  });

  it("draws an address the parser refuses as one that names no page, and does not throw", () => {
    for (const hash of ["#//a b", "#//%", "#//[x"]) {
      page.hash = hash;
      expect(() => shownAt(herePath()), hash).not.toThrow();
      expect(shownAt(herePath()), hash).toEqual({ held: true, place: undefined });
    }
  });

  it("draws every page on the viewer's own server", () => {
    Reflect.deleteProperty(globalThis, "document");
    expect(shownAt("/catalogue")).toEqual({ held: true, place: { page: "catalogue" } });
  });

  it("holds the desk, the changes and the knowledge, but no page it leaves out", () => {
    for (const held of ["/", "/changes", "/changes/c1/code", "/changes/c1/changed", "/knowledge"])
      expect(exportHolds(held), held).toBe(true);
    for (const left of [
      "/people",
      "/knowledge/decisions",
      "/changes/c1/deal",
      "/changes/c1/changed/src/a.ts",
      "/interface/notes/n1",
    ]) {
      expect(exportHolds(left), left).toBe(false);
      expect(linkHeld(left), left).toBeNull();
    }
  });

  it("moves to a page it holds, and stays where it is when asked for one it leaves out", () => {
    moveTo("/changes/c1/changed/src/a.ts", true);
    moveTo("/knowledge/decisions");
    expect(page.hash).toBe("#/changes");
    expect(page.replaced).toEqual([]);
    moveTo("/changes/c1/code", true);
    expect(page.replaced).toEqual(["#/changes/c1/code"]);
    moveTo("/knowledge");
    expect(page.hash).toBe("/knowledge");
  });

  it("says on the Bindings view that it names no pair of twins left unmerged", () => {
    const document = {
      schema: "greenline.inspect/v3",
      kind: "bindings",
      read: { at: "2026-11-25T16:00:00.000Z", revision: "export" },
      ...BINDINGS_FIELDS,
      unmerged: [],
    } as const;
    expect(draw(h(BindingsView, { document, focus: null })).text).toContain(
      "names no pair of twins left unmerged",
    );
  });
});
