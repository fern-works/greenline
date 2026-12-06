import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { isChangeId } from "../core/change.ts";
import { parseJson, type JsonValue } from "../core/contract.ts";
import { CHANGE_ID_SOURCE } from "../core/store.ts";
import { ownersOwnWords } from "../core/habits-owed.ts";
import { yesSettled, type OwnerJournal } from "../core/record-lines.ts";
import type { OfferedWait, OwnerTurn } from "../core/mirror.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { committedRecord } from "./hooks.ts";
import { sessionsHome } from "./git.ts";
import { latestSession, sessionFileName, sessionTurn } from "./skill-loads.ts";

/*
 * The owner's words a turn holds (J-149 S4): the prompt its start handed
 * and each answer a question tool's card brought back during it, kept for
 * the session beside the turn, so a hold whose exit is the owner's word,
 * the deal's reroll and seed, reads this turn's words and no earlier ones.
 * A working file of the session's, local and never committed, in the main
 * checkout's sessions for every worktree of the repository, beside the
 * turn counter it is read against (J-199 S1).
 */

const NOTE = z.object({ turn: z.number().int().min(0), words: z.array(z.string()) });

function noteFile(root: string, session: string): string | undefined {
  const safe = sessionFileName(session);
  return safe === undefined ? undefined : join(sessionsHome(root), `${safe}.words.json`);
}

/**
 * The owner's words this turn holds so far.
 * @param root the repository root
 * @param session the harness's session id
 * @returns the words, in the order given; none where the turn noted none
 */
export function ownerWords(root: string, session: string): readonly string[] {
  const path = noteFile(root, session);
  const turn = sessionTurn(root, session);
  if (path === undefined || turn === null) return [];
  try {
    const read = NOTE.safeParse(parseJson(readFileSync(path, "utf8")));
    return read.success && read.data.turn === turn ? read.data.words : [];
  } catch {
    return [];
  }
}

/**
 * Note words of the owner's for the session's current turn, after any it holds.
 * @param root the repository root
 * @param session the harness's session id
 * @param words the words
 */
export function noteOwnerWords(root: string, session: string, words: readonly string[]): void {
  const path = noteFile(root, session);
  const turn = sessionTurn(root, session);
  if (path === undefined || turn === null || words.length === 0) return;
  mkdirSync(dirname(path), { recursive: true });
  atomicWriteFile(
    path,
    `${JSON.stringify({ turn, words: [...ownerWords(root, session), ...words] })}\n`,
  );
}

/** A question tool's result, its answers by question, as Claude Code's tool response carries them. */
const answered = z
  .object({
    tool_response: z
      .object({ answers: z.record(z.string(), z.string()).optional().catch(undefined) })
      .optional()
      .catch(undefined),
  })
  .catch({});

/**
 * The answers a question tool's after-tool payload carries, each the
 * label or the free text the owner gave; none where it carries none.
 * @param payload the after-tool event's payload
 * @returns the answers
 */
export function cardAnswers(payload: JsonValue): readonly string[] {
  return Object.values(answered.parse(payload).tool_response?.answers ?? {});
}

/*
 * The owner's journal (J-176 S1): every message of the owner's the hooks
 * see, the prompt at each turn's start and each card's answer, appended for
 * the session to `the store's local sessions/<session>.owner.jsonl`, a working
 * file no commit carries and no tidy removes. A record's `yes` line and its
 * lifting lines, `landing`, `rebase` and `discard`, hold only words one of
 * these messages holds; where no journal stands, the harness handed the
 * hooks no owner text, and nothing is read against it. The journal stands
 * in the main checkout's sessions for every worktree of the repository,
 * resolved through git's common directory, so a reading finds it wherever
 * its command runs (J-199 S1, the run j196c-conduct-runner).
 */

/** The journal's file suffix. */
const JOURNAL = ".owner.jsonl";

const ENTRY = z.object({
  at: z.string(),
  words: z.string(),
  turn: z.number().int().min(0).optional().catch(undefined),
  card: z.boolean().optional().catch(undefined),
});

/**
 * Append the owner's messages to the session's journal.
 * @param root the repository root
 * @param session the harness's session id
 * @param words the messages, each whole
 * @param at when the hook saw them
 * @param card whether they are a card's answers, which answer the card's question and not the reply before the turn (J-290, ruling 2)
 */
export function journalOwner(
  root: string,
  session: string,
  words: readonly string[],
  at: string,
  card = false,
): void {
  const safe = sessionFileName(session);
  const said = words.filter((each) => each.trim() !== "");
  if (safe === undefined || said.length === 0) return;
  const path = join(sessionsHome(root), `${safe}${JOURNAL}`);
  // The turn each message came in, which gives it to the change its turn opened or held (J-189 S1).
  const turn = sessionTurn(root, session) ?? undefined;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(
    path,
    said
      .map(
        (each) =>
          `${JSON.stringify(card ? { at, words: each, turn, card } : { at, words: each, turn })}\n`,
      )
      .join(""),
  );
}

/**
 * A session's journaled messages, each with its time and the turn it came
 * in where the hooks noted one (J-189 S1), oldest first; none where the
 * session's journal stands nowhere.
 * @param root the repository root
 * @param session the harness's session id, or the file name it takes
 * @returns the messages
 */
export function journaledMessages(
  root: string,
  session: string,
): readonly {
  readonly at: string;
  readonly words: string;
  readonly turn?: number | undefined;
  readonly card?: boolean | undefined;
}[] {
  const safe = sessionFileName(session);
  if (safe === undefined) return [];
  try {
    return journalEntries(join(sessionsHome(root), `${safe}${JOURNAL}`)).toSorted((a, b) =>
      a.at < b.at ? -1 : a.at > b.at ? 1 : 0,
    );
  } catch {
    return [];
  }
}

/** The entries one journal file holds; a line that does not read is passed over. */
function journalEntries(path: string): readonly z.infer<typeof ENTRY>[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line) => {
      const read = ENTRY.safeParse(parseJson(line));
      return read.success ? [read.data] : [];
    });
}

/** One message of the owner's with its time and the session that journaled it. */
export interface JournaledRequest {
  readonly at: string;
  readonly words: string;
  /** The session's id as its files are named. */
  readonly session: string;
}

/**
 * The owner's last message the hooks journaled (J-203 S1), the session's or
 * every session's where none is named, a harness's notice taken out; the
 * owes line reads its words and the loads its session noted since it.
 * @param root the repository root
 * @param session the harness's session id, null for every session's
 * @returns the message, undefined where none stands
 */
export function lastJournaled(root: string, session: string | null): JournaledRequest | undefined {
  const folder = sessionsHome(root);
  const safe = session === null ? undefined : sessionFileName(session);
  if (session !== null && safe === undefined) return undefined;
  let names: readonly string[];
  try {
    names = readdirSync(folder).filter((name) =>
      safe === undefined ? name.endsWith(JOURNAL) : name === `${safe}${JOURNAL}`,
    );
  } catch {
    return undefined;
  }
  let last: JournaledRequest | undefined;
  for (const name of names)
    for (const entry of journalEntries(join(folder, name))) {
      const words = ownersOwnWords(entry.words);
      if (words !== "" && (last === undefined || entry.at >= last.at))
        last = { at: entry.at, words, session: name.slice(0, -JOURNAL.length) };
    }
  return last;
}

/**
 * The owner's message of the session's current turn, as the hooks journaled
 * it (J-205 S1), beside the waits the turn before offered (J-298, rulings 2
 * and 3): the message the waiting line and the stopped fact read against
 * the wait, a harness's notice taken out, the turn's last, whether it is a
 * card's answer, and the waits the session's note holds at the turn before,
 * the latest noted turn before the words' own (`noteTurnWaits`,
 * `noteOpeningWaits`); the session whose turn started
 * last where none is named, as for `greenline status`. None where the turn
 * brought no words of the owner's, a session's start among them.
 * @param root the repository root
 * @param session the harness's session id, null for the session whose turn started last
 * @returns the words and the offered waits, undefined where no words stand
 */
export function ownerTurn(root: string, session: string | null): OwnerTurn | undefined {
  const named = session ?? latestSession(root);
  if (named === undefined) return undefined;
  const turn = sessionTurn(root, named);
  if (turn === null) return undefined;
  const last = journaledMessages(root, named)
    .filter((entry) => entry.turn === turn && ownersOwnWords(entry.words) !== "")
    .at(-1);
  if (last === undefined) return undefined;
  const note = readWaits(root, named);
  const before = latestNoted(note, turn);
  return {
    words: ownersOwnWords(last.words),
    card: last.card === true,
    offered: note.waits.filter((each) => each.turn === before),
  };
}

/** The note's file suffix: the waits on the owner each turn's end noted as offered, and the turns whose end ran (J-298, ruling 2). */
const WAITS = ".waits.json";

const NOTED_WAIT = z.object({ turn: z.number().int(), change: z.string(), wait: z.string() });
const WAITS_NOTE = z.object({
  ended: z.array(z.number().int()).catch([]),
  waits: z.array(NOTED_WAIT),
});

/** The session's note: each wait with the turn it was offered at, and the turns whose end ran or whose opening offered waits. */
interface WaitsNote {
  readonly ended: readonly number[];
  readonly waits: readonly (OfferedWait & { readonly turn: number })[];
}

/** The noted turns a note keeps, the latest first: the turn the next words read, the one before it a resumed session's opening reads, and one more an interrupted turn skips to. */
const KEPT_TURNS = 3;

/** The session's note of offered waits, by its file. */
function waitsFile(root: string, session: string): string | undefined {
  const safe = sessionFileName(session);
  return safe === undefined ? undefined : join(sessionsHome(root), `${safe}${WAITS}`);
}

/** The session's note as it reads; an empty one where it reads nowhere. */
function readWaits(root: string, session: string): WaitsNote {
  const path = waitsFile(root, session);
  if (path === undefined) return { ended: [], waits: [] };
  try {
    const read = WAITS_NOTE.safeParse(parseJson(readFileSync(path, "utf8")));
    return read.success ? read.data : { ended: [], waits: [] };
  } catch {
    return { ended: [], waits: [] };
  }
}

/** The turns a note holds, its ended turns and its waits' turns, the latest first. */
function notedTurns(note: WaitsNote): readonly number[] {
  return [...new Set([...note.ended, ...note.waits.map((each) => each.turn)])].toSorted(
    (a, b) => b - a,
  );
}

/**
 * The turn before the words' turn whose note the words read (J-298, ruling
 * 2, as read at verify): the latest noted turn earlier than
 * the words' own, so a turn whose end never ran, such as one the owner
 * interrupted, leaves the words read against the turn before it.
 */
function latestNoted(note: WaitsNote, turn: number): number | undefined {
  return notedTurns(note).find((each) => each < turn);
}

/** Write the session's note, its latest noted turns alone kept, the file removed where it holds none. */
function writeWaits(root: string, session: string, note: WaitsNote): void {
  const path = waitsFile(root, session);
  if (path === undefined) return;
  const kept = new Set(notedTurns(note).slice(0, KEPT_TURNS));
  const ended = note.ended.filter((turn) => kept.has(turn)).toSorted((a, b) => a - b);
  const waits = note.waits.filter((each) => kept.has(each.turn));
  if (ended.length === 0 && waits.length === 0) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  atomicWriteFile(path, `${JSON.stringify({ ended: [...new Set(ended)], waits })}\n`);
}

/** The waits given at a turn, each once, beside the note's waits of other turns or its own. */
function withWaits(
  kept: readonly (OfferedWait & { readonly turn: number })[],
  turn: number,
  waits: readonly OfferedWait[],
): readonly (OfferedWait & { readonly turn: number })[] {
  const all = [...kept];
  for (const wait of waits)
    if (
      !all.some(
        (each) => each.turn === turn && each.change === wait.change && each.wait === wait.wait,
      )
    )
      all.push({ turn, change: wait.change, wait: wait.wait });
  return all;
}

/**
 * Note at a turn's end the waits on the owner the turn's records name as
 * offered (J-298, ruling 2, as J-290 notes the landing's offer): the waits
 * of the records the turn's mirror reads, each record's next line's action
 * that waits on the owner, standing for this turn alone in place of what an
 * earlier end of the same turn noted, and the turn noted as one whose end
 * ran, waits or none, the turn marked ended where its waits cannot be read,
 * so the next words read no older turn's offer. The note holds nothing: the
 * turn ends as it would (ruling 4).
 * @param root the repository root
 * @param session the harness's session id
 * @param read the waits the records name at the turn's end
 */
export function noteTurnWaits(
  root: string,
  session: string,
  read: () => readonly OfferedWait[],
): void {
  const turn = sessionTurn(root, session);
  if (turn === null) return;
  let waits: readonly OfferedWait[] = [];
  try {
    waits = read();
  } catch {
    // Waits greenline cannot read leave the turn ended with none offered.
  }
  const note = readWaits(root, session);
  writeWaits(root, session, {
    ended: [...note.ended, turn],
    waits: withWaits(
      note.waits.filter((each) => each.turn !== turn),
      turn,
      waits,
    ),
  });
}

/**
 * Take back an offer once the turn's writes leave it (J-298, ruling 2, after
 * the falsifier's reading): where a write of the turn sets a change's
 * record's wait to other words than the one the turn before offered, or to
 * none, that offer is spent, so a wait written later in the same turn in
 * the offered wait's own words is one no turn before offered, and this
 * turn's words neither answer it nor resume the work; the offer spent is
 * the latest noted one, the turn's own once its end has run, as a write a
 * background agent makes after the turn's end, which the next words read.
 * @param root the repository root
 * @param session the harness's session id
 * @param waits each written record's change and its wait as the write left it, undefined where it waits on none
 */
export function spendOffers(
  root: string,
  session: string,
  waits: readonly { readonly change: string; readonly wait: string | undefined }[],
): void {
  const turn = sessionTurn(root, session);
  if (turn === null || waits.length === 0) return;
  const note = readWaits(root, session);
  const before = latestNoted(note, turn + 1);
  const spent = (each: OfferedWait & { readonly turn: number }): boolean =>
    each.turn === before &&
    waits.some((written) => written.change === each.change && written.wait !== each.wait);
  if (!note.waits.some(spent)) return;
  writeWaits(root, session, {
    ended: note.ended,
    waits: note.waits.filter((each) => !spent(each)),
  });
}

/**
 * Note at the session's first prompt the waits its opening prints as
 * offered at the turn before (J-298, ruling 3, the run
 * j196t-conduct-emptyb's "Yes, please." to a fresh session; read by its
 * reason at verify, an open held change's wait as a stopped one's): a turn
 * whose owner's words are the session's first, no message of the owner's
 * journaled at an earlier turn; the waits read only there.
 * @param root the repository root
 * @param session the harness's session id
 * @param waits the waits the opening prints, read only at the first prompt
 */
export function noteOpeningWaits(
  root: string,
  session: string,
  waits: () => readonly OfferedWait[],
): void {
  const turn = sessionTurn(root, session);
  if (turn === null) return;
  const said = journaledMessages(root, session).filter(
    (entry) => entry.turn !== undefined && ownersOwnWords(entry.words) !== "",
  );
  if (!said.some((entry) => entry.turn === turn)) return;
  if (said.some((entry) => entry.turn !== undefined && entry.turn < turn)) return;
  const opened = waits();
  if (opened.length === 0) return;
  const note = readWaits(root, session);
  writeWaits(root, session, {
    ended: [...note.ended, turn - 1],
    waits: withWaits(note.waits, turn - 1, opened),
  });
}

/**
 * Whether the session's journal holds a message of the owner's from a turn
 * later than the one given (J-224 S1, after the falsifier's reading): a
 * turn the harness started with a notice alone journals nothing and counts
 * for nothing, and an entry with no turn admits nothing.
 * @param root the repository root
 * @param session the harness's session id
 * @param turn the turn the message must come after
 * @returns true where such a message stands
 */
export function ownerSpokeAfter(root: string, session: string, turn: number): boolean {
  return journaledMessages(root, session).some(
    (entry) => entry.turn !== undefined && entry.turn > turn && ownersOwnWords(entry.words) !== "",
  );
}

/**
 * Every message of the owner's the session's current turn holds, as the
 * hooks journaled them, the prompt at its start and each card's answer
 * after it, a harness's notice taken out (J-224 S1: a sync the owner names
 * in any of them goes on in that turn).
 * @param root the repository root
 * @param session the harness's session id
 * @returns the messages, oldest first; none where the turn brought none
 */
export function turnMessages(root: string, session: string): readonly string[] {
  const turn = sessionTurn(root, session);
  if (turn === null) return [];
  return journaledMessages(root, session)
    .filter((entry) => entry.turn === turn)
    .map((entry) => ownersOwnWords(entry.words))
    .filter((words) => words !== "");
}

/**
 * The owner's journaled messages: the session's, or every session's where
 * none is named, as git's hooks read them, oldest first by when the hooks
 * saw them; none kept where no journal stands. Where a time is given, only
 * the messages the hooks saw after it.
 * @param root the repository root
 * @param session the harness's session id, undefined for every session's
 * @param after the time the messages must come after, undefined for every message
 * @returns the journal
 */
export function ownerJournal(root: string, session?: string, after?: string): OwnerJournal {
  const folder = sessionsHome(root);
  let files: readonly string[];
  try {
    const safe = session === undefined ? undefined : sessionFileName(session);
    files = readdirSync(folder).filter((name) =>
      safe === undefined ? name.endsWith(JOURNAL) : name === `${safe}${JOURNAL}`,
    );
  } catch {
    return { kept: false };
  }
  if (files.length === 0) return { kept: false };
  const entries = files.flatMap((name) => journalEntries(join(folder, name)));
  return {
    kept: true,
    messages: entries
      .filter((entry) => after === undefined || entry.at > after)
      .toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
      .map((entry) => entry.words),
  };
}

/**
 * The journal a change record's `yes` line is held against (J-186 S1): none
 * once HEAD's commit carries the record with the same accepted yes, the
 * owner's settled word, so a fresh session, a clone or a worktree resumes
 * without a second yes; every session's journal of the checkout while the
 * yes stands uncommitted, never one session's alone, the main checkout's
 * sessions read for every worktree (J-199 S1); and of it only the messages
 * after the change's own proposal where a turn's end noted one, so a yes
 * another change's proposal had is no yes of this one (J-283, ruling 8).
 * @param root the root of the checkout the record stands in
 * @param id the change
 * @param yes the `yes` line of the record being judged
 * @returns the journal to hold the yes against
 */
export function yesJournal(root: string, id: string, yes: string | undefined): OwnerJournal {
  return yesSettled(committedRecord(root, "HEAD", id), yes)
    ? { kept: false }
    : ownerJournal(root, undefined, proposedAt(root, id));
}

/*
 * The changes a reply proposed (J-283, ruling 8): at a turn's end, each
 * change id the reply names whose record stands nowhere yet, its proposal
 * as the frame page writes it, noted once with the time of the turn's end,
 * in `<session>.proposals.json` in the main checkout's sessions, a working
 * file no commit carries. A yes counts only where the hooks saw it after
 * the earliest such note of its change, in any session; where none stands,
 * a reply that named no id or a harness that hands no reply, every message
 * is read, as before.
 */

/** The proposals note's suffix after the session's file name. */
const PROPOSALS = ".proposals.json";

const PROPOSAL_NOTE = z.object({
  proposals: z.array(z.object({ change: z.string(), at: z.string() })),
});

/** A change id where the reply's words name one, on its word's edges. */
const NAMED_ID = new RegExp(String.raw`(?<![A-Za-z0-9-])${CHANGE_ID_SOURCE}(?![A-Za-z0-9-])`, "g");

function readProposals(path: string): z.infer<typeof PROPOSAL_NOTE>["proposals"] {
  try {
    const read = PROPOSAL_NOTE.safeParse(parseJson(readFileSync(path, "utf8")));
    return read.success ? read.data.proposals : [];
  } catch {
    return [];
  }
}

/**
 * Note at a turn's end each change the reply proposed (J-283, ruling 8): a
 * change id the reply names whose record the records folder holds nowhere
 * yet, once per session.
 * @param root the repository root
 * @param session the harness's session id
 * @param reply the reply's text, undefined where the harness hands none
 * @param at the turn's end
 * @param recorded whether a change's record stands already
 */
export function noteProposals(
  root: string,
  session: string,
  reply: string | undefined,
  at: string,
  recorded: (id: string) => boolean,
): void {
  const safe = sessionFileName(session);
  if (safe === undefined || reply === undefined) return;
  const named = [...new Set([...reply.matchAll(NAMED_ID)].map((match) => match[0]))].filter(
    (id) => isChangeId(id) && !recorded(id),
  );
  if (named.length === 0) return;
  const path = join(sessionsHome(root), `${safe}${PROPOSALS}`);
  const noted = readProposals(path);
  const fresh = named.filter((id) => !noted.some((each) => each.change === id));
  if (fresh.length === 0) return;
  mkdirSync(dirname(path), { recursive: true });
  atomicWriteFile(
    path,
    `${JSON.stringify({ proposals: [...noted, ...fresh.map((change) => ({ change, at }))] })}\n`,
  );
}

/**
 * When a change was first proposed, as a turn's end noted it in any session
 * (J-283, ruling 8).
 * @param root the repository root
 * @param id the change
 * @returns the time, undefined where no note names it
 */
export function proposedAt(root: string, id: string): string | undefined {
  const folder = sessionsHome(root);
  let names: readonly string[];
  try {
    names = readdirSync(folder).filter((name) => name.endsWith(PROPOSALS));
  } catch {
    return undefined;
  }
  return names
    .flatMap((name) => readProposals(join(folder, name)))
    .filter((each) => each.change === id)
    .map((each) => each.at)
    .toSorted()[0];
}
