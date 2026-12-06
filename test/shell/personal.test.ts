/**
 * The personal install's own writes outside the project (J-251, rulings 9
 * and 11): the mark in the clone's git configuration, read with no git
 * process, and greenline's lines in the clone's exclude file, which touch no
 * other line of it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EXCLUDE_BEGIN,
  EXCLUDE_END,
  excludedPaths,
  installLayoutOf,
  markPersonal,
  trackedAmong,
  writeExclude,
} from "../../src/shell/personal.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repository(): string {
  const root = mkdtempSync(join(tmpdir(), "greenline-personal-"));
  roots.push(root);
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  return root;
}

const exclude = (root: string): string => join(root, ".git", "info", "exclude");

describe("J-251 the mark of a personal install", () => {
  it("reads personal where git config set the mark, and the team's once it is taken out", () => {
    const root = repository();
    expect(installLayoutOf(root)).toBe("team");
    expect(markPersonal(root, true)._tag).toBe("ok");
    expect(installLayoutOf(root)).toBe("personal");
    execFileSync("git", ["config", "--local", "greenline.other", "x"], { cwd: root });
    expect(installLayoutOf(root)).toBe("personal");
    expect(markPersonal(root, false)._tag).toBe("ok");
    expect(installLayoutOf(root)).toBe("team");
    // A mark already absent is no failure.
    expect(markPersonal(root, false)._tag).toBe("ok");
  });

  it("reads git's booleans and never a subsection's key", () => {
    const root = repository();
    for (const [value, layout] of [
      ["false", "team"],
      ["yes", "personal"],
      ["0", "team"],
    ] as const) {
      execFileSync("git", ["config", "--local", "greenline.personal", value], { cwd: root });
      expect(installLayoutOf(root)).toBe(layout);
    }
    execFileSync("git", ["config", "--local", "--unset", "greenline.personal"], { cwd: root });
    execFileSync("git", ["config", "--local", "greenline.sub.personal", "true"], { cwd: root });
    expect(installLayoutOf(root)).toBe("team");
  });
});

describe("J-251 greenline's lines in the clone's exclude file", () => {
  it("writes each path between its markers, the owner's lines before and after kept byte for byte", () => {
    const root = repository();
    writeFileSync(exclude(root), "# the owner's\n*.log\n");
    expect(writeExclude(root, ["b.md", ".greenline.json"])._tag).toBe("ok");
    expect(readFileSync(exclude(root), "utf8")).toBe(
      `# the owner's\n*.log\n${EXCLUDE_BEGIN}\n/.greenline.json\n/b.md\n${EXCLUDE_END}\n`,
    );
    writeFileSync(exclude(root), `${readFileSync(exclude(root), "utf8")}build/\n`);
    expect(writeExclude(root, ["c.md"])._tag).toBe("ok");
    expect(readFileSync(exclude(root), "utf8")).toBe(
      `# the owner's\n*.log\n${EXCLUDE_BEGIN}\n/c.md\n${EXCLUDE_END}\nbuild/\n`,
    );
    expect(excludedPaths(root)).toEqual(["c.md"]);
    expect(writeExclude(root, [])._tag).toBe("ok");
    expect(readFileSync(exclude(root), "utf8")).toBe("# the owner's\n*.log\nbuild/\n");
    expect(excludedPaths(root)).toBeUndefined();
  });

  it("escapes git's pattern characters, so each line names its one path and git ignores it", () => {
    const root = repository();
    writeFileSync(join(root, "a[1]*.md"), "x\n");
    writeFileSync(join(root, "a1x.md"), "x\n");
    expect(writeExclude(root, ["a[1]*.md"])._tag).toBe("ok");
    expect(excludedPaths(root)).toEqual(["a[1]*.md"]);
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status).toBe("?? a1x.md\n");
  });

  it("refuses an opening line with no closing one and writes nothing", () => {
    const root = repository();
    writeFileSync(exclude(root), `${EXCLUDE_BEGIN}\n/a.md\n`);
    expect(writeExclude(root, ["b.md"])._tag).toBe("err");
    expect(readFileSync(exclude(root), "utf8")).toBe(`${EXCLUDE_BEGIN}\n/a.md\n`);
  });

  it("names the tracked paths among those given", () => {
    const root = repository();
    writeFileSync(join(root, "AGENTS.md"), "# team\n");
    execFileSync("git", ["add", "AGENTS.md"], { cwd: root });
    expect([...(trackedAmong(root, ["AGENTS.md", "CLAUDE.md", ".claude/x.md"]) ?? [])]).toEqual([
      "AGENTS.md",
    ]);
  });
});
