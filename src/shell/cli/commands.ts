import { readyRecords } from "../save.ts";
import { twinFacts } from "../records.ts";
import { existsSync } from "node:fs";
import { withWorkspaceWrite } from "../fs/workspace-write.ts";
import { createNodeFileIo } from "../fs/io.ts";
import { readRepositoryManifest, rosterOf } from "../repository-state.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import { checkoutNameOf, findGitRoot, localPath, storePath } from "../store.ts";
import { idTailOf } from "../../core/change.ts";
import type { RunRequest, WorkspaceRequest } from "./args.ts";
import { GL, diagnostic, type Diagnostic } from "./output.ts";
import { type CliEnvironment } from "./command-environment.ts";
import {
  type CommandOutcome,
  fail,
  contractDiagnostics,
  repositoryOutcome,
} from "./command-outcome.ts";
import { runStatus } from "./status.ts";
import { offerGitInit, runInit } from "./init.ts";
import { runSync } from "./sync.ts";
import { runTidy, tidyBeforeLock } from "./tidy.ts";
import { initializedWorkspace } from "./init-existing.ts";
import { runRemove, runUnpair } from "./remove.ts";
import { recordAnchor } from "../pairing.ts";
import { workspaceSettings } from "../settings.ts";
import { bindLate } from "../binder.ts";
import { reusePages } from "../pages.ts";

/** Missing installation blocks dependent work, while repository facts remain inspectable without writes. */
export function runUnavailableInstallation(
  request: RunRequest,
  env: Omit<CliEnvironment, "installation">,
  error: ContractParseFailed,
): CommandOutcome {
  const outcome =
    request.command === "status"
      ? runStatus(env, request.status ?? { view: "list", all: false })
      : fail([]);
  const root = findGitRoot(env.cwd);
  const observed = root === undefined ? outcome : repositoryOutcome(root, outcome);
  return {
    ...observed,
    ok: false,
    diagnostics: [...observed.diagnostics, installationUnavailable(error)],
  };
}

/** GL0140: the CLI's installation payload is missing or invalid, so nothing that needs it runs. */
export function installationUnavailable(error: ContractParseFailed): Diagnostic {
  return diagnostic(
    GL.installationUnavailable,
    "error",
    `${error.issues.map((issue) => `${issue.path || "installation"}: ${issue.message}`).join("; ")} Installation-dependent checks and mutations are unavailable; repository facts remain readable.`,
    error.source,
  );
}

/** Execute a parsed request and return its outcome. */
export function runCommand(request: WorkspaceRequest, env: CliEnvironment): CommandOutcome {
  let root = findGitRoot(env.cwd);
  // Init on a directory that is no repository offers `git init` there first.
  if (root === undefined && request.command === "init") {
    const offer = offerGitInit(request, env);
    if (offer.kind === "refused") return offer.outcome;
    root = offer.root;
  }
  if (
    root !== undefined &&
    (request.command === "init" || request.command === "sync") &&
    existsSync(storePath(root, "settings"))
  ) {
    const manifest = readRepositoryManifest(root, createNodeFileIo(), rosterOf(env.installation));
    if (manifest._tag === "err")
      return fail(
        contractDiagnostics(GL.manifestInvalid, manifest.error.issues, manifest.error.source),
      );
  }
  const configured = initializedWorkspace(request, env.cwd);
  if (configured !== undefined) return configured;
  // The first command after the owner commits the install records it as the pair's anchor (N-77, section 8).
  if (root !== undefined && !request.dryRun) anchorHere(root);
  // tidy refuses a redirected .greenline.json or tmp folder before the lock could be written through it.
  if (request.command === "tidy" && root !== undefined) {
    const early = tidyBeforeLock(root);
    if (early !== undefined) return repositoryOutcome(root, early);
  }
  // status and sync build the records folder where it is missing and follow the code's branch before their own work (J-249).
  const before =
    root !== undefined &&
    !request.dryRun &&
    (request.command === "status" || request.command === "sync")
      ? recordsBefore(root, env)
      : undefined;
  // A commit the hooks left unbound is bound late at a command, never at a hook's event (J-252, ruling 16).
  if (root !== undefined && !request.dryRun && request.command !== "init") bindLate(root);
  // Reuse before refresh, the status's own write: a page it would name owed is taken from a twin that holds it current (J-253, ruling 14).
  const taken =
    root !== undefined && !request.dryRun && request.command === "status" ? reusePages(root) : [];
  if (root === undefined || request.command === "status" || request.dryRun) {
    const outcome = executeCommand(request, env, taken);
    return root === undefined
      ? outcome
      : withRecords(repositoryOutcome(root, outcome), before, root);
  }
  const written = withWorkspaceWrite(root, () => executeCommand(request, env));
  const outcome = repositoryOutcome(
    root,
    written._tag === "ok"
      ? written.value
      : fail([diagnostic(GL.repositoryStateInvalid, "error", written.error.message)]),
  );
  // init opens this checkout's records folder once its settings stand (N-77, section 8, statement 1).
  return withRecords(
    outcome,
    before ?? (request.command === "init" && outcome.ok ? recordsBefore(root, env) : undefined),
    root,
  );
}

/**
 * This checkout's records folder, built where it is missing and following
 * the code's branch (J-249, rulings 12 and 13), for a workspace whose
 * settings stand; undefined where it has none.
 * @param root the repository root
 * @param env the command's environment
 * @returns the folder's whole path
 */
function recordsBefore(root: string, env: CliEnvironment): string | undefined {
  try {
    const manifest = workspaceSettings(root);
    if (manifest === undefined) return undefined;
    const ready = readyRecords({
      root,
      manifest,
      line: () => env.installation.modes,
      installation: () => env.installation,
    });
    return ready._tag === "ok" ? ready.value.here.folder : undefined;
  } catch {
    // A folder that could not be built leaves the command to run as it would.
    return undefined;
  }
}

/** An outcome that names the records folder where one stands, the store's local folder beside it, the four characters an id ends in here (J-250, rulings 17 and 24), and the twin the folder is on with the code folder that holds its branch's twin (J-262, ruling 7) and the follow a refused save holds it by (J-284, ruling 4). */
function withRecords(
  outcome: CommandOutcome,
  folder: string | undefined,
  root: string,
): CommandOutcome {
  if (folder === undefined) return outcome;
  const name = checkoutNameOf(root);
  const twin = twinFacts(root);
  const named = { ...outcome, recordsFolder: folder, localFolder: localPath(root, "local") };
  const tailed = name === undefined ? named : { ...named, idTail: idTailOf(name) };
  return twin === undefined
    ? tailed
    : { ...tailed, twin: twin.twin, twinHolder: twin.twinHolder, twinHeld: twin.twinHeld };
}

/**
 * Record the pair's anchor where the install was committed and none is
 * recorded yet; a workspace with no settings, or a write git refuses,
 * leaves the command to run as it would.
 * @param root the repository root
 */
function anchorHere(root: string): void {
  try {
    const settings = workspaceSettings(root);
    if (settings !== undefined) recordAnchor(root, settings);
  } catch {
    // The anchor is recorded by a later command; this one runs as it would.
  }
}

function executeCommand(
  request: WorkspaceRequest,
  env: CliEnvironment,
  taken: readonly string[] = [],
): CommandOutcome {
  switch (request.command) {
    case "init":
      return runInit(request, env);
    case "sync":
      return runSync(request, env);
    case "status":
      return runStatus(env, request.status ?? { view: "list", all: false }, taken);
    case "remove":
      return runRemove(request, env);
    case "unpair":
      return runUnpair(env);
    case "tidy":
      return runTidy(
        env,
        request.tidy?.change,
        request.tidy?.worktree === true,
        request.tidy?.discussion,
      );
  }
}
