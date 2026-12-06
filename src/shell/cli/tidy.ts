import { tidyReasonSentence, type TidyReason } from "../../core/tidy.ts";
import { resolveChange } from "../changes.ts";
import { createNodeFileIo } from "../fs/io.ts";
import { findGitRoot, greenlineHome, homeInsideRepository, storePath } from "../store.ts";
import { redirection, tidyDiscussionFolder, tidyWorkingFolders, type TidyReport } from "../tidy.ts";
import { stopStarted, type StoppedProcess } from "../processes.ts";
import { changeRecordCheckout, removeChangeWorktree } from "../worktree.ts";
import { releaseRecordsOf } from "../save.ts";
import { workspaceSettings } from "../settings.ts";
import { envRead, type RepositoryEnvironment } from "./command-environment.ts";
import { fail, succeed, type CommandOutcome } from "./command-outcome.ts";
import { GL, diagnostic, type Diagnostic, type TidyJson } from "./output.ts";
import { STORE } from "../../core/store.ts";

/**
 * `greenline tidy [--change <id> [--worktree] | --discussion <id>]`
 * (`workshop/components/cli-contracts.md`, "tidy"): remove the working
 * files of done and dropped changes, the one named or every one, or of the
 * one discussion named once it is declined, promoted or merged (J-118 S1),
 * and report what it removed and what it kept; with
 * `--worktree`, on the owner's word, the named change's own worktree too,
 * never one with uncommitted work (J-114 S3). The runner holds the writer
 * lock around it, as it does for every write; it runs no git but the
 * worktree's removal; with `--change`, it stops the processes that
 * change's sessions started and that still run, the inspector its address
 * file names first, and never a process no session started (J-148 S1); like every write, it refuses with GL0140 when the installation
 * payload is unavailable. A folder it keeps when the
 * change was named, or a finished change's folder it cannot remove safely,
 * is a GL0470 error, its line printed once; a file of a removed worktree's
 * records folder that a door refused to save is a GL0470 error naming
 * where it is kept and the refusal, the worktree removed all the same
 * (J-276, ruling 3); an open or stopped change's folder kept while sweeping
 * every change is reported in the text and the envelope and fails nothing.
 */

function json(report: TidyReport): TidyJson {
  return {
    removed: report.removed,
    kept: report.kept.map((entry) => ({
      path: entry.path,
      reason: entry.reason,
      refused: entry.refused,
      message: tidyReasonSentence(entry.reason),
    })),
  };
}

/** The text's lines: what was removed and what was kept quietly; a refused folder is its GL0470 error's line alone, so each kept line prints once (J-276, ruling 3). */
function text(report: TidyReport): string {
  const lines = [
    ...report.removed.map((path) => `  removed ${path}/`),
    ...report.kept
      .filter((entry) => !entry.refused)
      .map((entry) => `  kept ${entry.path}/: ${tidyReasonSentence(entry.reason)}`),
  ];
  const refused = report.kept.some((entry) => entry.refused);
  return lines.length === 0 && refused
    ? ""
    : `${(lines.length === 0 ? ["  nothing to remove"] : lines).join("\n")}\n`;
}

/** A stopped process as the close's text names it. */
function stoppedLine(one: StoppedProcess): string {
  return one.inspector
    ? `stopped the inspector the session started, pid ${String(one.pid)}`
    : `stopped pid ${String(one.pid)}, ${one.command}, which the session started`;
}

/** The manifest a workspace needs, or GL0101. */
function workspaceMissing(root: string): CommandOutcome | undefined {
  if (envRead(createNodeFileIo(), storePath(root, "settings")) !== undefined) return undefined;
  return fail([
    diagnostic(
      GL.manifestMissing,
      "error",
      "not a greenline workspace; run 'greenline init' first",
      STORE.settings,
    ),
  ]);
}

/**
 * What tidy refuses before the runner takes the writer lock: a directory
 * that is no greenline workspace, a `.greenline.json` or tmp folder that is a
 * link or resolves outside the repository, so the lock is never written
 * through one, and, the check turned around (J-248, ruling 6), a greenline
 * home that resolves inside it.
 * @param root the repository root
 * @returns the refusal, or undefined when tidy may take the lock
 */
export function tidyBeforeLock(root: string): CommandOutcome | undefined {
  const missing = workspaceMissing(root);
  if (missing !== undefined) return missing;
  if (homeInsideRepository(root))
    return fail([
      diagnostic(
        GL.repositoryStateInvalid,
        "error",
        `the greenline home, ${greenlineHome()}, stands inside the repository; GREENLINE_HOME must name a folder outside it`,
      ),
    ]);
  const redirect = redirection(root);
  if (redirect === undefined) return undefined;
  const reason: TidyReason = { kind: "redirected" };
  const message = tidyReasonSentence(reason);
  return {
    ...fail([diagnostic(GL.tidyKept, "error", `kept ${redirect}/: ${message}`, redirect)]),
    tidy: { removed: [], kept: [{ path: redirect, reason, refused: true, message }] },
  };
}

/**
 * Remove the working files of finished changes under the writer lock the
 * runner holds.
 * @param env where it runs
 * @param change the change `--change` named, or undefined for every finished change
 * @returns what was removed, as remove effects, and each refusal as an error
 */
export function runTidy(
  env: RepositoryEnvironment,
  given: string | undefined,
  worktree = false,
  discussion: string | undefined = undefined,
): CommandOutcome {
  const root = findGitRoot(env.cwd);
  if (root === undefined)
    return fail([diagnostic(GL.notGitRepository, "error", "tidy requires a Git repository root")]);
  const missing = workspaceMissing(root);
  if (missing !== undefined) return missing;
  // A unique prefix of a change's id names it (J-250, ruling 18).
  const typed = given === undefined ? undefined : resolveChange(root, given);
  if (typed?.kind === "refused") return fail([diagnostic(GL.usage, "error", typed.message)]);
  const change = typed?.id;
  // A discussion's working files go on --discussion alone, once it is declined, promoted or merged (J-118 S1).
  // At a worktree's cleanup its record decides the change's shared working folder, where this checkout holds none (J-250, ruling 21).
  const reader = worktree && change !== undefined ? changeRecordCheckout(root, change) : root;
  const outcome =
    discussion === undefined
      ? tidyWorkingFolders(reader, change)
      : tidyDiscussionFolder(root, discussion);
  if (outcome._tag === "err") {
    const removed = outcome.error.removed;
    return {
      ...fail(
        [diagnostic(GL.ioFailure, "error", outcome.error.message, outcome.error.path)],
        removed.map((path) => ({ kind: "remove", path })),
      ),
      tidy: { removed, kept: [] },
    };
  }
  const report = outcome.value;
  // What the change's sessions started stops with its close, never a process they did not start (J-148 S1).
  const stopped = change === undefined || discussion !== undefined ? [] : stopStarted(root, change);
  const stoppedText = stopped.map((one) => `  ${stoppedLine(one)}\n`).join("");
  // On the owner's word, the change's own worktree goes too, never one holding uncommitted work (J-114 S3).
  const removal = worktree && change !== undefined ? removeChangeWorktree(root, change) : undefined;
  // The worktree's records folder is saved and then removed with it (J-253, ruling 15).
  const records =
    removal?.kind === "removed" && removal.checkout !== undefined
      ? releasedRecords(root, removal.checkout, env)
      : undefined;
  const worktreeRefusals: readonly Diagnostic[] =
    removal?.kind === "kept"
      ? [
          diagnostic(
            GL.tidyKept,
            "error",
            `kept the worktree${removal.path === undefined ? "" : ` ${removal.path}`}: ${removal.reason}`,
            removal.path,
          ),
        ]
      : [];
  const refusals: readonly Diagnostic[] = report.kept
    .filter((entry) => entry.refused)
    .map((entry) =>
      diagnostic(
        GL.tidyKept,
        "error",
        `kept ${entry.path}/: ${tidyReasonSentence(entry.reason)}`,
        entry.path,
      ),
    );
  const removedWorktree: readonly string[] = removal?.kind === "removed" ? [removal.path] : [];
  // A file a door refused at the release is named with its refusal, and the tidy fails (J-276, ruling 3).
  const keptRecords = records?._tag === "ok" ? records.value.kept : [];
  const recordRefusals: readonly Diagnostic[] = [
    ...keptRecords.map((kept) =>
      diagnostic(
        GL.tidyKept,
        "error",
        kept.kept
          ? `kept ${kept.path}, which a door refused to save: ${kept.reason}`
          : `a door refused ${kept.path} at the release's save, so its twin holds it as it was last saved: ${kept.reason}`,
        kept.path,
      ),
    ),
    // A release that stopped names why and fails, its folder left for the next follow (J-276, ruling 3).
    ...(records?._tag === "err"
      ? [
          diagnostic(
            GL.tidyKept,
            "error",
            `kept the records folder of the worktree: ${records.error.message}`,
          ),
        ]
      : []),
  ];
  const recordsLine =
    records === undefined
      ? ""
      : records._tag === "ok"
        ? keptRecords.length === 0
          ? `  removed the records folder ${records.value.folder}, saved first\n`
          : `  removed the records folder ${records.value.folder}, saved first but for ${keptRecords.length === 1 ? "the file" : `the ${String(keptRecords.length)} files`} a door refused, as each error names\n`
        : "";
  // A kept worktree is its GL0470 error's line alone, printed once.
  const worktreeLine =
    removal === undefined
      ? ""
      : removal.kind === "removed"
        ? `  removed the worktree ${removal.path}\n${recordsLine}`
        : removal.kind === "absent"
          ? `  ${removal.reason}\n`
          : "";
  const base = stopped.length === 0 ? json(report) : { ...json(report), stopped };
  return {
    ...succeed(
      [...report.removed, ...removedWorktree].map((path) => ({ kind: "remove", path })),
      [...refusals, ...worktreeRefusals, ...recordRefusals],
    ),
    text: `${text(report)}${stoppedText}${removal === undefined ? "" : worktreeLine}`,
    tidy:
      removal === undefined
        ? base
        : {
            ...base,
            worktree:
              removal.kind === "removed"
                ? { path: removal.path, removed: true }
                : removal.kind === "absent"
                  ? { path: null, removed: false, reason: removal.reason }
                  : { path: removal.path ?? null, removed: false, reason: removal.reason },
          },
  };
}

/**
 * Save and remove the records folder of a worktree tidy removed (J-253,
 * ruling 15), read with the workspace's settings and its installation.
 * @param root the repository root tidy runs in
 * @param checkout the worktree's records checkout
 * @param env the command's environment
 * @returns the folder removed, or why it stays; undefined with no settings
 */
function releasedRecords(
  root: string,
  checkout: string,
  env: RepositoryEnvironment,
): ReturnType<typeof releaseRecordsOf> | undefined {
  const manifest = workspaceSettings(root);
  if (manifest === undefined) return undefined;
  return releaseRecordsOf(
    {
      root,
      manifest,
      line: () => env.installation?.modes,
      installation: () => env.installation,
    },
    checkout,
  );
}
