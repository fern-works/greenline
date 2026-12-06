import { join } from "node:path";
import { serializeManifest } from "../../core/manifest.ts";
import { STORE } from "../../core/store.ts";
import { applyFilePlan, type FileMutation } from "../fs/apply.ts";
import { atomicWriteFile, createNodeFileIo, type FileIo } from "../fs/io.ts";
import { presentHarnesses, registerGitHooks } from "../hooks.ts";
import { standingStore } from "../pairing.ts";
import {
  installLayoutOf,
  markPersonal,
  projectionHere,
  trackedAmong,
  writeExclude,
} from "../personal.ts";
import { readRepositoryManifest, rosterOf } from "../repository-state.ts";
import { storedLock } from "../settings.ts";
import { findGitRoot, settingsPath, storeFolderOf } from "../store.ts";
import { snapshotWorkspace } from "../workspace.ts";
import type { RunRequest } from "./args.ts";
import { envRead, type CliEnvironment } from "./command-environment.ts";
import { contractDiagnostics, fail, succeed, type CommandOutcome } from "./command-outcome.ts";
import { buildLock } from "./install-plan.ts";
import { GL, diagnostic, noRepositoryMessage, type Diagnostic, type EffectJson } from "./output.ts";
import {
  ownedRemoval,
  removeEmptiedPracticeFolders,
  removeEmptiedSkillDirectories,
} from "./sync.ts";

/*
 * `greenline remove` and `greenline unpair` (J-248, rulings 5 and 6; N-77,
 * section 7, statement 6, and section 8, statement 3). The removal takes the
 * practice out of a project and leaves a project `init` installs again: it
 * deletes what the lock lists, the block and `.greenline.json`, takes
 * greenline's entries out of the harness wiring and unregisters the git
 * hooks. A file the owner edited is listed and left. The owner commits the
 * result, and the artifacts stay where `remove` prints. The unpairing takes
 * the pair out of `.greenline.json`, so a template ships unpaired and the
 * first `init` in a copy creates its own pair.
 */

/** The workspace's root and settings a removal or an unpairing acts on, or the refusal before any read. */
function installed(
  env: CliEnvironment,
  io: FileIo,
  command: "remove" | "unpair",
): { root: string } | { refused: CommandOutcome } {
  const root = findGitRoot(env.cwd);
  if (root === undefined)
    return {
      refused: fail([diagnostic(GL.notGitRepository, "error", noRepositoryMessage(command))]),
    };
  if (envRead(io, settingsPath(root)) === undefined)
    return {
      refused: fail([
        diagnostic(
          GL.manifestMissing,
          "error",
          "not a greenline workspace; nothing is installed here",
          STORE.settings,
        ),
      ]),
    };
  return { root };
}

/**
 * Remove the practice from the project. Each file the lock lists is taken
 * out where its bytes are still greenline's, its block or its hook entries
 * alone where the owner's lines stand beside them, and listed and left
 * where the owner edited it. Without a lock the artifacts hold, what the
 * settings generate stands in for it, so an unedited file is still known.
 * @param request the request, a dry run among its flags
 * @param env where it runs
 * @returns what was removed and left, and where the artifacts are
 */
export function runRemove(request: RunRequest, env: CliEnvironment): CommandOutcome {
  const io = createNodeFileIo();
  const workspace = installed(env, io, "remove");
  if ("refused" in workspace) return workspace.refused;
  const root = workspace.root;
  const manifest = readRepositoryManifest(root, io, rosterOf(env.installation));
  if (manifest._tag === "err")
    return fail(
      contractDiagnostics(GL.manifestInvalid, manifest.error.issues, manifest.error.source),
    );
  const layout = installLayoutOf(root);
  const projection = projectionHere(
    root,
    manifest.value,
    env.installation,
    presentHarnesses(root),
    layout,
  );
  if (projection === undefined)
    return fail([
      diagnostic(
        GL.ioFailure,
        "error",
        "git cannot say which files the repository tracks, and a personal install's removal changes none of them; run the command again where git runs",
      ),
    ]);
  const desired = projection.files;
  const held = storedLock(root, manifest.value);
  const generated = snapshotWorkspace(root, desired, io, new Set<string>());
  const owned =
    held?.files ??
    buildLock(
      desired,
      generated.targets,
      env.version,
      env.installation.sources,
      env.installation.revision,
    ).files;
  const snapshot = snapshotWorkspace(root, desired, io, new Set(owned.keys()));
  // A personal install's removal changes no tracked file, one the team came to track among them (J-251, ruling 10).
  const ownedPaths = [...owned.keys(), STORE.settings];
  const tracked =
    layout === "personal" ? (trackedAmong(root, ownedPaths) ?? new Set(ownedPaths)) : new Set();
  const removals: FileMutation[] = [];
  const removed: string[] = [];
  const effects: EffectJson[] = [];
  const left: Diagnostic[] = [];
  for (const [path, hash] of [...owned].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const disk = snapshot.diskHashes.get(path);
    // A file gone, or one that holds nothing of greenline's any more, has nothing to take out.
    if (disk === undefined) continue;
    if (tracked.has(path)) {
      const reason =
        "the repository tracks this file, and a personal install's removal changes no tracked file, so it is left";
      effects.push({ kind: "conflict", path, reason });
      left.push(diagnostic(GL.managedOrphan, "warning", reason, path));
      continue;
    }
    if (disk !== hash) {
      const reason = "the owner edited this file after greenline wrote it, so it is left";
      effects.push({ kind: "conflict", path, reason });
      left.push(diagnostic(GL.managedOrphan, "warning", reason, path));
      continue;
    }
    const read = io.read(join(root, path));
    if (read._tag === "err") continue;
    const kept = ownedRemoval(path, read.value);
    if (kept === undefined) removed.push(path);
    removals.push(
      kept === undefined
        ? { path: join(root, path), remove: true }
        : { path: join(root, path), content: kept },
    );
    effects.push(kept === undefined ? { kind: "remove", path } : { kind: "update", path });
  }
  if (tracked.has(STORE.settings)) {
    const reason =
      "the repository tracks this file, and a personal install's removal changes no tracked file, so it is left";
    effects.push({ kind: "conflict", path: STORE.settings, reason });
    left.push(diagnostic(GL.managedOrphan, "warning", reason, STORE.settings));
  } else {
    removals.push({ path: settingsPath(root), remove: true });
    effects.push({ kind: "remove", path: STORE.settings });
  }
  const store =
    manifest.value.pair === undefined
      ? undefined
      : (standingStore(root, manifest.value.pair) ??
        storeFolderOf(root, manifest.value.pair.signature));
  const outcome = (base: CommandOutcome): CommandOutcome =>
    store === undefined ? base : { ...base, store };
  if (request.dryRun) return outcome(succeed(effects, left));
  // The registration goes first, while `.greenline.json` still names the install, so a stop
  // between the two leaves a project a second `remove` still finds.
  const git = registerGitHooks(root, { ...manifest.value.hooks, git: false });
  if (git.state === "absent")
    return fail([
      diagnostic(GL.ioFailure, "error", `the git hooks stay registered: ${git.reason}`),
    ]);
  const applied = applyFilePlan(removals, io);
  if (applied._tag === "err")
    return fail([diagnostic(GL.ioFailure, "error", applied.error.message, applied.error.path)]);
  removeEmptiedSkillDirectories(root, removed);
  removeEmptiedPracticeFolders(root, removed);
  // greenline's lines in the exclude file and the mark go last, so no file stands unexcluded between (J-251, ruling 11).
  if (layout === "personal") {
    const excluded = writeExclude(root, []);
    if (excluded._tag === "err")
      return fail([diagnostic(GL.ioFailure, "error", excluded.error.message)], effects);
    const unmarked = markPersonal(root, false);
    if (unmarked._tag === "err")
      return fail([diagnostic(GL.ioFailure, "error", unmarked.error.message)], effects);
  }
  return outcome(succeed(effects, left));
}

/**
 * Take the pair out of `.greenline.json`; an install already unpaired is
 * left as it stands. The store stays, and the text names where.
 * @param env where it runs
 * @returns the settings file's update, or nothing where no pair stood
 */
export function runUnpair(env: CliEnvironment): CommandOutcome {
  const io = createNodeFileIo();
  const workspace = installed(env, io, "unpair");
  if ("refused" in workspace) return workspace.refused;
  const root = workspace.root;
  const manifest = readRepositoryManifest(root, io, rosterOf(env.installation));
  if (manifest._tag === "err")
    return fail(
      contractDiagnostics(GL.manifestInvalid, manifest.error.issues, manifest.error.source),
    );
  const pair = manifest.value.pair;
  if (pair === undefined)
    return { ...succeed([]), text: `  ${STORE.settings} carries no pair already\n` };
  const written = atomicWriteFile(
    settingsPath(root),
    serializeManifest({ ...manifest.value, pair: undefined }),
  );
  if (written._tag === "err")
    return fail([diagnostic(GL.ioFailure, "error", written.error.message, STORE.settings)]);
  return {
    ...succeed([{ kind: "update", path: STORE.settings }]),
    store: storeFolderOf(root, pair.signature),
    text: `  the pair is out of ${STORE.settings}; the first 'greenline init' in a copy creates its own, and the store stays\n`,
  };
}
