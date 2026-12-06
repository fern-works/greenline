/**
 * The knowledge's pages, their pure half (J-253, rulings 10, 13 and 14): a
 * page names the content of the files it covers by git's own ids, is
 * current exactly while those are the tree's, whoever drew it and on
 * whichever branch, and counts no commit; it owes its stamp where it names
 * none, covers other files or was drawn again; a merge's mark makes it owed
 * until it is drawn again.
 */
import { describe, expect, it } from "vitest";
import {
  contentAt,
  contentStaleness,
  currentAt,
  markedText,
  owesStamp,
  stampedText,
  treePath,
} from "../../src/core/pages.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const DRAWN = "d".repeat(40);

const ids = (entries: Record<string, string>): ReadonlyMap<string, string> =>
  new Map(Object.entries(entries));

describe("J-253 ruling 13 a page is current while the content it names is the tree's", () => {
  const page = {
    files: ["src/loans/", "src/desk.ts"],
    content: { "src/loans/": A, "src/desk.ts": B },
    drawn: DRAWN,
  };

  it("reads a directory by its tree and a file by its blob, a trailing slash gone", () => {
    expect(treePath("src/loans/")).toBe("src/loans");
    expect(contentAt(page.files, ids({ "src/loans": A }))).toEqual({
      "src/loans/": A,
      "src/desk.ts": null,
    });
  });

  it("is fresh while every id is the tree's, drifting once one moved, stale once a covered file is gone, and counts no commit", () => {
    expect(contentStaleness(page, ids({ "src/loans": A, "src/desk.ts": B }), DRAWN)).toEqual({
      tier: "fresh",
      commitsSince: null,
    });
    expect(contentStaleness(page, ids({ "src/loans": C, "src/desk.ts": B }), DRAWN).tier).toBe(
      "drifting",
    );
    expect(contentStaleness(page, ids({ "src/loans": A }), DRAWN).tier).toBe("stale");
  });

  it("owes its stamp where it names no content, covers other files, or its drawing was written again", () => {
    expect(owesStamp({ files: page.files }, DRAWN)).toBe(true);
    expect(owesStamp(page, DRAWN)).toBe(false);
    expect(owesStamp({ ...page, files: ["src/loans/"] }, DRAWN)).toBe(true);
    expect(owesStamp(page, C)).toBe(true);
    expect(owesStamp(page, undefined)).toBe(false);
  });

  it("reads a page that owes its stamp as fresh, since its stamp names the tree it is read at", () => {
    expect(contentStaleness({ files: page.files }, ids({}), DRAWN).tier).toBe("fresh");
  });

  it("reads a page a merge marked for redrawing as drifting until its drawing is written again", () => {
    const marked = { ...page, redraw: true };
    const tree = ids({ "src/loans": A, "src/desk.ts": B });
    expect(contentStaleness(marked, tree, DRAWN).tier).toBe("drifting");
    expect(contentStaleness(marked, tree, C).tier).toBe("fresh");
  });
});

describe("J-253 ruling 14 a page another twin holds is taken only while its content is the tree's", () => {
  const files = ["src/loans/"];
  it("takes a page whose every id is the tree's, and never one marked, unstamped or covering other files", () => {
    expect(currentAt({ files, content: { "src/loans/": A } }, ids({ "src/loans": A }))).toBe(true);
    expect(currentAt({ files, content: { "src/loans/": A } }, ids({ "src/loans": B }))).toBe(false);
    expect(currentAt({ files }, ids({ "src/loans": A }))).toBe(false);
    expect(
      currentAt({ files, content: { "src/loans/": A }, redraw: true }, ids({ "src/loans": A })),
    ).toBe(false);
    expect(
      currentAt({ files: ["src/"], content: { "src/loans/": A } }, ids({ "src/loans": A })),
    ).toBe(false);
  });
});

describe("J-253 rulings 10 and 13 the stamp and the mark in a page's file", () => {
  it("writes the content and the drawing's blob after the drawer's fields, the mark gone", () => {
    const text = stampedText({ title: "Loans", redraw: true }, { "src/loans/": A }, DRAWN);
    expect(JSON.parse(text)).toEqual({
      title: "Loans",
      content: { "src/loans/": A },
      drawn: DRAWN,
    });
    expect(text.endsWith("}\n")).toBe(true);
  });

  it("marks a page for redrawing, its other keys kept, and marks nothing that is no JSON object", () => {
    expect(JSON.parse(markedText(JSON.stringify({ title: "Loans" })) ?? "")).toEqual({
      title: "Loans",
      redraw: true,
    });
    expect(markedText("# a page")).toBeUndefined();
  });
});
