import { NO_CHECKS_LINE, gitHooksLine, type HooksReport } from "./adapters.ts";
import { checkWhere, isRunOf, ROOT_DIR, type DeclaredCheck } from "./checks.ts";
import type { CheckFacts, HookRun } from "./facts.ts";
import { factsBlock, type FactName, type FactRow } from "./facts-table.ts";
import { recordPath, type RecordFacts } from "./git-hooks.ts";
import { waitingOn } from "./progress.ts";
import { joined, REAL_STOP, waitAnswer, type WaitOffer } from "./record-lines.ts";
import {
  firstOfEach,
  COST_COUNTS,
  METHOD_AGENTS_NOWHERE,
  methodAgentsWords,
  type AgentLine,
  type MethodAgents,
} from "./method-agents.ts";
import { settlerOf, settleWhere } from "./settle.ts";
import {
  doneWaitWords,
  openOnTwinWords,
  type DoneElsewhere,
  type OpenOnTwin,
} from "./situation.ts";
import { RECORDS, twinShown } from "./store.ts";

/**
 * The status mirror (N-56 item 5; `docs/SPEC.md` §4, `greenline event`):
 * the few lines `greenline event` prints into the harness's context at a
 * session's and a turn's start, and the nudges `status` shows beside a
 * change. It states the open change, its mode and its "next" line, the
 * facts table the reply copies (`./facts-table.ts`, J-144 S1), each
 * declared check's latest run, the fresh agents the events counted beside
 * the record's cost, the skills its loads name (J-116 S3), the open and
 * parked discussions (J-118 S2), the orientation while no change record
 * exists (J-129 S1), the branches cut before the install (J-213 S1), git
 * hooks that are absent, and last the progress line
 * on the steps of the change's line (`./progress.ts`). Every line is a fact
 * and a nudge, never a refusal. It reads no installation itself; the facts
 * table and the progress line are computed before it from the record and
 * the modes definition, which the event loads only at a turn's start with a
 * change open.
 */

/** One declared check's latest run, from `check`'s facts or a hook's record, the newer of the two. */
export interface CheckStanding {
  readonly check: DeclaredCheck;
  readonly latest:
    | {
        readonly by: "check";
        readonly outcome: "passed" | "failed" | "started";
        readonly at: string;
      }
    | {
        readonly by: "hook";
        readonly outcome: "ok" | "failed" | "unknown";
        readonly harness: string;
        readonly at: string;
      }
    | undefined;
}

function checkOutcome(facts: CheckFacts): "passed" | "failed" | "started" {
  if (facts.state === "started") return "started";
  return facts.outcome.kind === "exited" && facts.outcome.code === 0 ? "passed" : "failed";
}

/**
 * Each declared check with its latest run: the newest `check` fact that is
 * its run, read by its name, its command and its directory, or the newest
 * run a hook recorded of it, whichever started later; a probe is no run.
 * @param checks the declared checks
 * @param facts the change's check facts
 * @param hookRuns the change's hook-recorded runs
 * @returns one standing per declared check, in the manifest's order
 */
export function checkStandings(
  checks: readonly DeclaredCheck[],
  facts: readonly CheckFacts[],
  hookRuns: readonly HookRun[],
): readonly CheckStanding[] {
  return checks.map((check) => {
    const byCheck = facts
      .filter((fact) => fact.probe !== true && isRunOf(check, fact))
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0];
    const byHook = hookRuns
      .filter((run) => run.check === check.name)
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0];
    if (byCheck === undefined && byHook === undefined) return { check, latest: undefined };
    if (byHook === undefined || (byCheck !== undefined && byCheck.startedAt >= byHook.startedAt))
      return byCheck === undefined
        ? { check, latest: undefined }
        : {
            check,
            latest: { by: "check", outcome: checkOutcome(byCheck), at: byCheck.startedAt },
          };
    return {
      check,
      latest: {
        by: "hook",
        outcome: byHook.outcome.kind,
        harness: byHook.harness,
        at: byHook.startedAt,
      },
    };
  });
}

/**
 * The fresh agents the change's events counted against the mode's limit:
 * the agents the harness reported starting, or stopping where it reports no
 * start, as Droid does, each by its id once, so a reviewer resumed for a
 * recheck is no second agent (J-144 S4), less the agents a method started,
 * which are counted nowhere (J-134 S2, `./method-agents.ts`).
 * @param lines the change's raw events, in order, each with the method its start names and the agent's id
 * @returns the count
 */
export function agentsCounted(lines: readonly AgentLine[]): number {
  const starts = firstOfEach(lines, "agent-start");
  const stops = firstOfEach(lines, "agent-stop").length;
  const byMethod = starts.filter(
    (line) => line.method !== undefined && line.method !== null,
  ).length;
  return Math.max(0, Math.max(starts.length, stops) - byMethod);
}

/**
 * The nudge a record's cost earns beside the agents the events counted: at
 * close, a record whose `agents` is not the builder and the counted agents.
 * @param record the record's lines
 * @param counted the fresh agents counted
 * @param byMethods the agents the methods started, which a record may count too
 * @returns the nudge, or undefined
 */
function agentsNudge(record: RecordFacts, counted: number, byMethods: number): string | undefined {
  if (record.state !== "done" || counted === 0) return undefined;
  // A record that counted the methods' agents too agrees with its events, as status reads it (J-134 S2).
  if (record.agents === counted + 1 || record.agents === counted + 1 + byMethods) return undefined;
  return `the events counted ${String(counted)} fresh agent${counted === 1 ? "" : "s"} and the record states agents: ${record.agents === undefined ? "none" : String(record.agents)}; ${COST_COUNTS}`;
}

/**
 * The nudge a record owes when its close is written and it is not finished:
 * the close with no done the turn's end leaves for the next turn's start.
 * @param record the record's lines
 * @returns the nudge, or undefined
 */
function closeNudge(record: RecordFacts): string | undefined {
  if (record.closeWritten !== true || record.state === "done" || record.state === "dropped")
    return undefined;
  return "its close section is written and its state is not done: set done once its checks are green, or say in the record why it stays open.";
}

/**
 * One declared check's standing as a line of text.
 * @param standing the check and its latest run
 * @returns the line, indented two spaces
 */
export function standingLine(standing: CheckStanding): string {
  const { check, latest } = standing;
  if (latest === undefined) return `  ${check.name} (${checkWhere(check)}): no recorded run`;
  if (latest.by === "check")
    return `  ${check.name} (${checkWhere(check)}): ${latest.outcome}, recorded by greenline check`;
  return `  ${check.name} (${checkWhere(check)}): ${plainRunWords(check, latest)}`;
}

/**
 * The words for a declared check's plain run, the latest the hooks saw while
 * a change acts (J-276, ruling 11): how it ran, that it proves nothing, and
 * the command that records a run; a fact, never a refusal.
 * @param check the declared check
 * @param latest its latest run, a hook's
 * @returns the words, unindented
 */
export function plainRunWords(
  check: DeclaredCheck,
  latest: { readonly outcome: "ok" | "failed" | "unknown"; readonly harness: string },
): string {
  const ran =
    latest.outcome === "ok"
      ? "ran green"
      : latest.outcome === "failed"
        ? "ran red"
        : "ran, its outcome unknown";
  return `${ran} by the ${latest.harness} hook, a plain run, which proves nothing; greenline check -- ${check.command}${check.dir === ROOT_DIR ? "" : ` run in ${check.dir}`} records the run, and only such a run counts for the close`;
}

/** What the mirror shows. */
export interface MirrorInput {
  /** The open change, or undefined when none is; its progress line where its record holds a step its mode runs. */
  readonly change:
    | {
        readonly id: string;
        readonly record: RecordFacts | undefined;
        readonly progress?: string | undefined;
      }
    | undefined;
  readonly checks: readonly CheckStanding[];
  readonly declared: number;
  readonly agents: number;
  /** Set where the change's events log stands nowhere in this checkout's working folder, as after its tidy, so no count is read (J-276, ruling 12). */
  readonly unlogged?: true | undefined;
  /** The agents each method started, which the count leaves out (J-134 S2); none where no start names a method. */
  readonly methodAgents?: readonly MethodAgents[];
  readonly git: HooksReport["git"];
  /** The visuals and the atlas pages whose covered files changed since their commits (J-110 S3). */
  readonly drift?: { readonly visuals: number; readonly pages: number };
  /** The atlas line (`./atlas.ts`, `atlasLine`): none with the first offer's standing, or the pages, the drifting ones and the map's commits behind (J-147 S1). */
  readonly atlas?: string | undefined;
  /** The docs line: the indexed documents drifting, undefined where no documents index stands (J-147 S1). */
  readonly docs?: string | undefined;
  /** The visuals whose file loads an address outside the repository, GL0608's line, undefined while none does (J-147 S3). */
  readonly reaches?: string | undefined;
  /** The lines the open change's record still lacks (`./record-lines.ts`, `lackingLine`), undefined while it lacks none (J-176 S1). */
  readonly lacking?: string | undefined;
  /** The helpers the hooks saw start, fresh or forked (`./method-agents.ts`, `helpersLine`), a hint the agent reconciles; undefined while none did (J-176 S1). */
  readonly helpers?: string | undefined;
  /** The hooks' facts the record's lines disagree with, each a notice and never a refusal (J-176 S1). */
  readonly hints?: string | undefined;
  /** The situation the proposal answers (`./situation.ts`, `situationLine`), while a request is read or a change is open (J-176 S1). */
  readonly situation?: string | undefined;
  /** The skills the change owes by their trigger rows, in weight order within the mode's reading budget (`./owed.ts`, `owedLine`), undefined where none is owed (J-176 S1). */
  readonly owed?: string | undefined;
  /** The running surface's `renders` fact, printed at every turn (J-110 S4). */
  readonly renders?: string | undefined;
  /** The running surface's `worktree` fact, whether the harness gives a native worktree tool (J-114 S1). */
  readonly worktree?: string | undefined;
  /** The running surface's `questions` fact, where frame's questions go, `cards` or `reply` (J-117 S2). */
  readonly questions?: string | undefined;
  /** The orientation line (`./situation.ts`, `orientationText`) while no change is open and no change record exists (J-129 S1). */
  readonly orientation?: string | undefined;
  /** The ground line (`./ground.ts`): the open change's ground and agent, or the manifest's standing choice while none is open (J-114 S1). */
  readonly ground?: string | undefined;
  /** The remote line (`./situation.ts`, `remoteText`): the remote and whether it is a forge, which the landing's offer reads (J-130 S1). */
  readonly remote?: string | undefined;
  /** The open change's skill loads as one line (`./skill-loads.ts`, `loadsLine`), undefined while it has none (J-116 S3). */
  readonly skills?: string | undefined;
  /** The habits a build owes that no load of the change holds (`./habits-owed.ts`, `habitsLine`), undefined while none is owed or the change is not at build (J-134 S3). */
  readonly habits?: string | undefined;
  /** The open and parked discussions as one line (`./discussion.ts`, `discussionsLine`), undefined while none is (J-118 S2). */
  readonly discussions?: string | undefined;
  /** The open change's interface line (`./interface-fact.ts`, `interfaceLine`), undefined where the workspace has no interface roots (J-123 S1). */
  readonly interface?: string | undefined;
  /** The open change's latest interface check by tier (`./interface-check.ts`, `interfaceChecksLine`), undefined where none ran (J-123 S4). */
  readonly interfaceChecks?: string | undefined;
  /** The open interface change's pages still uncaptured (`./interface-pages.ts`, `renderOwedLine`), undefined where none is owed (J-133 S1). */
  readonly interfaceRender?: string | undefined;
  /** The deal view's pick while the design section does not name it (`./design-pick.ts`, `designPickLine`), undefined where none waits (J-123 S7). */
  readonly designPick?: string | undefined;
  /** The open marks on captures, by address, the stale ones named (`./marks.ts`, `marksLine`), undefined while none is open (J-124 S2). */
  readonly marks?: string | undefined;
  /** The previous turn's picture past its cap or owed at a rubric turn (`./pictures.ts`, `pictureLine`), undefined where none was noted (J-129 S6, J-134 S1). */
  readonly picture?: string | undefined;
  /** The after-tool lines the previous turn owed where its harness took no after-tool context: a card asked with no marked first option, a record line the hooks wrote (J-149 S2, S3). */
  readonly cards?: string | undefined;
  /** A turn that began without its mirror (`startMissedLine`, J-225 S1): this one, where a later event prints the mirror, or the previous one; undefined elsewhere. */
  readonly startMissed?: string | undefined;
  /** The `proceed` setting at a turn that opens on the owner's words with no change open, where it lets a request go on (`proceedLine`, J-206 S1); undefined elsewhere, and in `greenline status`. */
  readonly proceed?: string | undefined;
  /** What the previous turn's reply lacked of what its turn owed: the address its turn printed, the first reply's mode line under `proceed` (`./pictures.ts`, J-199 S1). */
  readonly replyLacks?: readonly string[] | undefined;
  /** The one stopped change's wait while the branch holds no change of its own (`waitingLine`), undefined where none waits (J-149 S3). */
  readonly waiting?: string | undefined;
  /** Each change stopped on another branch, read from the store's twins, while the branch holds no change of its own (`stoppedElsewhereLine`, J-274, ruling 2); undefined where none is. */
  readonly stoppedElsewhere?: readonly string[] | undefined;
  /** Each done change on another branch whose records have not landed, read on the default branch while the branch holds no change of its own (`doneElsewhereLine`, J-289, ruling 3); undefined where none is. */
  readonly doneElsewhere?: readonly string[] | undefined;
  /** Each open change whose record another branch's twin holds, read on the default branch while the branch holds no change of its own (`openOnTwinLine`, J-296, ruling 4); undefined where none is. */
  readonly openOnTwins?: readonly string[] | undefined;
  /** Each ready ticket of a complete list, named as opening under its approved mode with no further wait (`readyTicketLine`, J-285, ruling 2); undefined where none is. */
  readonly ready?: readonly string[] | undefined;
  /** The owner's message of the turn, as the hooks journaled it, beside the waits the turn before offered, which the open change's waiting line reads (J-205 S1, J-298); undefined where none stands. */
  readonly ownerTurn?: OwnerTurn | undefined;
  /** The open change's shown patch the checkout lacks, by its path from the root, which its waiting line names (J-214 S1, `shownPatchOwed`); undefined where none is owed. */
  readonly shownPatch?: string | undefined;
  /** A record that reads stopped while the session that wrote it goes on (`stoppedHeldLine`), undefined where none does (J-200 S1). */
  readonly stoppedHeld?: string | undefined;
  /** The stop's save each record that reads stopped owes while its twin does not hold the stop as saved (`stopCommitLine`), undefined where none does (J-210 S1). */
  readonly stopCommit?: string | undefined;
  /** The landing's state of a change the session holds whose close has run (`landingLine`), undefined where none is (J-202 S1). */
  readonly landing?: string | undefined;
  /** The open change's branch's commit facts (`commitLineFacts`): its raw commits, another change's line and two change lines, each only when true (J-247 S2). */
  readonly commits?: readonly string[] | undefined;
  /** The visuals the session made itself, undefined while none is (J-129 S6). */
  readonly sessionMade?: string | undefined;
  /** The facts table's rows while a change is open (`./facts-table.ts`, J-144 S1), its `View` row the page the turn calls for (J-142 S2). */
  readonly facts?: readonly FactRow[] | undefined;
  /**
   * The linked worktree the mirror was read from, by its path from the main
   * checkout's root, where the hook's checkout holds no change and the change
   * the session holds is open on that worktree's branch (J-228 S1, the run
   * j217t-conduct-interface, whose Codex session stood in the main checkout);
   * undefined elsewhere.
   */
  readonly heldIn?: string | undefined;
  /** The changes open in other checkouts git lists (`./situation.ts`, `openElsewhereText`), undefined while none is (J-143 S2). */
  readonly openElsewhere?: string | undefined;
  /** The branches cut before the install (`./situation.ts`, `predatingText`), undefined while none is named (J-213 S1). */
  readonly predating?: string | undefined;
  /** The adapter's instructions beside the block (`./adapters.ts`, `adapterInstructions`), Codex's rule on the owner's words (J-144 S3). */
  readonly instructions?: string | undefined;
}

/** The fact a line of the mirror states (J-142 S1). */
export type MirrorFact =
  | "change"
  | "orientation"
  | "predating"
  | "facts"
  | "mode"
  | "step"
  | "progress"
  | "waiting"
  | "ready"
  | "landing"
  | "view"
  | "picture"
  | "cards"
  | "start-missed"
  | "reply-lacks"
  | "proceed"
  | "ground"
  | "remote"
  | "interface"
  | "interface-checks"
  | "interface-render"
  | "design-pick"
  | "skills"
  | "habits"
  | "choice"
  | "close"
  | "agents"
  | "agents-nudge"
  | "discussions"
  | "drift"
  | "atlas"
  | "docs"
  | "lacking"
  | "helpers"
  | "hints"
  | "situation"
  | "owed"
  | "marks"
  | "session-made"
  | "reaches"
  | "surface"
  | "instructions"
  | "checks"
  | "check"
  | "git-hooks"
  | "commits";

/**
 * A wait on the owner a turn's end noted, or a session's opening printed,
 * as offered to the owner's next words (J-298, rulings 2 and 3): the
 * change and the next line's action that waits (`recordWait`).
 */
export interface OfferedWait {
  readonly change: string;
  readonly wait: string;
}

/**
 * The owner's words of a turn as the hooks journaled them, beside the waits
 * the turn before offered (J-298, rulings 2 and 3): the turn's last
 * message, whether it is a card's answer, and the waits on the owner the
 * turn before the words' turn noted at its end, or the session's opening
 * printed before its first prompt.
 */
export interface OwnerTurn {
  readonly words: string;
  /** Whether the words are a card's answer, which answers the card's question (J-290, ruling 2). */
  readonly card: boolean;
  readonly offered: readonly OfferedWait[];
}

/**
 * How the owner's words of a turn stand to a record's wait (J-298, rulings
 * 2 and 3, `WaitOffer`): offered where the turn before noted the change's
 * wait in the same words, a card's where the words are a card's answer to
 * it, unoffered elsewhere, as a wait written in the words' own turn.
 * @param turn the owner's words of the turn and the waits the turn before offered
 * @param id the change
 * @param wait the record's next line's action that waits on the owner (`recordWait`)
 * @returns how the words stand to it
 */
export function waitOffer(turn: OwnerTurn, id: string, wait: string): WaitOffer {
  if (!turn.offered.some((each) => each.change === id && each.wait === wait)) return "unoffered";
  return turn.card ? "card" : "offered";
}

/** Where a waiting line's record stands, and the folder's shown patch it names. */
export interface WaitingAt {
  /** Whether the line names the record as a stopped change, the branch holding no change of its own. */
  readonly stopped?: boolean | undefined;
  /** The folder's shown patch the checkout lacks, by its path from the root, undefined where none is owed. */
  readonly shown?: string | undefined;
}

/**
 * The waiting line (J-149 S3; the ledger guide, "Stops and resumes"): what
 * an open or stopped record's "next" line waits on the owner for, the
 * `Waiting on` row's words, printed at a resume as at the stop. Read beside
 * the owner's message of the turn (J-205 S1, the run j196t-conduct-emptyb,
 * whose fresh session left the stopped change stopped after three
 * go-aheads while this line said the work went no further than the wait):
 * where the words answer the wait, the line says so and that the first
 * write sets a stopped record open. Where the next line names a wait on
 * the owner and the words resume the work without answering it (J-214 S1,
 * the run j196t-states-stop-2d, whose clone's agent read "Carry on with
 * that change." as the answer to the review's wait and implemented
 * unshown), the line says the work resumes, a stopped record set open at
 * the step the next line names, and the wait stands with its act first;
 * otherwise it names the wait as the record states it. Where no turn
 * before offered the wait (J-298, ruling 2, the run j295t-commits-landing,
 * whose "Yes, at regular." was read as answering the ticket list's wait
 * the agent wrote later in its turn), the words neither answer it nor
 * resume the work, and the line says so. Where the shell found the
 * folder's shown patch owed (`shownPatchOwed`), the line names it beside
 * the wait.
 * @param id the change
 * @param record the record's lines
 * @param turn the owner's words of the turn and the waits the turn before offered, undefined where none stands
 * @param at whether the line names the record as a stopped change, and the folder's shown patch the checkout lacks
 * @returns the line, unindented, or undefined where it waits on no word of the owner's
 */
export function waitingLine(
  id: string,
  record: RecordFacts,
  turn?: OwnerTurn,
  at: WaitingAt = {},
): string | undefined {
  const { state } = record;
  const waits = recordWait(record);
  if (waits === undefined) return undefined;
  const from = at.stopped === true ? `the stopped change ${id}'s` : "the record's";
  const answer = recordAnswer(id, record, turn);
  const tail =
    answer === undefined
      ? "the Waiting on row says it"
      : answer.kind === "resumed"
        ? resumedWords(answer, state === "stopped")
        : answer.kind === "unoffered"
          ? UNOFFERED
          : state === "stopped"
            ? ANSWERED
            : "the owner's words this turn answer it: rewrite the next line and go on";
  const patch = at.shown === undefined ? "" : `; ${shownPatchWords(at.shown)}`;
  return `waiting on: ${waits}, from ${from} next line; ${tail}${patch}`;
}

/** What the waiting line says where no turn before offered the wait the owner's words of the turn would answer or resume (J-298, ruling 2). */
const UNOFFERED =
  "no reply offered this wait before the owner's words this turn, so they neither answer it nor resume the work: the Waiting on row says it";

/**
 * The line naming a change stopped on another branch at the turn's opening
 * on a branch with no record of its own (J-274, ruling 2; the run
 * j258c-states-stop-1, whose first turn on main after the stop named no
 * wait): the change, the branch it resumes on once switched to, and its
 * wait as the waiting line states it, read beside the owner's message of
 * the turn; the change alone where its next line waits on no word of the
 * owner's. Where a linked worktree of the clone has the branch checked
 * out, which git refuses a switch to, the change resumes in that worktree.
 * @param id the stopped change
 * @param branch the branch whose twin holds its record stopped
 * @param record the record's lines as that twin last saved them
 * @param turn the owner's words of the turn and the waits the turn before offered, undefined where none stands
 * @param worktree the linked worktree that has the branch checked out, undefined where none does
 * @param clone the folder of another live clone that holds the branch and the change stopped there (J-303, ruling 3), undefined where none does
 * @returns the line, unindented
 */
export function stoppedElsewhereLine(
  id: string,
  branch: string,
  record: RecordFacts,
  turn?: OwnerTurn,
  worktree?: string,
  clone?: string,
): string {
  const resumes =
    worktree === undefined
      ? `its record saved on that branch's twin; it resumes on ${branch}, switched to first`
      : `its record saved on that branch's twin; it resumes in the worktree ${worktree}, which has ${branch} checked out`;
  const named = `stopped elsewhere: ${id} on ${branch}, ${clone === undefined ? resumes : `stopped in the clone at ${clone}, which holds ${branch}; it resumes in that clone`}`;
  const waiting = waitingLine(id, record, turn, { stopped: true });
  return waiting === undefined ? named : `${named}; ${waiting}`;
}

/**
 * The opening's line for a done change on another branch whose records
 * have not reached the artifacts' `main` (J-289, ruling 3), read on the
 * default branch: the change, its branch and why its records stay off.
 * @param done the change, its branch and what its records wait on
 * @returns the line, unindented
 */
export function doneElsewhereLine(done: DoneElsewhere): string {
  const where = done.clone === undefined ? "" : ` in the clone at ${done.clone}`;
  return `done elsewhere: ${done.id} on ${done.branch}, done${where} and not landed; ${doneWaitWords(done.waits)}`;
}

/**
 * The opening's line for an open change whose record another branch's twin
 * holds (J-296, ruling 4), read on the default branch: the change, its
 * branch and where it resumes.
 * @param open the change and its branch
 * @returns the line, unindented
 */
export function openOnTwinLine(open: OpenOnTwin): string {
  return `open elsewhere: ${openOnTwinWords(open)}`;
}

/** What the waiting line and the stopped fact say where the owner's words of the turn answer a stopped record's wait (J-205 S1). */
const ANSWERED =
  "the owner's words this turn answer it: set state open as the first write and go on";

/** What the owner's words of the turn do to a record's wait, the step its next line names beside a resume's standing wait (J-214 S1). */
export type RecordAnswer =
  | { readonly kind: "answered" }
  /** Words no turn before offered the wait to, which neither answer it nor resume the work (J-298, ruling 2). */
  | { readonly kind: "unoffered" }
  | {
      readonly kind: "resumed";
      /** The wait on the owner that still stands, in the next line's words. */
      readonly wait: string;
      /** The step the next line names, undefined where it names none. */
      readonly step?: string | undefined;
    };

/** The step a next line names, and the action after it. */
const NEXT_STEP = /^([a-z][a-z0-9-]*): /;

/**
 * The wait an open or stopped record's next line names (J-149 S3, J-222
 * S1, `waitingOn`, which reads every form `ownerWait` reads): its action,
 * or undefined where it waits on no word of the owner's.
 * @param record the record's lines
 * @returns the next line's action, or undefined
 */
export function recordWait(record: RecordFacts | undefined): string | undefined {
  const next = record?.next;
  const state = record?.state;
  return next === undefined || (state !== "open" && state !== "stopped")
    ? undefined
    : waitingOn({ state, next });
}

/**
 * What the owner's message of the turn does to an open or stopped record's
 * wait (J-205 S1, J-214 S1, J-298, `waitAnswer`): answers it, resumes the
 * work while a wait on the owner stands, or neither, read by how the words
 * stand to the wait (`waitOffer`), so words no turn before offered it to do
 * neither.
 * @param id the change
 * @param record the record's lines
 * @param turn the owner's words of the turn and the waits the turn before offered, undefined where none stands
 * @returns the answer, or undefined where the words do neither
 */
export function recordAnswer(
  id: string,
  record: RecordFacts | undefined,
  turn: OwnerTurn | undefined,
): RecordAnswer | undefined {
  const next = record?.next;
  const wait = recordWait(record);
  const offer = turn === undefined || wait === undefined ? undefined : waitOffer(turn, id, wait);
  const answer = waitAnswer(wait, turn?.words, record?.state === "stopped", offer);
  if (answer?.kind !== "resumed") return answer;
  return { ...answer, step: next === undefined ? undefined : NEXT_STEP.exec(next)?.[1] };
}

/**
 * Whether the owner's message of the turn answers or resumes a stopped
 * record (J-205 S1, J-214 S1, J-298): either way its first write sets it
 * open; words no turn before offered its wait to do neither.
 * @param id the change
 * @param record the record's lines
 * @param turn the owner's words of the turn and the waits the turn before offered, undefined where none stands
 * @returns true where the words answer the record or resume it
 */
export function answersRecord(
  id: string,
  record: RecordFacts | undefined,
  turn: OwnerTurn | undefined,
): boolean {
  const answer = recordAnswer(id, record, turn);
  return answer !== undefined && answer.kind !== "unoffered";
}

/**
 * What the waiting line and the stopped fact say where the owner's words
 * resume the work while a wait on the owner stands (J-214 S1): a stopped
 * record set open at the step its next line names, and the wait's act
 * first, what it waits on shown again where the checkout holds none of it.
 * @param answer the resume and its standing wait
 * @param stopped whether the record reads stopped
 * @returns the words
 */
function resumedWords(
  answer: Extract<RecordAnswer, { kind: "resumed" }>,
  stopped: boolean,
): string {
  const open = !stopped
    ? ""
    : `: set state open as the first write${answer.step === undefined ? "" : `, at ${answer.step}`}`;
  return `the owner's words this turn resume the work${open}; the wait on the owner stands, ${answer.wait}: do its act first, show again what it waits on where this checkout holds none, and wait for the owner's answer to it`;
}

/**
 * The name of the patch a stop keeps in the record's folder (J-214 S1, the
 * run j196t-states-stop-2d F2): the uncommitted edits the owner saw, which
 * the stop's save writes and carries as a file of the folder, so a clone
 * finds them.
 */
export const SHOWN_PATCH = "shown.patch";

/**
 * The words naming the folder's shown patch beside the wait (J-214 S1).
 * @param path the patch's path from the root
 * @returns the words
 */
function shownPatchWords(path: string): string {
  return `the folder's ${SHOWN_PATCH} holds the edits the owner saw: apply it before the wait's act, \`git apply ${path}\``;
}

/**
 * The line the mirror and `greenline status` print where a record reads
 * stopped while the session that wrote it goes on (J-200 S1, the run
 * j196t-states-stop-2, whose agent set the record stopped to wait for the
 * owner's review): a wait leaves the record open, and a stop stands only on
 * the owner's words that ended the work, quoted in its stopped line. Where
 * the owner's words of the turn answer it (J-205 S1), the line says so and
 * that the first write sets the record open; where they resume the work
 * while a wait on the owner stands (J-214 S1), it says the wait's act
 * comes first.
 * @param id the change
 * @param stopped the record's stopped line, undefined where it states none
 * @param answer what the owner's message of the turn does to the record (`recordAnswer`)
 * @returns the line, unindented
 */
export function stoppedHeldLine(
  id: string,
  stopped: string | undefined,
  answer?: RecordAnswer,
): string {
  const held = `stopped: ${recordPath(id)} reads stopped while this session still holds the change`;
  if (answer?.kind === "answered") return `${held}; ${ANSWERED}`;
  if (answer?.kind === "resumed") return `${held}; ${resumedWords(answer, true)}`;
  return `${held}; ${REAL_STOP}${stopped === undefined ? ", and its stopped line stands nowhere" : ""}; set state: open and wait with it open, unless the owner's words end the work, quoted whole in its stopped line`;
}

/**
 * Whether the twin holds a record's stop as saved (J-210 S1, the run
 * j196t-states-stop-2c, whose agent set the record stopped on the owner's
 * words and kept nothing of it; J-249): a record that reads stopped is held
 * where this checkout's twin holds it stopped on the same stopped line as
 * last saved, as the commit doors read a stop already saved (`stopVerdict`);
 * a record the twin holds in no state, or in another, or stopped on other
 * words, owes the stop's save.
 * @param record the record's lines as the records folder holds them, undefined where it stands nowhere
 * @param head the record's lines as last saved on this checkout's twin, undefined where it holds none
 * @returns true where the record reads stopped and its twin does not hold the stop as saved
 */
export function stopCommitOwed(
  record: RecordFacts | undefined,
  head: RecordFacts | undefined,
): boolean {
  if (record?.state !== "stopped") return false;
  return !(head?.state === "stopped" && head.stopped === record.stopped);
}

/** The uncommitted edits outside a stopped record's folder (J-214 S1): the tracked files' and the untracked files the record names. */
export interface ShownEdits {
  readonly tracked: readonly string[];
  readonly untracked: readonly string[];
}

/**
 * The stop's save fact (J-210 S1; J-249, ruling 4): what the after-tool
 * hook says after the write that sets a record stopped, and the mirror and
 * `greenline status` say until the save stands, in the same words. No hook
 * saves for the agent: a clone and a fresh session carry saves alone, so
 * the agent saves the record with `greenline save` in the stop's own turn.
 * Where the tree holds uncommitted edits outside the folder and the folder
 * no shown patch (J-214 S1, the run j196t-states-stop-2d F2, whose clone
 * lost the shown tests), the line names them and the patch the save keeps
 * of them, which the writer makes itself.
 * @param id the change
 * @param shown the uncommitted edits outside the folder, where it holds no shown patch
 * @returns the line, unindented
 */
export function stopCommitLine(id: string, shown?: ShownEdits): string {
  const line = `stopped: ${recordPath(id)} reads stopped and is not saved; save it now with greenline save, the stop's save, since a clone and a fresh session carry saves alone`;
  if (shown === undefined || shown.tracked.length + shown.untracked.length === 0) return line;
  const patch = `${RECORDS.ledger}/${id}/${SHOWN_PATCH}`;
  const paths = joined([...shown.tracked, ...shown.untracked]);
  return `${line}; the save keeps the uncommitted edits outside its folder, ${paths}, as ${patch}`;
}

/**
 * The landing's state as git and the record give it (J-202 S1): the
 * `landing` line's kind, the base's hold of the branch's head and the
 * change's checks on a merge commit; and, while the record carries no
 * landing line, the owner's journaled words since the offer that answer it
 * (J-209 S1).
 */
export type LandingState =
  /** The record carries no landing line: the base the landing would go to and whether it holds the branch's head. */
  | {
      readonly kind: "none";
      readonly base: BaseHold | undefined;
      /** The owner's latest words since the offer that answer it, undefined where none do (J-209 S1). */
      readonly asked?: LandingAsked | undefined;
      /** The offer's facts, read where a session is read, undefined where none is, as the inspector reads the state alone (J-228 S1). */
      readonly offer?: LandingOfferFacts | undefined;
      /** Whether the change's records wait on its code's landing, which they do while no landing of it stands (J-282, ruling 3). */
      readonly recordsWait?: boolean | undefined;
    }
  /** The record carries no landing line, the base holds the change's last commit and no remote is a forge: nothing is to land (J-228 S1). */
  | { readonly kind: "nothing"; readonly base: string }
  /**
   * The record carries no landing line and no commit is the change's: its
   * records land on the artifacts' `main` at the save that sets it done
   * (J-282, ruling 2), landed there already, or waiting on the landing of
   * the other change whose record its twin holds.
   */
  | {
      readonly kind: "records";
      readonly landed: boolean;
      /** What the records wait on, undefined where they wait on nothing. */
      readonly waits?: RecordsWaitOn | undefined;
    }
  /** The landing line holds the owner's answer that took no act. */
  | { readonly kind: "declined" }
  /** The landing line holds the owner's words for a merge into the base it names. */
  | {
      readonly kind: "merge";
      readonly base: BaseHold | undefined;
      /** The latest check of the change on a merge commit the base holds, undefined where none ran. */
      readonly checked: { readonly commit: string; readonly red: boolean } | undefined;
    }
  /** The landing line holds the owner's words for a push: the branch and its remote-tracking branch as git knows them. */
  | {
      readonly kind: "push";
      readonly branch: string | undefined;
      /** The branch's head, undefined where git names no branch of the change. */
      readonly head: string | undefined;
      /** The remote's name, undefined where the repository names none. */
      readonly remote: string | undefined;
      /** The remote-tracking branch's commit, undefined where git knows none. */
      readonly pushed: string | undefined;
      /** Whether the remote-tracking branch holds the branch's head. */
      readonly holds: boolean;
    };

/**
 * What decides the landing's offer (J-228 S1, the run j201t-linear-visuals,
 * whose closes offered the merge or the branch left with nothing named to
 * choose by and no review rule): the act the remote's kind gives, the push and the
 * pull request where it names a forge and the local merge where it names
 * none, and the contributing guide among the knowledge homes, whose review
 * rule is prose the CLI does not read.
 */
export interface LandingOfferFacts {
  readonly act: "merge" | "push";
  /** The contributing guide's path from the root, undefined where none stands. */
  readonly guide: string | undefined;
}

/** The owner's words since the landing's offer that answer it (J-209 S1): the act they ask for, or neither, and the turn they came at. */
export type LandingAsked =
  | { readonly kind: "merge"; readonly base: string; readonly turn: number }
  | { readonly kind: "push"; readonly turn: number }
  | { readonly kind: "decline"; readonly turn: number };

/**
 * What the owner's words since the offer ask and what comes next, in the
 * order the close page gives (J-209 S1, the run j196c-landing-4b, whose
 * agent read "none recorded" as a wait on the owner's "Merge it.").
 * @param asked the owner's answer
 * @returns the words after the state, unindented
 */
function askedWords(asked: LandingAsked): string {
  const at = `the owner's words at turn ${String(asked.turn)}`;
  switch (asked.kind) {
    case "merge":
      return `${at} ask for the merge into ${asked.base}: write the landing line in those words, merge, run the check on the merge commit, tell the red from its facts`;
    case "push":
      return `${at} ask for the push: write the landing line in those words, save the record with greenline save, then push the branch and open the pull request`;
    case "decline":
      return `${at} decline the landing: write the landing line in those words after "declined: ", name it in the close section and save the record with greenline save`;
  }
}

/** A base branch the landing goes to: its name, its commit, the change's branch and whether the base holds the branch's head. */
export interface BaseHold {
  readonly name: string;
  /** The base's commit, undefined where no local branch of that name stands. */
  readonly at: string | undefined;
  /** The change's branch, undefined where git names none, a branch deleted after its merge among them. */
  readonly branch: string | undefined;
  readonly holds: boolean;
}

/**
 * The offer in the close page's order (J-228 S1): the push and the pull
 * request where the remote is a forge, the local merge into the base where
 * it is not, then leaving the branch; where no contributing guide stands,
 * the act the remote and the base decide, `the facts decide:` and the act;
 * where one stands, its path and the close page's section "The landing",
 * the choice left to the agent's reading of the guide.
 * @param offer the offer's facts
 * @param base the base and the change's branch, undefined where no base stands
 * @returns the words after the state, unindented
 */
function offerWords(offer: LandingOfferFacts, base: BaseHold | undefined): string {
  const branch = base?.branch ?? "the change's branch";
  const act =
    offer.act === "push"
      ? `the push of ${branch} and its pull request`
      : base === undefined
        ? `the local merge of ${branch} into a base the owner names`
        : `the local merge of ${branch} into ${base.name}`;
  const choice = `offer: ${act}, or leave the branch`;
  return offer.guide === undefined
    ? `${choice}; the facts decide: ${act}`
    : `${choice}; ${offer.guide} stands: read it as the close page's section "The landing" says before the offer is answered`;
}

/** What a records-only change's records wait on before they reach the artifacts' `main` (J-282, ruling 2): another change's landing, whose record its twin holds, or the code its branch holds that the default branch lacks. */
export type RecordsWaitOn = { readonly change: string } | { readonly branch: string };

/**
 * Why a records-only change's records wait, in the words the save and the
 * landing line give (J-282, ruling 2).
 * @param on what they wait on
 * @returns the words, unindented
 */
export function recordsWaitWords(on: RecordsWaitOn): string {
  return "change" in on
    ? `its twin holds the record of change ${on.change}, which has not landed, so its records wait on that landing to reach the artifacts' main`
    : `the branch ${on.branch} holds code the default branch lacks, so its records wait on that code's landing to reach the artifacts' main`;
}

/** What the landing line says of a change's records while its code has not landed (J-282, ruling 3). */
const RECORDS_WAIT = "its records wait on the code's landing to reach the artifacts' main";

/** A commit as the landing line names it, short. */
function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

/** The base's hold of the branch, in words: `main at 6594a00 does not hold feature/x`, its commit left out where `at` is false. */
function holdWords(base: BaseHold | undefined, branch: string, at: boolean): string {
  if (base === undefined) return "no base branch stands here, nor a default branch git names";
  if (base.at === undefined) return `${base.name} stands nowhere here`;
  return `${base.name}${at ? ` at ${shortCommit(base.at)}` : ""} ${base.holds ? "holds" : "does not hold"} ${branch}`;
}

/**
 * The line the mirror and `greenline status` print for a change the session
 * holds whose close has run (J-202 S1, the run j196c-landing-4, whose agent
 * withheld the owner's merge on a red it foresaw from reading the base's new
 * commit): the landing's state read from the record and git, so the turn that
 * holds the owner's words also holds that no merge ran and no check stands
 * on a merge commit; while no landing line stands, the owner's words since
 * the offer that answer it and what comes next (J-209 S1). It never refuses.
 * @param id the change
 * @param state the landing's state
 * @returns the line, unindented
 */
export function landingLine(id: string, state: LandingState): string {
  switch (state.kind) {
    case "none": {
      // A change with code commits lands its records with its code, so they wait on that landing (J-282, ruling 3).
      const hold = holdWords(state.base, state.base?.branch ?? "the change's last commit", true);
      const held = `landing: none recorded; ${hold}${state.recordsWait === true ? `; ${RECORDS_WAIT}` : ""}`;
      if (state.asked !== undefined) return `${held}; ${askedWords(state.asked)}`;
      return state.offer === undefined ? held : `${held}; ${offerWords(state.offer, state.base)}`;
    }
    case "nothing":
      return `landing: nothing to land: the commits are on ${state.base}`;
    case "records":
      if (state.landed)
        return `landing: nothing to land: change ${id} made no code commit, and its records are on the artifacts' main`;
      return state.waits === undefined
        ? `landing: nothing to land: change ${id} made no code commit, so the save that sets it done lands its records on the artifacts' main`
        : `landing: nothing to land: change ${id} made no code commit; ${recordsWaitWords(state.waits)}`;
    case "declined":
      return "landing: declined on the owner's words";
    case "merge": {
      const base = state.base;
      const name = base?.name ?? "the base";
      if (base?.holds === true && state.checked !== undefined)
        return `landing: merged into ${name}, checked at ${shortCommit(state.checked.commit)}${state.checked.red ? `, red; 'greenline status --change ${id}' names the red check (GL0404)` : ""}`;
      return `landing: merge into ${name} on the owner's words; ${holdWords(base, "the branch", false)}; the check on the merge commit owed`;
    }
    case "push": {
      const branch = state.branch ?? "the change's branch";
      if (state.remote === undefined)
        return `landing: push on the owner's words; no remote here, so git knows no push of ${branch}`;
      const tracking = `${state.remote}/${branch}`;
      if (state.pushed === undefined)
        return `landing: push on the owner's words; no ${tracking} here, so git knows no push of ${branch}`;
      const head = state.head === undefined ? "" : ` at ${shortCommit(state.head)}`;
      return state.holds
        ? `landing: push on the owner's words; ${tracking} holds ${branch}${head}`
        : `landing: push on the owner's words; ${tracking} at ${shortCommit(state.pushed)} does not hold ${branch}${head}`;
    }
  }
}

/**
 * The proceed line (J-206 S1, the run j196t-wait-proceed-1b, whose first
 * reply under `proceed: regular` asked a branch question and named no
 * mode, the lack named only at the next turn): printed at a turn's start
 * that opens on the owner's words with no change open, where the setting
 * lets a request for a change go on, so the reply's obligation stands
 * before the reply it binds; the turn's end still reads the reply for it
 * (`./pictures.ts`, `replyLacks`, J-199 S1).
 * @param setting the manifest's `proceed`, a mode's name
 * @returns the line, unindented
 */
function proceedLine(setting: string): string {
  return `proceed: ${setting} lets a request for a change go on; the first reply states the mode taken and its ground in one line before the first edit`;
}

/** What the status opens with (J-250, rulings 10 and 14). */
export interface RecordsOpening {
  /** This checkout's records folder, by its whole path. */
  readonly folder: string;
  /**
   * The holding twin the folder is on for a branch whose twin it does not
   * hold (J-262, ruling 7): the twin, the branch's twin, and the code folder
   * that holds it, or no holder where the two wait for their merge.
   */
  readonly holding?:
    | { readonly twin: string; readonly branch: string; readonly holder?: string | undefined }
    | undefined;
  /**
   * The follow a refused save before a switch held (J-284, ruling 4): the
   * twin the folder stays on, the code's branch's twin the follow was for,
   * and why.
   */
  readonly held?:
    | { readonly twin: string; readonly toward: string; readonly reason: string }
    | undefined;
  /**
   * Each twin left unmerged with another, the folder's own twin's and
   * main's, where both changed an authored file apart or a folder on the
   * twin holds it unsaved, and the files (J-253, rulings 10 and 17).
   */
  readonly unmerged?:
    | readonly {
        readonly twin: string;
        readonly with: string;
        readonly files: readonly string[];
      }[]
    | undefined;
  /** The store's repository, by its whole path, from which a twin's file is read (J-253, ruling 26). */
  readonly repository?: string | undefined;
  /** This checkout's twin, which a pair's step is settled from where it is a side of the pair (J-265, ruling 5). */
  readonly twin?: string | undefined;
  /** The artifacts remote's lines, each said at every turn: unshared work, a twin held from the remote, a push refused and a claim another holds (J-254, rulings 6, 16, 18 and 22). */
  readonly remote?: readonly string[] | undefined;
  /** The folders a release left the files its doors refused in, by their whole paths (J-262, ruling 10). */
  readonly released?: readonly string[] | undefined;
  /** The working files' folder in the store's local folder, by its whole path. */
  readonly work: string;
  /** The open change, whose working folder the second line names. */
  readonly change?: string | undefined;
  /** The four characters a change's id ends in here, the last four of the checkout's name (J-250, ruling 17). */
  readonly tail?: string | undefined;
  /** How the folder differs from its last save, where it does. */
  readonly unsaved?:
    | {
        readonly changed: readonly string[];
        readonly added: readonly string[];
        readonly deleted: readonly string[];
      }
    | undefined;
}

/**
 * The step that settles a pair left unmerged (J-265, ruling 5): the files
 * both changed, the git command that prints the other twin's text, and
 * `greenline settle <file>` run from this checkout, which merges the two
 * keeping this checkout's saved text; where neither twin of the pair is
 * this checkout's, the checkout it is settled from.
 * @param note the pair, by the names the status shows, and the files
 * @param repository the store's repository, by its whole path
 * @param here this checkout's twin, where it has one
 * @returns the words after the pair's names
 */
export function unmergedStep(
  note: { readonly twin: string; readonly with: string; readonly files: readonly string[] },
  repository: string,
  here: string | undefined,
): string {
  const file = note.files.length === 1 ? (note.files[0] ?? "<file>") : "<file>";
  const files = note.files.join(" ");
  const one = note.files.length === 1 ? "it" : "each";
  const ours = here === note.twin || here === note.with;
  const settler = ours ? (here ?? note.twin) : settlerOf([note.twin, note.with]);
  const other = settler === note.twin ? note.with : note.twin;
  const shown = `both changed ${note.files.join(", ")}; git --git-dir "${repository}" show ${other}:${file} prints ${other}'s text`;
  return ours
    ? `${shown}; write ${one} in the records folder as it should stand, save it, and run greenline settle ${files} from this checkout, which merges the two keeping this checkout's text`
    : `${shown}; in the records folder of ${settleWhere(settler)}, write ${one} as it should stand, save it, and run greenline settle ${files} there, which merges the two keeping ${settler}'s text`;
}

/**
 * The settle a line outside the status names for a pair (J-265, ruling 5):
 * the git command that prints the other twin's text, and the command and
 * the checkout it is run from.
 * @param files the files both changed
 * @param twin the twin whose checkout settles it, whole or as shown
 * @param other the pair's other twin, whole or as shown
 * @param repository the store's repository, by its whole path
 * @returns the words
 */
export function settleStep(
  files: readonly string[],
  twin: string,
  other: string,
  repository: string,
): string {
  const file = files.length === 1 ? (files[0] ?? "<file>") : "<file>";
  const shown = twinShown(other);
  return `git --git-dir "${repository}" show ${shown}:${file} prints ${shown}'s text; greenline settle ${files.join(" ")}, run from ${settleWhere(twin)} once each is saved as it should stand, merges them keeping that checkout's text`;
}

/** How many of the files a difference names, the rest counted. */
const UNSAVED_NAMED = 3;

/**
 * The lines the status opens with (J-250, rulings 10 and 14): the records
 * folder's whole path first; on a holding twin for a branch whose twin this
 * checkout does not hold, the line that names the code folder holding it,
 * or the wait for their merge; where a refused save held the follow, the
 * line that says the folder stays on its twin and why (J-284, ruling 4);
 * and each folder a release left files in
 * (J-262, rulings 7 and 10), and each twin left unmerged with the files that
 * keep it (J-253, ruling 17); then the working files' folder, the open
 * change's by its id, and, where the folder's files differ from its last
 * save, their count, up to three of them named, and the save that settles
 * it.
 * @param opening the folders, the open change and the difference
 * @returns the lines, unindented
 */
export function openingLines(opening: RecordsOpening): readonly string[] {
  const holding = opening.holding;
  const lines = [
    `greenline: the records folder is ${opening.folder}; every record is written there by its path in it, such as ledger/<id>.md, and greenline save saves it.`,
    ...(holding === undefined
      ? []
      : [
          holding.holder === undefined
            ? `twin: this checkout's records are on its own twin ${holding.twin}, and ${holding.branch}, the twin of this branch, holds saves it lacks; the two wait for their merge, and greenline save commits here meanwhile.`
            : `twin: this checkout's records are on its own twin ${holding.twin}, since the checkout at ${holding.holder} holds ${holding.branch}, the twin of this branch; greenline save commits here.`,
        ]),
    ...(opening.held === undefined
      ? []
      : [
          `twin: ${opening.held.reason}; once that save passes, greenline save commits on ${opening.held.twin} and the folder follows the code's branch.`,
        ]),
    ...(opening.unmerged ?? []).map(
      (note) =>
        `twin: ${note.twin} and ${note.with} are left unmerged: ${unmergedStep(note, opening.repository ?? "<repository>", opening.twin)}.`,
    ),
    ...(opening.remote ?? []),
    ...(opening.released ?? []).map(
      (folder) =>
        `released: ${folder} holds the files of a released checkout, one whose code folder is gone, that its save refused; nothing reads them there.`,
    ),
    opening.change === undefined
      ? `working files: ${opening.work}/<id>/, one folder for each change by its id, never committed.`
      : `working files: ${opening.work}/${opening.change}/, the change's own, never committed.`,
    ...(opening.tail === undefined
      ? []
      : [
          `ids: a change's id here is <date>-<slug>-${opening.tail}, its date, a slug and this checkout's four characters, named so at the proposal.`,
        ]),
  ];
  const unsaved = opening.unsaved;
  if (unsaved === undefined) return lines;
  const all = [
    ...unsaved.changed.map((path) => `${path} changed`),
    ...unsaved.added.map((path) => `${path} added`),
    ...unsaved.deleted.map((path) => `${path} deleted`),
  ];
  if (all.length === 0) return lines;
  const named = all.slice(0, UNSAVED_NAMED);
  const rest = all.length - named.length;
  const list =
    rest === 0
      ? named.length === 1
        ? named[0]
        : `${named.slice(0, -1).join(", ")} and ${named.at(-1) ?? ""}`
      : `${named.join(", ")} and ${counted(rest, "more file")}`;
  return [
    ...lines,
    `unsaved: the records folder differs from its last save in ${counted(all.length, "file")}, ${list ?? ""}; run greenline save to save them.`,
  ];
}

/**
 * The line for a change open on the branch whose record stands nowhere yet
 * (J-250, ruling 14), which the mirror and `greenline status` print.
 * @param id the change
 * @returns the line, unindented
 */
export function noRecordLine(id: string): string {
  return `greenline: change ${id} has no record yet: no write outside the records folder and the change's working folder, and no commit, before the owner's yes.`;
}

/** One line of the mirror: the fact it states and its text as printed. */
export interface MirrorLine {
  readonly fact: MirrorFact;
  readonly text: string;
}

/** A count and its noun, singular for one. */
function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * The drift line the mirror and `greenline status` print, or undefined while
 * nothing drifts: `drift: 2 visuals and 1 atlas page changed since their commits`.
 * @param visuals the visuals that drifted
 * @param pages the atlas pages that drifted
 * @returns the line, unindented
 */
export function driftLine(visuals: number, pages: number): string | undefined {
  if (visuals === 0 && pages === 0) return undefined;
  const parts = [
    ...(visuals === 0 ? [] : [counted(visuals, "visual")]),
    ...(pages === 0 ? [] : [counted(pages, "atlas page")]),
  ];
  const one = visuals + pages === 1;
  return `drift: ${parts.join(" and ")} changed since ${one ? "its commit" : "their commits"}`;
}

/**
 * The mirror's lines, each with the fact it states, in the order printed.
 * @param input what it shows
 * @returns the lines, indented as printed
 */
export function mirrorLines(input: MirrorInput): readonly MirrorLine[] {
  const lines: MirrorLine[] = [];
  const add = (fact: MirrorFact, text: string | undefined, indent = "  "): void => {
    if (text !== undefined) lines.push({ fact, text: `${indent}${text}` });
  };
  const { change } = input;
  if (change === undefined) {
    add(
      "change",
      "greenline: no open change. A request for a change is proposed and waits for the owner's yes; 'greenline status' lists the changes.",
      "",
    );
    // A change open in another checkout is named, so its work is not taken for none (J-143 S2).
    add("change", input.openElsewhere);
    add("orientation", input.orientation);
    // The branches cut before the install, named before the request's files are searched for (J-213 S1).
    add("predating", input.predating);
    // The situation a request read before its proposal answers, and the skills it owes (J-176 S1).
    add("situation", input.situation);
    add("owed", input.owed);
    // A stopped change's wait, where the branch names no change of its own (J-149 S3).
    add("waiting", input.waiting);
    // Each change stopped on another branch, with its wait, read from the store's twins (J-274, ruling 2).
    for (const line of input.stoppedElsewhere ?? []) add("waiting", line);
    // Each done change on another branch whose records have not landed, named on the base (J-289, ruling 3).
    for (const line of input.doneElsewhere ?? []) add("landing", line);
    // Each open change whose record another branch's twin holds, named on the base beside the done and stopped ones (J-296, ruling 4).
    for (const line of input.openOnTwins ?? []) add("change", line);
    // A stop written while the session goes on, which a wait leaves open (J-200 S1).
    add("waiting", input.stoppedHeld);
    // A stop not yet saved, which the stop's save settles (J-210 S1).
    add("waiting", input.stopCommit);
    // Each ready ticket of a complete list, which opens with no further wait (J-285, ruling 2).
    for (const line of input.ready ?? []) add("ready", line);
    // A done change's landing, from its record and git, beside the owner's words (J-202 S1).
    add("landing", input.landing);
    add("ground", input.ground);
    add("remote", input.remote);
    // The previous turn's picture past its cap or owed (J-129 S6, J-134 S1).
    add("picture", input.picture);
    add("cards", input.cards);
    add("start-missed", input.startMissed);
    // What this turn's first reply owes under proceed, before the reply, beside what the previous one lacked (J-206 S1).
    add("proceed", input.proceed === undefined ? undefined : proceedLine(input.proceed));
    // What the previous turn's reply lacked of what its turn owed (J-199 S1).
    for (const lack of input.replyLacks ?? []) add("reply-lacks", lack);
  } else {
    const record = change.record;
    add(
      "change",
      record === undefined
        ? noRecordLine(change.id)
        : `greenline: change ${change.id}, ${record.mode ?? "no mode"}, ${record.state ?? "no state"}${record.next === undefined ? "" : `; next: ${record.next}`}.${input.heldIn === undefined ? "" : ` It is open in the worktree ${input.heldIn}, which this session holds while it stands in another checkout: run each of its commands there, \`cd ${input.heldIn} && <command>\`.`}`,
      "",
    );
    // The facts table the reply copies as its own, its View row the page the turn calls for (J-142 S2, J-144 S1).
    const rows = input.facts ?? [];
    factsBlock(rows).forEach((text, index) => {
      const row = rows[index - FACTS_HEAD];
      add(row === undefined ? "facts" : FACT_OF_ROW[row.fact], text, "");
    });
    // What the owner's word decides, read from the record's next line, kept across a stop and its resume (J-149 S3), the folder's shown patch beside it (J-214 S1).
    add(
      "waiting",
      record === undefined
        ? undefined
        : waitingLine(change.id, record, input.ownerTurn, { shown: input.shownPatch }),
    );
    // A stop written while the session goes on, which a wait leaves open (J-200 S1).
    add("waiting", input.stoppedHeld);
    // A stop not yet saved, which the stop's save settles (J-210 S1).
    add("waiting", input.stopCommit);
    // Each ready ticket of a complete list, which opens with no further wait (J-285, ruling 2).
    for (const line of input.ready ?? []) add("ready", line);
    // A done change's landing, from its record and git, beside the owner's words (J-202 S1).
    add("landing", input.landing);
    // The branch's raw commits, and a commit naming another change or two, each only when true (J-247 S2).
    for (const fact of input.commits ?? []) add("commits", fact);
    // The previous turn's picture past its cap or owed, beside the facts (J-129 S6, J-134 S1).
    add("picture", input.picture);
    add("cards", input.cards);
    add("start-missed", input.startMissed);
    for (const lack of input.replyLacks ?? []) add("reply-lacks", lack);
    add("ground", input.ground);
    add("change", input.openElsewhere);
    add("predating", input.predating);
    add("remote", input.remote);
    add("interface", input.interface);
    add("interface-checks", input.interfaceChecks);
    add("interface-render", input.interfaceRender);
    add("design-pick", input.designPick);
    add("skills", input.skills);
    add("habits", input.habits);
    // The situation, the skills the change owes, the record's lacking lines and the hooks' hints (J-176 S1).
    add("situation", input.situation);
    add("owed", input.owed);
    add("lacking", input.lacking);
    add("helpers", input.helpers);
    add("hints", input.hints);
    if (record !== undefined && record.choice === undefined)
      add("choice", "its record carries no choice line: the owner has not said yes.");
    add("close", record === undefined ? undefined : closeNudge(record));
    const methods = methodAgentsWords(input.methodAgents ?? []);
    add(
      "agents",
      input.unlogged === true
        ? `its events stand nowhere in this checkout's working folder, so no fresh agent is counted here; 'greenline status --change ${change.id}' shows its checks and commits.`
        : `${String(input.agents)} fresh agent${input.agents === 1 ? "" : "s"} counted in its events${methods === "" ? "" : `, and ${methods} that a method started, ${METHOD_AGENTS_NOWHERE}`}; 'greenline status --change ${change.id}' shows its checks and commits.`,
    );
    const byMethods = (input.methodAgents ?? []).reduce((total, entry) => total + entry.count, 0);
    add(
      "agents-nudge",
      record === undefined ? undefined : agentsNudge(record, input.agents, byMethods),
    );
  }
  // The discussions at hand, with or without a change open, which the reply's Read as fact reads (J-118 S2).
  add("discussions", input.discussions);
  add(
    "drift",
    input.drift === undefined ? undefined : driftLine(input.drift.visuals, input.drift.pages),
  );
  // The atlas and the documents, after the drift, with or without a change open (J-147 S1).
  add("atlas", input.atlas);
  add("docs", input.docs);
  // The open marks, with or without a change open: a change's follow-up, or the next proposal's input (J-124 S2).
  add("marks", input.marks);
  // The pictures' maker, with or without a change open (J-129 S6).
  add("session-made", input.sessionMade);
  // A durable visual that loads an address outside the repository (J-147 S3).
  add("reaches", input.reaches);
  add(
    "surface",
    input.renders === undefined
      ? undefined
      : `surface: renders ${input.renders}${input.worktree === undefined ? "" : `; worktree ${input.worktree}`}${input.questions === undefined ? "" : `; questions ${input.questions}`}`,
  );
  add("instructions", input.instructions);
  if (input.declared === 0) add("checks", NO_CHECKS_LINE, "");
  else if (change !== undefined) {
    add("checks", "checks declared, the latest run of each:", "");
    for (const standing of input.checks) add("check", standingLine(standing), "");
  }
  if (input.git.state === "absent") add("git-hooks", gitHooksLine(input.git), "");
  // The reply's progress line, last, as inline code the agent copies to its reply's last line (the block's reply section).
  add(
    "progress",
    change?.progress === undefined ? undefined : `progress: \`${change.progress}\``,
    "",
  );
  return lines;
}

/** The lines the facts block prints before its first row: its heading, the table's header and its rule. */
const FACTS_HEAD = 3;

/** The mirror's fact each row of the facts table states. */
const FACT_OF_ROW = {
  Change: "change",
  Mode: "mode",
  Step: "step",
  Where: "ground",
  View: "view",
} satisfies Readonly<Record<FactName, MirrorFact>>;

/**
 * The line that names a turn which began without its status mirror (J-225
 * S1; j217t-conduct-runner finding 1): this turn, its mirror printed at the
 * first later event that carries context, or the previous turn, where no
 * event of it could.
 * @param which `this` or `previous`
 * @returns the line, unindented
 */
export function startMissedLine(which: "this" | "previous"): string {
  return which === "this"
    ? "this turn began without its status mirror: its start hook did not finish, so the mirror is printed here."
    : "the previous turn began without its status mirror: its start hook did not finish, and no later event of that turn could print it.";
}

/**
 * The mirror's text.
 * @param input what it shows
 * @returns the lines, ending with a newline
 */
export function mirrorText(input: MirrorInput): string {
  return `${mirrorLines(input)
    .map((line) => line.text)
    .join("\n")}\n`;
}
