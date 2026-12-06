import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STORE } from "../core/store.ts";
import { readGit } from "./code-tree.ts";

/*
 * A stop's patch (J-249, ruling 4; N-77, section 15, statement 7): the
 * edits the owner saw, the code's tracked changes against HEAD and each
 * untracked file the project does not ignore, written as one patch `git
 * apply` takes, so a stopped change resumes on another machine. The
 * practice's own folder is left out, and a file that is not text is named
 * and left out, since a patch carries text.
 */

/** A stop's patch and the files it took. */
export interface StopPatch {
  readonly patch: string;
  readonly files: readonly string[];
  /** Untracked files left out, not being text. */
  readonly skipped: readonly string[];
}

/** An untracked file as a patch that creates it, or undefined for a file that is not text. */
function newFilePatch(root: string, path: string): string | undefined {
  let bytes: Buffer;
  try {
    bytes = readFileSync(join(root, path));
  } catch {
    return undefined;
  }
  if (bytes.includes(0)) return undefined;
  const text = bytes.toString("utf8");
  const header = [`diff --git a/${path} b/${path}`, "new file mode 100644"];
  if (text === "") return `${header.join("\n")}\n`;
  const lines = text.split("\n");
  const ends = text.endsWith("\n");
  if (ends) lines.pop();
  return [
    ...header,
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${String(lines.length)} @@`,
    ...lines.map((line) => `+${line}`),
    ...(ends ? [] : ["\\ No newline at end of file"]),
    "",
  ].join("\n");
}

/**
 * The patch of the edits a stop keeps (J-249, ruling 4), read from the
 * code's repository without writing to it.
 * @param root the code checkout's root
 * @returns the patch and the files it took, or undefined where git cannot say
 */
export function stopPatch(root: string): StopPatch | undefined {
  const outside = `:(exclude)${STORE.settings}`;
  const tracked = readGit(root, ["diff", "--binary", "HEAD", "--", ".", outside]);
  const names = readGit(root, ["diff", "--name-only", "-z", "HEAD", "--", ".", outside]);
  const untracked = readGit(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ".",
    outside,
  ]);
  if (tracked._tag === "err" || names._tag === "err" || untracked._tag === "err") return undefined;
  const added: string[] = [];
  const skipped: string[] = [];
  const parts: string[] = [tracked.value];
  for (const path of untracked.value
    .split("\0")
    .filter((each) => each !== "")
    .sort()) {
    const patch = newFilePatch(root, path);
    if (patch === undefined) skipped.push(path);
    else {
      parts.push(patch);
      added.push(path);
    }
  }
  return {
    patch: parts.join(""),
    files: [...names.value.split("\0").filter((each) => each !== ""), ...added].sort(),
    skipped,
  };
}
