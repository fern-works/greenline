import { randomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { planManagedFiles } from "../../core/managed-file.ts";
import { lockDigest, serializeLock } from "../../core/lock.ts";
import {
  HOOKS_ON,
  NO_PROCEED,
  serializeManifest,
  SETTINGS_FORMAT,
  type Manifest,
  type TargetName,
} from "../../core/manifest.ts";
import { makePair } from "../../core/pair.ts";
import { installedPlaces, STORE } from "../../core/store.ts";
import { CLAUDE_RULES_FILE } from "../../core/render.ts";
import { readRepositoryManifest, rosterOf } from "../repository-state.ts";
import {
  installLayoutOf,
  markPersonal,
  projectionHere,
  trackedAmong,
  writeExclude,
} from "../personal.ts";
import { storedLock } from "../settings.ts";
import { initRepository } from "../git.ts";
import { readGit, uncommittedInstallation } from "../code-tree.ts";
import { findGitRoot, greenlineHome, homeInsideRepository, settingsPath } from "../store.ts";
import { applyFilePlan } from "../fs/apply.ts";
import { createNodeFileIo, type FileIo } from "../fs/io.ts";
import { leftOutLine, reconcileWorkspace } from "./sync.ts";
import { snapshotWorkspace } from "../workspace.ts";
import { optInLines, renderHooksText } from "../../core/adapters.ts";
import { proposedChecks } from "../../core/checks.ts";
import { detectedSetting, detectWorkspaceInterface, interfaceOfferText } from "../interface.ts";
import {
  gitHooksState,
  hooksReport,
  presentHarnesses,
  projectFiles,
  registerGitHooks,
} from "../hooks.ts";
import type { RunRequest } from "./args.ts";
import type { PromptChoice } from "./prompt.ts";
import { GL, diagnostic, type Diagnostic } from "./output.ts";
import { type CliEnvironment } from "./command-environment.ts";
import {
  type CommandOutcome,
  contractDiagnostics,
  fail,
  repositoryOutcome,
  succeed,
} from "./command-outcome.ts";
import {
  buildLock,
  withBrokenBlockConflicts,
  blockedConflicts,
  entryDiagnostic,
  forcedPaths,
  initBlockedSummary,
  planExecution,
  configWrite,
  installStore,
  unknownForceDiagnostics,
} from "./install-plan.ts";

/** Both harness trees: what `--yes` accepts and what "both" answers. */
const BOTH_TARGETS: readonly TargetName[] = ["codex", "claude-code"];

/** The trees init can install, as the prompt offers them. */
const TARGET_CHOICES: readonly PromptChoice[] = [
  { key: "claude-code", label: "claude-code (.claude/skills)" },
  { key: "codex", label: "codex (.agents/skills and agents/openai.yaml)" },
  { key: "both", label: "both" },
];

/**
 * Which harness trees init writes (ADR 0029: presence is projection,
 * so nothing installs by assumption). The flag decides; `--yes`
 * accepts both; a terminal is asked; a headless run without either
 * stops with the flag named, before any byte moves.
 */
function resolveTargets(request: RunRequest, env: CliEnvironment): TargetsResolution {
  if (request.targets !== undefined) {
    // SAFETY: parseArgs validates --targets against the two TargetName
    // literals before a request ever reaches the commands.
    return { kind: "chosen", targets: request.targets as readonly TargetName[] };
  }
  if (request.yes) return { kind: "chosen", targets: BOTH_TARGETS };
  const answer = env.prompt?.choose(
    "Which harness trees should greenline install?",
    TARGET_CHOICES,
  );
  if (answer === "both") return { kind: "chosen", targets: BOTH_TARGETS };
  if (answer === "codex" || answer === "claude-code") return { kind: "chosen", targets: [answer] };
  return { kind: "unchosen" };
}

/** The answers init's git question accepts. */
const GIT_CHOICES: readonly PromptChoice[] = [
  { key: "yes", label: "yes, run 'git init' here" },
  { key: "no", label: "no" },
];

/**
 * GL0105's remedy outside a repository. Whether to create one is the owner's
 * decision, so the words an agent reads say it offers `git init` and waits,
 * and never read as an instruction to run it (J-82).
 */
const OWNER_DECIDES =
  "running 'git init' is the owner's decision: an agent offers it and waits, and 'greenline init --yes' runs it only as the owner's answer";

/** GL0105's message outside a repository, when init does not run `git init`. */
const NO_REPOSITORY = `init requires a Git repository root, and none stands here; ${OWNER_DECIDES}`;

/** The offer's outcome: a repository now stands at the directory, or init stops with GL0105. */
export type GitOffer =
  | { readonly kind: "initialized"; readonly root: string }
  | { readonly kind: "refused"; readonly outcome: CommandOutcome };

/**
 * Init on a directory that is no repository offers `git init` there, one
 * question in its flow, asked before the harness trees: `--yes` answers it, a
 * terminal is asked, and a no, no answer or no terminal keeps GL0105, whose
 * remedy leaves the decision to the owner. A dry run writes nothing, so it
 * runs no `git init` either.
 * @param request the init request
 * @param env where init runs and the terminal it may ask
 * @returns the new repository's root, or the refusal
 */
export function offerGitInit(request: RunRequest, env: CliEnvironment): GitOffer {
  const refused = (message: string): GitOffer => ({
    kind: "refused",
    outcome: fail([diagnostic(GL.notGitRepository, "error", message)]),
  });
  if (request.dryRun)
    return refused(
      `init requires a Git repository root, and none stands here; a dry run runs no 'git init', and ${OWNER_DECIDES}`,
    );
  const answer = request.yes
    ? "yes"
    : env.prompt?.choose(
        "This directory is not a Git repository. Run 'git init' here?",
        GIT_CHOICES,
      );
  if (answer !== "yes") return refused(NO_REPOSITORY);
  const created = initRepository(env.cwd);
  if (created._tag === "err")
    return refused(
      `init requires a Git repository root, and 'git init' failed: ${created.error.message}`,
    );
  return { kind: "initialized", root: env.cwd };
}

/** Init's harness trees: chosen by flag, answer, or acceptance; else unchosen. */
type TargetsResolution =
  | { readonly kind: "chosen"; readonly targets: readonly TargetName[] }
  | { readonly kind: "unchosen" };

/**
 * Whether two paths name one folder, read through their links.
 * @param a a path
 * @param b another
 * @returns true when they resolve to the same folder
 */
function sameFolder(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

/**
 * Plan and apply an installation while preserving owned-file guards (J-248,
 * rulings 4, 5, 6, 10, 11 and 12): `init` draws the pair's id, writes the
 * project's files with `.greenline.json` naming the pair, the version and
 * the lock's digest, makes the store with its first commit, commits the
 * lock's body, the pairing file and the format number on the artifacts'
 * `main`, and registers the git hooks, in that order. A stop after any of
 * those writes leaves a state the next `init` or `sync` finishes. On an
 * unpaired install, `init` keeps its settings and gives it a pair. It
 * installs only at the repository's root (N-77, section 3, statement 3).
 * With `--personal` it writes the same practice for one developer (J-251,
 * rulings 2 to 4, 9 to 11): the mark in the clone's configuration, then
 * every file named between greenline's lines of the clone's exclude file,
 * then the files, each in its harness's local place, a harness whose
 * install would write a tracked file left out and named; it changes no
 * tracked byte. `--team` turns that install into the team's
 * ({@link runTeamInit}).
 */
export function runInit(request: RunRequest, env: CliEnvironment): CommandOutcome {
  if (request.install === "team") return runTeamInit(request, env);
  const layout = request.install === "personal" ? "personal" : "team";
  const io: FileIo = createNodeFileIo();
  const root = findGitRoot(env.cwd);
  if (root === undefined) {
    return fail([diagnostic(GL.notGitRepository, "error", NO_REPOSITORY)]);
  }
  // The confinement check turned around (J-248, ruling 6): the store is never made inside the code.
  if (homeInsideRepository(root))
    return fail([
      diagnostic(
        GL.repositoryStateInvalid,
        "error",
        `the greenline home, ${greenlineHome()}, stands inside the repository; GREENLINE_HOME must name a folder outside it`,
      ),
    ]);
  if (!sameFolder(env.cwd, root))
    return fail([
      diagnostic(
        GL.notGitRepository,
        "error",
        `init installs at the repository's root, ${root}, since the pairing is one per git repository; run 'greenline init' there`,
      ),
    ]);
  const unpaired = existsSync(settingsPath(root))
    ? readRepositoryManifest(root, io, rosterOf(env.installation))
    : undefined;
  if (unpaired?._tag === "err")
    return fail(
      contractDiagnostics(GL.manifestInvalid, unpaired.error.issues, unpaired.error.source),
    );
  let base: Manifest;
  if (unpaired === undefined) {
    const resolved = resolveTargets(request, env);
    if (resolved.kind === "unchosen") {
      return fail([
        diagnostic(
          GL.initTargetsUnchosen,
          "error",
          "init needs to know which harness trees to install: pass --targets codex,claude-code (either or both), or --yes to install both",
        ),
      ]);
    }
    // Init asks nothing about a connector and enables none: each stays disabled until enabled explicitly.
    // It writes the settings' defaults: the agent waits under every mode, and no trial skill installs.
    // It proposes the checks from the project's own files and turns the git hooks and the adapters on.
    const detectedInterface = detectWorkspaceInterface(root);
    base = {
      format: SETTINGS_FORMAT,
      targets: resolved.targets,
      skills: { exclude: [], include: [] },
      connectors: {},
      proceed: NO_PROCEED,
      trials: [],
      checks: proposedChecks(projectFiles(root)),
      hooks: HOOKS_ON,
      // The interface the workspace already has, detected for the owner to confirm (J-123 S1).
      interface: detectedInterface === undefined ? undefined : detectedSetting(detectedInterface),
    };
  } else base = unpaired.value;
  const pair = makePair(randomBytes(16));
  const unlocked: Manifest = { ...base, pair, version: env.version };
  if (layout === "personal") {
    const refused = personalRefusal(root);
    if (refused !== undefined) return fail([refused]);
  }
  const projection = projectionHere(
    root,
    unlocked,
    env.installation,
    presentHarnesses(root),
    layout,
  );
  if (projection === undefined) return fail([trackedUnknown()]);
  const stopped = new Set(projection.leftOut.map((left) => left.harness));
  if (layout === "personal" && unlocked.targets.every((target) => stopped.has(target)))
    return fail(
      projection.leftOut.map((left) =>
        diagnostic(
          GL.syncBlockedByConflicts,
          "error",
          `no harness the targets name can be installed for you alone: ${leftOutLine(left)}`,
          left.tracked,
        ),
      ),
    );
  const desired = projection.files;
  const personal =
    layout === "personal" ? { personal: { leftOut: projection.leftOut } } : undefined;
  const snapshot = snapshotWorkspace(root, desired, io, new Set<string>());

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
  if (unpaired === undefined && snapshot.manifestText !== undefined)
    return fail([
      diagnostic(
        GL.workspaceInitialized,
        "error",
        `${STORE.settings} appeared during init; run 'greenline sync' to reconcile installed files.`,
      ),
    ]);

  const lockBody = serializeLock(
    buildLock(
      desired,
      snapshot.targets,
      env.version,
      env.installation.sources,
      env.installation.revision,
    ),
  );
  const lock = { body: lockBody, digest: lockDigest(lockBody) };
  const manifest: Manifest = { ...unlocked, lock: lock.digest };
  const plan = withBrokenBlockConflicts(
    planManagedFiles({
      desired: snapshot.targets,
      locked: new Map<string, string>(),
      disk: snapshot.diskHashes,
    }),
    snapshot,
  );
  const unknownForce = unknownForceDiagnostics(plan, request.forceManaged);
  if (unknownForce.length > 0) return fail(unknownForce);
  const forced = forcedPaths(
    plan,
    snapshot.targets,
    request.forceManaged,
    request.forceManagedAll === true,
  );
  const blocked = blockedConflicts(plan, forced, snapshot.targets);
  // A dry run previews the plan (conflicts included) instead of failing.
  if (!request.dryRun && blocked.length > 0) {
    return fail([
      diagnostic(GL.syncBlockedByConflicts, "error", initBlockedSummary(blocked, snapshot)),
      ...blocked.map((entry) => entryDiagnostic(entry, snapshot)),
    ]);
  }

  const execution = planExecution(plan, snapshot.targets, forced);
  const manifestWrite = configWrite(
    settingsPath(root),
    serializeManifest(manifest),
    snapshot.manifestText,
  );
  const writes = [
    { path: manifestWrite.path, content: manifestWrite.content },
    ...execution.writes.map((entry) => ({
      path: join(root, entry.path),
      content: entry.content,
      executable: entry.executable,
    })),
  ];
  const effects = [manifestWrite.effect, ...execution.effects];
  if (request.dryRun) {
    return {
      ...succeed(effects, unknownForce),
      hooks: hooksReport(manifest, desired, gitHooksState(root, manifest.hooks)),
      ...personal,
    };
  }
  // A personal install's mark, then its lines in the exclude file, before any file, so no command
  // reads its files as the team's and git status never lists one (J-251, rulings 9 and 11);
  // the team's install takes out what a personal one left behind.
  const layoutWritten = writeLayout(root, layout, [
    STORE.settings,
    ...desired.map((file) => file.path),
  ]);
  if (layoutWritten !== undefined) return fail([layoutWritten]);
  // The project's files first: `.greenline.json` names the pair, so every later step can be rebuilt from it.
  const applied = applyFilePlan(writes, io);
  if (applied._tag === "err") {
    return fail(
      [diagnostic(GL.ioFailure, "error", applied.error.message, applied.error.path)],
      effects,
    );
  }
  env.afterInstallWrite?.("files");
  const store = installStore(root, pair, lock, env);
  if (store.kind === "refused") return fail([store.diagnostic], effects);
  const hooks = hooksReport(manifest, desired, registerGitHooks(root, manifest.hooks));
  env.afterInstallWrite?.("registration");
  return {
    ...succeed(effects, unknownForce),
    hooks,
    store: store.store,
    text:
      initText(
        hooks,
        layout,
        projection.leftOut.map(leftOutLine),
        new Set(desired.map((file) => file.path)),
      ) + interfaceOfferText(root, manifest.interface),
    ...personal,
  };
}

/** GL0003 where git cannot say which files the repository tracks. */
function trackedUnknown(): Diagnostic {
  return diagnostic(
    GL.ioFailure,
    "error",
    "git cannot say which files the repository tracks, and a personal install writes none of them; run the command again where git runs",
  );
}

/**
 * Why a personal install cannot stand here: the repository tracks
 * `.greenline.json`, the file every install writes, so the team installs.
 * @param root the repository root
 * @returns the refusal, or undefined where it can
 */
function personalRefusal(root: string): Diagnostic | undefined {
  const tracked = trackedAmong(root, [STORE.settings]);
  if (tracked === undefined) return trackedUnknown();
  return tracked.size === 0
    ? undefined
    : diagnostic(
        GL.workspaceInitialized,
        "error",
        `the repository tracks ${STORE.settings}, so a personal install would change a tracked file; 'greenline init' installs for the team`,
        STORE.settings,
      );
}

/**
 * Write the layout's marks before the files: a personal install's mark in
 * the clone's configuration and its files between greenline's lines of the
 * exclude file; for the team's install, what a personal one left behind
 * taken out.
 * @param root the repository root
 * @param layout the layout written
 * @param paths a personal install's files, `.greenline.json` among them
 * @returns why a write failed, or undefined
 */
function writeLayout(
  root: string,
  layout: "team" | "personal",
  paths: readonly string[],
): Diagnostic | undefined {
  if (layout === "team" && installLayoutOf(root) === "team") return undefined;
  const marked = markPersonal(root, layout === "personal");
  if (marked._tag === "err") return diagnostic(GL.ioFailure, "error", marked.error.message);
  const excluded = writeExclude(root, layout === "personal" ? paths : []);
  return excluded._tag === "err"
    ? diagnostic(GL.ioFailure, "error", excluded.error.message)
    : undefined;
}

/**
 * `greenline init --team` (J-251, ruling 14): the team's layout written from
 * a personal install, the block into `AGENTS.md` and `CLAUDE.md`, the hooks
 * into each harness's tracked wiring, a harness the personal install left
 * out installed, and the personal places taken out: the rules file, the
 * hooks in the local settings file, greenline's lines in the exclude file
 * and the mark. The pair, its signature and the store stay as they are. It
 * commits nothing: the owner commits the files and opens the pull request,
 * and the next command after that commit records it as the pair's anchor.
 * @param request the request, a dry run and `--force-managed` among its flags
 * @param env where it runs
 * @returns what it wrote and what the owner commits
 */
function runTeamInit(request: RunRequest, env: CliEnvironment): CommandOutcome {
  const io: FileIo = createNodeFileIo();
  const root = findGitRoot(env.cwd);
  if (root === undefined) return fail([diagnostic(GL.notGitRepository, "error", NO_REPOSITORY)]);
  if (!existsSync(settingsPath(root)))
    return fail([
      diagnostic(
        GL.manifestMissing,
        "error",
        "init --team turns a personal install into the team's, and nothing is installed here; 'greenline init' installs for the team",
        STORE.settings,
      ),
    ]);
  if (installLayoutOf(root) !== "personal")
    return fail([
      diagnostic(
        GL.workspaceInitialized,
        "error",
        "this install is the team's already; run 'greenline sync' to reconcile installed files",
        STORE.settings,
      ),
    ]);
  const read = readRepositoryManifest(root, io, rosterOf(env.installation));
  if (read._tag === "err")
    return fail(contractDiagnostics(GL.manifestInvalid, read.error.issues, read.error.source));
  const manifest = read.value;
  // Which files are the personal install's own is the lock's word; with none, sync rebuilds it first.
  const held = storedLock(root, manifest);
  if (held === undefined)
    return fail([
      diagnostic(
        GL.lockMissing,
        "error",
        "the artifacts hold no lock for this install, so its own files cannot be told from yours; run 'greenline sync', which rebuilds the lock, then 'greenline init --team'",
        STORE.settings,
      ),
    ]);
  // Every file the personal install wrote that the team's does not, its rules file and its local settings among them, is retired,
  // read from the lock and from the personal layout both.
  const present = presentHarnesses(root);
  const paths = (layout: "team" | "personal"): readonly string[] =>
    (projectionHere(root, manifest, env.installation, present, layout)?.files ?? []).map(
      (file) => file.path,
    );
  const team = new Set(paths("team"));
  const retired = new Set(
    [...held.files.keys(), ...paths("personal")].filter((path) => !team.has(path)),
  );
  const outcome = reconcileWorkspace(root, io, env, request, {
    manifest,
    retired,
    layout: "team",
  });
  if (!outcome.ok || request.dryRun) return outcome;
  const located = repositoryOutcome(root, outcome);
  return { ...outcome, text: teamText(located, retired, teamCommit(root, located, retired)) };
}

/** What the owner commits after init --team: each file it wrote, and the installed files it left as they were that git lists. */
interface TeamCommit {
  /** The written files git tracks already, whose text says `update` though the write created greenline's region in them. */
  readonly tracked: ReadonlySet<string>;
  /** The installed files left as they were that git now lists, by folder, each with its count. */
  readonly folders: readonly { readonly folder: string; readonly count: number }[];
}

/**
 * The rest of init --team's list (J-273, ruling 3): the installed files
 * git lists once the exclude file names them no more, read as the
 * uncommitted-installation warning (GL0115) reads them, less those the
 * write names, grouped by their first two folders, a file at the root
 * standing alone; and the written files git tracks already. Where git
 * cannot say, the list names the written files alone.
 * @param root the repository root
 * @param outcome the reconciliation's outcome, its paths from the root
 * @param retired the files the personal install alone wrote
 * @returns the tracked written files and the folders
 */
function teamCommit(
  root: string,
  outcome: CommandOutcome,
  retired: ReadonlySet<string>,
): TeamCommit {
  const written = new Set(
    outcome.effects.filter((effect) => effect.kind !== "unchanged").map((effect) => effect.path),
  );
  const created = outcome.effects
    .filter((effect) => effect.kind === "create" && !retired.has(effect.path))
    .map((effect) => effect.path);
  const listed =
    created.length === 0
      ? undefined
      : readGit(root, ["ls-files", "-z", "--", ...created.map((path) => `:(literal)${path}`)]);
  const tracked = new Set(
    listed?._tag === "ok" ? listed.value.split("\0").filter((path) => path !== "") : [],
  );
  const reading = uncommittedInstallation(root);
  const left =
    reading.kind === "unknown"
      ? []
      : [...reading.workspace, ...reading.outside].filter(
          (path) => !written.has(path) && !retired.has(path),
        );
  const counts = new Map<string, number>();
  for (const path of left) {
    const parts = path.split("/");
    const folder =
      parts.length === 1 ? path : `${parts.slice(0, Math.min(2, parts.length - 1)).join("/")}/`;
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return {
    tracked,
    folders: [...counts]
      .map(([folder, count]) => ({ folder, count }))
      .sort((a, b) => a.folder.localeCompare(b.folder)),
  };
}

/**
 * init --team's closing text: the files the owner commits, each path from
 * the root, `update` for one git tracks already, then the installed files
 * it left as they were that git now lists, by folder with their counts, so
 * the list holds every file the uncommitted-installation warning counts
 * (J-273, ruling 3), then the personal places taken out, which no commit
 * carries, since none was ever tracked.
 * @param outcome the reconciliation's outcome, its paths from the root
 * @param retired the files the personal install alone wrote
 * @param commit the tracked written files and the folders git lists beside them
 * @returns the text
 */
function teamText(
  outcome: CommandOutcome,
  retired: ReadonlySet<string>,
  commit: TeamCommit,
): string {
  const written = outcome.effects.filter((effect) => effect.kind !== "unchanged");
  const committed = written.filter((effect) => !retired.has(effect.path));
  const personal = written.filter((effect) => retired.has(effect.path));
  const kindOf = (effect: (typeof committed)[number]): string =>
    effect.kind === "create" && commit.tracked.has(effect.path) ? "update" : effect.kind;
  const files = commit.folders.reduce((sum, entry) => sum + entry.count, 0);
  return (
    `The install is the team's now, with the same pair. The change that is open, or the next one, commits these files while it is open, ${STORE.settings} with them, best in its last code commit before the landing, as its close says: greenline commits nothing; while no change is open on the branch HEAD names, the harness hook holds the agent's commit, and in a strict clone pre-commit refuses every commit; the next greenline command after that commit records it as the pair's anchor:\n` +
    committed.map((effect) => `  ${kindOf(effect)} ${effect.path}\n`).join("") +
    (files === 0
      ? ""
      : `With them, the ${files} installed file${files === 1 ? "" : "s"} greenline left as ${files === 1 ? "it was" : "they were"}, which git status lists now that the exclude file names them no more, by folder:\n` +
        commit.folders
          .map(
            (entry) =>
              `  ${entry.folder}${entry.folder.endsWith("/") ? `, ${entry.count} file${entry.count === 1 ? "" : "s"}` : ""}\n`,
          )
          .join("")) +
    (personal.length === 0
      ? ""
      : `The personal install's own places are taken out, and none is for the team's commit: ${personal.map((effect) => effect.path).join(", ")}; a file that keeps your own entries stays untracked, yours to keep out of the pull request.\n`) +
    (outcome.hooks === undefined ? "" : renderHooksText(outcome.hooks))
  );
}

/**
 * Init's closing text: the getting-started lines, then the hooks, the
 * checks it proposed, which the agent confirms or corrects in the first
 * change, and the lines for the harnesses whose hooks the owner adds.
 */
function initText(
  hooks: Parameters<typeof renderHooksText>[0],
  layout: "team" | "personal",
  leftOut: readonly string[],
  written: ReadonlySet<string>,
): string {
  const proposal =
    hooks.checks.length === 0
      ? ""
      : "These checks were read from the project's files, a proposal your agent confirms or corrects in its first change.\n";
  const next =
    layout === "team"
      ? commitLine(written)
      : PERSONAL_LINE + leftOut.map((line) => `${line}\n`).join("");
  const block = layout === "team" ? INIT_BLOCK_LINE : personalBlockLine(written);
  return `${INIT_EPILOGUE}\n${block}\n${next}${renderHooksText(hooks)}${proposal}${optInLines().join("\n")}\n`;
}

/**
 * What a personal install's owner reads next (J-251, rulings 2 and 13): its
 * files are untracked and excluded, so it commits nothing, and `--team`
 * makes it the team's.
 */
const PERSONAL_LINE = `This install is personal: every file it wrote, ${STORE.settings} among them, is untracked and named in the clone's exclude file, so git status lists none and nothing of it is committed; 'greenline init --team' makes it the team's.\n`;

/**
 * What the owner reads next on a team's install (J-291, ruling 2; J-303,
 * ruling 4): the next change commits the install while it is open, best in
 * its last code commit before the landing, as GL0115, the ledger guide and
 * the close say, each place it wrote named, `.greenline.json` first;
 * while no change is open on the branch HEAD names, the harness hook holds
 * the agent's commit, and in a strict clone pre-commit refuses every commit
 * (J-304, ruling 2); the next command after that commit records it as the
 * pair's anchor (N-77, section 8, statement 1).
 * @param written the files the install wrote
 * @returns the line
 */
function commitLine(written: ReadonlySet<string>): string {
  return `The next change commits the install while it is open, best in its last code commit before the landing, as its close says: ${installedPlaces([STORE.settings, ...written]).join(", ")}; greenline commits nothing; while no change is open on the branch HEAD names, the harness hook holds the agent's commit, and in a strict clone pre-commit refuses every commit; the next greenline command after that commit records it as the pair's anchor.\n`;
}

// Static usage text printed after a fresh init (never in --json mode);
// facts and usage only, the passivity law's help-text class.
const INIT_EPILOGUE: string =
  `Workspace initialized. Getting started:\n` +
  `  ask your agent: "what were we doing?"        (continuity from the change records)\n` +
  `  ask your agent: "set this repo up properly"  (the stack and the furniture)`;

/**
 * Where a personal install keeps the roster and the laws, naming only the
 * harnesses it wrote for (J-251): Claude Code's rules file, and the
 * `AGENTS.md` block where Codex was installed.
 * @param written the files the install wrote
 * @returns the line
 */
function personalBlockLine(written: ReadonlySet<string>): string {
  const places = [
    ...(written.has(CLAUDE_RULES_FILE) ? [`${CLAUDE_RULES_FILE} for Claude Code`] : []),
    ...(written.has("AGENTS.md") ? ["the AGENTS.md managed block for Codex"] : []),
  ];
  return `The installed roster and working laws are in ${places.join(" and ")}.`;
}

/** Where the team's install keeps the roster and the laws. */
const INIT_BLOCK_LINE = "The installed roster and working laws are in the AGENTS.md managed block.";
