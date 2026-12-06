import { markedHarness } from "../../core/git-hooks.ts";
import { ownersActOf, ownersActRefusal } from "../../core/remote.ts";
import { claimHandle } from "../handle.ts";
import { workspaceSettings } from "../settings.ts";
import { findGitRoot } from "../store.ts";
import { takeOver, type TakeoverPoint } from "../takeover.ts";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, type CliWriter } from "./output.ts";

/*
 * The person's own acts among other people (J-255, rulings 9 and 10):
 * `greenline takeover <branch>` and `greenline handle [<name>]`. Under a
 * harness's marks each is refused in one line that gives the command for
 * the person to run in a terminal of their own, as the owner's acts of
 * J-254 are; the harness's guard refuses the same shell calls. Each answers
 * in the same turn: exit 0 with what it did, 1 with one line that says why
 * not, 2 for arguments that do not read.
 */

/** What the commands need beyond their arguments. */
export interface PeopleEnvironment {
  readonly cwd: string;
  /** The environment the command runs in, whose harness marks refuse the act to an agent; absent, none. */
  readonly environment?: Readonly<Record<string, string | undefined>>;
  /** A test's seam at the takeover's push, as another machine's push would act there. */
  readonly at?: ((point: TakeoverPoint) => void) | undefined;
}

/** The refusal of the act under a harness's marks, or undefined for a person at a terminal. */
function personsDoor(
  env: PeopleEnvironment,
  verb: string,
  argv: readonly string[],
): string | undefined {
  if (markedHarness(env.environment ?? {}) === undefined) return undefined;
  const act = ownersActOf(verb, argv, { level: () => undefined, ownAddress: () => undefined });
  return act === undefined ? undefined : ownersActRefusal([verb, ...argv], act);
}

const TAKEOVER_USAGE = [
  "Usage: greenline takeover <branch>",
  "",
  "Take over the twin claim of a code branch another clone holds, from a",
  "checkout of that branch: the artifacts remote is fetched, then one push",
  "moves the claim to this clone, and the remote takes it only where",
  "neither its claim nor its twin moved since the fetch; nothing is forced.",
  "This machine's twin takes the remote's at the follow, and the old",
  "holder's saves the remote's twin lacks are set aside under their own",
  "name at its next fetch. Refused at the level off. The takeover is the",
  "person's own act: an agent's is refused, and the person runs it.",
  "",
].join("\n");

/**
 * Run `greenline takeover`.
 * @param argv the arguments after `takeover`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 taken over, 1 refused, 2 for arguments that do not read
 */
export function runTakeoverCli(
  argv: readonly string[],
  writer: CliWriter,
  env: PeopleEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(TAKEOVER_USAGE);
    return EXIT_OK;
  }
  const branch = argv[0];
  if (argv.length !== 1 || branch === undefined || branch.startsWith("-")) {
    writer.stderr.write(`greenline takeover: name the one branch\n${TAKEOVER_USAGE}`);
    return EXIT_USAGE;
  }
  const waits = personsDoor(env, "takeover", argv);
  if (waits !== undefined) {
    writer.stderr.write(`greenline takeover: ${waits}\n`);
    return EXIT_FAILURE;
  }
  const root = findGitRoot(env.cwd);
  const manifest = root === undefined ? undefined : workspaceSettings(root);
  if (root === undefined || manifest === undefined) {
    writer.stderr.write(
      "greenline takeover: no greenline workspace here: run greenline init first\n",
    );
    return EXIT_FAILURE;
  }
  const taken = takeOver({ root, manifest, branch, at: env.at });
  if (taken._tag === "err") {
    writer.stderr.write(`greenline takeover: ${taken.error.message}\n`);
    return EXIT_FAILURE;
  }
  writer.stdout.write(
    `taken over: the twin claim of ${taken.value.branch}, from ${taken.value.from}, now held by ${taken.value.holder} from this clone; this machine's twin takes the remote's twin of ${taken.value.branch} at the follow, and the old holder's saves the remote lacks are set aside at its next fetch\n`,
  );
  return EXIT_OK;
}

const HANDLE_USAGE = [
  "Usage: greenline handle [<name>]",
  "",
  "Claim the handle this person writes under. Where the code's remote is a",
  "forge's and the forge's tool is on the path, the login is read from the",
  "tool; otherwise the name given is taken, and the claim says it was",
  "typed. The handle is kept in this person's settings and claimed on the",
  "artifacts' main as people/<handle>.json; a name another person claimed",
  "there first is refused. The claim is the person's own act: an agent's is",
  "refused, and the person runs it.",
  "",
].join("\n");

/**
 * Run `greenline handle`.
 * @param argv the arguments after `handle`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 claimed, 1 refused, 2 for arguments that do not read
 */
export function runHandleCli(
  argv: readonly string[],
  writer: CliWriter,
  env: PeopleEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(HANDLE_USAGE);
    return EXIT_OK;
  }
  if (argv.length > 1 || argv.some((arg) => arg.startsWith("-"))) {
    writer.stderr.write(`greenline handle: give one name, or none\n${HANDLE_USAGE}`);
    return EXIT_USAGE;
  }
  const waits = personsDoor(env, "handle", argv);
  if (waits !== undefined) {
    writer.stderr.write(`greenline handle: ${waits}\n`);
    return EXIT_FAILURE;
  }
  const root = findGitRoot(env.cwd);
  const manifest = root === undefined ? undefined : workspaceSettings(root);
  if (root === undefined || manifest === undefined) {
    writer.stderr.write(
      "greenline handle: no greenline workspace here: run greenline init first\n",
    );
    return EXIT_FAILURE;
  }
  const claimed = claimHandle({
    root,
    manifest,
    typed: argv[0],
    environment: { ...process.env, ...env.environment },
  });
  if (claimed._tag === "err") {
    writer.stderr.write(`greenline handle: ${claimed.error.message}\n`);
    return EXIT_FAILURE;
  }
  const { handle, learnt, already } = claimed.value;
  writer.stdout.write(
    `handle: ${handle}, ${learnt === "forge" ? "read from the forge's tool" : "typed, and the claim says so"}; kept in your settings, and ${already ? "the artifacts' main holds people/" + handle + ".json for you already" : `claimed on the artifacts' main as people/${handle}.json, which leaves with the next send`}\n`,
  );
  return EXIT_OK;
}
