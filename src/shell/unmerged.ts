import { mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { atomicWriteFile } from "./fs/io.ts";
import { twinRef } from "../core/store.ts";
import { artifactsAt, refValueOf, storeFolderPath } from "./store.ts";
import type { Held } from "./writer.ts";

/*
 * The twins left unmerged (J-253, rulings 10, 17 and 26): where a merge of
 * twins found an authored file both twins changed apart, or one a records
 * folder on the receiving twin holds unsaved, it made nothing, and the
 * store's derived index notes the pair, the twin it waits to merge with, the
 * files and what owes the merge, by the twin that waits, so the status and
 * the mirror name each of them with no git process. A pair's note stands
 * only while both twins stand and that merge is still owed: it goes once
 * the merge is made, once either twin is gone or the waiting twin holds the
 * other, and once what owed it no longer does.
 */

/**
 * What owes a pair's merge: the follow of the code's merges, a landing, a
 * holding twin's way back, or a fetched twin taken (J-254, ruling 14); or a
 * landing held because the twin holds history a redaction rewrote, its
 * file the redacted path (J-254, ruling 35).
 */
type UnmergedBy = "follow" | "landing" | "holding" | "fetch" | "redacted";

/** One twin left unmerged: the twin it waits to merge with, the files both changed, and what owes the merge. */
export interface Unmerged {
  readonly with: string;
  readonly files: readonly string[];
  readonly by: UnmergedBy;
  /** For a landing, the change landed and the code commit it landed at. */
  readonly change?: string | undefined;
  readonly commit?: string | undefined;
  /** For a landing of a change landed before, its newest landed line's id then, which never counts as this landing's (J-265, ruling 8). */
  readonly prior?: string | undefined;
}

const NOTES = z
  .record(
    z.string(),
    z.array(
      z.object({
        with: z.string(),
        files: z.array(z.string()),
        by: z.enum(["follow", "landing", "holding", "fetch", "redacted"]),
        change: z.string().optional(),
        commit: z.string().optional(),
        prior: z.string().optional(),
      }),
    ),
  )
  .catch({});

/**
 * The twins left unmerged, by the twin that waits, read with no git process.
 * @param store the store's folder
 * @returns each twin's notes, one for each twin it waits to merge with
 */
export function unmergedTwins(store: string): Readonly<Record<string, readonly Unmerged[]>> {
  try {
    return NOTES.parse(JSON.parse(readFileSync(storeFolderPath(store, "unmerged"), "utf8")));
  } catch {
    return {};
  }
}

/** Write the notes whole, a twin with none left out. */
function writeNotes(held: Held, notes: ReadonlyMap<string, readonly Unmerged[]>): void {
  const kept = [...notes].filter(([, each]) => each.length > 0);
  mkdirSync(storeFolderPath(held.store, "derived"), { recursive: true });
  // A note that could not be written is written again by the next merge that finds the file.
  void atomicWriteFile(
    storeFolderPath(held.store, "unmerged"),
    `${JSON.stringify(Object.fromEntries(kept))}\n`,
  );
}

/**
 * Note a pair of twins left unmerged, or clear that pair's note, under the
 * lock; the notes of other pairs stand.
 * @param held proof that the store's lock is held
 * @param twin the twin that waits, which a records folder or a landing is on
 * @param note the twin it waits to merge with, the files and what owes it; with no files, the pair's note is cleared
 */
export function noteUnmerged(
  held: Held,
  twin: string,
  note: Omit<Unmerged, "files"> & { readonly files: readonly string[] | undefined },
): void {
  if (note.files === undefined) {
    clearUnmerged(held, twin, note.with);
    return;
  }
  const prior = unmergedTwins(held.store);
  const kept = (prior[twin] ?? []).filter((each) => each.with !== note.with);
  const next = new Map(Object.entries(prior));
  next.set(twin, [...kept, { ...note, files: [...note.files] }]);
  writeNotes(held, next);
}

/**
 * Clear one pair's note under the lock, once a settle made its merge
 * (J-265, ruling 8); the notes of other pairs stand.
 * @param held proof that the store's lock is held
 * @param twin the twin that waits
 * @param other the twin it waited to merge with
 */
export function clearUnmerged(held: Held, twin: string, other: string): void {
  const prior = unmergedTwins(held.store);
  const standing = prior[twin] ?? [];
  if (!standing.some((each) => each.with === other)) return;
  const next = new Map(Object.entries(prior));
  next.set(
    twin,
    standing.filter((each) => each.with !== other),
  );
  writeNotes(held, next);
}

/**
 * Drop each note whose merge is no longer owed (ruling 26), under the lock:
 * one whose twin or other twin no longer stands, one whose receiving twin
 * holds the other's tip, as after a kill between a merge's move and its
 * note, the receiver being the branch's twin for a holding twin's join
 * (J-296, ruling 3), and one a caller's reading names as owed no more. One git process
 * for each note left to read, and none where no note stands.
 * @param held proof that the store's lock is held
 * @param owedNoMore a caller's reading of a note, true where what owed it no longer does
 */
export function pruneUnmerged(
  held: Held,
  owedNoMore: (twin: string, note: Unmerged) => boolean = () => false,
): void {
  const prior = unmergedTwins(held.store);
  if (Object.keys(prior).length === 0) return;
  let dropped = false;
  const next = new Map<string, readonly Unmerged[]>();
  for (const [twin, notes] of Object.entries(prior)) {
    const tip = refValueOf(held.store, twinRef(twin));
    const kept = notes.filter((note) => {
      const other = refValueOf(held.store, twinRef(note.with));
      // A holding twin's join is made once the branch's twin, its receiver, holds the holding twin's tip, never the other way (J-296, ruling 3; `sidesOf`).
      const made =
        tip !== undefined &&
        other !== undefined &&
        (note.by === "holding"
          ? storeHolds(held.store, other, tip)
          : storeHolds(held.store, tip, other));
      const stands = tip !== undefined && other !== undefined && !made && !owedNoMore(twin, note);
      if (!stands) dropped = true;
      return stands;
    });
    next.set(twin, kept);
  }
  if (dropped) writeNotes(held, next);
}

/**
 * Whether one commit of the store holds another, by one git process where
 * they differ; a failure reads as no.
 * @param store the store's folder
 * @param tip the commit that may hold the other
 * @param commit the commit held
 * @returns true where it holds it
 */
export function storeHolds(store: string, tip: string, commit: string): boolean {
  if (tip === commit) return true;
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", commit, tip], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    return true;
  } catch {
    return false;
  }
}
