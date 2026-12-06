/**
 * The writer's leanest path lays git's objects with no git process (J-252,
 * ruling 10): a blob, trees and a commit written here read back through git
 * as git would have written them, and the repository checks clean.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  commitBody,
  FILE_MODE,
  parseCommit,
  parseTree,
  treeBody,
  TREE_MODE,
  withEntry,
} from "../../src/core/git-objects.ts";
import { readLoose, writeLoose } from "../../src/shell/loose-objects.ts";

const cleanup: string[] = [];
afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

/** A bare repository of the test's own: its git and its objects folder. */
interface Bare {
  readonly git: (...args: string[]) => string;
  readonly objects: string;
}

function bare(): Bare {
  const root = mkdtempSync(join(tmpdir(), "greenline-loose-"));
  cleanup.push(root);
  execFileSync("git", ["init", "--quiet", "--bare", "--object-format=sha1", root]);
  return {
    git: (...args) => execFileSync("git", [`--git-dir=${root}`, ...args], { encoding: "utf8" }),
    objects: join(root, "objects"),
  };
}

describe("J-252 git's loose objects laid with no git process", () => {
  it("writes a blob, nested trees in git's order and a commit that git reads back and fsck passes", () => {
    const { git, objects } = bare();
    const blob = writeLoose(objects, "blob", Buffer.from("a line\n"));
    expect(git("cat-file", "-p", blob)).toBe("a line\n");
    const folder = writeLoose(
      objects,
      "tree",
      treeBody([{ mode: FILE_MODE, name: "bindings.jsonl", id: blob }]),
    );
    // A tree named like a file's prefix sorts as git sorts it: `ledger` the tree after `ledger.md` the file.
    const root = writeLoose(
      objects,
      "tree",
      treeBody(
        withEntry(
          [
            { mode: FILE_MODE, name: "ledger.md", id: blob },
            { mode: FILE_MODE, name: "ledger-a", id: blob },
          ],
          { mode: TREE_MODE, name: "ledger", id: folder },
        ),
      ),
    );
    expect(git("ls-tree", "-r", "--name-only", root).trim().split("\n")).toEqual([
      "ledger-a",
      "ledger.md",
      "ledger/bindings.jsonl",
    ]);
    const commit = writeLoose(
      objects,
      "commit",
      commitBody(root, [], "greenline <writer@greenline.invalid>", "1795493856 +0000", "bind\n"),
    );
    git("update-ref", "refs/heads/main", commit);
    expect(git("rev-parse", `${commit}^{tree}`).trim()).toBe(root);
    expect(git("log", "-1", "--format=%an <%ae> %s", commit).trim()).toBe(
      "greenline <writer@greenline.invalid> bind",
    );
    git("fsck", "--strict", "--no-dangling");
    const read = readLoose(objects, commit);
    expect(read?.type).toBe("commit");
    expect(parseCommit(read?.body ?? Buffer.alloc(0))?.tree).toBe(root);
    expect(
      parseTree(readLoose(objects, root)?.body ?? Buffer.alloc(0))?.map((e) => e.name),
    ).toEqual(["ledger-a", "ledger.md", "ledger"]);
    expect(readLoose(objects, "0".repeat(40))).toBeUndefined();
  });
});
