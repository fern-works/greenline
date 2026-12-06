import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { recordsHere, recordsRoot } from "./store.ts";
import { recordsOwed, type RecordsWait } from "./records-owed.ts";
import { recordOfPath } from "../core/remote.ts";
import { z } from "zod";
import { parseJson } from "../core/contract.ts";
import { parseChecksFile, type CheckFacts } from "../core/facts.ts";
import { ownersOwnWords } from "../core/habits-owed.ts";
import {
  landingLine,
  type BaseHold,
  type RecordsWaitOn,
  type LandingAsked,
  type LandingState,
} from "../core/mirror.ts";
import { landingAnswer, offersLanding, type LandingOffer } from "../core/record-lines.ts";
import { gitExitCode, readGit } from "./code-tree.ts";
import { bindingCommitsOf, scopedTable } from "./bindings.ts";
import {
  holdsNoCode,
  landedLine,
  landedWithItsCode,
  type BindingLine,
  type LandingWay,
} from "../core/binding.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { sessionsHome } from "./git.ts";
import { checksFolder, currentBranch, defaultBranch, savedOnMain, workingRecord } from "./hooks.ts";
import { recordFacts } from "../core/git-hooks.ts";
import { journaledMessages } from "./owner-words.ts";
import { homesOf, readRemote } from "./situation.ts";
import { latestSession, sessionChange, sessionFileName, sessionTurn } from "./skill-loads.ts";

/*
 * The landing fact (J-202 S1; the register's row of 2026-11-05, "The keeper
 * over the oracle"): for a change the session holds whose close has run, the
 * mirror at a turn's start and `greenline status` name the landing's state,
 * read from the record's `landing` line, the base's hold of the branch's
 * head and the change's checks on a merge commit, from git and the ledger
 * alone. The run j196c-landing-4's agent, holding the owner's "Merge it.",
 * read the base's new commit and withheld the merge on a red it foresaw; the
 * fact puts beside the owner's words that no merge ran and no check stands
 * on a merge commit. While the record carries no landing line, the fact
 * also reads the owner's journaled messages since the offer against the
 * merge, push and decline words (J-209 S1, the run j196c-landing-4b, whose
 * agent read "none recorded" as a wait on the owner's "Merge it."), and says
 * what they ask and what comes next until the landing line holds them; the
 * turn's end names a reply that withheld the merge they asked for. It reads
 * git without writing, and never refuses.
 */

/** The prefix of a landing line whose words are the owner's for a merge. */
const MERGE = /^\s*merge\b/i;

/** The base a merge's words name after `merge into`, its quotes aside. */
const MERGE_BASE = /^\s*merge\s+into\s+[`'"]?([^\s:`'",;]+)/i;

/** A local branch's commit, undefined where none of that name stands. */
function branchAt(root: string, name: string): string | undefined {
  const read = readGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}^{commit}`]);
  return read._tag === "ok" && read.value.trim() !== "" ? read.value.trim() : undefined;
}

/** Whether the first commit is the second or one of its ancestors. */
function holds(root: string, commit: string, by: string): boolean {
  return gitExitCode(root, ["merge-base", "--is-ancestor", commit, by]) === 0;
}

/**
 * The base a landing with no base in its words goes to: the default branch
 * git names where it stands, else main or master. A name that is the
 * change's own branch, `greenline/<id>`, is no base (J-228 S1, the run
 * j217c-states-stop, whose clone's `origin/HEAD` named the change's branch).
 */
function defaultBase(root: string, id: string): string | undefined {
  const own = `greenline/${id}`;
  const named = defaultBranch(root);
  const stands = (name: string): boolean => name !== own && branchAt(root, name) !== undefined;
  if (named !== undefined && stands(named)) return named;
  return ["main", "master"].find(stands) ?? (named === own ? undefined : named);
}

/** Whether the base holds the change's last commit, the newest a binding ties to it. */
function holdsLast(root: string, id: string, base: string): boolean {
  const at = branchAt(root, base);
  const last = changeCommits(root, id)[0];
  return at !== undefined && last !== undefined && holds(root, last, at);
}

/**
 * The change's commits on the local branches, each not a merge, newest
 * first in topological order: the commits a binding ties to it, as the
 * store's index answers it, and never a typed change line alone (J-252,
 * ruling 14).
 */
function changeCommits(root: string, id: string): readonly string[] {
  const bound = new Set(bindingCommitsOf(root, id, false));
  if (bound.size === 0) return [];
  const read = readGit(root, ["rev-list", "--branches", "--topo-order", "--no-merges"]);
  if (read._tag === "err") return [];
  return read.value.split("\n").flatMap((line) => {
    const hash = line.trim();
    return bound.has(hash) ? [hash] : [];
  });
}

/**
 * The change's branch: `greenline/<id>` where it stands, else a local branch
 * other than the base that holds the change's first commit, the branch HEAD
 * names first among them; undefined where none does, a branch deleted after
 * its merge among them.
 */
function changeBranch(
  root: string,
  id: string,
  base: string | undefined,
  first: string | undefined,
): string | undefined {
  const own = `greenline/${id}`;
  if (branchAt(root, own) !== undefined) return own;
  if (first === undefined) return undefined;
  const read = readGit(root, [
    "for-each-ref",
    "--format=%(refname:short)",
    "--contains",
    first,
    "refs/heads",
  ]);
  if (read._tag === "err") return undefined;
  const names = read.value
    .split("\n")
    .map((name) => name.trim())
    .filter((name) => name !== "" && name !== base);
  const current = currentBranch(root);
  return current !== undefined && names.includes(current) ? current : names[0];
}

/** The base's hold of the change's branch, or of its last commit where no branch of it stands. */
function baseHold(root: string, id: string, base: string | undefined): BaseHold | undefined {
  if (base === undefined) return undefined;
  const at = branchAt(root, base);
  const commits = changeCommits(root, id);
  const branch = changeBranch(root, id, base, commits.at(-1));
  const head = branch === undefined ? commits[0] : branchAt(root, branch);
  return {
    name: base,
    at,
    branch,
    holds: at !== undefined && head !== undefined && holds(root, head, at),
  };
}

/** The change's finished checks as `greenline check` recorded them, a probe aside. */
function recordedChecks(root: string, id: string): readonly CheckFacts[] {
  const folder = join(recordsRoot(root), checksFolder(id));
  let names: readonly string[];
  try {
    names = readdirSync(folder).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const read = parseChecksFile(readFileSync(join(folder, name), "utf8"), name);
      return read.kind === "check" &&
        read.parsed._tag === "ok" &&
        read.parsed.value.state === "finished" &&
        read.parsed.value.probe !== true
        ? [read.parsed.value]
        : [];
    } catch {
      return [];
    }
  });
}

/** Whether a commit is a merge commit: two parents or more. */
function isMerge(root: string, commit: string): boolean {
  const read = readGit(root, ["rev-list", "--parents", "-n", "1", commit]);
  return read._tag === "ok" && read.value.trim().split(/\s+/).length > 2;
}

/**
 * The latest check of the change on a merge commit the base holds, and
 * whether the latest run of any command on that commit was red; undefined
 * where none ran.
 */
function mergeChecked(
  root: string,
  id: string,
  base: BaseHold | undefined,
): { readonly commit: string; readonly red: boolean } | undefined {
  const at = base?.at;
  if (at === undefined) return undefined;
  const merged = new Map<string, boolean>();
  const onMerge = recordedChecks(root, id).filter((facts) => {
    const commit = facts.commit;
    if (commit === null) return false;
    const known = merged.get(commit);
    if (known !== undefined) return known;
    const answer = isMerge(root, commit) && holds(root, commit, at);
    merged.set(commit, answer);
    return answer;
  });
  const latest = [...onMerge].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  if (latest?.commit === undefined || latest.commit === null) return undefined;
  const commit = latest.commit;
  // The latest run of each command on that commit, its directory beside it.
  const runs = new Map<string, CheckFacts>();
  for (const facts of onMerge.filter((each) => each.commit === commit)) {
    const key = `${facts.arguments.join("\0")}\0${facts.dir ?? ""}`;
    const known = runs.get(key);
    if (known === undefined || facts.startedAt > known.startedAt) runs.set(key, facts);
  }
  const red = [...runs.values()].some(
    (facts) =>
      facts.state !== "finished" || facts.outcome.kind !== "exited" || facts.outcome.code !== 0,
  );
  return { commit, red };
}

/** The push's state as git knows it: the branch's head and its remote-tracking branch. */
function pushState(root: string, id: string): LandingState {
  const remote = readRemote(root);
  const name = remote.kind === "forge" || remote.kind === "not-forge" ? remote.name : undefined;
  const commits = changeCommits(root, id);
  const branch = changeBranch(root, id, undefined, commits.at(-1));
  const head = branch === undefined ? undefined : branchAt(root, branch);
  const tracking =
    name === undefined || branch === undefined
      ? undefined
      : readGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${name}/${branch}`]);
  const pushed =
    tracking?._tag === "ok" && tracking.value.trim() !== "" ? tracking.value.trim() : undefined;
  return {
    kind: "push",
    branch,
    head,
    remote: name,
    pushed,
    holds: pushed !== undefined && head !== undefined && holds(root, head, pushed),
  };
}

/*
 * The landing's offer noted at each turn's end (J-209 S1; J-283, ruling 3;
 * J-290, ruling 2): the turns whose reply offers the landing, its words
 * naming one of the landing's acts, while the change is `done` with no
 * landing line, in the session that closed it, the one that last named the
 * change by writing its record; in `<session>.landing.json` in the main
 * checkout's sessions, a working file no commit carries. Each turn's end
 * notes that turn's offer, the turn's last reply deciding it, so a reply
 * that offers nothing takes its turn out. The owner's message of a turn is
 * read as an answer to the offer only where the turn before it is noted,
 * the reply just before the message offering the landing; a message after
 * a reply that offered nothing answers the landing only in words that name
 * its act. The note goes once the record carries a landing line or leaves
 * `done`. A session that did not close the change notes none, so a bare
 * yes there answers no landing.
 */

const OFFER_NOTE = z.object({
  change: z.string(),
  turns: z.array(z.number().int().min(0)),
});

function offerFile(root: string, session: string): string | undefined {
  const safe = sessionFileName(session);
  return safe === undefined ? undefined : join(sessionsHome(root), `${safe}.landing.json`);
}

function readOffer(path: string): z.infer<typeof OFFER_NOTE> | undefined {
  try {
    const read = OFFER_NOTE.safeParse(parseJson(readFileSync(path, "utf8")));
    return read.success ? read.data : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a change's record is `done` and carries no landing line, the owner's answer to the offer still owed. */
function offerStands(root: string, id: string): boolean {
  const record = workingRecord(root, id);
  return (
    record !== undefined &&
    record.readable &&
    record.state === "done" &&
    record.landing === undefined &&
    record.declined === undefined
  );
}

/**
 * Note at each turn's end whether its reply offered the landing (J-209 S1;
 * J-283, ruling 3; J-290, ruling 2): the change the session holds, `done`
 * with no landing line, its turn noted where the reply offers the landing
 * and taken out where it offers nothing, in the session that closed the
 * change; the note removed once its record carries a landing line or
 * leaves `done`.
 * @param root the repository root
 * @param session the harness's session id
 * @param change the change the branch holds, undefined where none
 * @param reply the reply that ends the turn, undefined where the harness hands none
 */
export function noteLandingOffer(
  root: string,
  session: string,
  change: string | undefined,
  reply: string | undefined,
): void {
  const id = change ?? sessionChange(root, session);
  const path = offerFile(root, session);
  const turn = sessionTurn(root, session);
  if (id === undefined || path === undefined || turn === null) return;
  const noted = readOffer(path);
  if (!offerStands(root, id)) {
    if (noted?.change === id) rmSync(path, { force: true });
    return;
  }
  // The offer is the reply's, in the session that closed the change (J-283, ruling 3).
  if (reply === undefined || sessionChange(root, session) !== id) return;
  const before = noted?.change === id ? noted.turns : [];
  const offers = offersLanding(reply);
  // A turn already noted as it reads, or a note of another change where this reply offers nothing, stands.
  if (before.includes(turn) === offers) return;
  const turns = offers
    ? [...before, turn].toSorted((a, b) => a - b)
    : before.filter((each) => each !== turn);
  mkdirSync(dirname(path), { recursive: true });
  atomicWriteFile(path, `${JSON.stringify({ change: id, turns })}\n`);
}

/**
 * The owner's latest words since the landing's offer that answer it (J-209
 * S1; J-290, ruling 2): the session's journaled messages of the turns after
 * the first one its offer was noted at, or the current turn's where none
 * was noted, each read against the merge, push and decline words
 * (`landingAnswer`), the act the offer named taken from the remote's kind;
 * a message reads as an answer to the offer, a bare yes asking its act,
 * only where it is its turn's prompt and the turn just before it is noted
 * as offering the landing; a card's answer, journaled as one, answers the
 * card's question, so only an act's words there answer it.
 * @param root the repository root
 * @param id the change
 * @param session the harness's session id, null for the session whose turn started last
 * @param base the base the landing would go to, which a merge whose words name none takes
 * @returns the answer, or undefined where no message answers it
 */
function landingAsked(
  root: string,
  id: string,
  session: string | null,
  base: string | undefined,
): LandingAsked | undefined {
  const named = session ?? latestSession(root);
  if (named === undefined) return undefined;
  const turn = sessionTurn(root, named);
  if (turn === null) return undefined;
  const path = offerFile(root, named);
  const noted = path === undefined ? undefined : readOffer(path);
  const offers = noted?.change === id ? noted.turns : [];
  const first = offers[0];
  const offer: LandingOffer = readRemote(root).kind === "forge" ? "push" : "merge";
  let asked: LandingAsked | undefined;
  for (const entry of journaledMessages(root, named)) {
    const at = entry.turn;
    if (at === undefined || (first === undefined ? at !== turn : at <= first)) continue;
    // Only the reply just before the words offers what a yes answers (J-290, ruling 2); else only an act's words do (J-228 S1).
    // The turn's prompt follows the turn before's reply; a card's answer answers the card's question.
    const follows = entry.card !== true && offers.includes(at - 1);
    const answer = landingAnswer(ownersOwnWords(entry.words), offer, follows);
    if (answer === undefined) continue;
    asked =
      answer.kind === "merge"
        ? { kind: "merge", base: answer.base ?? base ?? "the base", turn: at }
        : { kind: answer.kind, turn: at };
  }
  return asked;
}

/**
 * The landing's state of a change from its record and git (J-202 S1), for a
 * change whose close has run: its record `done`, or its `landing` line
 * holding the owner's answer; while no landing line stands, the owner's
 * words since the offer that answer it (J-209 S1).
 * @param root the repository root
 * @param id the change
 * @param session the session whose journal is read, null for the one whose turn started last, undefined for none
 * @returns the state, or undefined where the change's close has not run
 */
function landingState(root: string, id: string, session?: string | null): LandingState | undefined {
  // A landed change's record is read on the artifacts' main, where the landing's merge put it (J-253, ruling 16).
  const saved = savedOnMain(root, id);
  const record = workingRecord(root, id) ?? (saved === undefined ? undefined : recordFacts(saved));
  if (record === undefined || !record.readable) return undefined;
  if (record.declined !== undefined) return { kind: "declined" };
  const landing = record.landing;
  if (landing === undefined) {
    if (record.state !== "done") return undefined;
    const name = defaultBase(root, id);
    const table = scopedTable(root, { changes: [id] });
    // A change with no binding line of code has nothing to land: its done save lands its records (J-282, ruling 2), unless a branch of its own holds code the base lacks, unbound.
    if (holdsNoCode(table, id)) {
      const own = baseHold(root, id, name);
      if (own?.branch === undefined || own.holds)
        return recordsState(root, id, saved !== undefined && recordFacts(saved).state === "done");
    }
    const remote = readRemote(root).kind;
    // The base holds the change's commits and no remote is a forge: nothing is to land, and no words answer it (J-228 S1).
    if (remote !== "forge" && name !== undefined && holdsLast(root, id, name))
      return { kind: "nothing", base: name };
    return {
      kind: "none",
      base: baseHold(root, id, name),
      // Its records wait on the code's landing only while no landing of it stands (J-282, ruling 3).
      recordsWait: !landedWithItsCode(table, id),
      asked: session === undefined ? undefined : landingAsked(root, id, session, name),
      // The offer's facts where a session is read, the mirror's and the status's (J-228 S1).
      offer:
        session === undefined
          ? undefined
          : {
              act: remote === "forge" ? "push" : "merge",
              guide: homesOf(root).find((home) => home.kind === "contributing")?.path,
            },
    };
  }
  if (!MERGE.test(landing)) return pushState(root, id);
  const base = baseHold(root, id, MERGE_BASE.exec(landing)?.[1] ?? defaultBase(root, id));
  return { kind: "merge", base, checked: mergeChecked(root, id, base) };
}

/**
 * The landing's state of a done change no commit is the change's (J-282,
 * ruling 2), read with no git process: what its records wait on, as the
 * store's note of the records landings owed names it; else landed, where a
 * records landing's line stands or the artifacts' `main` holds the record
 * done, as for work straight on the default branch; else to land at its
 * done save.
 * @param root the repository root
 * @param id the change
 * @param onMain whether the artifacts' `main` holds the record done
 * @returns the state
 */
function recordsState(root: string, id: string, onMain: boolean): LandingState {
  const here = recordsHere(root);
  const waits = waitOn(
    here === undefined
      ? undefined
      : recordsOwed(here.store).find((each) => each.change === id)?.waits,
  );
  if (waits !== undefined) return { kind: "records", landed: false, waits };
  const landed = onMain || landedLine(scopedTable(root, { changes: [id] }), id)?.how === "records";
  return { kind: "records", landed };
}

/**
 * What a records landing's note waits on, as the landing line words it.
 * @param waits the note's wait
 * @returns the change or the branch waited on, undefined where none
 */
export function waitOn(waits: RecordsWait | undefined): RecordsWaitOn | undefined {
  if (waits === undefined) return undefined;
  if (waits.on === "code") return { branch: waits.branch };
  return { change: recordOfPath(waits.path)?.id ?? waits.path };
}

/**
 * Whether the turn the session is in withheld the merge the owner asked for
 * (J-209 S1): the change it holds carries no landing line, the owner's words
 * since the offer ask for the merge, and the base does not hold the branch;
 * read at the turn's end for the next mirror, a notice and never a refusal.
 * @param root the repository root
 * @param session the harness's session id
 * @param change the change the branch holds, undefined where none
 * @returns true where the merge was withheld
 */
export function withheldMerge(root: string, session: string, change: string | undefined): boolean {
  try {
    const id = change ?? sessionChange(root, session);
    if (id === undefined) return false;
    const state = landingState(root, id, session);
    return state?.kind === "none" && state.asked?.kind === "merge" && state.base?.holds !== true;
  } catch {
    return false;
  }
}

/**
 * The landing line of a change whose close has run (J-202 S1), undefined
 * for any other change.
 * @param root the repository root
 * @param id the change, undefined where none is named
 * @param session the session whose journal the owner's words are read from, null for the one whose turn started last, undefined for none (J-209 S1)
 * @returns the line, unindented
 */
export function landingText(
  root: string,
  id: string | undefined,
  session?: string | null,
): string | undefined {
  if (id === undefined) return undefined;
  try {
    const landed = landedText(root, id);
    const state = landingState(root, id, session);
    const line = state === undefined ? undefined : landingLine(id, state);
    const lines = [landed, line].filter((each) => each !== undefined);
    return lines.length === 0 ? undefined : lines.join("\n");
  } catch {
    // A reading git cannot finish names nothing; the fact never stops the turn.
    return undefined;
  }
}

/** How a landing was found, in the owner's words. */
const FOUND = {
  commits: "found by its own commits there",
  name: "found by its name in the commit's message",
  tree: "found by a tree equal to its last commit's",
  patch: "found by a patch equal to one of its commits'",
  word: "on the owner's word, greenline land",
  records: "its records alone, at the save that set it done",
} as const satisfies Record<LandingWay, string>;

/**
 * A change's landing as its landed line says it (J-253, rulings 11 and 17):
 * the base, the landed commit and how it was found, a fact; a records
 * landing names no commit, and says its records landed on the artifacts'
 * `main` with no code commit (J-282, ruling 2).
 * @param change the change
 * @param base the default branch, where the line names none
 * @param line the landed line
 * @returns the line, unindented
 */
export function landedWords(change: string, base: string, line: BindingLine): string {
  if (line.how === "records")
    return `landed: change ${change} made no code commit, so its records landed on the artifacts' main at the save that set it done`;
  const at = line.commit === null ? "" : ` at ${line.commit.slice(0, 7)}`;
  return `landed: change ${change} landed on ${line.branch ?? base}${at}, ${FOUND[line.how ?? "commits"]}`;
}

/**
 * The landed line of a change, read from the index with no git process.
 * @param root the repository root
 * @param id the change
 * @returns the line, or undefined where the change has not landed
 */
function landedText(root: string, id: string): string | undefined {
  const line = landedLine(scopedTable(root, { changes: [id] }), id);
  return line === undefined ? undefined : landedWords(id, defaultBranch(root) ?? "main", line);
}

/**
 * The landing line the mirror and the status print for the change the
 * session holds (J-202 S1): the open change where one is, else the change
 * the session last named by writing its record.
 * @param root the repository root
 * @param open the open change, undefined where none is
 * @param session the harness's session id, null for the session whose turn started last
 * @returns the line, unindented, or undefined where the change's close has not run
 */
export function heldLandingText(
  root: string,
  open: string | undefined,
  session: string | null,
): string | undefined {
  return landingText(root, heldLandingChange(root, open, session), session);
}

/**
 * The change whose landing the mirror and the status print (J-202 S1): the
 * open change where one is, else the change the session last named by
 * writing its record.
 * @param root the repository root
 * @param open the open change, undefined where none is
 * @param session the harness's session id, null for the session whose turn started last
 * @returns the change, undefined where none is held
 */
export function heldLandingChange(
  root: string,
  open: string | undefined,
  session: string | null,
): string | undefined {
  return open ?? sessionChange(root, session);
}
