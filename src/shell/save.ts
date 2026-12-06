import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { err, ok, type Result } from "../commons/result.ts";
import { recordFacts } from "../core/git-hooks.ts";
import type { Installation } from "../core/installation.ts";
import type { Manifest } from "../core/manifest.ts";
import { SHOWN_PATCH } from "../core/mirror.ts";
import type { ModesDefinition } from "../core/modes.ts";
import { RECORDS } from "../core/store.ts";
import { recordClaims, type ClaimsContext } from "./claims.ts";
import {
  ensureRecordsFolder,
  followHeld,
  heldOnMain,
  releaseCheckout,
  type FollowOutcome,
  type RecordsUnavailable,
  type FollowPoint,
  type ReleaseKept,
  type SwitchedSave,
  takeSwitchedSaves,
} from "./records.ts";
import { stampPages } from "./pages.ts";
import { stopPatch } from "./stop-patch.ts";
import { followTwins } from "./twins.ts";
import type { RecordsLanded } from "./landings.ts";
import { noteDoneClaims, type RecordsOwed } from "./records-owed.ts";
import { noteOpened } from "./binder.ts";
import { folderTwinOf, storeFolderPath, StoreWriteFailed, type RecordsHere } from "./store.ts";
import {
  commitFolder,
  withWriterLock,
  type ArtifactFile,
  type CommitOptions,
  type FolderCommit,
  type Held,
  type RecordClaim,
  SaveRefused,
  type SaveMode,
  type WriterBusy,
} from "./writer.ts";

/*
 * Saving (J-249, rulings 4, 13 and 14): what `greenline save`, a session's
 * end and every command run on the records folder, composed from the
 * folder, the writer and the claims. A save follows the code's branch
 * first, then commits the folder's changes on its twin with every changed
 * record's claims checked; a stop takes the patch of the edits the owner
 * saw; a snapshot commits every changed file but a record whose claims
 * fail, which keeps its last save, with the reason in the store's local
 * event log.
 */

/** What a save reads beyond the folder: the workspace's settings and the installation. */
export interface SaveContext {
  readonly root: string;
  readonly manifest: Manifest;
  readonly line: () => ModesDefinition | undefined;
  readonly installation: () => Installation | undefined;
}

/** What a save made: the follow's outcome, the commit, and the files a stop's patch took. */
export interface Saved {
  readonly here: RecordsHere;
  readonly follow: FollowOutcome;
  readonly commit: FolderCommit;
  readonly patched: readonly string[];
  /** The changes this save set stopped anew, whose save prints the others' line (J-255, ruling 15). */
  readonly stopped: readonly string[];
  /** The saves a follow made before a switch since the last save, this save's own follow's among them, which it names (J-276, ruling 4). */
  readonly switched: readonly (SwitchedSave & { readonly held: boolean })[];
  /** What the records landings of the save's follow did, a change set done with no tied commit among them (J-282, ruling 2). */
  readonly records: readonly RecordsLanded[];
}

/** Why a save made nothing: no folder, a busy writer, a refused claim, or git's refusal. */
export type SaveFailure = RecordsUnavailable | WriterBusy | SaveRefused | StoreWriteFailed;

/** The claims a save checks, the main bound of a snapshot and `open` among them (J-249, ruling 14). */
function claimsOf(
  context: SaveContext,
  here: RecordsHere,
  mode: SaveMode,
): (claims: readonly RecordClaim[]) => ReturnType<typeof recordClaims> {
  const claimsContext: ClaimsContext = context;
  return (claims) => [
    ...(mode === "snapshot" ? heldOnMain(context.root, here, claims) : []),
    ...recordClaims(claimsContext, claims),
  ];
}

/**
 * The claims checked, with each change a commit sets done noted before it
 * (J-282, ruling 2), under the lock: a change that reaches done with no tied
 * commit lands its records at the follow after the commit, and a kill
 * between the two at the next command's; a refused claim notes nothing.
 * @param held proof that the store's lock is held
 * @param here the records folder, whose twin the commit is on
 * @param checked the claims as the save checks them
 * @param owed the changes noted, which the same save's follow lands
 * @param passed what to do with the claims that pass, beside the note
 * @returns the claims a commit checks
 */
function notingDone(
  held: Held,
  here: RecordsHere,
  checked: (claims: readonly RecordClaim[]) => ReturnType<typeof recordClaims>,
  owed: RecordsOwed[],
  passed?: (claims: readonly RecordClaim[]) => void,
): (claims: readonly RecordClaim[]) => ReturnType<typeof recordClaims> {
  return (changed) => {
    const refusals = checked(changed);
    passed?.(changed.filter((claim) => !refusals.some((refusal) => refusal.path === claim.path)));
    // The twin the folder is on when the claims are read is the one this commit is on, a save before a switch's among them.
    noteDoneClaims(held, folderTwinOf(here.store, here.name), changed, refusals, owed);
    return refusals;
  };
}

/** Whether a claim sets its record stopped anew. */
function stopsAnew(claim: RecordClaim): boolean {
  if (claim.after === undefined) return false;
  const after = recordFacts(claim.after);
  if (after.state !== "stopped") return false;
  const before = claim.before === undefined ? undefined : recordFacts(claim.before);
  return before?.state !== "stopped" || before.stopped !== after.stopped;
}

/**
 * The stop's patch each record a save stops anew takes (J-249, ruling 4),
 * where its folder holds none yet, with the files it took.
 */
function stopPatches(
  context: SaveContext,
  here: RecordsHere,
  claims: readonly RecordClaim[],
  took: string[],
  stopped: string[],
): readonly ArtifactFile[] {
  return claims.filter(stopsAnew).flatMap((claim) => {
    stopped.push(claim.id);
    const path = `${RECORDS.ledger}/${claim.id}/${SHOWN_PATCH}`;
    if (existsSync(join(here.folder, path))) return [];
    const patch = stopPatch(context.root);
    if (patch === undefined || patch.files.length === 0) return [];
    took.push(...patch.files);
    return [{ path, content: patch.patch }];
  });
}

/** Note in the store's local event log what a snapshot left unsaved and why. */
function noteKept(here: RecordsHere, commit: FolderCommit): void {
  if (commit.kept.length === 0) return;
  try {
    mkdirSync(storeFolderPath(here.store, "local"), { recursive: true });
    appendFileSync(
      storeFolderPath(here.store, "events"),
      commit.kept
        .map(
          (kept) =>
            `${JSON.stringify({ at: new Date().toISOString(), twin: commit.twin, kept: kept.path, reason: kept.reason })}\n`,
        )
        .join(""),
    );
  } catch {
    // A note greenline cannot write leaves the record unsaved all the same.
  }
}

/**
 * Save this checkout's records folder (J-249, rulings 4, 13 and 14): the
 * folder built where it is missing, the code's branch followed, then the
 * folder's changes committed on its twin under the writer's lock; on a
 * holding twin for a branch another checkout holds, or one that waits for
 * its merge, the save commits there (J-262, ruling 4).
 * @param context the workspace and its readers
 * @param mode a save, which refuses on a claim, or a snapshot, which keeps that record's last save
 * @param options the test's seams
 * @param message the commit's message, the mode's where none is given
 * @param releaseAt the test's seam at each step of a release
 * @param tell whether the save names the saves before a switch since the last, as `greenline save` does (J-276, ruling 4)
 * @returns what the save made, or why it made nothing
 */
export function saveRecords(
  context: SaveContext,
  mode: SaveMode,
  options: CommitOptions = {},
  message?: string,
  releaseAt?: (point: FollowPoint) => void,
  tell = false,
): Result<Saved, SaveFailure> {
  const ready = ensureRecordsFolder(context.root);
  if (ready._tag === "err") return ready;
  const here = ready.value;
  const checked = claimsOf(context, here, mode);
  // The changes this save opens: a record the twin did not hold, saved open (J-252, the guess's bound).
  const opening: string[] = [];
  const done = withWriterLock(here.store, (held): Result<Saved, SaveFailure> => {
    const owed: RecordsOwed[] = [];
    const claims = notingDone(held, here, checked, owed, (passed) => {
      for (const claim of passed)
        if (
          claim.before === undefined &&
          claim.after !== undefined &&
          recordFacts(claim.after).state === "open"
        )
          opening.push(claim.id);
    });
    const follow = followHeld(held, context.root, here, { claims, at: releaseAt });
    // The twins follow the code's merges after the save's own commit, so the save names what it saved and a merge meets it as the twin's (J-253, rulings 9 and 10).
    let records: readonly RecordsLanded[] = [];
    const followed = (): void => {
      records = followTwins(held, context.root, here, {
        claims,
        at: releaseAt,
        recordsOwed: owed,
      });
    };
    if (follow.kind === "held" && mode === "save") {
      followed();
      // The save's refusal says the folder stays where it is, and why, in the follow's words (J-284, ruling 4).
      return err(
        follow.refusal === undefined
          ? new StoreWriteFailed(here.store, follow.reason)
          : new SaveRefused({ path: follow.refusal.path, reason: follow.reason }),
      );
    }
    // The pages that owe their stamp are stamped before the save, so the twin holds the content they cover (J-253, ruling 13).
    stampPages(context.root);
    const took: string[] = [];
    const stopped: string[] = [];
    const committed = commitFolder(held, here, {
      mode,
      message: message ?? (mode === "save" ? "greenline: save" : "greenline: snapshot"),
      claims,
      extra: (changed) => stopPatches(context, here, changed, took, stopped),
      options,
    });
    followed();
    if (committed._tag === "err") return committed;
    if (mode === "snapshot") noteKept(here, committed.value);
    noteOpened(context.root, here, opening);
    // A save that names them takes them; a snapshot or the viewer's save leaves them for `greenline save`.
    const switched = tell && mode === "save" ? takeSwitchedSaves(held, here) : [];
    return ok({
      here,
      follow,
      commit: committed.value,
      patched: took,
      stopped,
      switched,
      records,
    });
  });
  return done._tag === "err" ? done : done.value;
}

/**
 * Ready this checkout's records folder before a command's own work (J-249,
 * rulings 12 and 13; J-262): built where it is missing, and following the
 * code's branch, its unsaved records cut onto a new twin or saved before a
 * switch, a dead holder of the branch's twin released first.
 * @param context the workspace and its readers
 * @param releaseAt the test's seam at each step of a release
 * @returns the folder and the follow's outcome, or why there is none
 */
export function readyRecords(
  context: SaveContext,
  releaseAt?: (point: FollowPoint) => void,
): Result<
  { readonly here: RecordsHere; readonly follow: FollowOutcome },
  RecordsUnavailable | WriterBusy
> {
  const ready = ensureRecordsFolder(context.root);
  if (ready._tag === "err") return ready;
  const here = ready.value;
  const done = withWriterLock(here.store, (held) => {
    const owed: RecordsOwed[] = [];
    const request = {
      claims: notingDone(held, here, claimsOf(context, here, "save"), owed),
      at: releaseAt,
      recordsOwed: owed,
    };
    const follow = followHeld(held, context.root, here, request);
    // The twins follow the code's merges at every command's follow, never at a hook's event (J-253, ruling 9).
    followTwins(held, context.root, here, request);
    // The pages that owe their stamp are stamped in the folder, for the next save (J-253, ruling 13).
    stampPages(context.root);
    return follow;
  });
  return done._tag === "err" ? done : ok({ here, follow: done.value });
}

/**
 * Save and remove the records folder of a checkout whose code folder went,
 * as `greenline tidy --worktree` removes a done change's worktree (J-253,
 * ruling 15): its unsaved files a snapshot on its twin through the writer's
 * doors, a file a door refused kept under `local/released/<checkout>/`, the
 * folder removed.
 * @param context the workspace that runs it and its readers
 * @param checkout the checkout's name
 * @returns the folder removed with each file a door refused, where it is kept and why (J-276, ruling 3), or why it stays
 */
export function releaseRecordsOf(
  context: SaveContext,
  checkout: string,
): Result<
  { readonly folder: string; readonly kept: readonly ReleaseKept[] },
  RecordsUnavailable | WriterBusy | SaveRefused | StoreWriteFailed
> {
  const ready = ensureRecordsFolder(context.root);
  if (ready._tag === "err") return ready;
  const here = ready.value;
  const folder = storeFolderPath(here.store, "records", checkout);
  const done = withWriterLock(here.store, (held) =>
    releaseCheckout(held, context.root, checkout, {
      claims: claimsOf(context, { ...here, name: checkout, folder }, "snapshot"),
    }),
  );
  if (done._tag === "err") return done;
  return done.value._tag === "err" ? done.value : ok({ folder, kept: done.value.value });
}
