import { runningText } from "../processes.ts";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { join } from "node:path";
import { driftLine, noRecordLine, waitingLine } from "../../core/mirror.ts";
import { openingText } from "../records.ts";
import { othersHere } from "../others.ts";
import { fieldWords, othersText, type OthersReport } from "../../core/others.ts";
import { personalHandle } from "../settings.ts";
import { gitNameOf } from "../authorship.ts";
import { owedAtDone, proposalLines } from "../habits-owed.ts";
import { recordHintsLine } from "../record-hints.ts";
import { lackingLine, recordLack } from "../../core/record-lines.ts";
import type { OwedAtDone } from "../../core/record-lint.ts";
import { parseJson } from "../../core/contract.ts";
import { makerWords, NO_REMAKE_OFFER } from "../../core/visuals.ts";
import {
  HOOKS_NOT_INSTALLED_LINE,
  HARNESSES,
  isHarness,
  renderHooksText,
  surfaceLine,
  type Harness,
} from "../../core/adapters.ts";
import { predatesStatusLine } from "../../core/ground.ts";
import { changeOfBranch, recordPath, type BranchChange } from "../../core/git-hooks.ts";
import {
  CAPTURE_COMMAND,
  limitsOwedText,
  renderOwedText,
  SCREEN_COMMAND,
} from "../../core/interface-pages.ts";
import type { Manifest } from "../../core/manifest.ts";
import { captureLimitLines, renderOwedOf } from "../interface-check.ts";
import {
  branchFacts,
  committedRecord,
  gitHooksState,
  commitFactLines,
  hooksNotInstalled,
  hooksReport,
  predatingBranch,
  presentHarnesses,
  shownPatchOwed,
  stoppedHere,
  workingRecord,
  workspaceManifest,
} from "../hooks.ts";
import {
  atlasLineOf,
  brieflessVisuals,
  deletedPictures,
  docsLineOf,
  driftWhy,
  reachingVisuals,
  readDrift,
  replacedPictures,
  sessionMadeVisuals,
  type DriftItem,
  type HomeDrift,
} from "../visuals.ts";
import {
  notedSurface,
  recordStep,
  reportedModel,
  stopCommitText,
  stoppedHeldText,
  stoppedWaitText,
} from "../skill-loads.ts";
import { ownerJournal, ownerTurn } from "../owner-words.ts";
import { heldLandingChange, landingText } from "../landing.ts";
import { afterLandingLines } from "../landings.ts";
import { factsOf, factsText } from "../facts-table.ts";
import type { ModesDefinition } from "../../core/modes.ts";
import { interfaceStatusText } from "../interface.ts";
import {
  discussionsReport,
  renderDiscussionsText,
  type DiscussionsReport,
} from "../../core/discussion.ts";
import { listDiscussions, readUncopiedResearch, readUnnamedOrigins } from "../discussions.ts";
import {
  assessChanges,
  changesReport,
  codeQuestions,
  diffKey,
  recordedKey,
  renderChangesText,
  renderHouseRulingsText,
  sinceKey,
  type ChangesInput,
  type ChangesOutcome,
  type ChangesRequest,
  type CodeAnswers,
  type CodeQuestions,
  type NoticeKind,
  type RecordedQuestion,
  type RecordedTrees,
} from "../../core/status.ts";
import { GuidanceRequests } from "../guidance-requests.ts";
import { shouldNeverHappen } from "../../commons/defect.ts";
import {
  findGitRoot,
  storePath,
  recordsHere,
  recordsPath,
  recordsRoot,
  localPath,
} from "../store.ts";
import { createNodeFileIo, type FileIo } from "../fs/io.ts";
import {
  agentsFromEvents,
  readChangesOnDisk,
  recordIds,
  resolveChange,
  type AgentsFromEvents,
} from "../changes.ts";
import { commitStatesText } from "../binder.ts";
import { readSituation } from "../situation.ts";
import { renderSituationText } from "../../core/situation.ts";
import {
  changedFiles,
  codeCommitsSince,
  readGitHistory,
  readRecordsHistory,
} from "../git-history.ts";
import {
  commitTreeId,
  commitTreeIds,
  installedPaths,
  practiceFiles,
  rebuiltTreeId,
  recordedPracticeFiles,
  withOneReading,
  workingTreeId,
} from "../code-tree.ts";
import { findingCode, GL, diagnostic, type Diagnostic } from "./output.ts";
import { parseHouseRulings } from "../../core/house-rulings.ts";
import { type RepositoryEnvironment, envRead } from "./command-environment.ts";
import { type CommandOutcome, fail, succeed } from "./command-outcome.ts";
import { diagnoseInstallation, uncommittedInstallationWarning } from "./diagnosis.ts";
import type { Installation } from "../../core/installation.ts";
import { readRepositoryManifest, rosterOf } from "../repository-state.ts";
import { LEDGER_GUIDE_NAME, STORE, RECORDS } from "../../core/store.ts";
import type { PairState } from "../../core/pair.ts";
import { pairStateHere } from "../pairing.ts";
import { ageWords } from "../../core/remote.ts";
import { changeRemoteLines, remoteHere, type RemoteHere } from "../remote.ts";
import { installLayoutOf, projectionHere, surfaceOfLayout } from "../personal.ts";
import type { InstallLayout } from "../../core/render.ts";
import { leftOutLine } from "./sync.ts";

/** Each notice's code; a notice never changes the exit code. */
const NOTICES = {
  "code-moved": GL.changeCodeMoved,
  uncited: GL.changeUncited,
  deleted: GL.changeDeleted,
  unchecked: GL.changeUnchecked,
  "fact-missing": GL.changeFactMissing,
  "habit-owed": GL.changeHabitOwed,
  "record-form-open": GL.changeRecordFormOpen,
  // A planning change below careful under the owner's own mode, which fails nothing (J-271, ruling 3).
  "planning-below-careful-owned": GL.changePlanningBelowCareful,
} satisfies Readonly<Record<NoticeKind, string>>;

/** The findings as errors and the notices as warnings, in the CLI's diagnostics. */
function changeDiagnostics(outcome: ChangesOutcome): readonly Diagnostic[] {
  return [
    ...outcome.findings.map((note) =>
      diagnostic(findingCode(note.kind), "error", note.message, note.path),
    ),
    ...outcome.notices.map((note) =>
      diagnostic(NOTICES[note.kind], "warning", note.message, note.path),
    ),
  ];
}

/** What a drifting visual is, as its notice names it: a capture, or another visual. */
function noun(item: DriftItem): string {
  return item.form === "capture" ? "capture" : "visual";
}

/**
 * The visual home's notices (J-110 S3 and S7): a visual or an atlas page
 * whose covered files changed since its commit, with its tier, and a
 * manifest or the atlas's index that does not read. GL0601 names the tier
 * and what the drift reaches, the capture or the visual and the record of
 * the change that links it (J-143 S3), and who drew it; it names the fact
 * and invites no remake, the owner's ask alone (J-198 S1). A notice never
 * fails.
 */
function driftDiagnostics(drift: HomeDrift): readonly Diagnostic[] {
  return [
    ...drift.items.map((item) => {
      const why = driftWhy(item);
      if (item.kind === "document")
        return diagnostic(
          GL.documentDrifted,
          "warning",
          item.author === "owner"
            ? `name the document ${item.id} to the owner, who wrote it and whose ask alone has it refreshed: it is ${item.staleness.tier}, as ${why}`
            : `name the document ${item.id} at the close, and refresh it on the owner's ask: it is ${item.staleness.tier}, as ${why}`,
          item.path,
        );
      return item.kind === "visual"
        ? diagnostic(
            GL.visualDrifted,
            "warning",
            `name the ${noun(item)} '${item.id}', "${item.title}"${makerWords(item.madeBy)}, to the owner: it is at the tier ${item.staleness.tier}, reaching the ${noun(item)}${item.change === null || item.change === undefined ? "" : ` and change ${item.change}'s record, which links it`}, as ${why}; the owner may delete it in greenline inspect, and ${NO_REMAKE_OFFER}`,
            item.path,
          )
        : diagnostic(
            GL.atlasPageDrifted,
            "warning",
            `refresh the atlas page '${item.id}', "${item.title}", at the close of the change that touched its files, or on the owner's ask: it is ${item.staleness.tier}, as ${why}`,
            item.path,
          );
    }),
    ...drift.unreadable.map((file) =>
      diagnostic(
        GL.visualUnreadable,
        "warning",
        `correct ${file.path}, or remove the visual it describes: it does not read, ${file.message}`,
        file.path,
      ),
    ),
  ];
}

/** A discussion record that does not read fails status, as a change record does (J-118 S2). */
function discussionDiagnostics(report: DiscussionsReport): readonly Diagnostic[] {
  return report.unreadable.map((entry) =>
    diagnostic(
      GL.discussionUnparsed,
      "error",
      `the discussion record does not read (${entry.problem}); correct it as ${LEDGER_GUIDE_NAME}, "Discussions", gives its form`,
      entry.path,
    ),
  );
}

/** A change promoted from a discussion whose research report its folder lacks is a notice (J-118 S3). */
function researchDiagnostics(root: string): readonly Diagnostic[] {
  return readUncopiedResearch(root).map((item) =>
    diagnostic(
      GL.discussionResearchUncopied,
      "warning",
      `copy the research report ${item.report} into ${RECORDS.ledger}/${item.change}/discussions/${item.discussion}/ and cite the copy: change ${item.change} was promoted from the discussion ${item.discussion}, and its folder lacks the report`,
      `${RECORDS.discussions}/${item.discussion}/${item.report}`,
    ),
  );
}

/** A record whose from line names a discussion whose changes line does not name it is a notice (J-226 S1). */
function originDiagnostics(root: string): readonly Diagnostic[] {
  return readUnnamedOrigins(root).map((item) =>
    diagnostic(
      GL.discussionOriginUnnamed,
      "warning",
      `say which line is wrong, change ${item.change}'s from line or the discussion ${item.discussion}'s changes line, and correct it: the record names the discussion as its origin, and the discussion's changes line does not name the record`,
      `${RECORDS.ledger}/${item.change}.md`,
    ),
  );
}

/**
 * The open interface change's pages still uncaptured (J-133 S1): the
 * change of the branch HEAD names, open, whose record says `interface: yes`
 * and that the declared interface check holds, with a page it touched that
 * no run captured or rendered to a named browser limit since its files
 * changed. A notice: the pre-commit hook is what holds `done`.
 */
function renderDiagnostics(root: string, manifest: Manifest | undefined): readonly Diagnostic[] {
  if (manifest?.interface === undefined) return [];
  const facts = branchFacts(root);
  const change = changeOfBranch(facts.current, facts);
  if (change === undefined) return [];
  const record = workingRecord(root, change.id);
  if (record?.state !== "open") return [];
  const owed = renderOwedOf(root, change.id, manifest, record.interface);
  if (owed === undefined) return [];
  // A limit the record does not name yet: the line that names it (J-191 S1).
  const limits = owed.limits ?? [];
  if (limits.length > 0)
    return [
      diagnostic(
        GL.interfaceRenderOwed,
        "warning",
        `before done on the interface change ${change.id}, ${limitsOwedText(limits)}, so the owner sees what was not captured; or capture it with ${CAPTURE_COMMAND}`,
        recordPath(change.id),
      ),
    ];
  return [
    diagnostic(
      GL.interfaceRenderOwed,
      "warning",
      `run ${CAPTURE_COMMAND} for each page of the interface change ${change.id} before done, which keeps the captures at 1440, 768 and 390 or, where no browser runs, names the limit in its fact, and on a platform no browser renders ${SCREEN_COMMAND} names that limit for each screen: it has no capture and no named browser limit since the files last changed for ${renderOwedText(owed)}`,
      recordPath(change.id),
    ),
  ];
}

/** The text lines the drift adds to the status view: the pages reuse before refresh took (J-253, ruling 14), and the mirror's drift, atlas and docs lines (J-147 S1). */
function driftText(
  root: string,
  drift: HomeDrift,
  change: string | undefined,
  atClose: boolean,
  taken: readonly string[],
): string {
  const lines = [
    ...taken.map((line) => `reuse: ${line}`),
    driftLine(
      drift.items.filter((item) => item.kind === "visual").length,
      drift.items.filter((item) => item.kind === "subsystem").length,
    ),
    atlasLineOf(root, drift, change, atClose),
    docsLineOf(root, drift),
  ];
  return lines.flatMap((line) => (line === undefined ? [] : [`${line}\n`])).join("");
}

/** The change the branch HEAD names, open or not, as the mirror reads it, and the branch HEAD names. */
interface OpenChange {
  /** The change's id, undefined where the branch names none. */
  readonly id: string | undefined;
  /** The branch HEAD names, undefined at a detached HEAD. */
  readonly branch: string | undefined;
  /** The change open on it, undefined where none is. */
  readonly change: BranchChange | undefined;
  /** The default branch the repository names, undefined where none does. */
  readonly defaultBranch: string | undefined;
}

/** The change the branch HEAD names and the branch, as the mirror reads them. */
function openChange(root: string): OpenChange {
  const facts = branchFacts(root);
  const change = changeOfBranch(facts.current, facts);
  return { id: change?.id, branch: facts.current, change, defaultBranch: facts.defaultBranch };
}

/**
 * The harness the open change's raw log last named, the surface status
 * reads as running.
 * @param root the repository root
 * @returns the harness, undefined where no open change's log names one
 */
function runningHarness(root: string): Harness | undefined {
  const facts = branchFacts(root);
  const change = changeOfBranch(facts.current, facts);
  if (change === undefined) return undefined;
  let text: string;
  try {
    text = readFileSync(localPath(root, "work", change.id, "events.jsonl"), "utf8");
  } catch {
    return undefined;
  }
  const harnesses = text.split("\n").flatMap((line) => {
    const read = LOGGED_HARNESS.safeParse(parseJson(line));
    return read.success && isHarness(read.data.harness) ? [read.data.harness] : [];
  });
  return harnesses.at(-1);
}

/** The harness a raw log's line names. */
const LOGGED_HARNESS = z.object({ harness: z.string() });

/** Ask git what the view needs about the code; every answer is read-only. */
function answer(root: string, questions: CodeQuestions): CodeAnswers {
  return {
    // Every commit's code tree in one git read (J-154 S2).
    commitTrees: commitTreeIds(root, questions.commitTrees),
    workingTree: questions.workingTree ? workingTreeId(root) : undefined,
    diffs: new Map(
      questions.diffs.map((diff) => [
        diffKey(diff.from, diff.to),
        changedFiles(root, diff.from, diff.to),
      ]),
    ),
    since: new Map(questions.since.map((from) => [sinceKey(from), codeCommitsSince(root, from)])),
    recorded: recordedTrees(root, questions.recorded),
  };
}

/**
 * The trees each run's recorded practice set asks for, rebuilt under that
 * set (J-292, ruling 3): the change's code with the standing set's own files
 * as the run's commit held them, and the run's commit; none for a set that
 * stands now, or one no file of the store's local folder keeps.
 */
function recordedTrees(
  root: string,
  questions: readonly RecordedQuestion[],
): ReadonlyMap<string, RecordedTrees> {
  const answers = new Map<string, RecordedTrees>();
  if (questions.length === 0) return answers;
  const standing = practiceFiles(root);
  for (const question of questions) {
    if (question.practice === standing.key) continue;
    const practice = recordedPracticeFiles(root, question.practice);
    if (practice === undefined) continue;
    answers.set(recordedKey(question), {
      target: rebuiltTreeId(root, question.target, practice, standing, question.commit),
      commit: question.commit === null ? undefined : commitTreeId(root, question.commit, practice),
    });
  }
  return answers;
}

const RECEIPTS = RECORDS.receipts;

/** The garden collections, each read as it stands: the ones that read, and the ones that do not with why, so one bad file hides no other. */
function receiptCollections(
  root: string,
  io: FileIo,
): Pick<ChangesInput, "consultations" | "unreadableReceipts"> {
  const surveyed = new GuidanceRequests(root, io).survey();
  if (surveyed._tag === "err")
    return {
      consultations: [],
      unreadableReceipts: [{ path: RECEIPTS, issues: surveyed.error.input }],
    };
  return {
    consultations: surveyed.value.flatMap((entry) => ("request" in entry ? [entry.request] : [])),
    unreadableReceipts: surveyed.value.flatMap((entry) =>
      "failure" in entry ? [{ path: `${RECEIPTS}/${entry.file}`, issues: entry.failure }] : [],
    ),
  };
}

/**
 * The settings the changes view reads from the manifest, the `proceed`
 * setting and the declared checks; none when the manifest cannot be read,
 * which the installation's diagnosis reports.
 */
function loopSettings(
  root: string,
  io: FileIo,
  installation: Installation,
): Pick<ChangesInput, "proceed" | "checks" | "interfaceSetting"> {
  const manifest = readRepositoryManifest(root, io, rosterOf(installation));
  if (manifest._tag === "err")
    return { proceed: undefined, checks: [], interfaceSetting: undefined };
  return {
    proceed: manifest.value.proceed,
    checks: manifest.value.checks,
    interfaceSetting: manifest.value.interface,
  };
}

/**
 * The line naming the skills each open change owes that no load holds
 * (J-134 S3, J-176 S1), by change; a change that owes none has no entry.
 */
function owedOf(
  root: string,
  ids: readonly string[],
  installation: Installation,
  manifest: Manifest | undefined,
): ReadonlyMap<string, string> {
  const owed = new Map<string, string>();
  if (manifest === undefined) return owed;
  for (const id of ids) {
    if (workingRecord(root, id)?.state !== "open") continue;
    const line = proposalLines({ root, installation, manifest, change: id, session: null }).owed;
    if (line !== undefined) owed.set(id, line);
  }
  return owed;
}

/**
 * The skills each change owed at done, as git's hooks read them (J-189 S1),
 * by change: every change whose working record stands and whose close HEAD
 * does not hold, so status names what the done door would refuse on.
 */
function owedAtDoneOf(
  root: string,
  ids: readonly string[],
  installation: Installation,
  manifest: Manifest | undefined,
): ReadonlyMap<string, readonly OwedAtDone[]> {
  const owed = new Map<string, readonly OwedAtDone[]>();
  if (manifest === undefined) return owed;
  for (const id of ids) {
    const state = workingRecord(root, id)?.state;
    if (state === undefined || state === "dropped") continue;
    if (state === "done" && committedRecord(root, "HEAD", id)?.state === "done") continue;
    owed.set(id, owedAtDone({ root, installation, manifest, change: id, session: null }));
  }
  return owed;
}

/**
 * The lines status prints beside the facts (J-176 S1): the situation the
 * proposal answers and the skills owed, and, while a change is open, the
 * lines its record lacks and the hooks' hints beside its lines, as the
 * mirror prints them.
 */
function proposalText(
  root: string,
  id: string | undefined,
  installation: Installation | undefined,
  manifest: Manifest | undefined,
): string {
  const lines: (string | undefined)[] = [];
  if (installation !== undefined && manifest !== undefined) {
    const read = proposalLines({ root, installation, manifest, change: id, session: null });
    lines.push(read.situation, read.owed);
  }
  if (id !== undefined && installation !== undefined)
    lines.push(recordLacking(root, id, installation), recordHintsLine(root, id));
  return lines.flatMap((line) => (line === undefined ? [] : [`${line}\n`])).join("");
}

/**
 * The `record lacks:` line of a change's record as the working tree holds
 * it (J-176 S1), the one reader the plain status and the resume view print
 * from (J-229 S1); undefined where the record lacks nothing or does not read.
 */
function recordLacking(root: string, id: string, installation: Installation): string | undefined {
  let text: string | undefined;
  try {
    text = readFileSync(join(recordsRoot(root), recordPath(id)), "utf8");
  } catch {
    text = undefined;
  }
  const lack = text === undefined ? undefined : recordLack(installation.modes, text);
  return lack === undefined ? undefined : lackingLine(lack);
}

/** The two counts as the changes view takes them. */
function agentsOf(read: AgentsFromEvents) {
  return { agentsCounted: read.counted, methodAgents: read.methods };
}

/**
 * Gather the changes on disk and git's answers, then derive the view. git is
 * read only when a change record is on disk. A resume view of a change with
 * no record on disk has no outcome.
 */
function readChanges(
  env: RepositoryEnvironment,
  root: string,
  io: FileIo,
  request: ChangesRequest,
): ChangesOutcome | undefined {
  const installation = env.installation;
  if (installation === undefined)
    return {
      report: {
        view: "unavailable",
        reason: "the installation is unavailable, so the modes cannot be read",
      },
      findings: [],
      notices: [],
    };
  const disk = readChangesOnDisk(root, installation.modes);
  if (disk._tag === "err")
    return {
      report: { view: "unavailable", reason: "the ledger or the plans folder cannot be read" },
      findings: [
        {
          kind: "unparsed",
          message: `${disk.error.issues.map((issue) => issue.message).join("; ")}; make the folder readable, and the changes view reads again`,
          path: disk.error.source,
          subject: { kind: "history" },
        },
      ],
      notices: [],
    };
  if (request.view === "resume" && !disk.value.changes.some((entry) => entry.id === request.change))
    return undefined;
  const assessment = assessChanges(
    {
      definition: installation.modes,
      revision: installation.revision,
      ...loopSettings(root, io, installation),
      disk: disk.value,
      history: disk.value.changes.length === 0 ? undefined : readGitHistory(root),
      recordsHistory: readRecordsHistory(root),
      installed: installedPaths(root),
      decisions: envRead(io, recordsPath(root, "decisions")),
      ...receiptCollections(root, io),
      ...agentsOf(agentsFromEvents(root, disk.value.working)),
      owedLines: owedOf(
        root,
        disk.value.changes.map((entry) => entry.id),
        installation,
        workspaceManifest(root),
      ),
      owedAtDone: owedAtDoneOf(
        root,
        disk.value.changes.map((entry) => entry.id),
        installation,
        workspaceManifest(root),
      ),
      // The model each harness reports for its newest session here, which an agent line names (J-192 S1).
      reported: new Map(
        HARNESSES.flatMap((harness) => {
          const model = reportedModel(root, harness);
          return model === undefined ? [] : [[harness, model] as const];
        }),
      ),
    },
    request,
  );
  return changesReport(assessment, answer(root, codeQuestions(assessment)));
}

/**
 * The one diagnosis, read-only: the situation, the installation, the
 * connectors, the changes view and the House rulings; or, for `--change`, one
 * change's resume view alone. It writes nothing, chooses no mode and advances no step.
 * @param env where it runs and what it reads
 * @param request the default list, every change, or one change's resume view
 * @returns the outcome; an error or a finding fails it, a warning or a notice never does
 */
export function runStatus(
  env: RepositoryEnvironment,
  asked: ChangesRequest,
  taken: readonly string[] = [],
): CommandOutcome {
  const root = findGitRoot(env.cwd);
  if (root === undefined) {
    return fail([
      diagnostic(GL.notGitRepository, "error", "status requires a Git repository root"),
    ]);
  }
  // One reading for the whole status, each read-only git question asked once (J-308, ruling 2): the command's own
  // writes ran before it and nothing here writes, so no answer is kept across a write, and none outlives the call.
  return withOneReading(root, () => statusAt(env, root, asked, taken));
}

/** The status at a repository's root, read as `runStatus` says. */
function statusAt(
  env: RepositoryEnvironment,
  root: string,
  asked: ChangesRequest,
  taken: readonly string[],
): CommandOutcome {
  const io: FileIo = createNodeFileIo();
  if (envRead(io, storePath(root, "settings")) === undefined) {
    // A branch cut before the install is named with the way back and the new session it owes, never taken for no workspace (J-193 S1, J-206 S1).
    const predating = predatingBranch(root);
    return fail([
      diagnostic(
        GL.manifestMissing,
        "error",
        predating === undefined
          ? "not a greenline workspace; run 'greenline init' first"
          : predatesStatusLine(predating.branch, predating.base),
        STORE.settings,
      ),
    ]);
  }
  // A unique prefix of a change's id names it (J-250, ruling 18).
  const typed = asked.view === "resume" ? resolveChange(root, asked.change) : undefined;
  if (typed?.kind === "refused") return fail([diagnostic(GL.usage, "error", typed.message)]);
  const request: ChangesRequest =
    asked.view === "resume" && typed?.kind === "id" ? { ...asked, change: typed.id } : asked;
  // Other people's twin claims and open changes alone, as typed fields, read from the index with no git process (J-255, ruling 15).
  if (request.view === "list" && request.others === true) {
    const others = othersHere(root);
    const listed: CommandOutcome = {
      ...succeed([]),
      text: `${othersText(others ?? NO_OTHERS, new Date())
        .map((line) => `${line}\n`)
        .join("")}${handleLine(root) ?? ""}`,
    };
    return others === undefined ? listed : { ...listed, others };
  }
  if (request.view === "resume") {
    const changes = readChanges(env, root, io, request);
    if (changes === undefined)
      return fail([
        diagnostic(
          GL.usage,
          "error",
          `no change record '${request.change}' in ${RECORDS.ledger}/`,
          RECORDS.ledger,
        ),
      ]);
    // The change's landing, from its record and git, once its close has run (J-202 S1), and the owner's words since the offer (J-209 S1);
    // what moved after it, at the status command alone (J-265, ruling 6).
    const landing = [
      landingText(root, request.change, null),
      ...afterLandingLines(root, request.change),
    ]
      .filter((line) => line !== undefined)
      .join("\n");
    const turn = ownerTurn(root, null);
    // The stop's save the change owes while its twin does not hold its stop as saved, read in the stop's own turn (J-210 S1, j196t-states-stop-2c 001/005).
    const uncommitted = stopCommitText(root, turn, [request.change]);
    // What the change's record waits on the owner for, as the mirror prints it, the folder's shown patch beside it (J-274, ruling 2).
    const record = workingRecord(root, request.change);
    const waiting =
      record === undefined
        ? undefined
        : waitingLine(request.change, record, turn, {
            shown: shownPatchOwed(root, request.change),
          });
    // The lines an open change's record lacks, as the plain status prints them (J-229 S1, j217c-workspace-010 finding 2).
    const lacking =
      env.installation === undefined || workingRecord(root, request.change)?.state !== "open"
        ? undefined
        : recordLacking(root, request.change, env.installation);
    // Each of the change's commits with its binding's state (J-252, ruling 15).
    const bound = commitStatesText(root, request.change);
    // The artifacts remote's lines of the change's branches, a takeover of one among them, as the opening says them (J-275, ruling 2; the run j258c-takeover-unsent f1).
    const store = recordsHere(root)?.store;
    const remote = store === undefined ? [] : changeRemoteLines(store, recordPath(request.change));
    return {
      // The install's files left uncommitted, GL0115 as the plain status prints it, so the close commits them before the landing (J-300, ruling 3).
      ...succeed(
        [],
        [
          ...(request.install === false ? [] : uncommittedInstallationWarning(root)),
          ...changeDiagnostics(changes),
        ],
      ),
      text:
        renderChangesText(changes.report) +
        (waiting === undefined ? "" : `${waiting}\n`) +
        remote.map((line) => `${line}\n`).join("") +
        (bound === undefined ? "" : `${bound}\n`) +
        (lacking === undefined ? "" : `${lacking}\n`) +
        (uncommitted === undefined ? "" : `${uncommitted}\n`) +
        (landing === "" ? "" : `${landing}\n`),
      changes: changes.report,
    };
  }
  const installation = diagnoseInstallation(env, root, io);
  const changes =
    readChanges(env, root, io, request) ??
    shouldNeverHappen("only a resume view can name a missing change");
  // The stanza is the user's text; status lists it and never writes it.
  const houseRulings = parseHouseRulings(envRead(io, join(root, "AGENTS.md")) ?? "");
  const records = recordIds(root);
  // The git hooks, the declared checks, the adapters and the ground's setting, when the manifest reads.
  const manifest = readRepositoryManifest(root, io, rosterOf(env.installation));
  const situation = readSituation(root, {
    records: records?.length,
    onDisk: new Set(records ?? []),
    installed: installedPaths(root),
    groundSetting: manifest._tag === "ok" ? manifest.value.ground : undefined,
    // The branches cut before the install say what a request for their files owes under proceed (J-213 S1).
    proceed: manifest._tag === "ok" ? manifest.value.proceed : undefined,
  });
  const drift = readDrift(root);
  const discussions = discussionsReport(listDiscussions(root));
  // The pair's state, decided with no remote and read with no git process (J-248, ruling 14).
  const pair = manifest._tag === "ok" ? pairStateHere(root, manifest.value) : undefined;
  const outcome = succeed(
    [],
    [
      ...installation.diagnostics,
      ...changeDiagnostics(changes),
      ...discussionDiagnostics(discussions),
      ...researchDiagnostics(root),
      ...originDiagnostics(root),
      ...driftDiagnostics(drift),
      ...renderDiagnostics(root, manifest._tag === "ok" ? manifest.value : undefined),
      ...reachingVisuals(root).map((visual) =>
        diagnostic(
          GL.visualReachesOutside,
          "warning",
          `name the visual '${visual.id}', "${visual.title}"${makerWords(visual.madeBy)}, to the owner: its file loads ${visual.reaches.join(", ")} from outside the repository, which the viewer's policy refuses and an offline reader cannot reach; ${NO_REMAKE_OFFER}`,
          visual.path,
        ),
      ),
      ...sessionMadeVisuals(root).map((visual) =>
        diagnostic(
          GL.visualMadeBySession,
          "warning",
          `name the visual '${visual.id}', "${visual.title}", to the owner: the session drew it itself, not a fresh agent, and a durable visual is a fresh agent's; ${NO_REMAKE_OFFER}`,
          visual.path,
        ),
      ),
      // A kept picture whose skill wrote no brief before it drew (J-204 S1).
      ...brieflessVisuals(root).map((visual) =>
        diagnostic(
          GL.visualBriefMissing,
          "warning",
          `name the visual '${visual.id}', "${visual.title}", to the owner: it was kept with no brief, the question it answers, its form, its node count, its finish, its palette and its reader, which its skill writes before it draws; ${NO_REMAKE_OFFER}`,
          visual.path,
        ),
      ),
      // A kept picture a remake names it replaces, the owner's to delete in the inspector (J-227 S1).
      ...replacedPictures(root).map((visual) =>
        diagnostic(
          GL.visualReplaced,
          "warning",
          `name the visual '${visual.id}', "${visual.title}", to the owner as replaced: the picture '${visual.by.id}', "${visual.by.title}", was kept with --replaces ${visual.id.slice(visual.id.indexOf("/") + 1)}, and the owner may delete the replaced one in greenline inspect; nothing is deleted unasked, and ${NO_REMAKE_OFFER}`,
          visual.path,
        ),
      ),
      // A kept picture deleted from the home, the owner's delete where the inspector's stamp stands (J-227 S1).
      ...deletedPictures(root).map((visual) =>
        diagnostic(
          GL.visualDeleted,
          "warning",
          `name the visual '${visual.id}', "${visual.title}", to the owner as deleted: ${visual.byOwner ? "the owner deleted it in greenline inspect" : "it is gone from the visual home"}, and change ${visual.change}'s committed links file still lists it; a deleted picture is remade only on the owner's ask, never restored from git`,
          visual.links,
        ),
      ),
    ],
  );
  // The session's harness, or outside a session the manifest's targets, each the surface a session there reads (J-143 S2): the row the last turn's start noted where it names the harness (J-151 S1).
  const harness = runningHarness(root);
  const surfaces: readonly Harness[] =
    harness !== undefined ? [harness] : manifest._tag === "ok" ? manifest.value.targets : [];
  // A personal install is named as one, with each harness it leaves out (J-251, rulings 10 and 13).
  const layout = manifest._tag === "ok" ? installLayoutOf(root) : "team";
  const projection =
    manifest._tag === "err" || env.installation === undefined
      ? undefined
      : projectionHere(root, manifest.value, env.installation, presentHarnesses(root), layout);
  const hooks =
    manifest._tag === "err"
      ? undefined
      : hooksReport(
          manifest.value,
          projection?.files ?? [],
          // The PATH the hooks run greenline from, read where the CLI passes its environment.
          gitHooksState(root, manifest.value.hooks, env.environment),
        );
  const leftOut = projection?.leftOut ?? [];
  const personalText =
    layout === "personal"
      ? `${PERSONAL_INSTALL_LINE}\n${leftOut.map((left) => `${leftOutLine(left)}\n`).join("")}`
      : "";
  // The situation comes first, read before a session's first proposal, with
  // the open change's facts table and progress line, the mirror's own lines
  // (J-144 S1); the hooks follow it, and the connectors' lines, when the
  // manifest could be read, follow the changes and the rulings.
  const open = openChange(root);
  const modes = (): ModesDefinition | undefined => env.installation?.modes;
  const facts = open.id === undefined ? undefined : factsOf(root, open.id, open.branch, modes);
  // A checkout whose git configuration registers none of the hooks, a clone before its sync, says so in one line (J-193 S1).
  const unhooked =
    manifest._tag === "ok" && hooksNotInstalled(root, manifest.value.hooks)
      ? `${HOOKS_NOT_INSTALLED_LINE}\n`
      : "";
  // The branch's raw commits, and a commit naming another change or two, each one line and only when true (J-247 S2).
  const commitLines = commitFactLines(root, open.branch, open.change, open.defaultBranch)
    .map((fact) => `${fact}\n`)
    .join("");
  // The owner's message of the turn that started last, which the waiting line and the stopped fact read against the wait the turn before offered (J-205 S1, J-298).
  const turn = ownerTurn(root, null);
  // A record stopped while the session whose turn started last goes on, which a wait leaves open (J-200 S1).
  const held = stoppedHeldText(
    root,
    open.id ?? stoppedHere(root),
    null,
    (named) => ownerJournal(root, named),
    turn,
  );
  // A record that reads stopped while its twin does not hold the stop as saved, until the stop's save stands (J-210 S1).
  const uncommitted = stopCommitText(root, turn);
  // The one change stopped here while no change is open, its wait as the mirror prints it (J-149 S3, J-205 S1).
  const waiting = open.id === undefined ? stoppedWaitText(root, turn) : undefined;
  // A done change's landing, from its record and git, for the change the session whose turn started last holds (J-202 S1),
  // and what moved after it, at the status command alone (J-265, ruling 6).
  const landed = heldLandingChange(root, open.id, null);
  const landing = [
    landed === undefined ? undefined : landingText(root, landed, null),
    ...(landed === undefined ? [] : afterLandingLines(root, landed)),
  ]
    .filter((line) => line !== undefined)
    .join("\n");
  // The records folder's whole path opens the text, ahead of the situation, and a change open with no record says so (J-250, rulings 10 and 14).
  const opening =
    openingText(root, open.id) +
    (open.id !== undefined && workingRecord(root, open.id) === undefined
      ? `${noRecordLine(open.id)}\n`
      : "");
  const text =
    opening +
    renderSituationText(situation) +
    unhooked +
    commitLines +
    (held === undefined ? "" : `${held}\n`) +
    (uncommitted === undefined ? "" : `${uncommitted}\n`) +
    (waiting === undefined ? "" : `${waiting}\n`) +
    (landing === "" ? "" : `${landing}\n`) +
    factsText(root, open.id, open.branch, modes, turn) +
    proposalText(
      root,
      open.id,
      env.installation,
      manifest._tag === "ok" ? manifest.value : undefined,
    ) +
    (hooks === undefined ? "" : renderHooksText(hooks)) +
    personalText +
    (pair === undefined
      ? ""
      : `${pairLine(pair, layout, manifest._tag === "ok" ? remoteHere(root, manifest.value) : undefined)}\n`) +
    (manifest._tag === "ok" && remoteHere(root, manifest.value)?.named === true
      ? (handleLine(root) ?? "")
      : "") +
    renderChangesText(changes.report) +
    renderDiscussionsText(discussions) +
    driftText(
      root,
      drift,
      open.id,
      open.id !== undefined && recordStep(root, open.id, modes) === "close",
      taken,
    ) +
    interfaceStatusText(root, manifest._tag === "ok" ? manifest.value.interface : undefined) +
    (open.id === undefined
      ? ""
      : captureLimitLines(root, open.id)
          .map((line) => `${line}\n`)
          .join("")) +
    runningText(root) +
    surfaces
      .map((each) => `${surfaceLine(surfaceOfLayout(notedSurface(root, each), layout))}\n`)
      .join("") +
    renderHouseRulingsText(houseRulings) +
    (installation.connectors?.text ?? "");
  const listed: CommandOutcome = {
    ...outcome,
    text,
    situation,
    changes: changes.report,
    houseRulings,
    discussions,
  };
  // The open change's facts table, carried in the JSON while a change is open (J-144 S1).
  const shown: CommandOutcome = facts === undefined ? listed : { ...listed, facts };
  const viewed: CommandOutcome = hooks === undefined ? shown : { ...shown, hooks };
  const named: CommandOutcome =
    layout === "personal" ? { ...viewed, personal: { leftOut } } : viewed;
  const paired: CommandOutcome = pair === undefined ? named : { ...named, pair };
  // Other people, as typed fields, where a store stands (J-255, ruling 15).
  const others = othersHere(root);
  const peopled: CommandOutcome = others === undefined ? paired : { ...paired, others };
  return installation.connectors === undefined
    ? peopled
    : { ...peopled, connectors: installation.connectors.statuses };
}

/** The report of other people where no reading was made. */
const NO_OTHERS: OthersReport = {
  picture: null,
  claims: [],
  changes: [],
  decisions: [],
  toldDecisions: [],
  handle: null,
};

/**
 * The status's line while no handle is claimed (J-255, ruling 10): git's
 * name stands for the person on the records, and the command the person
 * runs to claim one; none where a handle is claimed.
 * @param root the code checkout's root
 * @returns the line with its newline, or undefined
 */
function handleLine(root: string): string | undefined {
  if (personalHandle() !== undefined) return undefined;
  const name = gitNameOf(root);
  return `handle: none claimed, so git's name${name === undefined ? "" : `, ${fieldWords(name)},`} stands for you on the records; 'greenline handle', which the person runs in their own terminal, claims the forge's login as the handle\n`;
}

/**
 * The status's line on a personal install (J-251, rulings 8 and 13): what it
 * is, that it commits nothing, and the command that makes it the team's.
 */
const PERSONAL_INSTALL_LINE =
  "install: personal; every file of it is untracked and named in the clone's exclude file, so none is committed, and a new worktree holds none of them, so the ground is a branch; 'greenline init --team' makes it the team's";

/**
 * The pair's state as one line of the status (J-248, ruling 14): the fact,
 * and what settles it where something does.
 * @param state the pair's state
 * @returns the line
 */
function pairLine(state: PairState, layout: InstallLayout, remote: RemoteHere | undefined): string {
  const address = remote?.address ?? "the artifacts remote";
  switch (state) {
    case "unpaired":
      return "pair: unpaired; 'greenline init' creates this install's pair";
    case "unanchored":
      // A personal install commits nothing, so no commit carries the signature until the team installs (J-251, ruling 13).
      return layout === "personal"
        ? "pair: unanchored; a personal install commits nothing, so no commit anchors the pair until the team's install, 'greenline init --team', is committed"
        : "pair: unanchored; the next command after the owner commits the install records it as the anchor";
    case "anchored":
      return remote?.named === true
        ? `pair: anchored; the artifacts remote ${address}, ${pictureWords(remote)}`
        : "pair: anchored";
    case "mismatch":
      return "pair: mismatch; greenline declines its own writes until it verifies";
    // The states a remote decides (J-254, ruling 12), read from the store's and the code's files alone.
    case "not-attached":
      return "pair: not-attached; the store names no artifacts remote, so this checkout's records stay on this machine; 'greenline share' sends them on the owner's word, and 'greenline attach' joins a remote that stands";
    case "unshared":
      return remote?.named === true && remote.codeRemote
        ? `pair: unshared; the artifacts remote ${address} did not answer the last transport, so this checkout works whole and its records stay on this machine until a send reaches it; 'greenline export' carries its twin as a file`
        : "pair: unshared; the code has no remote, so this checkout works whole and its records stay on this machine; 'greenline export' carries its twin as a file";
    case "checked-by-address":
      return `pair: checked-by-address; this shallow clone cannot see the pair's anchor, so the artifacts remote ${address} is trusted by the address derived from the code's origin, ${pictureWords(remote)}`;
  }
}

/** How old the picture of the other twins is, read from the transport's note (N-77, section 14, statement 5). */
function pictureWords(remote: RemoteHere | undefined): string {
  return remote?.fetched === undefined
    ? "the other twins not fetched yet"
    : `the other twins as fetched ${ageWords(remote.fetched, new Date())}`;
}
