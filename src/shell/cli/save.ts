import type { ContractParseFailed } from "../../core/contract.ts";
import type { Installation } from "../../core/installation.ts";
import type { ModesDefinition } from "../../core/modes.ts";
import type { Result } from "../../commons/result.ts";
import { readyRecords, saveRecords, type SaveContext } from "../save.ts";
import { workspaceSettings } from "../settings.ts";
import { findGitRoot, folderTwinOf, storeFolderPath, type RecordsHere } from "../store.ts";
import { refusalFolderLine, type FollowPoint, type SwitchedSave } from "../records.ts";
import { afterLandingLines, type RecordsLanded } from "../landings.ts";
import { landedWords, waitOn } from "../landing.ts";
import { defaultBranch } from "../hooks.ts";
import { recordsWaitWords, unmergedStep } from "../../core/mirror.ts";
import { twinShown } from "../../core/store.ts";
import { recordOfPath } from "../../core/remote.ts";
import { SaveRefused, type CommitOptions, type WriterPoint } from "../writer.ts";
import { bindLate } from "../binder.ts";
import { othersAtStop } from "../others.ts";
import { attachedHere, runTransport, transportOwed } from "../transport.ts";
import { EXIT_FAILURE, EXIT_OK, type CliWriter } from "./output.ts";

/*
 * `greenline save` and `greenline follow` (J-249, rulings 4, 13, 14 and
 * 25): the save commits this checkout's records folder on its twin and
 * answers in the same turn, exit 0 with the commit it made, or exit 2 with
 * one line that ends `; <rule>, greenline's writer`, which the readers the
 * package exports parse as they parse a hook's refusal. `--snapshot`, which
 * a session's end starts detached, commits every changed file but a record
 * whose claims fail and answers nothing. `follow`, which a hook and
 * post-checkout start detached, follows the code's branch and answers
 * nothing.
 */

/** The exit of a save the writer refused on a record's claims. */
const EXIT_REFUSED = 2;

/** What the commands need beyond their arguments. */
export interface SaveEnvironment {
  readonly cwd: string;
  readonly installation: () => Result<Installation, ContractParseFailed>;
  /** The modes definition alone, read without building the installation where the entry gives it (J-249, the save's budget). */
  readonly line?: () => ModesDefinition | undefined;
  /** A point of the writer's work or of a release where the run stops, for a test of a kill there. */
  readonly stopAt?: (point: WriterPoint | FollowPoint) => void;
  /** Start greenline detached with these arguments and never wait: the transport a save owes (J-254, ruling 17). */
  readonly start?: (args: readonly string[]) => void;
}

const USAGE = [
  "Usage: greenline save [--snapshot]",
  "",
  "Commit this checkout's records folder on its twin in the artifacts.",
  "Every changed record's claims are checked first: a refused save exits 2",
  "with one line ending in the rule and greenline's writer, and commits",
  "nothing. A record set stopped takes the patch of the code's edits the",
  "owner saw. --snapshot commits every changed file but a record whose",
  "claims fail, which keeps its last save, and prints nothing.",
  "",
].join("\n");

/** The context of a save in a workspace, or why there is none. */
type Context =
  | { readonly kind: "workspace"; readonly context: SaveContext }
  | { readonly kind: "none"; readonly why: string };

function contextOf(env: SaveEnvironment): Context {
  const root = findGitRoot(env.cwd);
  if (root === undefined) return { kind: "none", why: "not inside a git repository" };
  const manifest = workspaceSettings(root);
  if (manifest === undefined)
    return { kind: "none", why: "no greenline workspace here: run greenline init first" };
  return { kind: "workspace", context: contextIn(root, manifest, env) };
}

function contextIn(
  root: string,
  manifest: SaveContext["manifest"],
  env: SaveEnvironment,
): SaveContext {
  // The installation is read once a save, and only where a claim reads it.
  let read: Installation | undefined | null = null;
  const installation = (): Installation | undefined => {
    if (read === null) {
      const loaded = env.installation();
      read = loaded._tag === "ok" ? loaded.value : undefined;
    }
    return read;
  };
  const line = env.line;
  return {
    root,
    manifest,
    line: line === undefined ? () => installation()?.modes : line,
    installation,
  };
}

/**
 * Run `greenline save`.
 * @param argv the arguments after `save`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 saved, 2 refused on a claim, 1 for anything else
 */
export function runSaveCli(
  argv: readonly string[],
  writer: CliWriter,
  env: SaveEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(USAGE);
    return EXIT_OK;
  }
  const snapshot = argv.includes("--snapshot");
  const unknown = argv.find((arg) => arg !== "--snapshot");
  if (unknown !== undefined) {
    writer.stderr.write(`greenline save: unknown argument '${unknown}'\n${USAGE}`);
    return EXIT_FAILURE;
  }
  const found = contextOf(env);
  if (found.kind === "none") {
    if (!snapshot) writer.stderr.write(`greenline save: ${found.why}\n`);
    return snapshot ? EXIT_OK : EXIT_FAILURE;
  }
  // A commit the hooks left unbound is bound late at a command (J-252, ruling 16).
  bindLate(found.context.root);
  const options: CommitOptions = env.stopAt === undefined ? {} : { at: env.stopAt };
  const saved = saveRecords(
    found.context,
    snapshot ? "snapshot" : "save",
    options,
    undefined,
    env.stopAt,
    true,
  );
  // The save's commit leaves after the command, in the background, never from a hook (J-254, ruling 17).
  if (snapshot) {
    // A snapshot already runs detached, started by a session's end, so it carries its own transport.
    if (transportOwed(found.context.root, found.context.manifest))
      runTransport({
        root: found.context.root,
        manifest: found.context.manifest,
        explicit: false,
        modes: () => found.context.line()?.modes.map((mode) => mode.name),
      });
    return EXIT_OK;
  }
  if (saved._tag === "ok" && transportOwed(found.context.root, found.context.manifest))
    env.start?.(["send", "--background"]);
  if (saved._tag === "err") {
    if (saved.error instanceof SaveRefused) {
      // The records folder's whole path follows on a line of its own (J-250, ruling 12).
      writer.stderr.write(
        `${saved.error.refusal.reason}\n${refusalFolderLine(found.context.root)}`,
      );
      return EXIT_REFUSED;
    }
    writer.stderr.write(`greenline save: ${saved.error.message}\n`);
    return EXIT_FAILURE;
  }
  const { commit, here, patched, stopped, switched, records } = saved.value;
  const took =
    commit.paths.length === 0 ? "nothing changed since the last save" : commit.paths.join(", ");
  // The save that stops a change says the others' line again (J-255, ruling 15).
  const others = stopped.length === 0 ? undefined : othersAtStop(found.context.root);
  writer.stdout.write(
    [
      ...switchedLines(found.context.root, switched),
      `saved ${commit.commit} on ${commit.twin} in ${here.folder}: ${took}`,
      ...recordsLines(found.context.root, here, records),
      ...(patched.length === 0 ? [] : [`the stop's patch took ${patched.join(", ")}`]),
      ...(others === undefined ? [] : [others]),
      "",
    ].join("\n"),
  );
  return EXIT_OK;
}

/**
 * The lines of the records landings the save's follow made (J-282, ruling
 * 2): each change it landed, its `landed` line in the status's words; each
 * whose twin waits on another change's landing; and each whose twin is left
 * unmerged with `main`, with the step that settles it.
 * @param root the code checkout's root
 * @param here the records folder
 * @param records what the records landings did
 * @returns the lines, none where nothing was owed
 */
function recordsLines(
  root: string,
  here: RecordsHere,
  records: readonly RecordsLanded[],
): readonly string[] {
  const branch = defaultBranch(root) ?? "main";
  return records.map((outcome) => {
    switch (outcome.kind) {
      case "landed":
        return landedWords(outcome.change, branch, outcome.line);
      case "waits":
        return `landing: change ${outcome.change} made no code commit; ${recordsWaitWords(waitOn(outcome.wait) ?? { branch: twinShown(outcome.twin) })}`;
      case "unmerged":
        return `landing: change ${outcome.change}'s records are not landed: main and ${twinShown(outcome.twin)} are left unmerged: ${unmergedStep({ twin: "main", with: twinShown(outcome.twin), files: outcome.files }, storeFolderPath(here.store, "repository"), folderTwinOf(here.store, here.name))}; then the next command lands them`;
      case "failed":
        return `landing: change ${outcome.change}'s records are not landed: ${outcome.reason}; the next command tries again`;
    }
  });
}

/**
 * The lines a save across a switch prints before its own (J-276, ruling 4):
 * each save a follow made on the twin the folder left before a switch since
 * the last save, a detached follower's as this save's own, and whether the
 * twin the folder holds now lacks it; for each change whose files it took
 * that has landed, the status's line naming `greenline land`, which merges
 * them into the artifacts' main on the owner's word.
 * @param root the code checkout's root
 * @param switched the saves before a switch the save took from its note
 * @returns the lines, none where no follow saved before a switch
 */
function switchedLines(
  root: string,
  switched: readonly (SwitchedSave & { readonly held: boolean })[],
): readonly string[] {
  if (switched.length === 0) return [];
  const changes = [
    ...new Set(
      switched.flatMap((saved) =>
        saved.paths.flatMap((path) => {
          const record = recordOfPath(path);
          return record?.kind === "change" ? [record.id] : [];
        }),
      ),
    ),
  ];
  return [
    ...switched.map(
      (saved) =>
        `saved ${saved.commit} on ${saved.from} before the switch to ${saved.twin}: ${saved.paths.join(", ")}; ${saved.twin} ${saved.held ? "holds it since" : "lacks it"}`,
    ),
    ...changes.flatMap((change) => afterLandingLines(root, change)),
  ];
}

/**
 * Run `greenline follow`: the records folder built where it is missing and
 * the code's branch followed, nothing printed, since a hook starts it
 * detached and never waits. With `--transport`, which a session's events
 * start and a git hook never does, it then fetches the artifacts remote and
 * sends at the checkout's level, where the store names a remote (J-254,
 * ruling 17).
 * @param env where it runs
 * @param argv the arguments after `follow`
 * @returns 0 always
 */
export function runFollowCli(env: SaveEnvironment, argv: readonly string[] = []): number {
  const found = contextOf(env);
  if (found.kind === "workspace") {
    readyRecords(found.context, env.stopAt);
    // The follower post-checkout starts is a command, so it binds late what the hooks left (J-252, ruling 16).
    bindLate(found.context.root);
    if (argv.includes("--transport") && attachedHere(found.context.root, found.context.manifest))
      runTransport({
        root: found.context.root,
        manifest: found.context.manifest,
        explicit: false,
        modes: () => found.context.line()?.modes.map((mode) => mode.name),
      });
  }
  return EXIT_OK;
}
