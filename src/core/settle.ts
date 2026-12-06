import { twinShown } from "./store.ts";

/*
 * The settle of a pair of twins left unmerged, its pure half (J-265,
 * rulings 2 to 5; Q-18): `greenline settle <file>...` makes the merge of
 * the pair the status names, and for each file it names the text this
 * checkout's twin holds as last saved stands, whichever side of the merge
 * that twin is. Here: which side of a pair is the receiver, which pair each
 * named file belongs to, every refusal, and where a pair is settled from.
 * The merge itself is the writer's (`src/shell/writer.ts`, `mergeTwin`), and
 * the command's shell half `src/shell/settle.ts`. No note of a choice is
 * kept: the choice is the command's own act.
 */

/** A pair left unmerged as the store's note keeps it, by the twin that waits. */
export interface PairNote {
  readonly waiting: string;
  readonly with: string;
  readonly files: readonly string[];
  readonly by: string;
  readonly change?: string | undefined;
  readonly commit?: string | undefined;
  /** For a second landing, the newest landed line's id when it began. */
  readonly prior?: string | undefined;
}

/** A pair's two sides: the twin that takes the merge, and the twin merged in. */
export interface PairSides {
  readonly receiving: string;
  readonly other: string;
}

/**
 * The sides of a pair (J-253, rulings 10 and 26): the twin that waits takes
 * the merge of the other, but for a holding twin's join, where the holding
 * twin waits and the branch's twin it stands in for takes the merge (Q-17).
 * @param note the pair's note
 * @returns the receiver and the twin merged in
 */
export function sidesOf(note: PairNote): PairSides {
  return note.by === "holding"
    ? { receiving: note.with, other: note.waiting }
    : { receiving: note.waiting, other: note.with };
}

/** One pair a settle merges: its note and sides, the side this checkout's text is on, and the files named. */
export interface PairToSettle extends PairSides {
  readonly note: PairNote;
  /** `ours` where this checkout's twin takes the merge, `theirs` where it is the twin merged in. */
  readonly keep: "ours" | "theirs";
  readonly files: readonly string[];
}

/** What a settle's arguments read as: the pairs to merge, a pair held for redacted history, or a refusal's words. */
export type SettleChoice =
  | { readonly kind: "settle"; readonly pairs: readonly PairToSettle[] }
  | { readonly kind: "redacted"; readonly note: PairNote }
  | { readonly kind: "refused"; readonly message: string };

/** Whether a twin's name, whole or as shown, is one side of a pair. */
function named(twin: string, side: string): boolean {
  return twin === side || twin === twinShown(side);
}

/** Whether a twin's shown name is one of this store's own: `main`, `twin/<branch>` or a holding twin; a fetched twin's begins with its source. */
function isLocal(shown: string): boolean {
  return shown === "main" || shown.startsWith("twin/") || shown.startsWith("detached/");
}

/**
 * The checkout a pair is settled from, in words (J-265, ruling 5): a
 * checkout of the branch whose twin it is, of the default branch for `main`,
 * or the checkout whose holding twin it is. It is given a twin of this
 * store alone: a fetched twin never settles its pair, which is settled from
 * the checkout of its other side, so a landing's pair of `main` and a
 * fetched twin is settled from a checkout of the default branch
 * (`settlerOf`).
 * @param twin the twin's name, `main`, `twin/<branch>` or `detached/<checkout>`
 * @returns the words
 */
export function settleWhere(twin: string): string {
  if (twin.startsWith("twin/")) return `a checkout of branch ${twin.slice("twin/".length)}`;
  if (twin.startsWith("detached/")) return `the checkout ${twin.slice("detached/".length)}`;
  return "a checkout of the default branch";
}

/**
 * The side a pair neither of whose twins is this checkout's is settled from:
 * a twin of this machine, the change's branch before `main` (J-265, the
 * frame's walk, step 6).
 * @param sides the pair's two twins, as shown
 * @returns the twin whose checkout settles it
 */
export function settlerOf(sides: readonly [string, string]): string {
  const [one, two] = sides;
  const local = sides.filter(isLocal);
  if (local.length === 2) return one === "main" ? two : one;
  return local[0] ?? one;
}

/** Files in their sorted order, each once. */
function sortedFiles(files: Iterable<string>): string[] {
  return [...new Set(files)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The pairs a settle merges (J-265, rulings 2 and 3), or why it refuses:
 * each named file belongs to the one pair this checkout's twin is a side of
 * that names it, `--with` naming the pair's other twin where it is in more
 * than one; a file no such pair names, a file the records folder holds
 * unsaved and a pair with a file not named are refused; a pair held for
 * redacted history is answered with its own step. A refusal changes nothing.
 * @param notes every pair left unmerged
 * @param twin this checkout's twin
 * @param files the files named, each by its path in the records folder
 * @param withTwin the pair's other twin, where `--with` names one
 * @param unsaved the files the records folder holds unsaved
 * @returns the pairs, or the refusal
 */
export function choosePairs(
  notes: readonly PairNote[],
  twin: string,
  files: readonly string[],
  withTwin: string | undefined,
  unsaved: ReadonlySet<string>,
): SettleChoice {
  const chosen = new Map<PairNote, string[]>();
  for (const file of files) {
    const naming = notes.filter((note) => note.files.includes(file));
    const ours = naming.filter((note) => {
      const { receiving, other } = sidesOf(note);
      if (receiving !== twin && other !== twin) return false;
      const opposite = receiving === twin ? other : receiving;
      return withTwin === undefined || named(withTwin, opposite);
    });
    if (ours.length === 0) {
      const elsewhere = naming.find((note) => note.by !== "redacted");
      if (elsewhere === undefined)
        return { kind: "refused", message: `no pair left unmerged with ${twin} names ${file}` };
      const shown = [twinShown(elsewhere.waiting), twinShown(elsewhere.with)] as const;
      return {
        kind: "refused",
        message: `no pair left unmerged with ${twin} names ${file}; ${shown[0]} and ${shown[1]} name it, settled from ${settleWhere(settlerOf(shown))}`,
      };
    }
    if (ours.length > 1) {
      const others = ours.map((note) => {
        const { receiving, other } = sidesOf(note);
        return `with ${twinShown(receiving === twin ? other : receiving)}`;
      });
      return {
        kind: "refused",
        message: `${file} is in more than one pair, ${others.join(" and ")}; name the pair: greenline settle ${file} --with <twin>`,
      };
    }
    const [note] = ours;
    if (note === undefined) continue;
    if (note.by === "redacted") return { kind: "redacted", note };
    chosen.set(note, [...(chosen.get(note) ?? []), file]);
  }
  const held = files.find((file) => unsaved.has(file));
  if (held !== undefined)
    return {
      kind: "refused",
      message: `the records folder holds ${held} unsaved; save it with greenline save, then settle it`,
    };
  // One pair at a time, so a refusal never follows a merge the command made (ruling 3).
  if (chosen.size > 1) {
    const each = [...chosen].map(([note, given]) => {
      const { receiving, other } = sidesOf(note);
      return { with: twinShown(receiving === twin ? other : receiving), files: sortedFiles(given) };
    });
    return {
      kind: "refused",
      message: `the files named are in more than one pair, ${each.map((pair) => `with ${pair.with}`).join(" and ")}; settle one pair at a time: ${each.map((pair) => `greenline settle ${pair.files.join(" ")}`).join(", then ")}`,
    };
  }
  const pairs: PairToSettle[] = [];
  for (const [note, given] of chosen) {
    const { receiving, other } = sidesOf(note);
    const missing = note.files.filter((file) => !given.includes(file));
    if (missing.length > 0)
      return {
        kind: "refused",
        message: `${twinShown(note.waiting)} and ${twinShown(note.with)} both changed ${missing.join(", ")} too; write ${missing.length === 1 ? "it" : "each"} as it should stand, save it and name it: greenline settle ${sortedFiles([...note.files, ...files]).join(" ")}`,
      };
    pairs.push({
      note,
      receiving,
      other,
      keep: receiving === twin ? "ours" : "theirs",
      files: sortedFiles(given),
    });
  }
  return { kind: "settle", pairs };
}
