import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { gitObjectId } from "../commons/hash.ts";
import { treePath } from "../core/pages.ts";
import { FixedAnswers, OBJECT_ID, pinnedHead } from "./code-tree.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { codeRefOf, folderTwinOf, gitAt, placeOf, recordsHere, storeFolderPath } from "./store.ts";

/*
 * The content a page names, as the code's tree holds it (J-253, ruling 13):
 * git's own id of each covered path at HEAD, a file's blob or a directory's
 * tree, read by one git process for every page at once, and the blob of a
 * page's own drawing in the records folder, read with no git process.
 */

/** What a tree named by its whole id holds at some paths: fixed for good. */
const idsAt = new FixedAnswers<ReadonlyMap<string, string> | undefined>();

/**
 * The ids of paths in a tree, by one `git cat-file --batch-check`, which
 * names each path's own object however the paths nest; a path the tree does
 * not hold is left out; undefined where git cannot read the tree.
 */
function listIds(
  root: string,
  tree: string,
  paths: readonly string[],
): ReadonlyMap<string, string> | undefined {
  try {
    const out = gitAt(root).text(["cat-file", "--batch-check=%(objectname) %(objecttype)"], {
      stdio: ["pipe", "pipe", "pipe"],
      input: `${paths.map((path) => `${tree}:${path}`).join("\n")}\n`,
    });
    const ids = new Map<string, string>();
    const lines = out.split("\n");
    paths.forEach((path, at) => {
      const [id, type] = (lines[at] ?? "").trim().split(" ");
      if (id !== undefined && /^[0-9a-f]{40,64}$/.test(id) && type !== "missing") ids.set(path, id);
    });
    return ids;
  } catch {
    return undefined;
  }
}

/**
 * The ids of paths in the tree of the code's HEAD, by one git process for
 * them all, each path read as git's tree names it, a trailing slash gone; a
 * path the tree does not hold is left out. Within a pinned reading, or where
 * HEAD's commit is read from git's files, the answer is kept for that
 * commit.
 * @param root the code checkout's root
 * @param paths the covered paths
 * @returns each id by its path in the tree, or undefined where HEAD names no tree git reads
 */
export function headIds(
  root: string,
  paths: readonly string[],
): ReadonlyMap<string, string> | undefined {
  const asked = [...new Set(paths.map(treePath))].filter((path) => path !== "").sort();
  if (asked.length === 0) return new Map();
  const head = pinnedHead(root) ?? codeRefOf(root, "HEAD");
  if (head === undefined) return undefined;
  const read = (): ReadonlyMap<string, string> | undefined => listIds(root, head, asked);
  return OBJECT_ID.test(head)
    ? idsAt.answer(root, `${head}\0${asked.join("\0")}`, read, (ids) => ids !== undefined)
    : read();
}

/**
 * The blob of a file of the records folder as it stands, read with no git
 * process.
 * @param root the code checkout's root
 * @param path the file's path from the records folder's root
 * @returns the blob's id, or undefined where the file does not read
 */
export function fileBlob(root: string, path: string): string | undefined {
  try {
    return gitObjectId("blob", readFileSync(placeOf(root, path)));
  } catch {
    return undefined;
  }
}

/**
 * The blob of a file of the code's working tree as it stands, read with no
 * git process: a document's own bytes, which a save compares with the one
 * its stamp names before it reads HEAD's tree.
 * @param root the code checkout's root
 * @param path the file's path from the root
 * @returns the blob's id, or undefined where the file does not read
 */
export function codeFileBlob(root: string, path: string): string | undefined {
  try {
    return gitObjectId("blob", readFileSync(join(root, path)));
  } catch {
    return undefined;
  }
}

/** The pages a twin took, each blob by its path, by the twin. */
const TAKEN = z.record(z.string(), z.record(z.string(), z.string())).catch({});

/** The pages each twin took before a refresh, read with no git process. */
function readTaken(store: string): Readonly<Record<string, Readonly<Record<string, string>>>> {
  try {
    return TAKEN.parse(JSON.parse(readFileSync(storeFolderPath(store, "taken"), "utf8")));
  } catch {
    return {};
  }
}

/**
 * Whether a file of the records folder stands as reuse before refresh took
 * it onto its twin, no agent having written it since (ruling 14): a page
 * taken is no page the change rewrote.
 * @param root the code checkout's root
 * @param path the file's path from the records folder's root
 * @param blob the file's blob as it stands
 * @returns true where it is the blob taken
 */
export function takenAsIs(root: string, path: string, blob: string | undefined): boolean {
  const here = recordsHere(root);
  if (here === undefined || blob === undefined) return false;
  const twin = folderTwinOf(here.store, here.name);
  return twin !== undefined && readTaken(here.store)[twin]?.[path] === blob;
}

/**
 * Note, under the lock, the blobs a twin took before a refresh, so the done
 * door reads them as no rewrite (J-253, ruling 14).
 * @param store the store's folder
 * @param twin the twin that took them
 * @param files the paths and their blobs
 */
export function noteTaken(
  store: string,
  twin: string,
  files: readonly { readonly path: string; readonly blob: string | null }[],
): void {
  const prior = readTaken(store);
  const own = { ...prior[twin] };
  for (const file of files) if (file.blob !== null) own[file.path] = file.blob;
  mkdirSync(storeFolderPath(store, "derived"), { recursive: true });
  void atomicWriteFile(
    storeFolderPath(store, "taken"),
    `${JSON.stringify({ ...prior, [twin]: own })}\n`,
  );
}
