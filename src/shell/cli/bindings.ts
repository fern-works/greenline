import { bindByHand, checkBindings } from "../binder.ts";
import { findGitRoot } from "../store.ts";
import { workspaceSettings } from "../settings.ts";
import { EXIT_FAILURE, EXIT_OK, type CliWriter } from "./output.ts";

/*
 * `greenline bindings --check` and `greenline bind` (J-252, rulings 5, 15,
 * 28 and 35): the check writes no line, reads the twins themselves and
 * leaves the index rebuilt, and proves, for every commit on every
 * local branch whose record trailer names a record's commit and for every
 * bound commit, that the code commit's tree is the tree its record's commit
 * named, and that each change's lines chain by the line before, exiting 1
 * naming each fault; `bind` ties a commit to a change by hand, as a guess's
 * correction or a commit nothing saw.
 */

/** The exit of a usage error. */
const EXIT_USAGE = 2;

const BINDINGS_USAGE = [
  "Usage: greenline bindings --check",
  "",
  "Prove every binding of this codebase's commits to their records, writing",
  "no line: the lines are read from the store itself and the local index",
  "laid again from them. For each bound commit and each commit on a local",
  "branch that names a record's commit, check that the code commit's tree",
  "is the tree its record's commit named, and that each change's lines",
  "chain. Exits 0 when every binding holds, and 1 with one line for each",
  "fault.",
  "",
].join("\n");

const BIND_USAGE = [
  "Usage: greenline bind <commit>... [--change <id>]",
  "",
  "Bind each code commit named to a change by hand: the change named, or",
  "the one open on the branch HEAD names. The binding is a late one, written",
  "on the person's word, and ties the commit over a guess.",
  "",
].join("\n");

/** The workspace root a command runs in, or why it has none. */
function workspaceRoot(cwd: string): { readonly root: string } | { readonly why: string } {
  const root = findGitRoot(cwd);
  if (root === undefined) return { why: "not inside a git repository" };
  if (workspaceSettings(root) === undefined)
    return { why: "no greenline workspace here: run greenline init first" };
  return { root };
}

/**
 * Run `greenline bindings`.
 * @param argv the arguments after `bindings`
 * @param writer greenline's own streams
 * @param cwd where it runs
 * @returns 0 when every binding holds, 1 where one does not or no workspace stands, 2 for a usage error
 */
export function runBindingsCli(argv: readonly string[], writer: CliWriter, cwd: string): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(BINDINGS_USAGE);
    return EXIT_OK;
  }
  if (argv.length !== 1 || argv[0] !== "--check") {
    writer.stderr.write(`greenline bindings: name --check\n${BINDINGS_USAGE}`);
    return EXIT_USAGE;
  }
  const found = workspaceRoot(cwd);
  if ("why" in found) {
    writer.stderr.write(`greenline bindings: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  const checked = checkBindings(found.root);
  for (const fault of checked.faults) writer.stdout.write(`${fault.commit}: ${fault.reason}\n`);
  const noun = checked.bindings === 1 ? "binding" : "bindings";
  writer.stdout.write(
    checked.faults.length === 0
      ? `${String(checked.bindings)} ${noun} checked: each code commit has the tree its record's commit named\n`
      : `${String(checked.faults.length)} of ${String(checked.bindings)} ${noun} do not hold: bind each commit named again with greenline bind <commit>, or rewrite it\n`,
  );
  return checked.faults.length === 0 ? EXIT_OK : EXIT_FAILURE;
}

/**
 * Run `greenline bind`.
 * @param argv the arguments after `bind`
 * @param writer greenline's own streams
 * @param cwd where it runs
 * @returns 0 bound, 1 refused, 2 for a usage error
 */
export function runBindCli(argv: readonly string[], writer: CliWriter, cwd: string): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(BIND_USAGE);
    return EXIT_OK;
  }
  const flag = argv.indexOf("--change");
  const change = flag === -1 ? undefined : argv[flag + 1];
  const commits = argv.filter((_, at) => flag === -1 || (at !== flag && at !== flag + 1));
  if (
    commits.length === 0 ||
    commits.some((commit) => commit.startsWith("-")) ||
    (flag !== -1 && change === undefined)
  ) {
    writer.stderr.write(`greenline bind: name the commits\n${BIND_USAGE}`);
    return EXIT_USAGE;
  }
  const found = workspaceRoot(cwd);
  if ("why" in found) {
    writer.stderr.write(`greenline bind: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  const bound = bindByHand(
    found.root,
    commits.map((commit) => ({ commit, change })),
  );
  if (bound._tag === "err") {
    writer.stderr.write(`greenline bind: ${bound.error.message}\n`);
    return EXIT_FAILURE;
  }
  for (const each of bound.value)
    writer.stdout.write(`bound ${each.commit} to change ${each.change}, by hand\n`);
  return EXIT_OK;
}
