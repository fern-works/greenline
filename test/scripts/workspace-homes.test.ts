import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error plain-mjs gate helper, no declaration file (the gate-outcome precedent)
import { oldFolderProblems, WORKSPACE_HOME } from "../../scripts/lib/workspace-homes.mjs";

/** One home regex for every checker that validates a `.greenline/` path (the map's mismatch 12). */
it("accepts the homes the product defines and refuses anything else under .greenline", () => {
  for (const home of [
    ".greenline/ledger/receipts/x.json",
    ".greenline/ledger/2026-10-08-retry/review-1.md",
    ".greenline/plans/003-login/tickets.md",
    ".greenline/visuals/2026-10-25-auth/a.svg",
    ".greenline/visuals/map/architecture.html",
    ".greenline/visuals",
    ".greenline/tmp/skill/scratch.txt",
    // The 0.2 places the workshop's pages on the recorded 0.2 runs still name.
    ".greenline/manifest.json",
    ".greenline/lock.json",
    ".greenline/WORK.md",
    ".greenline/THIRD_PARTY_NOTICES.md",
    ".greenline/DECISIONS.md",
    ".greenline/policy-changes.json",
  ])
    expect(WORKSPACE_HOME.test(home), home).toBe(true);
  for (const other of [
    ".greenline/notes.md",
    ".greenline/evidence/x",
    ".greenline.json.bak",
    ".greenline/diagrams/auth/a.svg",
    ".greenline/map/map.md",
  ])
    expect(WORKSPACE_HOME.test(other), other).toBe(false);
});

it("S20 the plan directory is a workspace home, and the earlier artifacts' home is not", () => {
  expect(WORKSPACE_HOME.test(".greenline/plans/001-auth/tickets.md")).toBe(true);
  expect(WORKSPACE_HOME.test(".greenline/ledger/2026-10-04-fix-login.md")).toBe(true);
  expect(WORKSPACE_HOME.test(".greenline/work/tickets/TKT-001.md")).toBe(false);
});

it("J-258 refuses a guide passage that names the project's old folder, and admits the greenline home and a passage on leaving 0.2", () => {
  const page = [
    "# A page",
    "",
    "Each change's record is `.greenline/ledger/<id>.md`.",
    "",
    "Your records live in `~/.greenline/`, and `.greenline.json` holds the settings.",
    "",
    "A project that ran greenline 0.2 removes its old folder,",
    "`.greenline/`, with `git rm -r .greenline`.",
    "",
    "```text",
    ".greenline/manifest.json   settings",
    "",
    "```",
    "",
    "- **ledger**: the records under",
    "  `.greenline/ledger/`;",
  ].join("\n");
  expect(oldFolderProblems("guide/a.md", page)).toEqual([
    "guide/a.md:3 names the project's old folder .greenline/ outside a passage on leaving greenline 0.2",
    "guide/a.md:11 names the project's old folder .greenline/ outside a passage on leaving greenline 0.2",
    "guide/a.md:16 names the project's old folder .greenline/ outside a passage on leaving greenline 0.2",
  ]);
  // A version that is not 0.2 does not admit the passage.
  expect(oldFolderProblems("guide/b.md", "In 0.25 or 10.2 the `.greenline/` folder.")).toHaveLength(
    1,
  );
});

it("J-258 reads a table row and a list item as passages of their own, the old folder in any spelling, and a fence closed by its marker alone", () => {
  const table = [
    "| Code | Meaning |",
    "| --- | --- |",
    "| GL0451 | a check recorded before 0.2.0 reads as moved |",
    "| GL0452 | the ledger under `.greenline/ledger/` |",
  ].join("\n");
  expect(oldFolderProblems("guide/t.md", table)).toEqual([
    "guide/t.md:4 names the project's old folder .greenline/ outside a passage on leaving greenline 0.2",
  ]);
  const list =
    "- greenline 0.2 kept its records elsewhere\n- the `.greenline/plans/` folder\n  holds a plan";
  expect(oldFolderProblems("guide/l.md", list)).toHaveLength(1);
  for (const text of [
    "Open `./.greenline/ledger/`.",
    "Open `shop/.greenline/manifest.json`.",
    "The `.greenline` folder holds your ledger.",
  ])
    expect(oldFolderProblems("guide/s.md", text)).toHaveLength(1);
  for (const text of [
    "The home `$HOME/.greenline/` and `${HOME}/.greenline/stores/`.",
    "The settings file `.greenline.json`, and `~/.greenline/settings.json`.",
    "Printed whole, `/Users/you/.greenline/stores/` or `/home/you/.greenline/`.",
  ])
    expect(oldFolderProblems("guide/h.md", text)).toEqual([]);
  // A line that only opens with a fence's marker is no closer: the fence goes on to the next line.
  const fenced = "```text\n```text and more\n.greenline/ledger/\n```\n\ngreenline 0.2";
  expect(oldFolderProblems("guide/f.md", fenced)).toHaveLength(1);
});

it("J-297 the quickstart's upgrade keeps the old folder's last state in a commit before it removes the folder, each commit confined to it, then deletes 0.2's working files", () => {
  const page = readFileSync(join(import.meta.dirname, "../../guide/quickstart.md"), "utf8");
  const section = page.split("### A project that ran greenline 0.2")[1]?.split("\n## ")[0] ?? "";
  const fence = /```bash\n([\s\S]*?)\n```/.exec(section)?.[1]?.split("\n") ?? [];
  expect(fence.slice(0, 4)).toEqual([
    "git add -A .greenline",
    `git commit -m "Keep greenline 0.2's records" -- .greenline`,
    "git rm -r .greenline",
    `git commit -m "Remove greenline 0.2's folder" -- .greenline`,
  ]);
  expect(fence.slice(4)).toEqual([
    "rm -rf .greenline",
    "greenline init --force-managed-all",
    "git status",
    "git add -A",
    `git commit -m "Install greenline"`,
  ]);
  expect(section).toContain("nothing to commit");
});

it("J-258 holds every page of the guide to the door on the tree", () => {
  const guide = join(import.meta.dirname, "../../guide");
  const pages = readdirSync(guide).filter((file) => file.endsWith(".md"));
  expect(pages.length).toBeGreaterThanOrEqual(16);
  expect(
    pages.flatMap((file) =>
      oldFolderProblems(`guide/${file}`, readFileSync(join(guide, file), "utf8")),
    ),
  ).toEqual([]);
});
