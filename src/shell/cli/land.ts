import type { Result } from "../../commons/result.ts";
import { commitLines, landedLine } from "../../core/binding.ts";
import { isChangeId } from "../../core/change.ts";
import { twinShown } from "../../core/store.ts";
import { unmergedStep } from "../../core/mirror.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import type { Installation } from "../../core/installation.ts";
import { bindLate } from "../binder.ts";
import { refreshedTable } from "../bindings.ts";
import { readGit } from "../code-tree.ts";
import { defaultBranch } from "../hooks.ts";
import { landAgain, landChange } from "../landings.ts";
import { landedWords } from "../landing.ts";
import { readyRecords } from "../save.ts";
import { workspaceSettings } from "../settings.ts";
import { codeRefOf, findGitRoot, folderTwinOf, storeFolderPath } from "../store.ts";
import { withWriterLock } from "../writer.ts";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, type CliWriter } from "./output.ts";

/*
 * `greenline land <commit> [--change <id>]` (J-253, ruling 11; N-77,
 * section 12, statement 2): the owner's word, the fourth way a landing is
 * found. The commit must be one the code's default branch holds; the change
 * is the one named, or the one a binding ties the commit to. The command
 * merges every twin that holds the change's binding lines into the
 * artifacts' `main` and appends the `landed` line there, as the finder
 * does, and says what it landed in one line. On a landed change it lands
 * again where something moved after the landing, the newest line being the
 * landing (J-265, ruling 7).
 */

/** What the command needs beyond its arguments. */
export interface LandEnvironment {
  readonly cwd: string;
  readonly installation: () => Result<Installation, ContractParseFailed>;
}

const USAGE = [
  "Usage: greenline land <commit> [--change <id>]",
  "",
  "Land a change on the owner's word: the commit, one the code's default",
  "branch holds, is the change's landing. Every twin that holds the",
  "change's bindings is merged into the artifacts' main, and one landed",
  "line names the commit, the change and that it was the owner's word.",
  "The change is the one named, or the one a binding ties the commit to.",
  "A landed change lands again, with a new landed line, where its twins",
  "hold saves main lacks, the default branch no longer holds its landed",
  "commit, or the commit named is another; otherwise its landing stands.",
  "",
].join("\n");

/** The arguments: the commit and the change named, or the refusal's words. */
function parse(
  argv: readonly string[],
):
  | { readonly kind: "land"; readonly commit: string; readonly change: string | undefined }
  | { readonly kind: "help" }
  | { readonly kind: "refused"; readonly message: string } {
  if (argv.includes("--help") || argv.includes("-h")) return { kind: "help" };
  let commit: string | undefined;
  let change: string | undefined;
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at] ?? "";
    if (arg === "--change") {
      change = argv[at + 1];
      at++;
      if (change === undefined) return { kind: "refused", message: "--change names no change" };
    } else if (arg.startsWith("-")) return { kind: "refused", message: `unknown option '${arg}'` };
    else if (commit === undefined) commit = arg;
    else return { kind: "refused", message: `one commit is landed at a time, not '${arg}' too` };
  }
  if (commit === undefined) return { kind: "refused", message: "name the landed commit" };
  if (change !== undefined && !isChangeId(change))
    return { kind: "refused", message: `'${change}' is no change's id` };
  return { kind: "land", commit, change };
}

/**
 * Run `greenline land`.
 * @param argv the arguments after `land`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 landed, 2 refused, 1 where the store could not be written
 */
export function runLandCli(
  argv: readonly string[],
  writer: CliWriter,
  env: LandEnvironment,
): number {
  const parsed = parse(argv);
  if (parsed.kind === "help") {
    writer.stdout.write(USAGE);
    return EXIT_OK;
  }
  const refuse = (message: string): number => {
    writer.stderr.write(`greenline land: ${message}\n`);
    return EXIT_USAGE;
  };
  if (parsed.kind === "refused") return refuse(`${parsed.message}\n${USAGE}`);
  const root = findGitRoot(env.cwd);
  if (root === undefined) return refuse("not inside a git repository");
  const manifest = workspaceSettings(root);
  if (manifest === undefined)
    return refuse("no greenline workspace here: run greenline init first");
  bindLate(root);
  const installed = env.installation();
  const ready = readyRecords({
    root,
    manifest,
    line: () => (installed._tag === "ok" ? installed.value.modes : undefined),
    installation: () => (installed._tag === "ok" ? installed.value : undefined),
  });
  if (ready._tag === "err") {
    writer.stderr.write(`greenline land: ${ready.error.message}\n`);
    return EXIT_FAILURE;
  }
  const here = ready.value.here;
  const read = readGit(root, ["log", "-1", "--format=%H%x00%T%x00%P", `${parsed.commit}^{commit}`]);
  const [commit = "", tree = "", parents = ""] =
    read._tag === "ok" ? read.value.trim().split("\0") : [];
  if (!/^[0-9a-f]{40,64}$/.test(commit)) return refuse(`git knows no commit '${parsed.commit}'`);
  const branch = defaultBranch(root) ?? "main";
  const tips = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`].flatMap((ref) => {
    const at = codeRefOf(root, ref);
    return at === undefined ? [] : [at];
  });
  const held = tips.some(
    (tip) =>
      tip === commit || readGit(root, ["merge-base", "--is-ancestor", commit, tip])._tag === "ok",
  );
  if (!held)
    return refuse(
      `the commit ${commit.slice(0, 12)} is no landing: a landing is a commit of the default branch, and it is one which the default branch ${branch} does not hold`,
    );
  const done = withWriterLock(here.store, (lock) => {
    const table = refreshedTable(here.store, lock);
    const tie = commitLines(table).get(commit);
    // A guess counts for no change, so a commit only a guess ties asks for the change (J-253, ruling 24).
    if (parsed.change === undefined && tie?.kind === "guess")
      return {
        kind: "refused" as const,
        message: `only a guess ties ${commit.slice(0, 12)} to change ${tie.change}, and a guess counts for no change; name it: greenline land ${commit.slice(0, 12)} --change <id>`,
      };
    const change = parsed.change ?? tie?.change;
    if (change === undefined)
      return {
        kind: "refused" as const,
        message: `no binding ties ${commit.slice(0, 12)} to a change; name it: greenline land ${commit.slice(0, 12)} --change <id>`,
      };
    // A change is landed by the twins that hold its lines, so a change no line names has nothing to land.
    if ((table.lines.get(change) ?? []).length === 0)
      return {
        kind: "refused" as const,
        message: `no binding line names change ${change}: a change lands with the twins that hold its lines, and this store holds none of it`,
      };
    // A change whose only lines are its records landing made no code commit, so no commit is its landing (J-282, ruling 2).
    if (
      (table.lines.get(change) ?? []).every(
        (line) => line.kind === "landed" && line.how === "records",
      )
    )
      return {
        kind: "refused" as const,
        message: `change ${change} made no code commit: its records landed on the artifacts' main at the save that set it done, so no commit of the code is its landing`,
      };
    const standing = landedLine(table, change);
    // A landed change lands again on the owner's word where something moved after its landing (J-265, ruling 7).
    if (standing !== undefined) {
      const again = landAgain(lock, root, table, change, commit);
      if (again.kind === "stands") return { kind: "standing" as const, change, line: standing };
      if (again.kind === "refused") return again;
    }
    return {
      kind: "done" as const,
      change,
      done: landChange(lock, here, table, branch, {
        change,
        commit,
        tree,
        parents: parents.split(" ").filter((each) => each !== ""),
        how: "word",
      }),
    };
  });
  if (done._tag === "err") {
    writer.stderr.write(`greenline land: ${done.error.message}\n`);
    return EXIT_FAILURE;
  }
  const outcome = done.value;
  if (outcome.kind === "refused") return refuse(outcome.message);
  if (outcome.kind === "standing") {
    writer.stdout.write(
      `${landedWords(outcome.change, branch, outcome.line)}; it stands as it was\n`,
    );
    return EXIT_OK;
  }
  if (outcome.done.kind === "unmerged")
    return refuse(
      `change ${outcome.change} is not landed: main and ${twinShown(outcome.done.twin)} are left unmerged: ${unmergedStep({ twin: "main", with: twinShown(outcome.done.twin), files: outcome.done.files }, storeFolderPath(here.store, "repository"), folderTwinOf(here.store, here.name))}; then greenline land run again lands it`,
    );
  if (outcome.done.kind === "failed") {
    writer.stderr.write(`greenline land: ${outcome.done.reason}\n`);
    return EXIT_FAILURE;
  }
  writer.stdout.write(`${landedWords(outcome.change, branch, outcome.done.line)}\n`);
  return EXIT_OK;
}
