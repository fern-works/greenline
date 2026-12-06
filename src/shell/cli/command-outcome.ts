import { isAbsolute, relative, sep } from "node:path";
import { isRepositoryPath } from "../../commons/repository-path.ts";
import type { ConnectorStatus } from "../../core/connectors/registry.ts";
import {
  diagnostic,
  type Diagnostic,
  type EffectJson,
  type PersonalReport,
  type TidyJson,
  type TwinHeld,
} from "./output.ts";
import type { Situation } from "../../core/situation.ts";
import type { ChangesReport } from "../../core/status.ts";
import type { HooksReport } from "../../core/adapters.ts";
import type { DiscussionsReport } from "../../core/discussion.ts";
import type { FactRow } from "../../core/facts-table.ts";
import type { PairState } from "../../core/pair.ts";
import type { OthersReport } from "../../core/others.ts";

/** The factual result returned by a workspace command. */
export interface CommandOutcome {
  readonly ok: boolean;
  readonly effects: readonly EffectJson[];
  readonly diagnostics: readonly Diagnostic[];
  /** Rendered human view; set only by commands that print a view. */
  readonly text?: string;
  /** The House rulings stanza's dash lines; set only by status. */
  readonly houseRulings?: readonly string[];
  /** The changes view; set only by status. */
  readonly changes?: ChangesReport;
  /** The connectors' registered and installed state; set by the `connectors` group and status. */
  readonly connectors?: readonly ConnectorStatus[];
  /** The situation the repository is in; set only by status's default view. */
  readonly situation?: Situation;
  /** What tidy removed and kept; set only by tidy. */
  readonly tidy?: TidyJson;
  /** The git hooks, the declared checks and the adapters; set by init, sync and status. */
  readonly hooks?: HooksReport;
  /** The discussions beside the changes; set only by status's default view (J-118 S2). */
  readonly discussions?: DiscussionsReport;
  /** The open change's facts table, the rows the mirror prints; set only by status's default view while a change is open (J-144 S1). */
  readonly facts?: readonly FactRow[];
  /** The codebase's store in the greenline home, where the artifacts are; set by init, sync and remove (J-248). */
  readonly store?: string;
  /** The pair's state, decided with no remote; set only by status's default view (J-248). */
  readonly pair?: PairState;
  /** This checkout's records folder by its whole path; set by init, sync and status where one stands (J-249, ruling 25). */
  readonly recordsFolder?: string;
  /** The store's local folder by its whole path, beside the records folder (J-250, ruling 24). */
  readonly localFolder?: string;
  /** The four characters a change's id ends in, in this checkout (J-250, rulings 17 and 24). */
  readonly idTail?: string;
  /** The personal install's report; set by init, sync and status of a personal install alone (J-251). */
  readonly personal?: PersonalReport;
  /** The twin this checkout's records folder is on (J-262, ruling 7). */
  readonly twin?: string;
  /** The code folder of the checkout that holds the twin of this checkout's branch, null where this checkout holds it (J-262, ruling 7). */
  readonly twinHolder?: string | null;
  /** The follow a refused save holds the folder by, the twin it stays on, the code's branch's twin the follow was for and why, null where none holds it (J-284, ruling 4). */
  readonly twinHeld?: TwinHeld | null;
  /** Other people's twin claims, open changes and untold decisions, on status (J-255, ruling 15). */
  readonly others?: OthersReport;
}

function isClean(diagnostics: readonly Diagnostic[]): boolean {
  return !diagnostics.some((item) => item.severity === "error");
}

/** Build an outcome whose success follows its diagnostics. */
export function succeed(
  effects: readonly EffectJson[],
  diagnostics: readonly Diagnostic[] = [],
): CommandOutcome {
  return { ok: isClean(diagnostics), effects, diagnostics };
}

/** Build a refused command outcome while retaining planned effects. */
export function fail(
  diagnostics: readonly Diagnostic[],
  effects: readonly EffectJson[] = [],
): CommandOutcome {
  return { ok: false, effects, diagnostics };
}

/** Locate contract parser issues in the CLI diagnostic envelope. */
export function contractDiagnostics(
  code: string,
  issues: readonly { path: string; message: string }[],
  source?: string,
): readonly Diagnostic[] {
  return issues.map((issue) =>
    diagnostic(
      code,
      "error",
      source === undefined ? issue.message : `${issue.path || "document"}: ${issue.message}`,
      source ?? issue.path,
    ),
  );
}

/**
 * Project filesystem locations into repository-relative CLI fields; invalid
 * input stays in messages. An effect on a path outside the repository, a
 * working folder of the store's local folder that tidy removes among them
 * (J-250, ruling 21), keeps its whole path.
 */
export function repositoryOutcome(root: string, outcome: CommandOutcome): CommandOutcome {
  const pathFromRoot = (path: string): string =>
    (isAbsolute(path) ? relative(root, path) : path).split(sep).join("/");
  const effectPath = (path: string): string => {
    const located = pathFromRoot(path);
    return isAbsolute(path) && !isRepositoryPath(located) ? path : located;
  };
  return {
    ...outcome,
    effects: outcome.effects.map((effect) => ({ ...effect, path: effectPath(effect.path) })),
    diagnostics: outcome.diagnostics.map((item) => {
      if (item.path === undefined) return item;
      const { path, ...detail } = item;
      const located = pathFromRoot(path);
      return isRepositoryPath(located) ? { ...detail, path: located } : detail;
    }),
  };
}
