import { Command, CommanderError } from "commander";
import { z } from "zod";
import type { OptionValues } from "commander";
import { parseConnectorId, type ConnectorId } from "../../core/connectors/registry.ts";
import { isChangeId } from "../../core/change.ts";
import type { ChangesRequest } from "../../core/status.ts";
import { STORE } from "../../core/store.ts";

/** The start of a change's id a person types: its year's digits, then the id's letters, digits and dashes. */
const CHANGE_PREFIX = /^\d{4}[0-9a-z-]*$/;

/**
 * Command-line argument parsing (`docs/SPEC.md` §4). One canonical
 * spelling per flag, no aliases. Parsing never executes work; it only
 * turns argv into a typed request or a usage outcome.
 */

/**
 * Where a command is answered: `root`, by this parser; `own`, by its own
 * parser, which the entry hands it to before this one and which prints its
 * help for `--help`; `started`, by its own parser too, for a command
 * greenline starts itself, whose help is its line here.
 */
type CommandParser = "root" | "own" | "started";

/** A command this parser answers. */
type RootCommand =
  | "init"
  | "sync"
  | "status"
  | "tidy"
  | "remove"
  | "unpair"
  | "inspect"
  | "connectors";

/** A command the entry hands to its own parser before this one. */
export type OwnParserCommand =
  | "check"
  | "deal"
  | "mark"
  | "open"
  | "picture"
  | "research"
  | "view"
  | "brief"
  | "save"
  | "bindings"
  | "bind"
  | "land"
  | "settle"
  | "attach"
  | "send"
  | "share"
  | "fetch"
  | "show"
  | "export"
  | "redact"
  | "takeover"
  | "handle"
  | "event"
  | "hook"
  | "follow";

/** A command the CLI answers. */
type ListedCommand = RootCommand | OwnParserCommand;

/**
 * Every command the CLI answers, each with where it is answered and the one
 * line the root help gives it: a command of either kind missing here, or
 * here and of neither, does not compile.
 */
type Listed = {
  readonly [K in ListedCommand]: {
    readonly parser: K extends RootCommand ? "root" : Exclude<CommandParser, "root">;
    readonly line: string;
  };
};

/**
 * Every command the CLI answers, in the order of the spec's CLI surface
 * (`docs/SPEC.md` §4), each with its line in the words its own help opens
 * with (J-268, rulings 2 and 3). The root help prints from it, the entry
 * dispatches by it and the refusal of an unknown command names it, so a command
 * cannot be answered and not listed.
 */
const COMMANDS: Listed = {
  init: { parser: "root", line: "Initialize this Git repository as a greenline workspace" },
  sync: { parser: "root", line: "Regenerate all managed output; report conflicts" },
  status: {
    parser: "root",
    line: "Diagnose the installation and the connectors, and show the changes",
  },
  tidy: {
    parser: "root",
    line: "Remove the working files of done and dropped changes from the store's local folder; run it at every change's close, whatever its mode",
  },
  // The removal (J-248, ruling 6; N-77, section 8, statement 3) and the unpairing (ruling 5).
  remove: {
    parser: "root",
    line: "Take the practice out of this project: what the lock lists, the block, the settings file, greenline's hook entries and the git hooks' registration; an edited file is listed and left, and the artifacts stay",
  },
  unpair: {
    parser: "root",
    line: `Take the pair out of ${STORE.settings}, as a template ships, so the first 'greenline init' in a copy creates its own; the store stays`,
  },
  inspect: {
    parser: "root",
    line: "Read diagnostics and receipts; edit local policy in the localhost inspector",
  },
  connectors: {
    parser: "root",
    line: "List, show, enable or disable an optional connector; none is enabled by default",
  },
  check: {
    parser: "own",
    line: "Run one repository command for a change and record its facts: check -- <command> for the open change at its step; use check --help",
  },
  // J-123 S6.
  deal: {
    parser: "own",
    line: "Deal three interface directions from the installed catalog by the register, the job, the tone and the material; use deal --help",
  },
  // J-124 S2.
  mark: {
    parser: "own",
    line: "The marks the owner left on captures: list them, record one the owner said, propose one closed with its evidence, or close one on the owner's word; use mark --help",
  },
  // J-176 S1.
  open: {
    parser: "own",
    line: "Print the change's id and write its record from its mode's skeleton, every owed line a placeholder for your own words; use open --help",
  },
  picture: {
    parser: "own",
    line: "Keep a picture the owner asked for in the change's folder of the visual home, with its manifest: picture keep <file> --change <id> ...; use picture --help",
  },
  research: {
    parser: "own",
    line: "File the research agent's report for an accepted frame topic into the change's folder: research report <file> --change <id> --topic R<n>; use research --help",
  },
  // J-142 S1.
  view: {
    parser: "own",
    line: "Print the viewer's address of one artifact, starting greenline inspect where none serves: view <artifact> [<argument>...]; use view --help",
  },
  brief: {
    parser: "own",
    line: "Write the brief a fresh agent of a step is started with, from the change record, and print its path; use brief --help",
  },
  // The records' commands.
  save: {
    parser: "own",
    line: "Commit this checkout's records folder on its twin in the artifacts, each changed record's claims checked first: save [--snapshot]; use save --help",
  },
  bindings: {
    parser: "own",
    line: "Prove every binding of this codebase's commits to their records, writing no line: bindings --check; use bindings --help",
  },
  bind: {
    parser: "own",
    line: "Bind each code commit named to a change by hand, on the person's word: bind <commit>... [--change <id>]; use bind --help",
  },
  land: {
    parser: "own",
    line: "Land a change on the owner's word: land <commit> [--change <id>], a commit the code's default branch holds; use land --help",
  },
  settle: {
    parser: "own",
    line: "Settle a pair of twins left unmerged, where both changed a record apart: settle <file>... [--with <twin>]; use settle --help",
  },
  // The artifacts remote (J-254).
  attach: {
    parser: "own",
    line: "Join this checkout's store to its artifacts remote, proven by the pair's first commit: attach [<address>]; use attach --help",
  },
  send: {
    parser: "own",
    line: "Send this checkout's records to the artifacts remote at the level it holds, never forced; use send --help",
  },
  share: {
    parser: "own",
    line: "The first share, the owner's act: what would leave, then on the owner's word all of it or from now; share --level sets what leaves; use share --help",
  },
  fetch: {
    parser: "own",
    line: "Fetch the other twins from the artifacts remote, an address or a bundle, and say what arrived; use fetch --help",
  },
  show: {
    parser: "own",
    line: "Print a change's record by its id or a prefix, from any twin, read with git alone: show <change> [--twin <twin>]; use show --help",
  },
  export: {
    parser: "own",
    line: "Write this checkout's twin with its history to one bundle, for a machine the artifacts remote does not reach; use export --help",
  },
  redact: {
    parser: "own",
    line: "Remove a path written by mistake, such as a secret, from one twin's history before the twin lands; use redact --help",
  },
  // The person's own acts among other people (J-255).
  takeover: {
    parser: "own",
    line: "The person's own act: take over the twin claim of a code branch another clone holds, by one guarded push; use takeover --help",
  },
  handle: {
    parser: "own",
    line: "The person's own act: claim the handle this person writes under, read from the forge's tool or typed; use handle --help",
  },
  // The commands greenline starts itself (J-93 S3, J-249).
  event: {
    parser: "started",
    line: "Started by greenline itself: take one harness event on stdin from the harness's adapter: event [<kind>] --harness <name> [--native <event>]",
  },
  hook: {
    parser: "started",
    line: "Started by greenline itself: run one of the git hooks greenline registers, as git's registration of it does: hook <name> [<arg>...]",
  },
  follow: {
    parser: "started",
    line: "Started by greenline itself: build the records folder where it is missing and follow the code's branch, printing nothing: follow [--transport]",
  },
};

/**
 * Whether a name is a command the CLI answers.
 * @param name the name
 * @returns true for a listed command
 */
function isListed(name: string | undefined): name is ListedCommand {
  return name !== undefined && Object.hasOwn(COMMANDS, name);
}

/**
 * Whether a listed command is this parser's.
 * @param name the command
 * @returns true for a command this parser answers
 */
function isRoot(name: ListedCommand): name is RootCommand {
  return COMMANDS[name].parser === "root";
}

/**
 * The commands the CLI answers, in the list's order.
 * @returns their names
 */
function listedCommands(): readonly ListedCommand[] {
  return Object.keys(COMMANDS).filter(isListed);
}

/**
 * Every top-level command the CLI answers, in the list's order: what the
 * corpus prose may name as `greenline <command>`; a group's subcommand,
 * such as connectors' `call`, is none.
 * @returns their names
 */
export function commandNames(): readonly string[] {
  return listedCommands();
}

/**
 * The command the entry hands to its own parser, by its name.
 * @param name the first argument
 * @returns the command, or undefined for one this parser answers or none the CLI knows
 */
export function ownParserCommand(name: string | undefined): OwnParserCommand | undefined {
  return isListed(name) && !isRoot(name) ? name : undefined;
}

/**
 * Whether `greenline help <name>` is the command's own parser's `--help`;
 * for every other command the help is this parser's.
 * @param name the argument after `help`
 * @returns true for a command whose own parser prints its help
 */
export function ownsHelp(name: string | undefined): name is OwnParserCommand {
  return isListed(name) && COMMANDS[name].parser === "own";
}

export type CommandName = "init" | "sync" | "status" | "tidy" | "remove" | "unpair" | "inspect";

export interface RunRequest {
  readonly command: CommandName;
  readonly json: boolean;
  readonly dryRun: boolean;
  readonly yes: boolean;
  readonly targets: readonly string[] | undefined;
  readonly forceManaged: readonly string[];
  /** `init --force-managed-all` (J-281, ruling 2): every planned path a conflict blocks is forced, as `--force-managed <path>` forces one; absent, only the paths named. */
  readonly forceManagedAll?: true;
  /** Which install `init` makes (J-251): one developer's with `--personal`, or the team's from a personal one with `--team`; absent, the team's. */
  readonly install?: "personal" | "team";
  /** The inspector's port; undefined takes the default. */
  readonly port: number | undefined;
  /** Whether the inspector prints each document read's time (`greenline inspect --timing`). */
  readonly timing?: boolean;
  /** The folder `greenline inspect --export` writes the read-only pages into (J-256, ruling 9); absent, the inspector serves. */
  readonly export?: string;
  /** Which view status shows: the default list, every change with `--all`, or one change with `--change`; absent, the default list. */
  readonly status?: ChangesRequest;
  /** Which working folders tidy removes: the one change `--change` names, the one discussion `--discussion` names, or every finished change's when it names neither. */
  readonly tidy?: {
    readonly change: string | undefined;
    readonly worktree?: boolean;
    readonly discussion?: string;
  };
}

/** A request one of the workspace verbs runs; the inspector is served by the runner. */
export type WorkspaceRequest = RunRequest & { readonly command: Exclude<CommandName, "inspect"> };

/** One `greenline connectors` operation; every id named is a registered one. */
export type ConnectorsRequest =
  | { readonly operation: "list"; readonly json: boolean }
  | { readonly operation: "status"; readonly json: boolean; readonly id: ConnectorId | undefined }
  | {
      readonly operation: "enable";
      readonly json: boolean;
      readonly dryRun: boolean;
      readonly forceManaged: readonly string[];
      readonly id: ConnectorId;
      readonly url: string;
      /** The executable flag as given; the connector supplies its default. */
      readonly executable: string | undefined;
    }
  | {
      readonly operation: "disable";
      readonly json: boolean;
      readonly dryRun: boolean;
      readonly forceManaged: readonly string[];
      readonly id: ConnectorId;
    };

export type CliInvocation =
  | { readonly kind: "run"; readonly request: RunRequest }
  | { readonly kind: "connectors"; readonly request: ConnectorsRequest }
  | { readonly kind: "help"; readonly text: string }
  | { readonly kind: "version"; readonly text: string }
  | { readonly kind: "usage-error"; readonly message: string };

const VALID_TARGETS: readonly string[] = ["codex", "claude-code"];

interface Capture {
  out: string;
  err: string;
}

function collectList(value: string, previous: readonly string[]): readonly string[] {
  return [...previous, value];
}

interface OptionSnapshot {
  readonly json: boolean;
  readonly dryRun: boolean;
  readonly yes: boolean;
  readonly targets: readonly string[] | undefined;
  readonly forceManaged: readonly string[];
}

// Commander's OptionValues is an index-signature bag; the strictness set
// (noPropertyAccessFromIndexSignature) demands bracket access, so reading
// it happens here in one place.
function snapshotOptions(options: OptionValues): OptionSnapshot {
  const targetsRaw: unknown = options["targets"];
  const forceManagedRaw: unknown = options["forceManaged"];
  // SAFETY: the --force-managed option is defined with collectList and a []
  // default, so commander only ever stores a string array under that name.
  const forceManaged: readonly string[] =
    forceManagedRaw === undefined ? [] : (forceManagedRaw as readonly string[]);
  return {
    json: options["json"] === true,
    dryRun: options["dryRun"] === true,
    yes: options["yes"] === true,
    targets:
      targetsRaw === undefined
        ? undefined
        : String(targetsRaw)
            .split(",")
            .map((t: string): string => t.trim()),
    forceManaged,
  };
}

// The option set shared by commands that (re)generate managed output.
function addTargetedCommandOptions(command: Command): Command {
  return command
    .option("--dry-run", "plan only; write nothing")
    .option("--json", "emit the versioned JSON automation envelope")
    .option(
      "--force-managed <path>",
      "overwrite this conflicting managed path, or remove this orphan (repeatable)",
      collectList,
      [],
    );
}

/** A parsed connectors operation, or the registry's refusal of the id it named. */
type ConnectorsParse =
  | { readonly kind: "request"; readonly request: ConnectorsRequest }
  | { readonly kind: "refused"; readonly message: string };

/** Resolve a named id through the registry, which refuses an unknown id or a plugin. */
function withConnector(
  input: string,
  build: (id: ConnectorId) => ConnectorsRequest,
): ConnectorsParse {
  const id = parseConnectorId(input);
  return id._tag === "err"
    ? { kind: "refused", message: id.error.message }
    : { kind: "request", request: build(id.value) };
}

/**
 * The `connectors` group: list and status read the manifest; enable and
 * disable change it through the write planner, so they take the planner's
 * `--dry-run` and `--force-managed`.
 */
function addConnectorsOperations(connectors: Command, set: (parse: ConnectorsParse) => void): void {
  // Operations are declared by usage string, so only the group reads as a
  // top-level command to the corpus-prose check.
  const operation = (usage: string, description: string): Command =>
    connectors
      .command(usage)
      .description(description)
      .option("--json", "emit the versioned JSON automation envelope");
  const planned = (command: Command): Command =>
    command
      .option("--dry-run", "plan only; write nothing")
      .option(
        "--force-managed <path>",
        "overwrite this conflicting managed path, or remove this edited file (repeatable)",
        collectList,
        [],
      );
  operation(
    "list",
    "List the registered connectors and whether this repository enabled them",
  ).action((options: OptionValues): void => {
    set({ kind: "request", request: { operation: "list", json: options["json"] === true } });
  });
  operation("status [id]", "Show a connector's installed configuration, read offline").action(
    (id: string | undefined, options: OptionValues): void => {
      const json = options["json"] === true;
      set(
        id === undefined
          ? { kind: "request", request: { operation: "status", json, id: undefined } }
          : withConnector(id, (connector) => ({ operation: "status", json, id: connector })),
      );
    },
  );
  planned(
    operation("enable <id>", "Enable a connector for this repository; nothing is installed or run")
      .requiredOption("--url <url>", "the endpoint the connector calls: HTTPS, or loopback HTTP")
      .option(
        "--executable <path>",
        "the connector's command on the PATH (default), or an absolute path",
      ),
  ).action((id: string, options: OptionValues): void => {
    const flags = snapshotOptions(options);
    const executable: unknown = options["executable"];
    set(
      withConnector(id, (connector) => ({
        operation: "enable",
        json: flags.json,
        dryRun: flags.dryRun,
        forceManaged: flags.forceManaged,
        id: connector,
        url: String(options["url"]),
        executable: executable === undefined ? undefined : String(executable),
      })),
    );
  });
  // The entrypoint dispatches `connectors call` to its own parser, as it does check.
  connectors
    .command("call")
    .description("Call a connector's read inside a recorded request; use connectors call --help");
  planned(
    operation(
      "disable <id>",
      "Disable a connector; its skill and pointer leave, receipts and your text stay",
    ),
  ).action((id: string, options: OptionValues): void => {
    const flags = snapshotOptions(options);
    set(
      withConnector(id, (connector) => ({
        operation: "disable",
        json: flags.json,
        dryRun: flags.dryRun,
        forceManaged: flags.forceManaged,
        id: connector,
      })),
    );
  });
}

/**
 * The root help's description (J-291, ruling 4): the records' commands and
 * the person's own acts named in its first lines, before the commands list,
 * so a read cut short still sees them. No line opens with two spaces and a
 * lowercase word, which a reader of the list takes for a command.
 */
const ROOT_DESCRIPTION = [
  "Initialize and maintain a greenline dual-harness workspace and its records.",
  "The records: 'greenline save' commits them, 'greenline send' sends them to the artifacts remote, 'greenline share' is the owner's first share, 'greenline fetch' fetches the other twins, and 'greenline attach' joins the remote.",
  "'greenline handle' and 'greenline takeover' are the person's own acts, run in their own terminal, never an agent's.",
].join("\n");

function buildProgram(
  version: string,
  capture: Capture,
  setRequest: (request: RunRequest) => void,
  setConnectors: (parse: ConnectorsParse) => void,
  setRefusal: (message: string) => void,
): Command {
  const program = new Command();
  program
    .name("greenline")
    .description(ROOT_DESCRIPTION)
    .version(version)
    .exitOverride()
    .showHelpAfterError("(run 'greenline --help')");
  program.configureOutput({
    writeOut: (chunk: string): void => {
      capture.out += chunk;
    },
    writeErr: (chunk: string): void => {
      capture.err += chunk;
    },
  });
  // Each command this parser answers takes its options and its action here; its name and its line are the list's.
  const define = {
    init: (init) => {
      init
        .option(
          "--yes",
          "on the owner's yes, run 'git init' outside a repository and install both harness trees",
        )
        .option(
          "--targets <targets>",
          "harness trees to install, comma-separated: codex, claude-code (asked at a terminal when absent)",
        )
        .option(
          "--personal",
          "install for yourself alone: every file untracked and named in the clone's exclude file, nothing committed",
        )
        .option(
          "--team",
          "turn this clone's personal install into the team's, the same pair, for the change that is open, or the next one, to commit with its work",
        )
        .option(
          "--force-managed-all",
          "overwrite every planned path a file greenline did not write occupies; AGENTS.md, CLAUDE.md and a harness's settings keep your text outside greenline's block and entries",
        );
      addTargetedCommandOptions(init);
      init.action((options: OptionValues): void => {
        const flags = snapshotOptions(options);
        const personal = options["personal"] === true;
        const team = options["team"] === true;
        const all = options["forceManagedAll"] === true;
        if (personal && team) {
          setRefusal("init takes --personal or --team, not both");
          return;
        }
        if (team && flags.targets !== undefined) {
          setRefusal(`init --team keeps the targets ${STORE.settings} names; give --team alone`);
          return;
        }
        if (team && all) {
          setRefusal(
            "init --team takes each path it may overwrite by --force-managed <path>; --force-managed-all is init's for a fresh install",
          );
          return;
        }
        const request: RunRequest = {
          command: "init",
          json: flags.json,
          dryRun: flags.dryRun,
          yes: flags.yes,
          targets: flags.targets,
          forceManaged: flags.forceManaged,
          port: undefined,
        };
        const forced: RunRequest = all ? { ...request, forceManagedAll: true } : request;
        if (personal) setRequest({ ...forced, install: "personal" });
        else if (team) setRequest({ ...forced, install: "team" });
        else setRequest(forced);
      });
    },
    sync: (sync) => {
      addTargetedCommandOptions(sync);
      sync.action((options: OptionValues): void => {
        const flags = snapshotOptions(options);
        setRequest({
          command: "sync",
          json: flags.json,
          dryRun: flags.dryRun,
          yes: false,
          targets: undefined,
          forceManaged: flags.forceManaged,
          port: undefined,
        });
      });
    },
    remove: (remove) => {
      remove
        .option("--dry-run", "plan only; write nothing")
        .option("--json", "emit the versioned JSON automation envelope");
      remove.action((options: OptionValues): void => {
        const flags = snapshotOptions(options);
        setRequest({
          command: "remove",
          json: flags.json,
          dryRun: flags.dryRun,
          yes: false,
          targets: undefined,
          forceManaged: [],
          port: undefined,
        });
      });
    },
    unpair: (unpair) => {
      unpair
        .option("--json", "emit the versioned JSON automation envelope")
        .action((options: OptionValues): void => {
          const flags = snapshotOptions(options);
          setRequest({
            command: "unpair",
            json: flags.json,
            dryRun: false,
            yes: false,
            targets: undefined,
            forceManaged: [],
            port: undefined,
          });
        });
    },
    status: (status) => {
      status
        .option("--json", "emit the versioned JSON automation envelope with the view")
        .option("--all", "list every change, not only the open ones and the last ten finished")
        .option("--change <id>", "show one change's resume view")
        .option("--others", "list other people's twin claims and open changes as fields")
        .action((options: OptionValues): void => {
          const flags = snapshotOptions(options);
          const change: unknown = options["change"];
          if (change !== undefined && options["all"] === true) {
            setRefusal("--all and --change show different views; give one");
            return;
          }
          if (options["others"] === true && (change !== undefined || options["all"] === true)) {
            setRefusal("--others shows other people alone; give it without --all or --change");
            return;
          }
          setRequest({
            status:
              change === undefined
                ? options["others"] === true
                  ? { view: "list", all: false, others: true }
                  : { view: "list", all: options["all"] === true }
                : { view: "resume", change: String(change) },
            command: "status",
            json: flags.json,
            dryRun: false,
            yes: false,
            targets: undefined,
            forceManaged: [],
            port: undefined,
          });
        });
    },
    tidy: (tidy) => {
      tidy
        .option("--json", "emit the versioned JSON automation envelope")
        .option("--change <id>", "remove only this change's working files")
        .option(
          "--discussion <id>",
          "remove only this discussion's working files, once it is declined, promoted or merged",
        )
        .option(
          "--worktree",
          "with --change, on the owner's word: also remove the change's own worktree once it is done, never one with uncommitted work",
        )
        .action((options: OptionValues): void => {
          const change: unknown = options["change"];
          // A change's id or a prefix of one (J-250, ruling 18), which the command resolves; never a path.
          if (
            change !== undefined &&
            !isChangeId(String(change)) &&
            !CHANGE_PREFIX.test(String(change))
          ) {
            setRefusal(
              `'${String(change)}' is not a change id or the start of one: a real date and a slug`,
            );
            return;
          }
          const worktree = options["worktree"] === true;
          if (worktree && change === undefined) {
            setRefusal(
              "--worktree names the change whose worktree goes: give it with --change <id>",
            );
            return;
          }
          const discussion: unknown = options["discussion"];
          if (discussion !== undefined && !isChangeId(String(discussion))) {
            setRefusal(`'${String(discussion)}' is not a discussion id: a real date and a slug`);
            return;
          }
          if (discussion !== undefined && change !== undefined) {
            setRefusal("tidy takes --change or --discussion, never both");
            return;
          }
          const named = change === undefined ? undefined : String(change);
          const folders =
            discussion === undefined
              ? { change: named, worktree }
              : { change: named, worktree, discussion: String(discussion) };
          setRequest({
            tidy: folders,
            command: "tidy",
            json: options["json"] === true,
            dryRun: false,
            yes: false,
            targets: undefined,
            forceManaged: [],
            port: undefined,
          });
        });
    },
    inspect: (inspect) => {
      inspect
        .option("--port <port>", "the port to listen on (default 7433)")
        .option("--timing", "print each document read's time and whether the cache answered it")
        .option(
          "--export <folder>",
          "write this checkout's twin as last saved, the records with their owner's yes, as read-only pages into an empty folder; serves nothing and sends nothing",
        )
        .action((options: OptionValues): void => {
          const portRaw: unknown = options["port"];
          const exported = z.string().optional().parse(options["export"]);
          const base: RunRequest = {
            command: "inspect",
            json: options["json"] === true,
            dryRun: false,
            yes: false,
            targets: undefined,
            forceManaged: [],
            port: portRaw === undefined ? undefined : Number(portRaw),
            timing: options["timing"] === true,
          };
          // The static export's folder, where the flag names one (J-256, ruling 9).
          setRequest(exported === undefined ? base : { ...base, export: exported });
        });
    },
    connectors: (connectors) => addConnectorsOperations(connectors, setConnectors),
  } satisfies { readonly [K in RootCommand]: (command: Command) => void };
  // Every command in the list's order: one this parser answers with its options, and one the
  // entry hands to its own parser before this one as its name and line alone, for the root
  // help and for `greenline help <command>` where its own parser prints none.
  for (const name of listedCommands()) {
    const command = program.command(name).description(COMMANDS[name].line);
    if (isRoot(name)) define[name](command);
  }
  return program;
}

/**
 * The refusal of a top-level command the CLI does not know, `doctor` and
 * `evidence` among them since their removal, run or asked for with `help`: it
 * names every command the list holds, `status` among them (J-268, ruling 4).
 * Undefined when the command is known, so a known group's own refusal stands.
 */
function unknownCommand(argv: readonly string[]): string | undefined {
  const named = argv[0] === "help" ? argv[1] : argv[0];
  const names: readonly string[] = listedCommands();
  if (named === undefined || named.startsWith("-") || names.includes(named) || named === "help")
    return undefined;
  return `unknown command '${named}'; the commands are ${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** Parse argv into a typed invocation. Never executes command work. */
export function parseArgs(argv: readonly string[], version: string): CliInvocation {
  const capture: Capture = { out: "", err: "" };
  let request: RunRequest | undefined;
  let connectors: ConnectorsParse | undefined;
  let refusal: string | undefined;
  const program: Command = buildProgram(
    version,
    capture,
    (r: RunRequest): void => {
      request = r;
    },
    (parse: ConnectorsParse): void => {
      connectors = parse;
    },
    (message: string): void => {
      refusal = message;
    },
  );
  try {
    // `from: "user"`: argv is already the raw user arguments (we call with
    // process.argv.slice(2)); commander's default expects the full process
    // argv shape and would otherwise slice our real arguments away.
    const input =
      argv.length > 1 && argv.every((value) => value === "help") ? ["--help"] : [...argv];
    program.parse(input, { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError) {
      if (
        error.code === "commander.helpDisplayed" ||
        (error.code === "commander.help" && error.exitCode === 0)
      )
        return { kind: "help", text: capture.out };
      if (error.code === "commander.version") return { kind: "version", text: capture.out };
      const unknown = unknownCommand(argv);
      const detail =
        unknown !== undefined &&
        (error.code === "commander.unknownCommand" || error.code === "commander.help")
          ? unknown
          : error.code === "commander.help"
            ? argv[0] === "connectors"
              ? "connectors needs an operation: list, status, enable or disable"
              : "no command given; run 'greenline --help'"
            : error.message === ""
              ? capture.err.trim()
              : error.message;
      return { kind: "usage-error", message: detail === "" ? "invalid arguments" : detail };
    }
    throw error;
  }
  if (refusal !== undefined) return { kind: "usage-error", message: refusal };
  if (connectors !== undefined)
    return connectors.kind === "refused"
      ? { kind: "usage-error", message: connectors.message }
      : { kind: "connectors", request: connectors.request };
  if (request === undefined) return { kind: "usage-error", message: "no command given" };
  if (request.targets !== undefined) {
    for (const target of request.targets) {
      if (!VALID_TARGETS.includes(target)) {
        return {
          kind: "usage-error",
          message: `unknown target '${target}' (expected codex or claude-code)`,
        };
      }
    }
  }
  return { kind: "run", request };
}
