import { rmdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { ok, type Result } from "../../commons/result.ts";
import { planManagedFiles } from "../../core/managed-file.ts";
import { splitManagedBlock } from "../../core/managed-block.ts";
import {
  LOCK_SCHEMA_VERSION,
  lockDigest,
  parseLock,
  serializeLock,
  type LockFile,
} from "../../core/lock.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import { serializeManifest, type Manifest } from "../../core/manifest.ts";
import { mismatchReason, pairAllowsWrite } from "../../core/pair.ts";
import { pairStateHere, standingStore } from "../pairing.ts";
import { savePersonalChoices } from "../settings.ts";
import { detectWorkspaceInterface, interfaceOfferText, syncedSetting } from "../interface.ts";
import {
  CLAUDE_RULES_FILE,
  POLICY_BLOCK_KEY,
  type InstallLayout,
  type LeftOut,
} from "../../core/render.ts";
import {
  installLayoutOf,
  markPersonal,
  projectionHere,
  trackedAmong,
  writeExclude,
} from "../personal.ts";
import { readRepositoryManifest, rosterOf } from "../repository-state.ts";
import { findGitRoot, lockBody, settingsPath } from "../store.ts";
import { applyFilePlan, type FileMutation } from "../fs/apply.ts";
import { createNodeFileIo, type FileIo } from "../fs/io.ts";
import { snapshotWorkspace } from "../workspace.ts";
import { CLAUDE_LOCAL_ADAPTER, jsonAdapterAt, withoutGreenline } from "../../core/adapters.ts";
import { gitHooksState, hooksReport, presentHarnesses, registerGitHooks } from "../hooks.ts";
import type { RunRequest } from "./args.ts";
import { GL, diagnostic, noRepositoryMessage, type EffectJson } from "./output.ts";
import { type CliEnvironment, envRead } from "./command-environment.ts";
import { uncommittedInstallationWarning } from "./diagnosis.ts";
import { type CommandOutcome, fail, contractDiagnostics, succeed } from "./command-outcome.ts";
import {
  withBrokenBlockConflicts,
  blockedConflicts,
  blockedSummary,
  entryDiagnostic,
  planExecution,
  buildLock,
  configWrite,
  installStore,
  unknownForceDiagnostics,
} from "./install-plan.ts";
import { lockPlace, STORE } from "../../core/store.ts";

/** Reconcile installed output under its ownership and force-write rules. */
export function runSync(request: RunRequest, env: CliEnvironment): CommandOutcome {
  const io: FileIo = createNodeFileIo();
  const root = findGitRoot(env.cwd);
  if (root === undefined) {
    return fail([diagnostic(GL.notGitRepository, "error", noRepositoryMessage("sync"))]);
  }
  if (envRead(io, settingsPath(root)) === undefined) {
    return fail([
      diagnostic(
        GL.manifestMissing,
        "error",
        "not a greenline workspace; run 'greenline init' first",
        STORE.settings,
      ),
    ]);
  }
  const manifestResult = readRepositoryManifest(root, io, rosterOf(env.installation));
  if (manifestResult._tag === "err") {
    return fail(
      contractDiagnostics(
        GL.manifestInvalid,
        manifestResult.error.issues,
        manifestResult.error.source,
      ),
    );
  }
  // The interface block follows the detection until the owner confirms it (J-123 S1).
  const current = manifestResult.value;
  const detected = syncedSetting(current.interface, detectWorkspaceInterface(root));
  if (JSON.stringify(detected) === JSON.stringify(current.interface))
    return reconcileWorkspace(root, io, env, request, { manifest: current });
  const outcome = reconcileWorkspace(root, io, env, request, {
    manifest: { ...current, interface: detected },
  });
  const offer = interfaceOfferText(root, detected);
  return outcome.ok && offer !== ""
    ? { ...outcome, text: `${outcome.text ?? ""}${offer}` }
    : outcome;
}

/** What one reconciliation changes beyond rendering the installed choices. */
export interface Reconciliation {
  /**
   * The settings the projection renders; `.greenline.json` is written from
   * them with the version and the lock's digest this run gives, and the
   * person's choices among them are saved in the home where they moved.
   */
  readonly manifest: Manifest;
  /**
   * Generated paths the change stops installing: each is removed when its
   * bytes are still the lock's, and refused when edited unless
   * `--force-managed` names it. Other orphans keep sync's rule.
   */
  readonly retired?: ReadonlySet<string>;
  /**
   * The layout to write (J-251): the clone's own by default; the team's
   * from a personal install, which `init --team` asks for, takes greenline's
   * lines out of the exclude file and the mark out of the clone's
   * configuration once the files stand.
   */
  readonly layout?: InstallLayout;
}

/**
 * The words that name a harness a personal install leaves out (J-251, ruling 10).
 * @param left the harness and the tracked file that stops it
 * @returns the line, unindented
 */
export function leftOutLine(left: LeftOut): string {
  return `left out: ${left.harness}, since the repository tracks ${left.tracked}, which its install would write, and a personal install changes no tracked file; it installs with the team's install, 'greenline init --team'`;
}

/** The lock's text a paired install's store holds for its digest; undefined where it holds none. */
function heldLock(root: string, manifest: Manifest): string | undefined {
  if (manifest.pair === undefined || manifest.lock === undefined) return undefined;
  const store = standingStore(root, manifest.pair);
  return store === undefined ? undefined : lockBody(store, manifest.lock);
}

/**
 * The write planner every managed change goes through: render the
 * settings, classify each path against the lock and the disk, refuse
 * unforced conflicts, then, for a paired install, make the store where it
 * does not stand and commit the new lock's body there, and apply the writes,
 * the removals and `.greenline.json` naming that lock as one transactional
 * plan. The lock is committed first, so `.greenline.json` never names a
 * lock the artifacts do not hold. A pair in a mismatch is declined before
 * anything is written (N-77, section 7, statement 3); an unpaired install
 * keeps no lock, so its ownership is read from the disk at each run.
 */
export function reconcileWorkspace(
  root: string,
  io: FileIo,
  env: CliEnvironment,
  request: { readonly dryRun: boolean; readonly forceManaged: readonly string[] },
  change: Reconciliation,
): CommandOutcome {
  const pair = change.manifest.pair;
  const state = pairStateHere(root, change.manifest);
  if (!pairAllowsWrite(state))
    return fail([
      diagnostic(
        GL.manifestInvalid,
        "error",
        `the pair does not verify: ${mismatchReason(pair)}; greenline declines its own write, and 'greenline unpair' then 'greenline init' makes a new pair`,
        STORE.settings,
      ),
    ]);
  const lockText = heldLock(root, change.manifest);
  // Sync is the recovery verb for a lock the artifacts do not hold: ownership
  // is unknown, so classification runs with an empty locked map and
  // disk-conflict detection keeps guarding user files, then a fresh lock is
  // committed. Any lock that is held but does not parse fails closed.
  const recoveryWarning =
    pair === undefined
      ? [
          diagnostic(
            GL.lockMissing,
            "warning",
            "this install is unpaired, so no store holds its lock and ownership is read from the disk; run 'greenline init' to pair it",
            STORE.settings,
          ),
        ]
      : lockText === undefined
        ? [
            diagnostic(
              GL.lockMissing,
              "warning",
              "the artifacts hold no lock for this workspace; ownership is unknown, so managed output is being rebuilt and the lock rewritten",
              STORE.settings,
            ),
          ]
        : [];
  const emptyLock: LockFile = {
    schemaVersion: LOCK_SCHEMA_VERSION,
    cliVersion: env.version,
    installationRevision: env.installation.revision,
    sources: env.installation.sources,
    files: new Map<string, string>(),
  };
  const lockSource = lockPlace(change.manifest.lock ?? "");
  const heldResult: Result<LockFile, ContractParseFailed> =
    lockText === undefined ? ok(emptyLock) : parseLock(lockText, lockSource);
  // A held lock that does not read, an earlier schema among them, is rebuilt as a missing one is,
  // since the artifacts keep every lock they held and no command deletes one (J-248, ruling 6).
  const unreadWarning =
    heldResult._tag === "err"
      ? [
          diagnostic(
            GL.lockInvalid,
            "warning",
            `the lock the artifacts hold does not read (${heldResult.error.issues.map((issue) => issue.message).join("; ")}); ownership is unknown, so managed output is being rebuilt and the lock rewritten`,
            STORE.settings,
          ),
        ]
      : [];
  const held: LockFile = heldResult._tag === "ok" ? heldResult.value : emptyLock;
  const current = installLayoutOf(root);
  const layout = change.layout ?? current;
  const projection = projectionHere(
    root,
    change.manifest,
    env.installation,
    presentHarnesses(root),
    layout,
  );
  if (projection === undefined)
    return fail([
      diagnostic(
        GL.ioFailure,
        "error",
        "git cannot say which files the repository tracks, and a personal install writes none of them; run the command again where git runs",
      ),
    ]);
  const desired = projection.files;
  const snapshot = snapshotWorkspace(root, desired, io, new Set<string>(held.files.keys()));
  if (snapshot.overridePresent) {
    return fail([
      diagnostic(
        GL.overridePresent,
        "error",
        "AGENTS.override.md would shadow the managed policy; remove it and re-run",
        "AGENTS.override.md",
      ),
    ]);
  }

  const plan = withBrokenBlockConflicts(
    planManagedFiles({
      desired: snapshot.targets,
      locked: held.files,
      disk: snapshot.diskHashes,
    }),
    snapshot,
  );
  const unknownForce = unknownForceDiagnostics(plan, request.forceManaged);
  if (unknownForce.length > 0) return fail(unknownForce);
  const blocked = blockedConflicts(plan, request.forceManaged, snapshot.targets);
  // A dry run previews the plan (conflicts included) instead of failing.
  if (!request.dryRun && blocked.length > 0) {
    return fail([
      diagnostic(GL.syncBlockedByConflicts, "error", blockedSummary(blocked, snapshot)),
      ...blocked.map((entry) => entryDiagnostic(entry, snapshot)),
    ]);
  }

  const forced = new Set(request.forceManaged);
  const retiring = plan
    .filter((entry) => entry.kind === "orphan" && change.retired?.has(entry.path) === true)
    .map((entry) => entry.path);
  const unedited = new Set(
    retiring.filter((path) => held.files.get(path) === snapshot.diskHashes.get(path)),
  );
  const edited = retiring.filter((path) => !unedited.has(path) && !forced.has(path));
  const editedReason =
    "user-modified file differs from the lock; this change no longer installs it";
  if (!request.dryRun && edited.length > 0) {
    return fail([
      diagnostic(
        GL.syncBlockedByConflicts,
        "error",
        "installed files were edited after greenline wrote them; move the edits, or re-run with --force-managed <path> to remove them",
      ),
      ...edited.map((path) => diagnostic(GL.managedConflict, "error", editedReason, path)),
    ]);
  }
  const removing = new Set([...forced, ...unedited]);
  const execution = planExecution(plan, snapshot.targets, [...removing]);
  const retainedOrphans = new Map<string, string>();
  for (const entry of plan) {
    if (entry.kind !== "orphan" || removing.has(entry.path)) continue;
    const hash = held.files.get(entry.path);
    if (hash !== undefined) retainedOrphans.set(entry.path, hash);
  }
  const built = buildLock(
    desired,
    snapshot.targets,
    env.version,
    env.installation.sources,
    env.installation.revision,
    retainedOrphans,
  );
  const newLock = serializeLock(built);
  const lock = { body: newLock, digest: lockDigest(newLock) };
  const manifest: Manifest = { ...change.manifest, version: env.version, lock: lock.digest };
  const manifestWrite = configWrite(
    settingsPath(root),
    serializeManifest(manifest),
    snapshot.manifestText,
  );
  const removals: FileMutation[] = [];
  const removedFiles: string[] = [];
  for (const path of execution.removals) {
    const fullPath = join(root, path);
    const read = io.read(fullPath);
    if (read._tag === "err") {
      if (read.error.step === "absent") continue;
      return fail([diagnostic(GL.ioFailure, "error", read.error.message, path)]);
    }
    const kept = ownedRemoval(path, read.value);
    if (kept === undefined) removedFiles.push(path);
    removals.push(
      kept === undefined ? { path: fullPath, remove: true } : { path: fullPath, content: kept },
    );
  }
  const writes: FileMutation[] = [
    ...execution.writes.map((entry) => ({
      path: join(root, entry.path),
      content: entry.content,
      executable: entry.executable,
    })),
    ...removals,
    { path: manifestWrite.path, content: manifestWrite.content },
  ];
  // A retired path reads as its removal, or as the conflict an edit makes of it.
  const retiredEffect = (effect: EffectJson): EffectJson =>
    effect.kind !== "orphan" || !retiring.includes(effect.path)
      ? effect
      : removing.has(effect.path)
        ? { kind: "remove", path: effect.path }
        : { kind: "conflict", path: effect.path, reason: editedReason };
  const effects = [
    ...(manifestWrite.effect.kind === "unchanged" ? [] : [manifestWrite.effect]),
    ...execution.effects.filter((entry) => entry.kind !== "unchanged").map(retiredEffect),
  ];
  const diagnostics = [...recoveryWarning, ...unreadWarning];
  const personal =
    layout === "personal" ? { personal: { leftOut: projection.leftOut } } : undefined;

  if (request.dryRun) {
    return {
      ...succeed(effects, diagnostics),
      hooks: hooksReport(manifest, desired, gitHooksState(root, manifest.hooks)),
      ...personal,
    };
  }
  if (layout === "personal") {
    // A personal install changes no tracked byte (J-251, ruling 10): a file the team came to track is refused, never written.
    // `.greenline.json` among them: a pull can bring the team's over an excluded one (J-251, ruling 2).
    const touched = writes.map((write) => relative(root, write.path).split(sep).join("/"));
    const tracked = trackedAmong(root, touched);
    const named = tracked === undefined ? touched : [...tracked];
    if (tracked === undefined || named.length > 0)
      return fail([
        diagnostic(
          GL.syncBlockedByConflicts,
          "error",
          tracked === undefined
            ? "git cannot say which files the repository tracks, and a personal install writes none of them; run the command again where git runs"
            : "a personal install changes no tracked file, and the repository tracks files this run would change; leave them to the team's install, 'greenline init --team'",
        ),
        ...(tracked === undefined
          ? []
          : named.map((path) =>
              diagnostic(GL.managedConflict, "error", "the repository tracks this file", path),
            )),
      ]);
    // greenline's lines in the exclude file before any file, so git status never lists one (J-251, ruling 11).
    const excluded = writeExclude(root, [STORE.settings, ...built.files.keys()]);
    if (excluded._tag === "err")
      return fail([diagnostic(GL.ioFailure, "error", excluded.error.message)]);
  }
  // The store and the lock before the files, so `.greenline.json` names a lock the artifacts hold.
  let store: string | undefined;
  if (pair !== undefined) {
    const installed = installStore(root, pair, lock, env);
    if (installed.kind === "refused") return fail([installed.diagnostic], effects);
    store = installed.store;
  }
  const applied = applyFilePlan(writes, io);
  if (applied._tag === "err") {
    return fail([diagnostic(GL.ioFailure, "error", applied.error.message, applied.error.path)]);
  }
  env.afterInstallWrite?.("files");
  // The person's choices among the settings go to the home, as `connectors enable --executable` sets one.
  const saved = savePersonalChoices(manifest);
  if (saved._tag === "err")
    return fail([diagnostic(GL.ioFailure, "error", saved.error.message)], effects);
  removeEmptiedSkillDirectories(root, removedFiles);
  removeEmptiedPracticeFolders(root, removedFiles);
  // The team's layout from a personal one: greenline's lines and the mark go once the team's files stand (J-251, ruling 14).
  if (layout === "team" && current === "personal") {
    const excluded = writeExclude(root, []);
    if (excluded._tag === "err")
      return fail([diagnostic(GL.ioFailure, "error", excluded.error.message)], effects);
    const unmarked = markPersonal(root, false);
    if (unmarked._tag === "err")
      return fail([diagnostic(GL.ioFailure, "error", unmarked.error.message)], effects);
  }
  // A clone carries no registration, so sync registers the hooks where the settings want them.
  const git = registerGitHooks(root, manifest.hooks);
  env.afterInstallWrite?.("registration");
  // What it wrote and git does not hold, named with the act that settles it; greenline never commits (J-229 S1).
  const outcome: CommandOutcome = {
    ...succeed(effects, [...diagnostics, ...uncommittedInstallationWarning(root)]),
    hooks: hooksReport(manifest, desired, git),
    ...personal,
  };
  return store === undefined ? outcome : { ...outcome, store };
}

/** The files of a harness's own wiring a removal may leave a folder empty of: dsh's hook file and a personal install's Claude Code files. */
const PRACTICE_FILES: readonly string[] = [
  STORE.dshHooks,
  CLAUDE_RULES_FILE,
  CLAUDE_LOCAL_ADAPTER.path,
];

/**
 * The folders a removal emptied of the practice's own wiring, removed up to
 * the root: no greenline folder stands in the project (J-250, ruling 21),
 * and a personal install leaves no folder it made (J-251); a folder still
 * holding anything of the owner's stays.
 * @param root the repository root
 * @param removed the paths removed
 */
export function removeEmptiedPracticeFolders(root: string, removed: readonly string[]): void {
  for (const path of removed) {
    if (!PRACTICE_FILES.includes(path)) continue;
    for (let folder = dirname(path); folder !== "."; folder = dirname(folder)) {
      try {
        rmdirSync(join(root, folder));
      } catch {
        // Not empty, or already gone: every folder above it stays too.
        break;
      }
    }
  }
}

/**
 * What a managed file keeps once greenline's part of it is taken out: a
 * harness configuration keeps the owner's entries, a file with a managed
 * block keeps the owner's lines around it; undefined where nothing of the
 * owner's is left, so the file is removed.
 * @param path the file's path from the root
 * @param text the file's bytes
 * @returns the bytes kept, or undefined to remove the file
 */
export function ownedRemoval(path: string, text: string): string | undefined {
  const adapter = jsonAdapterAt(path);
  if (adapter !== undefined) return withoutGreenline(adapter, text);
  const split = splitManagedBlock(text, POLICY_BLOCK_KEY);
  const userBytes = `${split.head}${split.tail}`;
  return split.block === undefined || userBytes.trim() === "" ? undefined : userBytes;
}

/** The harness directories whose per-skill directories greenline creates. */
const SKILL_ROOTS: readonly string[] = [".agents/skills", ".claude/skills"];

/**
 * The directories a removal emptied inside an installed skill, removed with
 * it: each removed skill file's directory and its parents, up to and
 * including the skill's own directory under a harness's skills root. A
 * directory still holding anything, a file the owner added among them, stays,
 * and so does the skills root itself.
 */
export function removeEmptiedSkillDirectories(root: string, removed: readonly string[]): void {
  for (const path of removed) {
    const parts = path.split("/");
    if (parts.length < 4 || !SKILL_ROOTS.includes(parts.slice(0, 2).join("/"))) continue;
    for (let depth = parts.length - 1; depth >= 3; depth -= 1) {
      try {
        rmdirSync(join(root, ...parts.slice(0, depth)));
      } catch {
        // Not empty, or already gone: every directory above it stays too.
        break;
      }
    }
  }
}
