import { sha256Hex } from "../../commons/hash.ts";
import type { Pair } from "../../core/pair.ts";
import { commitInstall } from "../pairing.ts";
import { openStore } from "../store.ts";
import type { CliEnvironment } from "./command-environment.ts";
import {
  type FileTarget,
  type LockFileMap,
  type ManagedPlanEntry,
  UNMANAGED_OCCUPANT,
} from "../../core/managed-file.ts";
import { LOCK_SCHEMA_VERSION, type LockFile } from "../../core/lock.ts";
import { type DesiredFile } from "../../core/render.ts";
import { type WorkspaceSnapshot } from "../workspace.ts";
import { GL, diagnostic, type Diagnostic, type EffectJson } from "./output.ts";

/** Record desired owned bytes and retain hashes for unresolved orphans. */
export function buildLock(
  desired: readonly DesiredFile[],
  targets: ReadonlyMap<string, FileTarget>,
  version: string,
  sources: readonly { readonly name: string; readonly repo: string; readonly commit: string }[],
  installationRevision: string,
  retained: LockFileMap = new Map<string, string>(),
): LockFile {
  // Retained entries carry still-unresolved orphans forward so ownership
  // is lost only when the orphan is force-removed or disappears from disk.
  const files = new Map<string, string>(retained);
  for (const file of desired) {
    const target = targets.get(file.path);
    if (target === undefined) continue; // broken block: nothing we own yet
    files.set(file.path, sha256Hex(target.owned));
  }
  return {
    schemaVersion: LOCK_SCHEMA_VERSION,
    cliVersion: version,
    installationRevision,
    sources,
    files,
  };
}

/** Append conflict entries for paths whose block markers broke. */
export function withBrokenBlockConflicts(
  plan: readonly ManagedPlanEntry[],
  snapshot: WorkspaceSnapshot,
): readonly ManagedPlanEntry[] {
  const entries: ManagedPlanEntry[] = [...plan];
  for (const [path, issues] of snapshot.blockFailures) {
    entries.push({
      kind: "conflict",
      path,
      reason: `broken managed block markers: ${issues.join("; ")}`,
    });
  }
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A plan may be applied only when every conflict is force-covered. */
export function blockedConflicts(
  plan: readonly ManagedPlanEntry[],
  forceManaged: readonly string[],
  targets: ReadonlyMap<string, FileTarget>,
): readonly ManagedPlanEntry[] {
  const forced = new Set(forceManaged);
  return plan.filter(
    (entry) => entry.kind === "conflict" && (!forced.has(entry.path) || !targets.has(entry.path)),
  );
}

/** Distinguish broken managed markers from other ownership conflicts. */
export function entryDiagnostic(entry: ManagedPlanEntry, snapshot: WorkspaceSnapshot): Diagnostic {
  const code = snapshot.blockFailures.has(entry.path) ? GL.brokenBlock : GL.managedConflict;
  return diagnostic(code, "error", entry.reason ?? "conflict", entry.path);
}

/**
 * The summary line for a blocked run. Broken markers (GL0108) have no
 * owned region to overwrite, so --force-managed can never clear them;
 * the guidance must say so instead of pointing at a flag that no-ops.
 */
export function blockedSummary(
  blocked: readonly ManagedPlanEntry[],
  snapshot: WorkspaceSnapshot,
): string {
  const base =
    "managed paths are occupied or modified; re-run with --force-managed <path> to overwrite them";
  if (blocked.some((entry) => snapshot.blockFailures.has(entry.path))) {
    return `${base}; broken block markers cannot be forced: repair the markers or delete the file, then re-run`;
  }
  return base;
}

/**
 * The paths init forces (J-281, ruling 2): those `--force-managed` names,
 * and under `--force-managed-all` every planned path a conflict blocks that
 * has a target to write. A broken block has none, so it stays blocked. A
 * forced path is written as `--force-managed <path>` writes it: a whole file
 * whole, a shared file's block or entries merged beside the owner's text.
 * Nothing of an earlier release is read.
 * @param plan the plan
 * @param targets the composed targets
 * @param forceManaged the paths `--force-managed` names
 * @param all whether `--force-managed-all` was given
 * @returns the paths forced, each once
 */
export function forcedPaths(
  plan: readonly ManagedPlanEntry[],
  targets: ReadonlyMap<string, FileTarget>,
  forceManaged: readonly string[],
  all: boolean,
): readonly string[] {
  if (!all) return forceManaged;
  const conflicts = plan
    .filter((entry) => entry.kind === "conflict" && targets.has(entry.path))
    .map((entry) => entry.path);
  return [...new Set([...forceManaged, ...conflicts])];
}

/**
 * Init's summary line for a blocked run (J-281, ruling 3): where every
 * conflict is a file greenline did not write on a path it plans, the line
 * names `--force-managed-all` beside `--force-managed <path>` and says what
 * forcing keeps; any other conflict keeps the summary sync gives.
 * @param blocked the conflicts no force covers
 * @param snapshot the workspace's snapshot
 * @returns the GL0107 line
 */
export function initBlockedSummary(
  blocked: readonly ManagedPlanEntry[],
  snapshot: WorkspaceSnapshot,
): string {
  const unmanaged = blocked.every(
    (entry) => entry.reason === UNMANAGED_OCCUPANT && !snapshot.blockFailures.has(entry.path),
  );
  return unmanaged
    ? "managed paths are occupied by files greenline did not write; re-run with --force-managed-all to take every one, or --force-managed <path> for one: a whole file is overwritten, and AGENTS.md, CLAUDE.md and a harness's settings keep your text outside greenline's block and entries"
    : blockedSummary(blocked, snapshot);
}

interface PlanExecution {
  readonly writes: readonly { path: string; content: string; executable: boolean }[];
  readonly effects: readonly EffectJson[];
  readonly removals: readonly string[];
}

/**
 * Translate a plan into writes, effects, and (forced) removals.
 * Conflicts are never written unless --force-managed names them;
 * orphans are reported and removed only when forced.
 */
export function planExecution(
  plan: readonly ManagedPlanEntry[],
  targets: ReadonlyMap<string, FileTarget>,
  forceManaged: readonly string[],
): PlanExecution {
  const writes: { path: string; content: string; executable: boolean }[] = [];
  const effects: EffectJson[] = [];
  const removals: string[] = [];
  const forced = new Set(forceManaged);
  for (const entry of plan) {
    switch (entry.kind) {
      case "create":
      case "update": {
        const target = targets.get(entry.path);
        if (target === undefined) break; // unreachable; keep defensive
        writes.push({
          path: entry.path,
          content: target.text,
          executable: target.executable === true,
        });
        effects.push({ kind: entry.kind, path: entry.path });
        break;
      }
      case "unchanged":
        effects.push({ kind: "unchanged", path: entry.path });
        break;
      case "conflict": {
        effects.push({ kind: "conflict", path: entry.path, reason: entry.reason ?? "" });
        if (forced.has(entry.path)) {
          const target = targets.get(entry.path);
          if (target !== undefined) {
            writes.push({
              path: entry.path,
              content: target.text,
              executable: target.executable === true,
            });
          }
        }
        break;
      }
      case "orphan":
        effects.push({ kind: "orphan", path: entry.path });
        if (forced.has(entry.path)) removals.push(entry.path);
        break;
    }
  }
  return { writes, effects, removals };
}

export function unknownForceDiagnostics(
  plan: readonly ManagedPlanEntry[],
  forceManaged: readonly string[],
): readonly Diagnostic[] {
  const known = new Set(plan.map((entry) => entry.path));
  return forceManaged
    .filter((path) => !known.has(path))
    .map((path) =>
      diagnostic(
        GL.unknownForceTarget,
        "error",
        `--force-managed names a path the plan does not cover: '${path}'`,
        path,
      ),
    );
}

/** A config file's planned write, deduplicated against its current bytes. */
interface ConfigWrite {
  readonly path: string;
  readonly content: string;
  readonly effect: EffectJson;
}

export function configWrite(
  path: string,
  content: string,
  existing: string | undefined,
): ConfigWrite {
  if (existing === content) {
    return { path, content, effect: { kind: "unchanged", path } };
  }
  return {
    path,
    content,
    effect: existing === undefined ? { kind: "create", path } : { kind: "update", path },
  };
}

/**
 * The install's store (steps two and three, J-248, ruling 11): the
 * codebase's store with its first commit built from the pair's id, then the
 * lock's body under its digest, the pairing file and the format number
 * committed on the artifacts' `main`, each step reported to the test's seam
 * after it is written. Run again on what a stop left, it finishes the same.
 * @param root the workspace's root
 * @param pair the pair `.greenline.json` carries
 * @param lock the lock's body and its digest
 * @param env the environment, with the seam a test stops the install at
 * @returns the store's folder, or the diagnostic naming why git refused
 */
export function installStore(
  root: string,
  pair: Pair,
  lock: { readonly body: string; readonly digest: string },
  env: CliEnvironment,
): StoreInstalled {
  const unavailable = (store: string, message: string): StoreInstalled => ({
    kind: "refused",
    diagnostic: diagnostic(
      GL.ioFailure,
      "error",
      `the artifacts' store at ${store} could not be written: ${message}; run 'greenline sync' to finish the install`,
    ),
  });
  const store = openStore(root, pair);
  if (store._tag === "err") return unavailable(store.error.store, store.error.message);
  env.afterInstallWrite?.("store");
  const committed = commitInstall(store.value, pair, lock);
  if (committed._tag === "err") return unavailable(store.value, committed.error.message);
  env.afterInstallWrite?.("lock");
  return { kind: "installed", store: store.value };
}

/** The install's store written, or the diagnostic that names why git refused. */
export type StoreInstalled =
  | { readonly kind: "installed"; readonly store: string }
  | { readonly kind: "refused"; readonly diagnostic: Diagnostic };
