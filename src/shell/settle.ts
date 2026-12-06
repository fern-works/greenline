import { landedLine } from "../core/binding.ts";
import { choosePairs, type PairNote, type PairToSettle } from "../core/settle.ts";
import { twinRef, twinShown } from "../core/store.ts";
import { refreshedTable } from "./bindings.ts";
import { carriesOtherRecord, recordsWaitOf } from "./landings.ts";
import { waitOn } from "./landing.ts";
import { recordsWaitWords } from "../core/mirror.ts";
import { landingHeldLine, redactedHistory, redactedWords } from "./redactions.ts";
import {
  folderTwinOf,
  refValueOf,
  storeFolderPath,
  worktreeTwins,
  type RecordsHere,
} from "./store.ts";
import { clearUnmerged, unmergedTwins } from "./unmerged.ts";
import { folderDifference, mergeTwin, type Held } from "./writer.ts";

/*
 * The settle of a pair of twins left unmerged (J-265, rulings 2 to 4;
 * Q-18), under the store's lock: the pairs this checkout's twin is a side
 * of that name the files given, the merge of each made at once by the
 * writer with this checkout's saved text standing for each named file,
 * and the pair's note cleared. Nothing is noted of the choice: the
 * command's act is the choice, and the other twin's text stays under the
 * merge's commit. The pure half is `src/core/settle.ts`.
 */

/** A landing's pair settled: its change and commit, and whether its landed line is owed, no line naming that commit. */
export interface LandingSettled {
  readonly change: string;
  readonly commit: string;
  readonly owed: boolean;
}

/** One pair merged: its sides, the side kept, the files, and the merge's commit, none where the receiver held the other already. */
export interface PairSettled {
  readonly pair: PairToSettle;
  readonly commit: string | undefined;
  readonly landing?: LandingSettled | undefined;
}

/** What a settle did: the pairs merged, or a refusal, which changed nothing, or a merge git could not make. */
export type SettleDone =
  | { readonly kind: "settled"; readonly settled: readonly PairSettled[] }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "failed"; readonly reason: string };

/** Every pair left unmerged, as the store notes them. */
function pairNotes(store: string): readonly PairNote[] {
  return Object.entries(unmergedTwins(store)).flatMap(([waiting, notes]) =>
    notes.map((note) => ({ waiting, ...note })),
  );
}

/**
 * Settle the pairs that name the files given (J-265, rulings 2 and 3),
 * under the lock the caller holds: each file this checkout's twin's pairs
 * name, saved as it should stand, its pair merged keeping this checkout's
 * text, and the pair's note cleared once its merge is made.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root, whose code refs a records landing's pair reads
 * @param here this checkout's records folder
 * @param files the files named, each by its path in the records folder
 * @param withTwin the pair's other twin, where `--with` names one
 * @returns what it did
 */
export function settlePairs(
  held: Held,
  root: string,
  here: RecordsHere,
  files: readonly string[],
  withTwin: string | undefined,
): SettleDone {
  const twin = folderTwinOf(here.store, here.name);
  if (twin === undefined)
    return { kind: "refused", message: "the records folder holds no twin yet; run greenline save" };
  const difference = folderDifference(here);
  const unsaved = new Set([
    ...(difference?.changed ?? []),
    ...(difference?.added ?? []),
    ...(difference?.deleted ?? []),
  ]);
  const choice = choosePairs(pairNotes(held.store), twin, files, withTwin, unsaved);
  if (choice.kind === "refused") return choice;
  if (choice.kind === "redacted")
    return {
      kind: "refused",
      message: `${choice.note.files.join(", ")} is held for history a redaction rewrote, which a settle does not merge; ${landingHeldLine(choice.note.with, choice.note.files[0] ?? "<path>", choice.note.change ?? "its change").replace(/^held: /, "")}`,
    };
  const [pair] = choice.pairs;
  if (pair === undefined) return { kind: "refused", message: "no pair names the files given" };
  const table = refreshedTable(held.store, held);
  const { change, commit } = pair.note;
  const landing =
    pair.note.by === "landing" && change !== undefined && commit !== undefined
      ? { change, commit }
      : undefined;
  // A second landing's settle takes no other change's record to main, as greenline land does not (ruling 12).
  const again = landing !== undefined && landedLine(table, landing.change) !== undefined;
  if (landing !== undefined && again) {
    const refusal = carriesOtherRecord(held, table, landing.change, pair.other);
    if (refusal !== undefined) return { kind: "refused", message: refusal };
  }
  // A records landing's pair, its note naming no commit, merges only what that landing may: no unlanded change's record, no code the default branch lacks (J-282, ruling 2).
  if (pair.note.by === "landing" && change !== undefined && commit === undefined) {
    const wait = recordsWaitOf(held.store, root, table, pair.other, [change]);
    if (wait !== undefined)
      return {
        kind: "refused",
        message:
          wait === "unread"
            ? `${twinShown(pair.other)} could not be compared with main, so the settle of change ${change}'s records merges nothing; run the command again`
            : `change ${change} made no code commit; ${recordsWaitWords(waitOn(wait) ?? { branch: twinShown(pair.other) })}; the settle merges nothing until then`,
      };
  }
  // History a redaction rewrote never comes back through a settle, as through no other merge (J-254, ruling 35).
  const otherTip = refValueOf(held.store, twinRef(pair.other));
  const rewritten = otherTip === undefined ? undefined : redactedHistory(held.store, otherTip);
  if (rewritten !== undefined)
    return {
      kind: "refused",
      message: `${twinShown(pair.other)} holds ${redactedWords(rewritten, twinShown(pair.other))}, and a settle never merges it`,
    };
  const merged = mergeTwin(held, pair.receiving, pair.other, undefined, here, {
    side: pair.keep,
    files: new Set(pair.files),
  });
  if (merged.kind === "failed") return { kind: "failed", reason: merged.reason };
  if (merged.kind === "unmerged") {
    const unsavedThere = merged.unsaved ?? [];
    const conflicts = merged.files.filter((file) => !unsavedThere.includes(file));
    const holder = worktreeTwins(held.store).get(pair.receiving);
    const folder =
      holder === undefined
        ? "a records folder"
        : `the records folder ${storeFolderPath(held.store, "records", holder)}`;
    const words = [
      ...(conflicts.length === 0
        ? []
        : [
            `both changed ${conflicts.join(", ")} too, which the command was not given; write each as it should stand, save it and name it: greenline settle ${[...new Set([...pair.files, ...conflicts])].sort().join(" ")}`,
          ]),
      ...(unsavedThere.length === 0
        ? []
        : [
            `${folder} holds ${unsavedThere.join(", ")} unsaved, which the merge would take; save it there with greenline save, then settle again`,
          ]),
    ];
    return {
      kind: "refused",
      message: `${twinShown(pair.receiving)} and ${twinShown(pair.other)} are not merged: ${words.join("; and ")}`,
    };
  }
  // The pair's note goes once its merge is made (J-265, ruling 8).
  clearUnmerged(held, pair.note.waiting, pair.note.with);
  const settled = {
    pair,
    commit: merged.kind === "merged" ? merged.commit : undefined,
  };
  if (landing === undefined) return { kind: "settled", settled: [settled] };
  // A settle writes no landed line (ruling 8 as amended): the line is owed where none names the landing's commit.
  const named = (refreshedTable(held.store, held).lines.get(landing.change) ?? []).some(
    (line) => line.kind === "landed" && line.commit === landing.commit,
  );
  return { kind: "settled", settled: [{ ...settled, landing: { ...landing, owed: !named } }] };
}
