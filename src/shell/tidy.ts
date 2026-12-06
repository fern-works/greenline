import {
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { dirname, join, parse, sep } from "node:path";
import { localPath, recordsRoot } from "./store.ts";
import { z } from "zod";
import { err, ok, type Result } from "../commons/result.ts";
import { isChangeId } from "../core/change.ts";
import { discussionPath } from "../core/discussion.ts";
import {
  discussionTidyVerdict,
  tidyVerdict,
  type LedgerText,
  type TargetPath,
  type TidyDisk,
  type TidyReason,
  type TidyVerdict,
} from "../core/tidy.ts";
import { RECORDS } from "../core/store.ts";

/**
 * `greenline tidy` on the disk (`workshop/components/cli-contracts.md`,
 * "The tidy command"): it removes a done or dropped change's working folder,
 * `<id>/` in the working files of the store's local folder (J-250, ruling
 * 21), by `tidyVerdict` in `src/core/tidy.ts`, and nothing else. It runs
 * under the writer lock the CLI takes for every write and runs no git; the
 * change's own worktree, which `--worktree` removes, is
 * `src/shell/worktree.ts`'s. Before
 * it removes a folder it checks the disk: the working files' folder is a
 * folder and no link, the working folder is a
 * folder inside it and no link, every file of the ledger could be read, no
 * link in the ledger resolves into the folder, and no local link target,
 * resolved on the disk through any symbolic link, reaches it. The removal
 * never follows a link and never crosses onto another file system: a link
 * inside the folder is removed as a link, and each folder it descends into
 * must still resolve to the place it was reached from. A removal that fails
 * part way leaves the rest of that folder in place for a later run, and
 * `status` keeps reporting it.
 */

/** One working folder tidy kept: where, why, and whether keeping it refuses the request. */
export interface TidyKept {
  readonly path: string;
  readonly reason: TidyReason;
  /** True when keeping it is an error: the change was named, or a finished change's folder could not be removed safely. */
  readonly refused: boolean;
}

/** What one run removed and what it kept, each folder by its whole path. */
export interface TidyReport {
  readonly removed: readonly string[];
  readonly kept: readonly TidyKept[];
}

/** A removal that failed part way: the folder, the error, and what the run had removed before it. */
class TidyRemovalFailed extends Error {
  readonly _tag = "TidyRemovalFailed" as const;
  readonly path: string;
  readonly removed: readonly string[];
  constructor(path: string, message: string, removed: readonly string[]) {
    super(`could not remove '${path}' whole: ${message}; what remains stays for a later run`);
    this.path = path;
    this.removed = removed;
  }
}

const LEDGER = RECORDS.ledger;

/** Whether a path is a folder and no link; false when it is absent. */
function isFolder(path: string): boolean {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/** Whether anything, a dangling link included, stands at a path. */
function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether a folder resolves to exactly the place it was reached from. */
function resolvesTo(path: string, expected: string): boolean {
  try {
    return realpathSync(path) === expected;
  } catch {
    return false;
  }
}

/** An absolute path's segments, compared without regard to case or Unicode form. */
function foldedPath(path: string): readonly string[] {
  return path
    .split(/[\\/]/)
    .filter((segment) => segment !== "")
    .map((segment) => segment.normalize("NFC").toLowerCase());
}

/** Whether one absolute path is the other, stands inside it, or holds it. */
function touches(path: string, folder: string): boolean {
  const a = foldedPath(path);
  const b = foldedPath(folder);
  const inside = (inner: readonly string[], outer: readonly string[]): boolean =>
    outer.length <= inner.length && outer.every((segment, index) => inner[index] === segment);
  return inside(a, b) || inside(b, a);
}

/** Text in the encoding its byte-order mark names, UTF-8 otherwise. */
function decodedText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  return bytes.toString("utf8");
}

/** The ledger read whole: its files' text, and each symbolic link in it with where it resolves. */
type LedgerRead =
  | {
      readonly kind: "read";
      readonly texts: readonly LedgerText[];
      readonly links: readonly { readonly path: string; readonly real: string }[];
    }
  | { readonly kind: "unreadable"; readonly detail: string };

/**
 * Every file under the ledger, whatever its name, its path from the root and
 * its text; a linked folder followed once; and
 * each symbolic link with the place it resolves to. A folder or a file that
 * cannot be read refuses the whole read, since a citation could hide in it;
 * a FIFO, a socket or a device is never opened. No ledger folder holds no
 * file.
 */
function ledgerFiles(root: string): LedgerRead {
  // The ledger is the records folder's since J-249; its paths are read from the folder.
  const base = recordsRoot(root);
  const texts: LedgerText[] = [];
  const links: { path: string; real: string }[] = [];
  const seen = new Set<string>();
  const visit = (relative: string): string | undefined => {
    let real: string;
    let names: readonly string[];
    try {
      real = realpathSync(join(base, relative));
      if (seen.has(real)) return undefined;
      seen.add(real);
      names = readdirSync(join(base, relative)).sort();
    } catch (error) {
      return `${relative}: ${String(error)}`;
    }
    for (const name of names) {
      const path = `${relative}/${name}`;
      const full = join(base, path);
      let isLink: boolean;
      try {
        isLink = lstatSync(full).isSymbolicLink();
      } catch (error) {
        // A folder that lists its names but cannot be entered hides its files: refuse.
        return `${path}: ${String(error)}`;
      }
      if (isLink) {
        try {
          links.push({ path, real: realpathSync(full) });
        } catch (error) {
          // Only a link to nothing, or a loop of links, points at no file a removal could take.
          if (!z.object({ code: z.enum(["ENOENT", "ELOOP"]) }).safeParse(error).success)
            return `${path}: ${String(error)}`;
          continue;
        }
      }
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(full);
      } catch (error) {
        return `${path}: ${String(error)}`;
      }
      if (stat.isDirectory()) {
        const failed = visit(path);
        if (failed !== undefined) return failed;
        continue;
      }
      if (!stat.isFile()) continue;
      try {
        texts.push({ path, text: decodedText(readFileSync(full)) });
      } catch (error) {
        return `${path}: ${String(error)}`;
      }
    }
    return undefined;
  };
  if (!exists(join(base, LEDGER))) return { kind: "read", texts: [], links: [] };
  if (!isFolder(join(base, LEDGER)))
    return { kind: "unreadable", detail: `${LEDGER}: a link or a file, not the ledger folder` };
  const failed = visit(LEDGER);
  return failed === undefined
    ? { kind: "read", texts, links }
    : { kind: "unreadable", detail: failed };
}

/**
 * Where a path resolves on the disk, read segment by segment from a base the
 * way the system reads it: each segment that exists is resolved through its
 * links before the next is read, so a `..` after a link climbs from where the
 * link led; the segments past the first that does not exist are read as text.
 */
function resolvedOnDisk(base: string, segments: readonly string[]): string {
  let current = base;
  let present = true;
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    current = segment === ".." ? dirname(current) : join(current, segment);
    if (!present) continue;
    try {
      current = realpathSync(current);
    } catch {
      present = false;
    }
  }
  return current;
}

/** The records folder's real path, or its named path where it does not stand. */
function recordsReal(root: string): string {
  try {
    return realpathSync(recordsRoot(root));
  } catch {
    return recordsRoot(root);
  }
}

/**
 * The disk's answer for one working folder: whether a local target, read from
 * the directory of the file that holds it in the records folder, from the repository root, or as an
 * absolute path, resolves on the disk into the folder, onto it or onto a
 * folder above it.
 */
function diskFor(rootReal: string, recordsReal: string, folderReal: string): TidyDisk {
  const reaches = (from: string, path: TargetPath): boolean => {
    // A drive-letter path, `C:/...` or `file:///C:/...`, starts at that drive's root.
    const first = path.segments.findIndex((segment) => segment !== "");
    const drive = first === -1 ? undefined : /^[a-z]:$/i.exec(path.segments[first] ?? "")?.[0];
    if (path.absolute && drive !== undefined)
      return touches(resolvedOnDisk(`${drive}${sep}`, path.segments.slice(first + 1)), folderReal);
    // A ledger file's relative target is read from its own folder in the records folder.
    const bases = path.absolute
      ? [rootReal, parse(rootReal).root]
      : [resolvedOnDisk(recordsReal, from.split("/").slice(0, -1)), rootReal];
    return bases.some((base) => touches(resolvedOnDisk(base, path.segments), folderReal));
  };
  return { folder: folderReal.split(sep).join("/"), reaches };
}

/**
 * Remove a folder and everything under it without following a link or
 * leaving its file system: each entry is read with lstat, a link or a file is
 * unlinked, and a folder is emptied only while it still resolves to the place
 * it was reached from and stands on the tmp folder's file system.
 */
function removeTree(path: string, real: string, device: number): void {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    try {
      unlinkSync(path);
    } catch (error) {
      // A link to a folder on Windows is removed as a folder entry, never through it.
      if (!stat.isSymbolicLink()) throw error;
      rmdirSync(path);
    }
    return;
  }
  if (stat.dev !== device)
    throw new Error(`'${path}' is a mount of another file system; nothing under it was removed`);
  if (realpathSync(path) !== real)
    throw new Error(`'${path}' no longer resolves to '${real}'; nothing under it was removed`);
  for (const name of readdirSync(path)) removeTree(join(path, name), join(real, name), device);
  rmdirSync(path);
}

/**
 * Where the working files' folder is a link, is no folder, or resolves
 * elsewhere than its parent's real path names: the path tidy refuses to
 * remove anything through.
 * @param root the repository root
 * @returns the working files' folder, or undefined when it is not redirected
 */
export function redirection(root: string): string | undefined {
  const working = localPath(root, "work");
  if (!exists(working)) return undefined;
  let parentReal: string;
  try {
    parentReal = realpathSync(dirname(working));
  } catch {
    return working;
  }
  if (!isFolder(working) || !resolvesTo(working, join(parentReal, "work"))) return working;
  return undefined;
}

/** The device id of the file system a path stands on, read without following a link. */
export type DeviceOf = (path: string) => number;

const lstatDevice: DeviceOf = (path) => lstatSync(path).dev;

/**
 * Remove the working folders of finished changes: the one change named, or
 * every change with a working folder when none is named. A named change
 * whose folder is kept is refused; with none named, an open or stopped
 * change's folder and one with no record or an unparsable record are kept
 * quietly, while a finished change's folder that cannot be removed safely,
 * one that is a mount of another file system included, is refused.
 * @param root the repository root
 * @param change the change id named with `--change`, or undefined for every change
 * @param deviceOf the device id a path stands on; the disk's, unless a test names another
 * @returns what was removed and kept, or the removal that failed part way
 */
export function tidyWorkingFolders(
  root: string,
  change: string | undefined,
  deviceOf: DeviceOf = lstatDevice,
): Result<TidyReport, TidyRemovalFailed> {
  if (change !== undefined && !isChangeId(change))
    return ok(refused(localPath(root, "work"), { kind: "not-a-change-id", name: change }));
  return tidyFolders(
    root,
    change,
    (id, ledger, disk) =>
      tidyVerdict(
        id,
        ledger.find((file) => file.path === `${LEDGER}/${id}.md`)?.text,
        ledger.texts,
        disk,
      ),
    deviceOf,
  );
}

/**
 * Remove one discussion's working folder, `<id>/` of the working files, once its
 * record parses and it is declined, promoted or merged, and nothing in the
 * ledger cites a path in it (J-118 S1, `greenline tidy --discussion`): the
 * disk's checks are the changes' own, and keeping it refuses the request.
 * @param root the repository root
 * @param discussion the discussion's id
 * @param deviceOf the device id a path stands on; the disk's, unless a test names another
 * @returns what was removed and kept, or the removal that failed part way
 */
export function tidyDiscussionFolder(
  root: string,
  discussion: string,
  deviceOf: DeviceOf = lstatDevice,
): Result<TidyReport, TidyRemovalFailed> {
  if (!isChangeId(discussion))
    return ok(refused(localPath(root, "work"), { kind: "not-a-discussion-id", name: discussion }));
  return tidyFolders(
    root,
    discussion,
    (id, ledger, disk) =>
      discussionTidyVerdict(
        id,
        ledger.find((file) => file.path === discussionPath(id))?.text,
        ledger.texts,
        disk,
      ),
    deviceOf,
  );
}

/** One folder kept, refusing the request. */
function refused(path: string, reason: TidyReason): TidyReport {
  return { removed: [], kept: [{ path, reason, refused: true }] };
}

/** The ledger as the verdicts read it: its texts, and a finder by path. */
interface LedgerTexts {
  readonly texts: readonly LedgerText[];
  readonly find: (predicate: (file: LedgerText) => boolean) => LedgerText | undefined;
}

/** How one working folder is judged: from its id, the ledger and the disk's view. */
type FolderVerdict = (id: string, ledger: LedgerTexts, disk: TidyDisk | undefined) => TidyVerdict;

/**
 * Remove the working folders the verdict allows: the one named, or every
 * change's when none is named, with the disk's checks before each removal.
 */
function tidyFolders(
  root: string,
  named: string | undefined,
  verdictOf: FolderVerdict,
  deviceOf: DeviceOf,
): Result<TidyReport, TidyRemovalFailed> {
  const redirect = redirection(root);
  if (redirect !== undefined) return ok(refused(redirect, { kind: "redirected" }));
  const working = localPath(root, "work");
  if (!exists(working)) return ok({ removed: [], kept: [] });
  const rootReal = realpathSync(root);
  const workingReal = realpathSync(working);
  const device = deviceOf(working);

  let candidates: readonly string[];
  if (named !== undefined) candidates = exists(join(working, named)) ? [named] : [];
  else {
    try {
      candidates = readdirSync(working)
        .filter((name) => isChangeId(name))
        .sort();
    } catch (error) {
      return ok(refused(working, { kind: "unreadable", detail: `${working}: ${String(error)}` }));
    }
  }
  if (candidates.length === 0) return ok({ removed: [], kept: [] });

  const read = ledgerFiles(root);
  if (read.kind === "unreadable")
    return ok(refused(LEDGER, { kind: "unreadable", detail: read.detail }));
  const ledger: LedgerTexts = {
    texts: read.texts,
    find: (predicate) => read.texts.find(predicate),
  };
  const removed: string[] = [];
  const kept: TidyKept[] = [];
  for (const id of candidates) {
    const path = join(working, id);
    const real = join(workingReal, id);
    // A link in the ledger that resolves into the folder makes it a place the ledger holds.
    const linked = read.links.find((link) => touches(link.real, real));
    const verdict =
      linked === undefined
        ? verdictOf(id, ledger, diskFor(rootReal, recordsReal(root), real))
        : verdictOf(id, { texts: [], find: ledger.find }, undefined);
    const reason: TidyReason | undefined =
      verdict.kind === "keep"
        ? verdict.reason
        : linked === undefined
          ? undefined
          : { kind: "cited", by: linked.path, target: linked.real };
    if (reason !== undefined) {
      const quiet =
        named === undefined &&
        (reason.kind === "unfinished" || reason.kind === "no-record" || reason.kind === "unparsed");
      kept.push({ path, reason, refused: !quiet });
      continue;
    }
    const folder = join(working, id);
    if (!isFolder(folder) || !resolvesTo(folder, real)) {
      kept.push({ path, reason: { kind: "not-a-folder" }, refused: true });
      continue;
    }
    // The working folder itself a mount of another file system is kept; a mount deeper inside stops the removal.
    if (deviceOf(folder) !== device) {
      kept.push({ path, reason: { kind: "redirected" }, refused: true });
      continue;
    }
    try {
      removeTree(folder, real, device);
    } catch (error) {
      return err(new TidyRemovalFailed(path, String(error), removed));
    }
    removed.push(path);
  }
  return ok({ removed, kept });
}
