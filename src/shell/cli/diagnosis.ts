import { join } from "node:path";
import { planManagedFiles } from "../../core/managed-file.ts";
import { parseLock, type LockFile } from "../../core/lock.ts";
import type { Manifest } from "../../core/manifest.ts";
import type { Installation } from "../../core/installation.ts";
import { findBrokenReferences } from "../../core/links.ts";
import { readRepositoryManifest, readRepositoryDecisions, rosterOf } from "../repository-state.ts";
import type { FileIo } from "../fs/io.ts";
import { snapshotWorkspace } from "../workspace.ts";
import { presentHarnesses } from "../hooks.ts";
import { uncommittedInstallation } from "../code-tree.ts";
import { GL, diagnostic, type Diagnostic } from "./output.ts";
import { type RepositoryEnvironment, envRead } from "./command-environment.ts";
import { contractDiagnostics } from "./command-outcome.ts";
import { withBrokenBlockConflicts, entryDiagnostic } from "./install-plan.ts";
import type { ConnectorStatus, ConnectorsConfiguration } from "../../core/connectors/registry.ts";
import { connectorReadiness, type ConnectorReadiness } from "../connectors/readiness.ts";
import { lockPlace, STORE } from "../../core/store.ts";
import { mismatchReason, type Pair } from "../../core/pair.ts";
import { pairStateHere, standingStore } from "../pairing.ts";
import { lockBody } from "../store.ts";
import { installLayoutOf, projectionHere } from "../personal.ts";

/** What status reports of the installation: its diagnostics and, when the manifest reads, the connectors. */
export interface InstallationDiagnosis {
  readonly diagnostics: readonly Diagnostic[];
  readonly connectors: ConnectorReport | undefined;
}

/** The connectors' registered and installed state, the lines that say it and the findings an enabled one raises. */
export interface ConnectorReport {
  readonly statuses: readonly ConnectorStatus[];
  readonly diagnostics: readonly Diagnostic[];
  readonly text: string;
}

const SETTINGS = STORE.settings;

/**
 * Diagnose the installation read-only (`docs/SPEC.md` section 4): the
 * manifest, the decision book, the lock, an override file, the drift of the
 * installed files from what the settings generate, the skill references of
 * the projection and the connectors. Nothing is written, started or
 * contacted.
 * @param env where it runs; the installation may be unavailable
 * @param root the repository root
 * @param io the file reads
 * @returns the diagnostics, and the connectors when the manifest reads
 */
export function diagnoseInstallation(
  env: RepositoryEnvironment,
  root: string,
  io: FileIo,
): InstallationDiagnosis {
  const diagnostics: Diagnostic[] = [];
  const roster = rosterOf(env.installation);
  let connectors: ConnectorReport | undefined;

  const manifest = readRepositoryManifest(root, io, roster);
  if (manifest._tag === "err")
    diagnostics.push(
      ...contractDiagnostics(GL.manifestInvalid, manifest.error.issues, manifest.error.source),
    );
  else {
    connectors = reportConnectors(manifest.value.connectors, env.environment ?? {});
    diagnostics.push(...connectors.diagnostics);
  }
  const decisions = readRepositoryDecisions(root, io);
  if (decisions._tag === "err")
    diagnostics.push(
      ...contractDiagnostics(
        GL.repositoryStateInvalid,
        decisions.error.issues,
        decisions.error.source,
      ),
    );

  // The pair, decided with no remote (J-248, ruling 14), and the lock the artifacts hold under its digest.
  const pair = manifest._tag === "ok" ? manifest.value.pair : undefined;
  const state = manifest._tag === "ok" ? pairStateHere(root, manifest.value) : undefined;
  if (manifest._tag === "ok" && state === "mismatch")
    diagnostics.push(
      diagnostic(
        GL.manifestInvalid,
        "error",
        `the pair does not verify: ${mismatchReason(pair)}; greenline declines its own write, and 'greenline unpair' then 'greenline init' makes a new pair`,
        SETTINGS,
      ),
    );
  // An unpaired install, a template's among them, is a fact of the status line, never a finding.
  const lockText =
    manifest._tag === "ok" && pair !== undefined && manifest.value.lock !== undefined
      ? lockOf(root, pair, manifest.value.lock)
      : undefined;
  const lockSource = lockPlace(manifest._tag === "ok" ? (manifest.value.lock ?? "") : "");
  const lock = lockText === undefined ? undefined : parseLock(lockText, lockSource);
  if (lock === undefined && pair !== undefined)
    diagnostics.push(
      diagnostic(
        GL.lockMissing,
        "error",
        "the artifacts hold no lock for this workspace; run 'greenline sync'",
        SETTINGS,
      ),
    );
  else if (lock?._tag === "err")
    diagnostics.push(...contractDiagnostics(GL.lockInvalid, lock.error.issues, lock.error.source));
  else if (lock !== undefined && lock.value.cliVersion !== env.version)
    diagnostics.push(
      diagnostic(
        GL.lockStale,
        "warning",
        `lock records CLI ${lock.value.cliVersion}; this is ${env.version}: run 'greenline sync'`,
        SETTINGS,
      ),
    );

  // A personal install that writes no AGENTS.md has no block an override could shadow (J-251).
  const blockHere =
    installLayoutOf(root) === "team" ||
    (manifest._tag === "ok" &&
      env.installation !== undefined &&
      projectionHere(root, manifest.value, env.installation, presentHarnesses(root))?.files.some(
        (file) => file.path === "AGENTS.md",
      ) === true);
  if (blockHere && envRead(io, join(root, "AGENTS.override.md")) !== undefined)
    diagnostics.push(
      diagnostic(
        GL.overridePresent,
        "error",
        "AGENTS.override.md would shadow the managed policy",
        "AGENTS.override.md",
      ),
    );

  if (manifest._tag === "ok" && lock?._tag === "ok" && env.installation !== undefined)
    diagnostics.push(...driftDiagnostics(root, io, manifest.value, lock.value, env.installation));
  diagnostics.push(...uncommittedInstallationWarning(root));
  return { diagnostics, connectors };
}

/**
 * The one warning sync, status and the connectors' commands raise while an
 * installed file differs from HEAD (J-229 S1, j217c-workspace-010 finding
 * 5): their count, the settings file and the files beside it counted
 * apart, and the act that settles them, the change that is open, or the
 * next one, committing them while it is open, best in its last code commit
 * before the landing. greenline never commits; while no change is open on
 * the branch HEAD names, the harness hook holds the agent's commit, and in a
 * strict clone pre-commit refuses every commit (J-303, ruling 4; J-304,
 * ruling 2).
 * @param root the repository root
 * @returns the warning, or none where nothing installed differs or git cannot say
 */
export function uncommittedInstallationWarning(root: string): readonly Diagnostic[] {
  const reading = uncommittedInstallation(root);
  if (reading.kind === "unknown") return [];
  const total = reading.workspace.length + reading.outside.length;
  if (total === 0) return [];
  // A personal install commits none of its files: one git lists is one its lines in the exclude file do not name (J-251, ruling 13).
  if (installLayoutOf(root) === "personal")
    return [
      diagnostic(
        GL.installationUncommitted,
        "warning",
        `run 'greenline sync', which names the personal install's files in the clone's exclude file: git status lists ${total} of them; a personal install commits none of its files, and 'greenline init --team' makes it the team's`,
        SETTINGS,
      ),
    ];
  return [
    diagnostic(
      GL.installationUncommitted,
      "warning",
      `commit the ${total} installed file${total === 1 ? "" : "s"} that differ${total === 1 ? "s" : ""} from HEAD while a change is open, the one open now or the next, best in its last code commit before the landing: ${reading.workspace.length} of the practice's own, ${STORE.settings}, and ${reading.outside.length} beside it, which git status lists; greenline never commits; while no change is open on the branch HEAD names, the harness hook holds the agent's commit, and in a strict clone pre-commit refuses every commit`,
      SETTINGS,
    ),
  ];
}

/** The lock's body the codebase's store holds for a digest, where the store stands. */
function lockOf(root: string, pair: Pair, digest: string): string | undefined {
  const store = standingStore(root, pair);
  return store === undefined ? undefined : lockBody(store, digest);
}

/** The installed files that differ from what the settings generate, and the projection's unresolved references. */
function driftDiagnostics(
  root: string,
  io: FileIo,
  manifest: Manifest,
  lock: LockFile,
  installation: Installation,
): readonly Diagnostic[] {
  const found: Diagnostic[] = [];
  const projection = projectionHere(root, manifest, installation, presentHarnesses(root));
  if (projection === undefined) return found;
  const desired = projection.files;
  const snapshot = snapshotWorkspace(root, desired, io, new Set<string>(lock.files.keys()));
  const plan = withBrokenBlockConflicts(
    planManagedFiles({ desired: snapshot.targets, locked: lock.files, disk: snapshot.diskHashes }),
    snapshot,
  );
  for (const entry of plan) {
    if (entry.kind === "create" || entry.kind === "update")
      found.push(
        diagnostic(
          GL.lockStale,
          "error",
          "installed skills or runtime do not match current settings; run greenline sync",
          entry.path,
        ),
      );
    if (entry.kind === "conflict") found.push(entryDiagnostic(entry, snapshot));
    if (entry.kind === "orphan")
      found.push(
        diagnostic(GL.managedOrphan, "warning", "managed file no longer generated", entry.path),
      );
  }
  for (const reference of findBrokenReferences(desired))
    found.push(
      diagnostic(
        GL.skillReference,
        "warning",
        `skill reference '${reference.target}' does not resolve in the projection`,
        reference.file,
      ),
    );
  return found;
}

/**
 * Read each registered connector against this machine, offline: nothing is
 * started or consulted, and a key variable is checked for presence, never
 * read. A disabled connector raises nothing; an enabled one whose
 * executable would not run here, or whose key variable is unset, raises a
 * GL0125 warning that says what to do.
 */
function reportConnectors(
  connectors: ConnectorsConfiguration,
  environment: NodeJS.ProcessEnv,
): ConnectorReport {
  const readiness = connectorReadiness(
    connectors,
    environment,
    process.platform === "win32" ? "win32" : "posix",
  );
  return {
    statuses: readiness.map((item) => item.status),
    diagnostics: readiness.flatMap(readinessDiagnostics),
    text: `connectors\n${readiness.map(readinessLines).join("")}`,
  };
}

function readinessDiagnostics(item: ConnectorReadiness): readonly Diagnostic[] {
  if (item.status.state === "disabled" || !("executable" in item)) return [];
  const { id, executable } = item.status;
  const found: Diagnostic[] = [];
  if (item.executable.state === "not-absolute")
    found.push(
      diagnostic(
        GL.connectorConfiguration,
        "warning",
        `${id} is enabled, but ${item.executable.message}`,
        SETTINGS,
      ),
    );
  if (item.executable.state === "missing")
    found.push(
      diagnostic(
        GL.connectorConfiguration,
        "warning",
        `${id} is enabled, but its executable '${executable}' ${
          executable === id ? "is not on the PATH" : "does not exist or cannot run"
        }; greenline does not install it: install the ${id} command, or name its absolute path with 'greenline connectors enable ${id} --url URL --executable PATH'`,
        SETTINGS,
      ),
    );
  if (!item.key.present)
    found.push(
      diagnostic(
        GL.connectorConfiguration,
        "warning",
        `${id} is enabled, but ${item.key.variable} is not set in this environment; ${id} reads its key from it, and greenline stores no credential`,
      ),
    );
  return found;
}

function readinessLines(item: ConnectorReadiness): string {
  const { id } = item.status;
  if (item.status.state === "disabled" || !("executable" in item))
    return `  ${id}: disabled; nothing is consulted and no process starts ('greenline connectors enable ${id} --url URL' enables it)\n`;
  const executable =
    item.executable.state === "found"
      ? `${item.status.executable} (runs ${item.executable.file})`
      : item.executable.state === "missing"
        ? `${item.status.executable} (not found)`
        : `${item.status.executable} (not an absolute path on this platform)`;
  return (
    `  ${id}: enabled\n` +
    `    endpoint: ${item.status.endpoint}\n` +
    `    executable: ${executable}\n` +
    `    key: ${item.key.variable} ${item.key.present ? "set" : "not set"}\n`
  );
}
