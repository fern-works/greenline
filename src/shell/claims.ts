import { unreadRecord } from "../core/change.ts";
import { discussionOfPath, parseDiscussionRecord } from "../core/discussion.ts";
import {
  confirmedVerdict,
  discussionRecordVerdict,
  answersLanding,
  doneVerdict,
  editsBeyondLanding,
  finishedEditVerdict,
  firstCommitVerdict,
  installCommitVerdict,
  recordFacts,
  recordFormVerdict,
  recordPath,
  recordReadVerdict,
  refreshVerdict,
  renderVerdict,
  ruled,
  statusErrorsVerdict,
  stopVerdict,
  type HookVerdict,
  type RecordFacts,
} from "../core/git-hooks.ts";
import type { Installation } from "../core/installation.ts";
import { parseInterfaceFact } from "../core/interface-fact.ts";
import { checksOfChange } from "../core/interface-check.ts";
import type { Manifest } from "../core/manifest.ts";
import { marksLine } from "../core/marks.ts";
import type { ModesDefinition } from "../core/modes.ts";
import { parseAgent } from "../core/ground.ts";
import { agentBreaches, recordBreaches } from "../core/record-lint.ts";
import {
  DECLINE_READ,
  landingParts,
  type LandingOffer,
  liftedClause,
  OWNED_WORDS,
  ownedWordsOf,
  saidByOwner,
  undeclinedWords,
  unliftedWords,
  yesNotHeld,
} from "../core/record-lines.ts";
import { recordFindings } from "../core/status.ts";
import { agentsFromEvents, changeHere, lintFolder, plansHere } from "./changes.ts";
import { uncommittedInstallation } from "./code-tree.ts";
import { findingCode } from "./cli/output.ts";
import { confirmJournal } from "./frame-ask.ts";
import { owedAtDone } from "./habits-owed.ts";
import { declaredChecks, recordedFacts } from "./hooks.ts";
import { renderOwedOf } from "./interface-check.ts";
import { openMarks, readMarksFiles } from "./marks.ts";
import { ownerJournal, proposedAt } from "./owner-words.ts";
import { installLayoutOf } from "./personal.ts";
import { changeLoads, reportedModel } from "./skill-loads.ts";
import { readRemote } from "./situation.ts";
import { refreshOwed, refreshUnnamed } from "./visuals.ts";
import type { ClaimRefusal, RecordClaim } from "./writer.ts";

/*
 * A record's claims, held at the writer (J-249, rulings 5, 15 and 17; N-77,
 * section 9, statement 5): the checks git's pre-commit made on a staged
 * record, made now on each record a save or a snapshot would commit,
 * against the record as the twin last saved it. A record that does not
 * parse, a done without its green checks, its forms, its captures or its
 * refreshes, or with an error `greenline status` would raise on it (J-271,
 * ruling 2), a state or a words line that is not the owner's, an accepted
 * choice with no yes, a first save whose agent line names a family, and an
 * edit to a finished record but its landing lines and their answer are each
 * refused, in the hooks' words with the rule last.
 */

/** What the claims are read against beyond the records: the workspace, its settings and the installation. */
export interface ClaimsContext {
  readonly root: string;
  readonly manifest: Manifest;
  readonly line: () => ModesDefinition | undefined;
  readonly installation: () => Installation | undefined;
}

/** The model the harness an agent line names reports. */
function reportedOf(root: string, agent: string | undefined) {
  const harness = agent === undefined ? undefined : parseAgent(agent)?.harness;
  return harness === undefined ? undefined : reportedModel(root, harness);
}

/** The owner's messages a yes line is held against at the save: every session's, after the change's own proposal where one was noted (J-283, ruling 8). */
function yesHeldAgainst(root: string, id: string) {
  return ownerJournal(root, undefined, proposedAt(root, id));
}

/** A words line whose owner's words stand inside one message the owner's journal holds, or the refusal (J-249, ruling 15; J-271, ruling 6). */
function ownedLine(
  id: string,
  key: "rebase" | "landing" | "discard",
  after: RecordFacts,
  before: RecordFacts | undefined,
  messages: readonly string[] | undefined,
): HookVerdict {
  const line = after[key];
  if (line === undefined || line === before?.[key] || messages === undefined)
    return { kind: "allow" };
  // A landing line's base, set aside as declined: is, before the owner's words are matched (J-271, ruling 6);
  // words inside the owner's refusal of the act, or a base the words do not name, lift nothing (J-283, ruling 7).
  const words = ownedWordsOf(key, line);
  const unlifted = unliftedWords(key, line, messages);
  if (unlifted === undefined) return { kind: "allow" };
  const base = key === "landing" ? landingParts(line).base : undefined;
  const named = unlifted.startsWith("after its base,");
  return {
    kind: "refuse",
    reason: ruled(
      `the ${key} line of ${recordPath(id)} says "${words}"${base === undefined || named ? "" : ` after its base, merge into ${base}:`}, ${unlifted}; ${OWNED_WORDS}${liftedClause(unlifted)}, so ask the owner and quote their words there before the save`,
      "owned-words",
    ),
  };
}

/**
 * A landing line declining the landing whose words stand inside one message
 * the owner's journal holds and read there as a decline, or the refusal
 * (J-271 S1; J-290, ruling 3): a deferral, a bare yes or an act's words
 * decline nothing, and the refusal says what the door reads.
 */
function declinedLine(
  id: string,
  after: RecordFacts,
  before: RecordFacts | undefined,
  messages: readonly string[] | undefined,
  offer: () => LandingOffer,
): HookVerdict {
  const words = after.declined;
  if (words === undefined || words === before?.declined) return { kind: "allow" };
  // An answer declining the landing quotes the owner's words, as an act's line does.
  if (words.trim() === "")
    return {
      kind: "refuse",
      reason: ruled(
        `the landing line of ${recordPath(id)} declines the landing with no words: write the owner's answer after "declined: ", as they said it`,
        "owned-words",
      ),
    };
  // The act the offer names is the remote's, the push where it is a forge (J-290, ruling 3).
  const undeclined = undeclinedWords(words, messages, offer());
  if (undeclined === undefined) return { kind: "allow" };
  const unowned = undeclined.startsWith("which no");
  return {
    kind: "refuse",
    reason: ruled(
      `the landing line of ${recordPath(id)} declines the landing on "${words}", ${undeclined}; ${unowned ? "the answer to the landing is the owner's own words, words that stand inside one message of theirs" : DECLINE_READ}, so ask the owner and quote their words there before the save`,
      "owned-words",
    ),
  };
}

/** The checks of one change record a commit would carry. */
function changeClaims(context: ClaimsContext, claim: RecordClaim): HookVerdict {
  const { root, manifest } = context;
  const { id } = claim;
  const before = claim.before === undefined ? undefined : recordFacts(claim.before);
  const finished = finishedEditVerdict(id, claim.before, claim.after);
  if (finished.kind === "refuse") return finished;
  if (claim.after === undefined) return { kind: "allow" };
  const after = recordFacts(claim.after);
  const journal = ownerJournal(root);
  const messages = journal.kept ? journal.messages : undefined;
  const verdicts: (() => HookVerdict)[] = [
    // A record the save sets stopped quotes the owner's stop (J-200 S1).
    () => stopVerdict(id, after, before, journal),
    // A yes the twin does not hold yet is the owner's (J-249, ruling 15), and an accepted choice holds one (J-271, ruling 7).
    () => {
      if (after.yes === before?.yes && after.choice === before?.choice) return { kind: "allow" };
      // A yes counts only where it came after the change's own proposal (J-283, ruling 8).
      const unheld = yesNotHeld(after.choice, after.yes, yesHeldAgainst(root, id));
      return unheld === undefined
        ? { kind: "allow" }
        : {
            kind: "refuse",
            reason: ruled(`the change waits for the owner's yes: ${unheld}`, "owner-yes"),
          };
    },
    // A careful record's confirmed line is the owner's words after the restatement (J-223 S1).
    () => confirmedVerdict(id, after, [before], confirmJournal(root, id, after.confirmed)),
    () => ownedLine(id, "rebase", after, before, messages),
    () => ownedLine(id, "landing", after, before, messages),
    // A declined answer quotes the owner's words too, though it lifts nothing (J-271 S1).
    () =>
      declinedLine(id, after, before, messages, () =>
        readRemote(root).kind === "forge" ? "push" : "merge",
      ),
    () => ownedLine(id, "discard", after, before, messages),
    // The first save to carry the record holds its agent line to the model the harness reports (J-192 S1).
    () =>
      before === undefined && after.agent !== undefined
        ? firstCommitVerdict(
            id,
            agentBreaches(
              after.agent,
              (() => {
                const harness = parseAgent(after.agent)?.harness;
                return harness === undefined ? undefined : reportedModel(root, harness);
              })(),
            ),
          )
        : { kind: "allow" },
    () => doneClaims(context, claim, after, before),
    // The record reads as status reads it (J-208 S1).
    () => recordReadVerdict(id, unreadRecord(context.line(), `${id}.md`, claim.after ?? "")),
  ];
  void manifest;
  for (const verdict of verdicts) {
    const found = verdict();
    if (found.kind === "refuse") return found;
  }
  return { kind: "allow" };
}

/** The checks of a record the save sets done: its checks, its forms, status's errors, its captures and its refreshes. */
function doneClaims(
  context: ClaimsContext,
  claim: RecordClaim,
  after: RecordFacts,
  before: RecordFacts | undefined,
): HookVerdict {
  if (after.state !== "done") return { kind: "allow" };
  // The save that writes the landing's answer into a done record is held to its form and the status's errors again (J-271, ruling 5).
  if (before?.state === "done" && claim.checks !== true)
    return claim.before !== undefined &&
      claim.after !== undefined &&
      (editsBeyondLanding(claim.before, claim.after) || answersLanding(claim.before, claim.after))
      ? formAndStatus(context, claim, after, before)
      : { kind: "allow" };
  const { root, manifest, id } = { ...context, id: claim.id };
  const stated = after.interface;
  const held = checksOfChange(
    declaredChecks(manifest),
    manifest.interface,
    stated === undefined ? undefined : parseInterfaceFact(stated),
  );
  const done = doneVerdict(id, held, recordedFacts(root, id));
  if (done.kind === "refuse" || claim.checks === true) return done;
  // On the move to done alone, a team install's files GL0115 counts are committed first (J-300, ruling 2);
  // a released checkout's record has no code tree of its own to read them in.
  const install = installCommitVerdict(
    id,
    claim.released === true ? [] : uncommittedInstalled(root),
  );
  if (install.kind === "refuse") return install;
  const form = formAndStatus(context, claim, after, before);
  if (form.kind === "refuse") return form;
  const render = renderVerdict(id, renderOwedOf(root, id, manifest, stated));
  if (render.kind === "refuse") return render;
  return refreshVerdict(
    id,
    refreshOwed(root, id, after.refreshed ?? []),
    refreshUnnamed(root, after.refreshed ?? []),
    after.closeText,
  );
}

/**
 * The installed files that differ from HEAD on a team install, as GL0115
 * reads them (`uncommittedInstallationWarning`), none on a personal install
 * or where git cannot say (J-300, ruling 2).
 */
function uncommittedInstalled(root: string): readonly string[] {
  if (installLayoutOf(root) === "personal") return [];
  const reading = uncommittedInstallation(root);
  return reading.kind === "unknown" ? [] : [...reading.workspace, ...reading.outside];
}

/** A done record's form and the errors `greenline status` would raise on it, the save's doors on the record's own text. */
function formAndStatus(
  context: ClaimsContext,
  claim: RecordClaim,
  after: RecordFacts,
  before: RecordFacts | undefined,
): HookVerdict {
  const { root, manifest, id } = { ...context, id: claim.id };
  const text = claim.after ?? "";
  const installed = context.installation();
  const owed =
    installed === undefined
      ? undefined
      : owedAtDone({ root, installation: installed, manifest, change: id, session: null });
  const form = recordFormVerdict(
    id,
    recordBreaches({
      id,
      text,
      definition: context.line(),
      loaded: changeLoads(root, id).map((load) => load.skill),
      owed,
      // The yes a done record quotes is settled once the twin carries it (J-249, ruling 15).
      journal:
        before?.yes !== undefined && before.yes === after.yes
          ? { kept: false }
          : yesHeldAgainst(root, id),
      planEdits: [],
      marks: { line: marksLine(openMarks(root, readMarksFiles(root))) },
      folder: lintFolder(root, id),
      reported: reportedOf(root, after.agent),
    }),
  );
  if (form.kind === "refuse") return form;
  return statusErrors(context, id, text);
}

/**
 * The errors `greenline status` would raise on a record the save sets done
 * (J-271, ruling 2), read as status reads the record, its folder, its plan
 * and its events, and refused in status's words; none where the modes
 * cannot be read, as the record's form then reads none either.
 * @param context the workspace, its settings and the installation
 * @param id the change
 * @param text the record as the save would commit it
 * @returns the verdict
 */
function statusErrors(context: ClaimsContext, id: string, text: string): HookVerdict {
  const definition = context.line();
  if (definition === undefined) return { kind: "allow" };
  const { root, manifest } = context;
  const events = agentsFromEvents(root, [id]);
  const entry = changeHere(root, definition, id, text);
  // A record that does not parse is the read door's to name, in the parser's words (J-208 S1).
  if (entry.record._tag === "err") return { kind: "allow" };
  const findings = recordFindings(
    {
      definition,
      revision: context.installation()?.revision ?? "",
      proceed: manifest.proceed,
      disk: { changes: [entry], plans: plansHere(root, definition), working: [] },
      history: undefined,
      installed: new Set(),
      decisions: undefined,
      consultations: [],
      unreadableReceipts: [],
      checks: declaredChecks(manifest),
      interfaceSetting: manifest.interface,
      agentsCounted: events.counted,
      methodAgents: events.methods,
    },
    entry,
  );
  return statusErrorsVerdict(
    id,
    findings.map((note) => ({ code: findingCode(note.kind), message: note.message })),
  );
}

/**
 * The refusals of a commit's changed records (J-249, rulings 5 and 17): each
 * change record and discussion record the writer would commit, checked
 * against its last save; none where every claim holds.
 * @param context the workspace, its settings and the installation
 * @param claims each changed record's text before and after
 * @returns the refusals, each with its record's path, in the claims' order
 */
export function recordClaims(
  context: ClaimsContext,
  claims: readonly RecordClaim[],
): readonly ClaimRefusal[] {
  return claims.flatMap((claim) => {
    const discussion = discussionOfPath(claim.path);
    const verdict =
      discussion !== undefined
        ? discussionClaims(context, discussion, claim)
        : changeClaims(context, claim);
    return verdict.kind === "refuse"
      ? [{ path: claim.path, reason: `${verdict.reason}, greenline's writer` }]
      : [];
  });
}

/**
 * A discussion's claims (J-118; J-254, ruling 30): its form and its state's
 * move as the hooks hold them, and a words line it gains or changes held to
 * the owner's journaled messages, as a change's yes is.
 * @param context the workspace
 * @param id the discussion
 * @param claim its text before and after
 * @returns the verdict
 */
function discussionClaims(context: ClaimsContext, id: string, claim: RecordClaim): HookVerdict {
  const form = discussionRecordVerdict(id, claim.after, claim.before);
  if (form.kind === "refuse" || claim.after === undefined) return form;
  const after = parseDiscussionRecord(`${id}.md`, claim.after);
  if (after._tag === "err" || after.value.words === undefined) return form;
  const before =
    claim.before === undefined ? undefined : parseDiscussionRecord(`${id}.md`, claim.before);
  if (before?._tag === "ok" && before.value.words === after.value.words) return form;
  const journal = ownerJournal(context.root);
  if (!journal.kept || saidByOwner(after.value.words, journal.messages)) return form;
  return {
    kind: "refuse",
    reason: ruled(
      `the discussion's words line is not the owner's: no message of the owner's the hooks journaled holds "${after.value.words}"; quote the owner's words that set ${after.value.state}`,
      "discussion-words",
    ),
  };
}
