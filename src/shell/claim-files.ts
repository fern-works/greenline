import { readGit } from "./code-tree.ts";
import { defaultBranch } from "./hooks.ts";
import { codeRefOf } from "./store.ts";

/*
 * The files a twin claim carries (J-254, ruling 18; J-255, ruling 14): the
 * branch's changed files with the working tree's, which the transport sends
 * in the claim and the reader of other people meets with theirs.
 */

/**
 * The files a twin claim names (ruling 18): the code branch's changed files
 * since the default branch, and those changed or added in the working tree.
 * @param root the code checkout's root
 * @returns the paths, sorted
 */
export function claimFiles(root: string): readonly string[] {
  const name = defaultBranch(root) ?? "main";
  const base = [`refs/remotes/origin/${name}`, `refs/heads/${name}`].find(
    (ref) => codeRefOf(root, ref) !== undefined,
  );
  const paths = new Set<string>();
  for (const args of [
    ...(base === undefined ? [] : [["diff", "--name-only", `${base}...HEAD`, "--"]]),
    ["diff", "--name-only", "HEAD", "--"],
    ["ls-files", "--others", "--exclude-standard"],
  ]) {
    const read = readGit(root, args);
    if (read._tag === "ok")
      for (const line of read.value.split("\n")) if (line.trim() !== "") paths.add(line.trim());
  }
  return [...paths].sort();
}
