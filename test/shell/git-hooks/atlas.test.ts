/**
 * done waits for the atlas pages the change touched, refreshed or left in the owner's words
 * (J-147 S3), at the writer's save since J-249.
 */
import { describe, expect, it } from "vitest";
import {
  useShims,
  BRANCH,
  checkout,
  fixture,
  type Fixture,
  ID,
  OPEN,
  opened,
  type Ran,
  record,
  saveRecord,
  saveRecords,
  usePath,
  withClose,
} from "./shared.ts";

useShims();

describe("J-147 S3 done waits for the atlas pages the change touched, refreshed or left in the owner's words", () => {
  /** The atlas's files for the pages given, each covering its folder under src/, stamped by the save that follows (J-253, ruling 13). */
  const atlas = (space: Fixture, names: readonly string[]): void => {
    space.write(
      "visuals/atlas/layers.json",
      JSON.stringify({ schema: "greenline.atlas-layers/v1", layers: ["core"] }),
    );
    for (const name of names)
      space.write(
        `visuals/atlas/pages/${name}.json`,
        JSON.stringify({
          schema: "greenline.atlas-page/v1",
          title: name,
          layer: "core",
          summary: `The ${name}.`,
          files: [`src/${name}/`],
          read: "2026-10-28",
          calls: [],
        }),
      );
  };

  /** A change on its branch whose commit touched the pages given, the atlas read before it on main. */
  const built = (names: readonly string[], pages: readonly string[] = names): Fixture => {
    const space = fixture();
    for (const name of names) space.write(`src/${name}/a.js`, "a\n");
    space.git("add", ".");
    expect(space.git("commit", "--quiet", "--no-verify", "-m", "code").code).toBe(0);
    atlas(space, names);
    // Each page's own file, which the close's refresh rewrites (J-227 S1).
    for (const name of names) space.write(`visuals/subsystems/${name}.md`, `# ${name}\n`);
    // The atlas is the records folder's since J-249, saved on main's twin before the change's branch is cut.
    const saved = saveRecords(space);
    expect(saved.code, saved.err).toBe(0);
    checkout(space, "-b", BRANCH);
    expect(saveRecord(space, OPEN).code).toBe(0);
    for (const name of pages) space.write(`src/${name}/a.js`, "b\n");
    space.git("add", ".");
    const work = space.git("commit", "--quiet", "-m", "build");
    expect(work.code, work.err).toBe(0);
    return space;
  };

  /** The close, saved: the writer checks done's claims at the save (J-249, ruling 17). */
  const close = (space: Fixture, lines: readonly string[] = [], closeText = "Closed."): Ran =>
    saveRecord(
      space,
      withClose(
        record(["choice: accepted", "state: done", 'outcome: "The change landed."', ...lines]),
        closeText,
      ),
    );

  it("refuses done while a touched page drifts with no refresh, naming the page and the way forward", () => {
    usePath();
    const space = built(["loans", "members"], ["loans"]);
    const refused = close(space);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `the change cannot be marked done yet: ledger/${ID}.md sets state: done, and the page it touched, loans, drifted with no refresh; have one fresh agent refresh it and name the refresh in the record's refreshes, or write the owner's words "leave the pages" in its close; atlas-refresh`,
    );
  });

  it("lets done through once the record names the refresh, or the owner's words leave the pages", () => {
    usePath();
    const named = close(built(["loans"]), [
      'refreshes:\n  - { by: explain, pages: "loans", cost: "one agent, four minutes" }',
    ]);
    expect(named.code, named.err).toBe(0);
    const left = close(built(["loans"]), [], 'The owner said: "leave the pages as they are".');
    expect(left.code, left.err).toBe(0);
  });

  /** The close's fresh agent's refresh of a page: the page rewritten, which the save stamps again (J-253, ruling 13). */
  const refresh = (space: Fixture, name: string): void => {
    space.write(`visuals/subsystems/${name}.md`, `# ${name}\n\nRefreshed.\n`);
  };

  it("refuses done while the record's refreshes miss a page the change rewrote, whatever the owner's words (J-227 S1, j201t-linear-visuals finding 15)", () => {
    usePath();
    const space = built(["loans"]);
    refresh(space, "loans");
    const refused = close(space, [], 'The owner said: "leave the pages as they are".');
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `the change cannot be marked done yet: ledger/${ID}.md sets state: done, and the change rewrote loans, which the record's refreshes line does not name; name each with the agent that refreshed it and its cost`,
    );
    expect(refused.err).toContain("atlas-refresh");
  });

  it("lets done through once the refreshes line names the page the change rewrote", () => {
    usePath();
    const space = built(["loans"]);
    refresh(space, "loans");
    const named = close(space, [
      'refreshes:\n  - { by: explain, pages: "loans", cost: "one agent, four minutes" }',
    ]);
    expect(named.code, named.err).toBe(0);
  });

  it("holds nothing past three touched pages, where the close's offer stands instead, and nothing with no atlas", () => {
    usePath();
    const many = close(built(["a", "b", "c", "d"]));
    expect(many.code, many.err).toBe(0);
    const space = opened();
    space.write("src/loans/a.js", "b\n");
    space.git("add", ".");
    expect(space.git("commit", "--quiet", "-m", "build").code).toBe(0);
    const bare = close(space);
    expect(bare.code, bare.err).toBe(0);
  });
});
