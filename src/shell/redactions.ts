import { readFileSync } from "node:fs";
import { z } from "zod";
import { FETCHED_PREFIX, FETCHED_ROOT } from "../core/remote.ts";
import { twinShown } from "../core/store.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { artifactsAt, refValueOf, storeFolderPath, type GitRun } from "./store.ts";

/*
 * The redactions a store knows (J-254, rulings 27 and 35): each known by
 * the first commit it rewrote, the commit that first held the path. Any
 * history that holds that commit is redacted history: never merged in at
 * the follow, at a transport or at a landing, and never pushed. A
 * redaction made here is kept in the store's local folder; one made on any
 * machine is read from its note on `main` and on the remote's `main`.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** A redaction a store knows: the first commit it rewrote, the old tip and the new one, and the path and twin. */
export interface Redaction {
  readonly first: string;
  readonly old: string;
  readonly next: string;
  readonly path: string;
  readonly twin: string;
}

const KEPT = z.array(
  z.object({
    first: z.string(),
    old: z.string(),
    next: z.string(),
    path: z.string(),
    twin: z.string(),
  }),
);

/** The note on `main` a redaction leaves, by its old tip. */
const NOTE = z.object({
  twin: z.string(),
  path: z.string(),
  first: z.string(),
  old: z.string(),
  new: z.string(),
});

/**
 * The redactions made here, read from the store's local folder with no git process.
 * @param store the store's folder
 * @returns the redactions
 */
function redactedHere(store: string): readonly Redaction[] {
  try {
    const parsed = KEPT.safeParse(
      JSON.parse(readFileSync(storeFolderPath(store, "redacted"), "utf8")),
    );
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/**
 * Keep a redaction made here in the store's local folder, so no fetch of
 * the old twin lays the path back before the note on `main` is read.
 * @param store the store's folder
 * @param redaction the redaction
 */
export function keepRedaction(store: string, redaction: Redaction): void {
  const kept = [...redactedHere(store).filter((each) => each.old !== redaction.old), redaction];
  void atomicWriteFile(storeFolderPath(store, "redacted"), `${JSON.stringify(kept)}\n`);
}

/** A redaction's note on `main`: its path in the artifacts' tree and its text. */
export interface RedactionNote {
  readonly path: string;
  readonly content: string;
}

/**
 * A redaction's note on `main`, its path in the artifacts' tree and its text.
 * @param redaction the redaction
 * @returns the note's path and text
 */
export function redactionNote(redaction: Redaction): RedactionNote {
  return {
    path: `redactions/${redaction.old}.json`,
    content: `${JSON.stringify(
      {
        twin: redaction.twin,
        path: redaction.path,
        first: redaction.first,
        old: redaction.old,
        new: redaction.next,
        at: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
  };
}

/**
 * Every redaction a store knows (rulings 27 and 35): those made here, and
 * the notes on its `main` and on the remote's fetched `main`, so every
 * machine reads them. Read by three git processes, and none where the
 * store names no redaction anywhere.
 * @param store the store's folder
 * @returns the redactions
 */
export function redactionsKnown(store: string): readonly Redaction[] {
  const known = new Map<string, Redaction>(redactedHere(store).map((each) => [each.first, each]));
  const git = artifactsAt(store);
  for (const ref of ["refs/heads/main", `${FETCHED_PREFIX}main`]) {
    if (refValueOf(store, ref) === undefined) continue;
    let names: readonly string[];
    try {
      names = git
        .text(["ls-tree", "--name-only", `${ref}:redactions`], QUIET)
        .split("\n")
        .filter((name) => name.endsWith(".json"));
    } catch {
      continue;
    }
    for (const name of names)
      try {
        const note = NOTE.safeParse(
          JSON.parse(git.text(["cat-file", "blob", `${ref}:redactions/${name}`], QUIET)),
        );
        if (note.success)
          known.set(note.data.first, {
            first: note.data.first,
            old: note.data.old,
            next: note.data.new,
            path: note.data.path,
            twin: note.data.twin,
          });
      } catch {
        // A note that does not read names nothing.
      }
  }
  return [...known.values()];
}

/**
 * Whether a tip is history a redaction rewrote (ruling 35): a history that
 * holds the first commit the redaction rewrote, so taking it in would lay
 * the redacted path back, whatever was built on it since.
 * @param store the store's folder
 * @param tip the tip
 * @param known the redactions the store knows
 * @returns the redaction it belongs to, or undefined
 */
export function redactedHistory(
  store: string,
  tip: string,
  known: readonly Redaction[] = redactionsKnown(store),
): Redaction | undefined {
  return known.find((each) => holds(store, each.first, tip));
}

/**
 * The step a twin that holds redacted history takes, as the status and a
 * held send name it.
 * @param redaction the redaction it holds
 * @param twin the twin
 * @returns the words
 */
export function redactedWords(redaction: Redaction, twin: string): string {
  return `history a redaction rewrote: run 'greenline redact ${redaction.path} --twin ${twin}' here`;
}

/**
 * The status's line for a landing a twin's redacted history holds (ruling
 * 35): for a twin of this store, the redaction of the same path here; for
 * a fetched twin, which no redaction here rewrites, that the machine that
 * redacted sends it.
 * @param twin the twin, by its name or its whole fetched ref
 * @param path the redacted path
 * @param change the change whose landing waits
 * @returns the line
 */
export function landingHeldLine(twin: string, path: string, change: string): string {
  const shown = twinShown(twin);
  return twin.startsWith(FETCHED_ROOT)
    ? `held: ${shown} still holds history a redaction rewrote, so the landing of ${change} waits: the machine that redacted sends it with 'greenline redact ${path} --send'.`
    : `held: ${shown} holds history a redaction rewrote, so the landing of ${change} waits: run 'greenline redact ${path} --twin ${shown}' here.`;
}

/** Whether a history holds a commit. */
function holds(store: string, commit: string, tip: string): boolean {
  if (commit === tip) return true;
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", commit, tip], QUIET);
    return true;
  } catch {
    return false;
  }
}
