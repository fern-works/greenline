/**
 * The output contract: exit codes, the versioned JSON automation
 * envelope, and stable diagnostic codes (`docs/SPEC.md` §4).
 *
 * All output goes through the injected writer — never console.log —
 * so every command is testable through a recorded stream and the
 * bundle keeps a single stdout/stderr surface.
 */
import type { ConnectorStatus } from "../../core/connectors/registry.ts";
import type { ChangesReport, FindingKind } from "../../core/status.ts";
import type { Situation } from "../../core/situation.ts";
import type { TidyReason } from "../../core/tidy.ts";
import type { DiscussionsReport } from "../../core/discussion.ts";
import type { FactRow } from "../../core/facts-table.ts";
import type { PairState } from "../../core/pair.ts";
import type { OthersReport } from "../../core/others.ts";
import { renderHooksText, type HooksReport } from "../../core/adapters.ts";
import type { LeftOut } from "../../core/render.ts";

/** A personal install's report (J-251): each harness it leaves out, with the tracked file that stops it. */
export interface PersonalReport {
  readonly leftOut: readonly LeftOut[];
}

/** The follow a refused save before a switch holds the records folder by (J-284, ruling 4): the twin it stays on, the twin of the code's branch the follow was for, and why. */
export interface TwinHeld {
  readonly twin: string;
  readonly toward: string;
  readonly reason: string;
}

export const EXIT_OK: number = 0;
export const EXIT_FAILURE: number = 1;
export const EXIT_USAGE: number = 2;

export type DiagnosticSeverity = "error" | "warning";

/** A stable, machine-readable diagnostic. Codes are GL####. */
export interface Diagnostic {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly path?: string;
}

/**
 * The diagnostic code table. Codes are stable contracts: consumers may
 * key on them, so a code's meaning never changes, only its use.
 */
export const GL = {
  usage: "GL0001",
  ioFailure: "GL0003",
  manifestMissing: "GL0101",
  manifestInvalid: "GL0102",
  lockMissing: "GL0103",
  lockInvalid: "GL0104",
  notGitRepository: "GL0105",
  overridePresent: "GL0106",
  syncBlockedByConflicts: "GL0107",
  brokenBlock: "GL0108",
  lockStale: "GL0110",
  managedConflict: "GL0111",
  managedOrphan: "GL0112",
  unknownForceTarget: "GL0113",
  // The installed files that differ from HEAD, after sync and in status (J-229 S1), a warning.
  installationUncommitted: "GL0115",
  skillReference: "GL0114",
  initTargetsUnchosen: "GL0116",
  repositoryStateInvalid: "GL0123",
  workspaceInitialized: "GL0124",
  connectorConfiguration: "GL0125",
  installationUnavailable: "GL0140",
  // The changes view's findings, which fail status, and its notices, which never do.
  // Each reads a record's field or a durable fact of the repository and is paired
  // with its sentence in workshop/components/cli-contracts.md, "The checks charter";
  // GL0453, GL0454, GL0457 and GL0458 became status nudges in J-93 S3 and are never reused.
  changeUnparsed: "GL0401",
  changeMismatch: "GL0402",
  changeBelowFloor: "GL0403",
  changeChecksFailed: "GL0404",
  changeCitedMissing: "GL0405",
  changeTicketMode: "GL0406",
  changePlanningBelowCareful: "GL0407",
  changeBriefUnwritten: "GL0408",
  changeCostBelowStarts: "GL0409",
  // A done record the record lint finds a breach in (J-149 S1), a finding.
  changeRecordForm: "GL0410",
  changeCodeMoved: "GL0451",
  changeUncited: "GL0452",
  changeDeleted: "GL0455",
  changeUnchecked: "GL0456",
  changeFactMissing: "GL0459",
  // The habits a build owes an open change at build that no skill load holds (J-134 S3), a notice.
  changeHabitOwed: "GL0460",
  // An open or stopped record's breaches of its forms, to correct before done (J-149 S1), a notice.
  changeRecordFormOpen: "GL0461",
  // A discussion record that does not read, which fails status (J-118 S2),
  // a change whose discussion holds a research report its folder lacks (J-118 S3),
  // and a record whose from line names a discussion that does not name it (J-226 S1), notices.
  discussionUnparsed: "GL0480",
  discussionResearchUncopied: "GL0481",
  discussionOriginUnnamed: "GL0482",
  // tidy's refusal to remove a change's working files.
  tidyKept: "GL0470",
  // The visual home's notices (J-110 S3 and S7), which never fail status:
  // a visual or an atlas page whose covered files changed since its commit,
  // and a manifest or the atlas's index that does not read.
  visualDrifted: "GL0601",
  visualUnreadable: "GL0602",
  atlasPageDrifted: "GL0603",
  // A visual whose manifest says the root session made it, not a fresh agent (J-129 S6).
  visualMadeBySession: "GL0604",
  // An open interface change with a page it touched no run captured or named the browser limit for (J-133 S1).
  interfaceRenderOwed: "GL0605",
  // A change's kept picture whose manifest carries no brief (J-204 S1).
  visualBriefMissing: "GL0606",
  // An indexed document whose covered files changed since the commit it was kept at (J-147 S1).
  documentDrifted: "GL0607",
  // A durable visual whose file loads an address outside the repository (J-147 S3).
  visualReachesOutside: "GL0608",
  // A kept picture a later remake's manifest names it replaces (J-227 S1).
  visualReplaced: "GL0609",
  // A kept picture a change's committed links file lists that the home no longer holds (J-227 S1).
  visualDeleted: "GL0610",
} as const;

/** Each finding's code; a finding fails `status`, and the save that sets a record done refuses on it (J-271, ruling 2). */
const FINDING_CODES = {
  unparsed: GL.changeUnparsed,
  mismatch: GL.changeMismatch,
  "below-floor": GL.changeBelowFloor,
  "checks-failed": GL.changeChecksFailed,
  "cited-missing": GL.changeCitedMissing,
  "ticket-mode": GL.changeTicketMode,
  "planning-below-careful": GL.changePlanningBelowCareful,
  "brief-unwritten": GL.changeBriefUnwritten,
  "cost-below-starts": GL.changeCostBelowStarts,
  "record-form": GL.changeRecordForm,
} satisfies Readonly<Record<FindingKind, string>>;

/**
 * A finding's code, as `status` prints it and the save's done door names it.
 * @param kind the finding's kind
 * @returns its code
 */
export function findingCode(kind: FindingKind): string {
  return FINDING_CODES[kind];
}

/**
 * GL0105's message for a command that needs a repository and finds none.
 * Whether to create one is the owner's decision, so the words an agent
 * reads say it offers `git init` and waits, in init's words (J-82), and
 * never read as an instruction to run it.
 * @param command the command refused, such as `sync`
 * @returns the message
 */
export function noRepositoryMessage(command: string): string {
  return `${command} requires a Git repository root, and none stands here; running 'git init' is the owner's decision: an agent offers it and waits, and 'greenline init --yes' runs it only as the owner's answer`;
}

/** A stable diagnostic builder. */
export function diagnostic(
  code: string,
  severity: DiagnosticSeverity,
  message: string,
  path?: string,
): Diagnostic {
  if (path === undefined) return { code, severity, message };
  return { code, severity, message, path };
}

/** The stable effect vocabulary commands report. */
export type EffectJson =
  | { readonly kind: "create"; readonly path: string }
  | { readonly kind: "update"; readonly path: string }
  | { readonly kind: "unchanged"; readonly path: string }
  | { readonly kind: "conflict"; readonly path: string; readonly reason: string }
  | { readonly kind: "orphan"; readonly path: string }
  | { readonly kind: "remove"; readonly path: string };

/** The versioned JSON automation envelope. */
export interface Envelope {
  readonly schemaVersion: 1;
  readonly command: string;
  readonly ok: boolean;
  readonly effects: readonly EffectJson[];
  readonly diagnostics: readonly Diagnostic[];
  /** The House rulings stanza's dash lines, present only on status. */
  readonly houseRulings?: readonly string[];
  /** The changes view, present only on status. */
  readonly changes?: ChangesReport;
  /** The connectors' registered and installed state, present on the `connectors` group and status. */
  readonly connectors?: readonly ConnectorStatus[];
  /** The situation the repository is in, present only on status's default view. */
  readonly situation?: Situation;
  /** What tidy removed and kept, present only on tidy. */
  readonly tidy?: TidyJson;
  /** The discussions, present only on status's default view (J-118 S2). */
  readonly discussions?: DiscussionsReport;
  /** The git hooks, the declared checks and the adapters, present on init, sync and status. */
  readonly hooks?: HooksReport;
  /** The open change's facts table, present on status's default view while a change is open (J-144 S1). */
  readonly facts?: readonly FactRow[];
  /** The codebase's store in the greenline home, where the artifacts are, present on init, sync and remove (J-248). */
  readonly store?: string;
  /** The pair's state, decided with no remote, present on status's default view (J-248). */
  readonly pair?: PairState;
  /** This checkout's records folder by its whole path, present on init, sync and status where one stands (J-249, ruling 25). */
  readonly recordsFolder?: string;
  /** The store's local folder by its whole path, beside the records folder: the working files, the sessions and the calls (J-250, ruling 24). */
  readonly localFolder?: string;
  /** The four characters a change's id ends in, in this checkout: the last four of its name (J-250, rulings 17 and 24). */
  readonly idTail?: string;
  /** The personal install's report, present on init, sync and status of a personal install alone (J-251). */
  readonly personal?: PersonalReport;
  /** The twin this checkout's records folder is on, present beside the records folder (J-262, ruling 7). */
  readonly twin?: string;
  /** The code folder of the checkout that holds the twin of this checkout's branch, where this one works on its holding twin, and null where this checkout holds it (J-262, ruling 7). */
  readonly twinHolder?: string | null;
  /** The follow a refused save before a switch holds the records folder by, present beside the twin: the twin the folder stays on, the twin of the code's branch the follow was for and why, null where no refused save holds it (J-284, ruling 4). */
  readonly twinHeld?: TwinHeld | null;
  /** Other people's twin claims, their open changes and the decisions not yet told, as typed fields, present on status where a store stands (J-255, ruling 15). */
  readonly others?: OthersReport;
}

/** What tidy removed and kept: each folder's path from the root, and for a kept one why, whether keeping it refused the request, and the sentence. */
export interface TidyJson {
  readonly removed: readonly string[];
  readonly kept: readonly {
    readonly path: string;
    readonly reason: TidyReason;
    readonly refused: boolean;
    readonly message: string;
  }[];
  /** The processes the change's sessions started that tidy stopped, the inspector first, where `--change` named it (J-148 S1). */
  readonly stopped?: readonly {
    readonly pid: number;
    readonly command: string;
    readonly inspector: boolean;
  }[];
  /** The change's own worktree, where `--worktree` asked for it: removed, or kept and why (J-114 S3). */
  readonly worktree?:
    | { readonly path: string; readonly removed: true }
    | { readonly path: string | null; readonly removed: false; readonly reason: string };
}

/** The streams a command may write to. */
export interface CliWriter {
  readonly stdout: { readonly write: (chunk: string) => void };
  readonly stderr: { readonly write: (chunk: string) => void };
}

/** Emit the envelope as a single pretty-printed JSON document. */
export function writeEnvelope(writer: CliWriter, envelope: Envelope): void {
  writer.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
}

/** The human count of a command's effects, with the orphan rule when an orphan is among them. */
export function effectSummary(effects: readonly EffectJson[]): string {
  const counts: Record<string, number> = {};
  for (const effect of effects) {
    counts[effect.kind] = (counts[effect.kind] ?? 0) + 1;
  }
  const summary = Object.entries(counts)
    .map(([kind, count]) => `${count} ${kind}`)
    .join(", ");
  const line = `  ${summary === "" ? "no effects" : summary}\n`;
  return (counts["orphan"] ?? 0) > 0
    ? `${line}  an orphan is a managed file no longer generated; it stays until \`--force-managed <path>\` removes it\n`
    : line;
}

/** Emit a compact human summary of the same facts the envelope carries. */
export function writeHumanResult(writer: CliWriter, envelope: Envelope, text?: string): void {
  writer.stdout.write(`greenline ${envelope.command}\n`);
  // A command with a rendered view prints it; effect counts don't apply, and
  // status, which writes nothing, prints none even when it refuses early.
  if (text !== undefined) writer.stdout.write(text);
  else if (envelope.command !== "status") writer.stdout.write(effectSummary(envelope.effects));
  // A command with a view of its own places the hooks' lines in it.
  if (text === undefined && envelope.hooks !== undefined)
    writer.stdout.write(renderHooksText(envelope.hooks));
  if (envelope.store !== undefined)
    writer.stdout.write(`  the artifacts are in ${envelope.store}\n`);
  // The words first, what to do before its cause, then the severity and the code for the agent and the viewer (J-144 S3).
  for (const item of envelope.diagnostics) {
    const path = item.path === undefined ? "" : ` (${item.path})`;
    writer.stderr.write(`  ${item.message}; ${item.severity} ${item.code}${path}\n`);
  }
  writer.stdout.write(`${envelope.ok ? "  ok" : "  failed"}\n`);
}
