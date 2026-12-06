import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changedFilesOf, installedTest } from "../../../src/shell/inspect/changed-files.ts";

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("J-250 S1 the installation's files counted apart", () => {
  it("counts the settings and the project's old greenline folder apart, never a path that only begins with its name (ruling 26, N-78)", () => {
    const root = mkdtempSync(join(tmpdir(), "changed-files-"));
    cleanup.push(root);
    const installed = installedTest(root);
    expect(installed(".greenline.json")).toBe(true);
    expect(installed(".greenline/ledger/2026-10-04-a.md")).toBe(true);
    expect(installed(".greenline-notes/a.md")).toBe(false);
    expect(installed("src/a.ts")).toBe(false);
    const files = changedFilesOf(
      [
        {
          hash: "a".repeat(40),
          date: "2026-10-04T00:00:00Z",
          files: [
            { path: "src/a.ts", added: 2, removed: 1 },
            { path: ".greenline/ledger/2026-10-04-a.md", added: 9, removed: 0 },
            { path: ".greenline/visuals/map/one.visual.json", added: 1, removed: 0 },
          ],
        },
      ],
      installed,
    );
    expect(files.totals).toEqual({ files: 1, added: 2, removed: 1 });
    expect(files.groups.map((group) => group.folder)).toEqual(["src"]);
    expect(files.installed).toBe(2);
  });
});
