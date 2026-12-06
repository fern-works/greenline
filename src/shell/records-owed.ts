import { mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { recordFacts } from "../core/git-hooks.ts";
import { replaceFile } from "./fs/io.ts";
import { storeFolderPath } from "./store.ts";
import type { ClaimRefusal, Held, RecordClaim } from "./writer.ts";

/*
 * The note of the records landings owed (J-282, ruling 2): each change a
 * save set done, with the twin the save committed on, kept in the store's
 * `local/followed/records.json` under the writer's lock before the commit,
 * so the follow after it lands the change's records and a kill between the
 * two is landed by the next command's follow. The records landing itself
 * is `landRecords` in `./landings.ts`, which keeps and drops these notes; a
 * release's snapshot notes here too, so this module imports neither.
 */

/** What a records landing waits on: another change's record its twin holds, by one of its paths, or its code branch's code the default branch lacks. */
export type RecordsWait =
  | { readonly on: "record"; readonly path: string }
  | { readonly on: "code"; readonly branch: string };

/** One change a records landing owes: the change, the twin its done save was on, and what it waits on while it waits. */
export interface RecordsOwed {
  readonly change: string;
  readonly twin: string;
  readonly waits?: RecordsWait | undefined;
}

const RECORDS_OWED = z
  .array(
    z.object({
      change: z.string(),
      twin: z.string(),
      waits: z
        .discriminatedUnion("on", [
          z.object({ on: z.literal("record"), path: z.string() }),
          z.object({ on: z.literal("code"), branch: z.string() }),
        ])
        .optional(),
    }),
  )
  .catch([]);

/** The note of the records landings owed, one for the store. */
function recordsOwedPath(store: string): string {
  return storeFolderPath(store, "followed", "records.json");
}

/**
 * The records landings the store owes, read with no git process.
 * @param store the store's folder
 * @returns each change owed, with its twin and what it waits on
 */
export function recordsOwed(store: string): readonly RecordsOwed[] {
  try {
    return RECORDS_OWED.parse(JSON.parse(readFileSync(recordsOwedPath(store), "utf8")));
  } catch {
    return [];
  }
}

/**
 * Write the note whole, under the lock; an empty note leaves an empty list.
 * @param held proof that the store's lock is held
 * @param owed the changes owed
 * @returns false where the note could not be written
 */
export function writeRecordsOwed(held: Held, owed: readonly RecordsOwed[]): boolean {
  try {
    mkdirSync(storeFolderPath(held.store, "followed"), { recursive: true });
    return replaceFile(recordsOwedPath(held.store), `${JSON.stringify(owed)}\n`)._tag === "ok";
  } catch {
    return false;
  }
}

/**
 * Whether a records landing is owed that wakes the follow: a change noted
 * and not waiting on a landing, which a code ref's move or another records
 * landing wakes instead.
 * @param store the store's folder
 * @returns true where the next follow lands records
 */
export function recordsLandingOwed(store: string): boolean {
  return recordsOwed(store).some((each) => each.waits === undefined);
}

/** Whether a claim sets its record done: done after, and not done before. */
function setsDone(claim: RecordClaim): boolean {
  if (claim.after === undefined || recordFacts(claim.after).state !== "done") return false;
  return claim.before === undefined || recordFacts(claim.before).state !== "done";
}

/**
 * Note, under the lock and before the commit, each change a commit's claims
 * set done on a twin that are not refused (J-282, ruling 2); the work
 * straight on `main` notes nothing, its records being there already.
 * @param held proof that the store's lock is held
 * @param twin the twin the commit is on, undefined where it is not known
 * @param claims the commit's changed records
 * @param refusals the claims' refusals
 * @param owed the changes noted, also kept here for the same save's follow, which lands them should the note not be written
 */
export function noteDoneClaims(
  held: Held,
  twin: string | undefined,
  claims: readonly RecordClaim[],
  refusals: readonly ClaimRefusal[],
  owed?: RecordsOwed[],
): void {
  if (twin === undefined || twin === "main") return;
  const changes = claims
    .filter((claim) => setsDone(claim) && !refusals.some((refusal) => refusal.path === claim.path))
    .map((claim) => claim.id);
  if (changes.length === 0) return;
  for (const change of changes)
    if (!(owed ?? []).some((each) => each.change === change && each.twin === twin))
      owed?.push({ change, twin });
  const standing = recordsOwed(held.store);
  const fresh = changes.filter(
    (change) =>
      !standing.some(
        (each) => each.change === change && each.twin === twin && each.waits === undefined,
      ),
  );
  if (fresh.length === 0) return;
  writeRecordsOwed(held, [
    ...standing.filter((each) => !(fresh.includes(each.change) && each.twin === twin)),
    ...fresh.map((change) => ({ change, twin })),
  ]);
}
