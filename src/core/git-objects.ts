/*
 * git's object formats for the writer's leanest path (J-252, ruling 10): a
 * tree's entries read and written as git writes them, and a commit's
 * headers read, so the binder lays one appended file onto a twin with no
 * git process but the ref's move.
 */

/** One entry of a tree object: its mode as git writes it, its name and its object's id. */
export interface TreeEntry {
  readonly mode: string;
  readonly name: string;
  readonly id: string;
}

/** A tree's mode as git writes it in a tree object. */
export const TREE_MODE = "40000";

/** A file's mode. */
export const FILE_MODE = "100644";

/**
 * A tree object's entries, in git's order.
 * @param body the tree object's bytes
 * @param width the length of an object id in hex, 40 for SHA-1
 * @returns the entries, or undefined where the bytes do not read as a tree
 */
export function parseTree(body: Buffer, width = 40): readonly TreeEntry[] | undefined {
  const idBytes = width / 2;
  const entries: TreeEntry[] = [];
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(32, at);
    const nul = body.indexOf(0, space + 1);
    if (space === -1 || nul === -1 || nul + 1 + idBytes > body.length) return undefined;
    entries.push({
      mode: body.subarray(at, space).toString("latin1"),
      name: body.subarray(space + 1, nul).toString("utf8"),
      id: body.subarray(nul + 1, nul + 1 + idBytes).toString("hex"),
    });
    at = nul + 1 + idBytes;
  }
  return entries;
}

/** The key git sorts a tree's entries by: the name, a tree's with a slash after it. */
function sortKey(entry: TreeEntry): Buffer {
  return Buffer.from(entry.mode === TREE_MODE ? `${entry.name}/` : entry.name, "utf8");
}

/**
 * A tree object's bytes from its entries, sorted as git sorts them.
 * @param entries the entries, in any order
 * @returns the bytes
 */
export function treeBody(entries: readonly TreeEntry[]): Buffer {
  const sorted = [...entries].sort((a, b) => Buffer.compare(sortKey(a), sortKey(b)));
  return Buffer.concat(
    sorted.flatMap((entry) => [
      Buffer.from(`${entry.mode} ${entry.name}\0`, "utf8"),
      Buffer.from(entry.id, "hex"),
    ]),
  );
}

/**
 * A tree's entries with one entry set: put in place of the one of that
 * name, or added.
 * @param entries the tree's entries
 * @param entry the entry
 * @returns the entries after
 */
export function withEntry(entries: readonly TreeEntry[], entry: TreeEntry): readonly TreeEntry[] {
  return [...entries.filter((known) => known.name !== entry.name), entry];
}

/** A commit object's headers as the writer reads them: its tree, its parents and its author's line. */
export interface CommitHeaders {
  readonly tree: string;
  readonly parents: readonly string[];
  /** The author's line, `<name> <<email>> <seconds> <zone>`. */
  readonly author: string | undefined;
  /** The message, everything after the headers' blank line. */
  readonly message: string;
}

/**
 * A commit object's headers.
 * @param body the commit object's bytes
 * @returns the headers, or undefined where the bytes do not read as a commit
 */
export function parseCommit(body: Buffer): CommitHeaders | undefined {
  const text = body.toString("utf8");
  const split = text.indexOf("\n\n");
  const head = split === -1 ? text : text.slice(0, split);
  let tree: string | undefined;
  const parents: string[] = [];
  let author: string | undefined;
  for (const line of head.split("\n")) {
    if (line.startsWith("tree ")) tree = line.slice(5).trim();
    else if (line.startsWith("parent ")) parents.push(line.slice(7).trim());
    else if (line.startsWith("author ")) author = line.slice(7);
  }
  return tree === undefined
    ? undefined
    : { tree, parents, author, message: split === -1 ? "" : text.slice(split + 2) };
}

/**
 * A commit object's bytes, as git's commit-tree writes one.
 * @param tree the tree
 * @param parents the parents, in order
 * @param person the author's and committer's `<name> <<email>>`
 * @param when the time, `<seconds> <zone>`
 * @param message the message, ending with a newline
 * @returns the bytes
 */
export function commitBody(
  tree: string,
  parents: readonly string[],
  person: string,
  when: string,
  message: string,
): Buffer {
  return Buffer.from(
    [
      `tree ${tree}`,
      ...parents.map((parent) => `parent ${parent}`),
      `author ${person} ${when}`,
      `committer ${person} ${when}`,
      "",
      message,
    ].join("\n"),
    "utf8",
  );
}

/**
 * The seconds and zone of an author's line, `<seconds> <zone>`, as git
 * exports `GIT_AUTHOR_DATE` for a commit's hooks: `@<seconds> <zone>`.
 * @param author the author's line
 * @returns the time, or undefined where the line holds none
 */
export function authorTime(author: string | undefined): string | undefined {
  const match = /\s(\d+)\s([+-]\d{4})\s*$/.exec(author ?? "");
  return match?.[1] === undefined || match[2] === undefined ? undefined : `${match[1]} ${match[2]}`;
}
