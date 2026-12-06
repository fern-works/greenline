import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { parseJson } from "../core/contract.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { takenOverKeys, takenOverSince } from "./remote.ts";
import { sessionFileName } from "./skill-loads.ts";
import { localPath, recordsHere } from "./store.ts";

/*
 * The takeovers a turn has named (J-275, ruling 2; the run
 * j258c-takeover-unsent, whose session opened on the transport's note from
 * before the fault was lifted, while the follow its start began learnt the
 * takeover inside the turn and no hook named it): the opening of a
 * session's or a turn's start, or a late mirror's, notes the takeovers the
 * note held before it named them, and a later hook of the same session's
 * own agent reads the note again by file and names each takeover it gained
 * since, once; a subagent's opening notes none, so the session's agent is
 * still told. No hook waits on the follow, and none starts a git
 * process for it.
 */

const SHOWN = z.object({ shown: z.array(z.string()) });

/** The session's file of the takeovers named, or undefined where its id names no file. */
function shownFile(root: string, session: string): string | undefined {
  const safe = sessionFileName(session);
  return safe === undefined ? undefined : localPath(root, "sessions", `${safe}.remote.json`);
}

/** The takeovers a session's turn has named, none where its file does not read. */
function shownOf(path: string): ReadonlySet<string> {
  try {
    const read = SHOWN.safeParse(parseJson(readFileSync(path, "utf8")));
    return new Set(read.success ? read.data.shown : []);
  } catch {
    return new Set();
  }
}

/** Keep the takeovers named; a note not written names a takeover again at the next hook. */
function noteShown(path: string, shown: readonly string[]): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    atomicWriteFile(path, `${JSON.stringify({ shown: [...new Set(shown)].sort() })}\n`);
  } catch {
    // The next opening notes them again.
  }
}

/**
 * The takeovers the transport's note holds as an opening is about to name
 * them, read with no git process before the opening reads the note, so a
 * takeover the follow writes meanwhile is named twice and never lost.
 * @param root the code checkout's root
 * @returns the keys, none where the checkout names no store
 */
export function remoteOpeningKeys(root: string): readonly string[] {
  const store = recordsHere(root)?.store;
  return store === undefined ? [] : takenOverKeys(store);
}

/**
 * Note the takeovers an opening named, so a later hook of the turn names
 * only those the note gained since.
 * @param root the code checkout's root
 * @param session the harness's session id
 * @param keys the takeovers read before the opening, by {@link remoteOpeningKeys}
 */
export function noteRemoteOpening(root: string, session: string, keys: readonly string[]): void {
  const path = shownFile(root, session);
  if (path === undefined) return;
  noteShown(path, keys);
}

/** The `taken over:` lines a later hook owes, and the takeovers they name, noted once the hook's output carrying them is written. */
export interface RemoteSince {
  readonly text: string;
  readonly keys: readonly string[];
}

/**
 * The `taken over:` lines a later hook of a turn owes: each takeover the
 * transport's note gained since the turn's opening named the ones it held,
 * read again by file with no git process. Nothing is noted here: the hook
 * notes the keys by {@link noteRemoteNamed} once its output is written, so
 * a hook cut before it names the takeover again at the next (J-225 S1's
 * rule for the late mirror).
 * @param root the code checkout's root
 * @param session the harness's session id
 * @returns the lines and their keys, or undefined where the note gained none
 */
export function remoteSinceOpening(root: string, session: string): RemoteSince | undefined {
  const path = shownFile(root, session);
  const store = recordsHere(root)?.store;
  if (path === undefined || store === undefined) return undefined;
  const since = takenOverSince(store, shownOf(path));
  return since.keys.length === 0 ? undefined : { text: since.lines.join("\n"), keys: since.keys };
}

/**
 * Note the takeovers a later hook named, beside those the turn named before.
 * @param root the code checkout's root
 * @param session the harness's session id
 * @param keys the takeovers the hook's output named
 */
export function noteRemoteNamed(root: string, session: string, keys: readonly string[]): void {
  const path = shownFile(root, session);
  if (path === undefined || keys.length === 0) return;
  noteShown(path, [...shownOf(path), ...keys]);
}
