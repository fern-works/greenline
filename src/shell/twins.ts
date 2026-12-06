import { mkdirSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { commitLines, type BindingTable } from "../core/binding.ts";
import { twinRef } from "../core/store.ts";
import { indexStands, lineTwins, refreshedTable } from "./bindings.ts";
import { readGit } from "./code-tree.ts";
import { replaceFile } from "./fs/io.ts";
import { defaultBranch } from "./hooks.ts";
import {
  cleanUpTwins,
  deadCheckoutNamed,
  releaseDeadCheckouts,
  type FollowRequest,
} from "./records.ts";
import { FETCHED_PREFIX, FETCHED_ROOT } from "../core/remote.ts";
import {
  codeRefOf,
  fetchedTwinsOf,
  folderTwinOf,
  gitDirsOf,
  refValueOf,
  storeFolderPath,
  storeRefsUnder,
  type RecordsHere,
} from "./store.ts";
import { noteUnmerged, pruneUnmerged, unmergedTwins } from "./unmerged.ts";
import { followLandings, landRecords, type RecordsLanded } from "./landings.ts";
import { recordsLandingOwed } from "./records-owed.ts";
import { catchUpFolder, mergeTwin, type Held } from "./writer.ts";
import { redactedHistory, redactionsKnown } from "./redactions.ts";
import { shareBegun } from "./remote.ts";

/*
 * The twins follow the code (J-253, rulings 9, 10 and 18; N-77, sections 11
 * and 12), at the follow every command runs and never at a hook's event: a
 * folder a writer moved its twin under is brought to its tip; a landing on
 * the code's default branch is found and merged into the artifacts' `main`
 * (`./landings.ts`); and where the
 * code's branch now holds a commit whose binding line another twin holds and
 * this checkout's twin lacks, as after a merge or a rebase of the code, that
 * twin is merged into this one. A command whose code refs did not move since
 * the last follow, and that has no twin left unmerged, starts no git process
 * for it.
 */

/** The code's local branches by name, read from git's files with no git process: the loose refs and the packed ones. */
function codeBranches(root: string): readonly string[] {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) return [];
  const names = new Set<string>();
  const walk = (folder: string, prefix: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries)
      if (entry.isDirectory()) walk(join(folder, entry.name), `${prefix}${entry.name}/`);
      else names.add(`${prefix}${entry.name}`);
  };
  walk(join(dirs.commonDir, "refs", "heads"), "");
  try {
    for (const line of readFileSync(join(dirs.commonDir, "packed-refs"), "utf8").split("\n")) {
      const name = /^[0-9a-f]{40,64} refs\/heads\/(.+)$/.exec(line.trim())?.[1];
      if (name !== undefined) names.add(name);
    }
  } catch {
    // No packed refs.
  }
  return [...names].sort();
}

/** The code's refs the twins' work reads: HEAD, the default branch here and at the remote, and the local branches' names, which the clean-up reads. */
function codeRefs(root: string): string {
  const named = defaultBranch(root) ?? "main";
  return [
    codeRefOf(root, "HEAD") ?? "",
    codeRefOf(root, `refs/heads/${named}`) ?? "",
    codeRefOf(root, `refs/remotes/origin/${named}`) ?? "",
    codeBranches(root).join(","),
  ].join(" ");
}

/** The tips a fetch laid in the store, read with no git process: a fetch wakes the follow (J-254, ruling 15). */
function fetchedTips(store: string): string {
  return [...storeRefsUnder(store, FETCHED_ROOT)].map(([ref, tip]) => `${ref}=${tip}`).join(",");
}

/**
 * Take the fetched twins of this checkout's twin and of `main` (J-254,
 * ruling 14), under the lock the caller holds: a fast-forward of this
 * machine's twin, or J-253's merge; an authored file both changed leaves
 * the pair unmerged and noted. The store's own twins stand; nothing fetched
 * is laid over them.
 * @param held proof that the store's lock is held
 * @param here the records folder
 * @param twin this checkout's twin
 * @returns false where a merge did not finish, so the next command runs it again
 */
function takeFetched(held: Held, here: RecordsHere, twin: string): boolean {
  let whole = true;
  for (const name of [...new Set([twin, "main"])])
    for (const [ref, tip] of fetchedTwinsOf(held.store, name)) {
      if (refValueOf(held.store, twinRef(name)) === undefined) continue;
      // History a redaction rewrote here is never taken back (J-254, ruling 27).
      if (redactedHistory(held.store, tip) !== undefined) continue;
      const merged = mergeTwin(held, name, ref, undefined, name === twin ? here : undefined);
      const note = { with: ref, by: "fetch" as const };
      if (merged.kind === "unmerged") noteUnmerged(held, name, { ...note, files: merged.files });
      else if (merged.kind === "failed") whole = false;
      else noteUnmerged(held, name, { ...note, files: undefined });
    }
  return whole;
}

/** The file that notes the code's refs a checkout's last follow of the twins read. */
function followedPath(here: RecordsHere): string {
  return storeFolderPath(here.store, "followed", here.name);
}

/** Whether the twins' work is owed: the code's refs moved since the last, the index is gone, a twin is left unmerged, a records landing is owed (J-282, ruling 2), or the map names a dead checkout (J-289, ruling 4). */
function owed(here: RecordsHere, twin: string, refs: string, fresh: boolean): boolean {
  if (!indexStands(here.store) || fresh || recordsLandingOwed(here.store)) return true;
  if (deadCheckoutNamed(here)) return true;
  const notes = unmergedTwins(here.store);
  if ((notes[twin] ?? []).length > 0 || (notes["main"] ?? []).length > 0) return true;
  try {
    return readFileSync(followedPath(here), "utf8").trim() !== refs;
  } catch {
    return true;
  }
}

/** The code commits of a list the code's HEAD holds, by one git process: those `rev-list` does not name past HEAD. */
function heldByHead(root: string, commits: readonly string[]): ReadonlySet<string> {
  if (commits.length === 0) return new Set();
  const outside = readGit(root, [
    "rev-list",
    "--ignore-missing",
    ...commits,
    "--not",
    "HEAD",
    "--",
  ]);
  if (outside._tag === "err") return new Set();
  const lacking = new Set(outside.value.split("\n").map((line) => line.trim()));
  const known = readGit(root, ["rev-list", "--no-walk", "--ignore-missing", ...commits, "--"]);
  const present = new Set(
    known._tag === "ok" ? known.value.split("\n").map((line) => line.trim()) : [],
  );
  return new Set(commits.filter((commit) => present.has(commit) && !lacking.has(commit)));
}

/**
 * The twins that hold a binding line of a commit the code's HEAD holds and
 * this checkout's twin lacks (ruling 9), `main` first, found through the
 * index's note of which twin holds each line.
 * @param root the code checkout's root
 * @param store the store's folder
 * @param twin this checkout's twin
 * @param table the binding lines
 * @returns the twins to merge in
 */
function mergesOwed(
  root: string,
  store: string,
  twin: string,
  table: BindingTable,
): readonly string[] {
  const holders = lineTwins(store);
  const lacking = new Map<string, readonly string[]>();
  for (const [commit, line] of commitLines(table)) {
    const on = holders.get(line.id) ?? [];
    if (on.length > 0 && !on.includes(twin)) lacking.set(commit, on);
  }
  if (lacking.size === 0) return [];
  const held = heldByHead(root, [...lacking.keys()]);
  const twins = new Set<string>();
  for (const commit of held)
    for (const other of lacking.get(commit) ?? [])
      // A twin fetched from a typed address or a bundle reaches main only by its change's landing (J-254, ruling 33).
      if (other.startsWith(FETCHED_ROOT) && !other.startsWith(FETCHED_PREFIX)) continue;
      else if (other !== twin && refValueOf(store, twinRef(other)) !== undefined) twins.add(other);
  if (twins.size === 0) return [];
  // History a redaction rewrote is never merged in (J-254, ruling 35).
  const known = redactionsKnown(store);
  for (const other of twins) {
    const tip = refValueOf(store, twinRef(other));
    if (tip !== undefined && redactedHistory(store, tip, known) !== undefined) twins.delete(other);
  }
  return [...twins].sort((a, b) =>
    a === "main" ? -1 : b === "main" ? 1 : a < b ? -1 : a > b ? 1 : 0,
  );
}

/**
 * Follow the code with the twins, under the lock the caller holds, after
 * the folder followed the code's branch: the folder brought to its twin's
 * tip where a writer moved it, and each twin the code's merges owe merged
 * into this checkout's twin, a twin left unmerged noted with its files; and
 * the records of a change set done with no tied commit landed (J-282,
 * ruling 2). Never throws: what cannot run now runs at the next command.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 * @param here the records folder
 * @param request the claims a release reads, and a test's seam at each point of a merge
 * @returns what the records landings did
 */
export function followTwins(
  held: Held,
  root: string,
  here: RecordsHere,
  request: FollowRequest,
): readonly RecordsLanded[] {
  const at = request.at;
  const twin = folderTwinOf(here.store, here.name);
  if (twin === undefined) return [];
  // A folder a writer moved its twin under, a kill after a merge's move among them, is brought to the tip.
  catchUpFolder(here);
  // A share from now begun and not finished takes nothing fetched and lands nothing until it finishes (J-254, ruling 32).
  if (shareBegun(here.store) !== undefined) return [];
  // The note is read back trimmed, so the refs are joined with no space left at the end where nothing was fetched.
  const refs = [codeRefs(root), fetchedTips(here.store)].filter((part) => part !== "").join(" ");
  const noted = request.recordsOwed ?? [];
  if (!owed(here, twin, refs, noted.length > 0)) return [];
  // This machine's twin and main take what a fetch brought before the landings are read (J-254, ruling 14).
  const taken = takeFetched(held, here, twin);
  // A dead checkout is released before the landings are read, so its snapshot rides the landing's merge (ruling 27), and before the binding lines are read, so those its holding twin's join brought are read with them (J-296, ruling 2).
  releaseDeadCheckouts(held, root, here, request);
  let table = refreshedTable(here.store, held);
  // A landing is found and merged into the artifacts' main first (rulings 11, 12 and 23).
  const landed = followLandings(held, root, here, table, at);
  // A landing moved main, so the lines main holds are read again before the records landings and the merges it may have made owed no more.
  if (landed.landings > 0) table = refreshedTable(here.store, held);
  // Then the records of a change set done with no tied commit, after the code's landings, so one whose twin waited on another change's lands with it (J-282, ruling 2).
  const records = landRecords(held, root, here, table, at, noted);
  if (records.outcomes.some((outcome) => outcome.kind === "landed"))
    table = refreshedTable(here.store, held);
  let whole = landed.whole && taken && records.whole;
  const owedTwins = mergesOwed(root, here.store, twin, table);
  // A pair the follow left unmerged goes once the code no longer owes its merge, as after a code merge undone (ruling 26).
  pruneUnmerged(
    held,
    (waiting, note) => waiting === twin && note.by === "follow" && !owedTwins.includes(note.with),
  );
  // A folder's unsaved file a merge would lay over keeps that merge unmade and named (ruling 10; `mergeTwin`).
  for (const other of owedTwins) {
    const merged = mergeTwin(held, twin, other, at, here);
    const note = { with: other, by: "follow" as const };
    if (merged.kind === "unmerged") noteUnmerged(held, twin, { ...note, files: merged.files });
    else if (merged.kind === "failed") whole = false;
    else noteUnmerged(held, twin, { ...note, files: undefined });
  }
  // The clean-up last, once main holds what the landings merged (ruling 15).
  cleanUpTwins(held, root);
  // A merge or a landing that did not finish leaves the refs unnoted, so the next command runs it again.
  if (!whole) return records.outcomes;
  try {
    mkdirSync(storeFolderPath(here.store, "followed"), { recursive: true });
    void replaceFile(followedPath(here), `${refs}\n`);
  } catch {
    // A note not written makes the next command read the twins again.
  }
  return records.outcomes;
}
