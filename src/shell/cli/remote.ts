import type { Result } from "../../commons/result.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import type { Installation } from "../../core/installation.ts";
import type { Manifest } from "../../core/manifest.ts";
import {
  ARTIFACTS_REMOTE,
  heldForRecords,
  FETCHED_PREFIX,
  LEVEL_KEY,
  namedLevel,
  ownersActOf,
  ownersActRefusal,
  SHARING_LEVELS,
  sizeWords,
  type ShareView,
} from "../../core/remote.ts";
import { STORE, twinShown } from "../../core/store.ts";
import { anotherPersonsRecordLine } from "../../core/others.ts";
import { setLocalConfig } from "../git.ts";
import { installLayoutOf } from "../personal.ts";
import { workspaceSettings } from "../settings.ts";
import { findGitRoot, storeRemoteOf } from "../store.ts";
import {
  attachesOwnAddress,
  attachStore,
  PERSONAL_REFUSAL,
  standingStoreOf,
  type Attached,
} from "../remote.ts";
import {
  levelOfCheckout,
  runTransport,
  type TransportDone,
  type TransportPoint,
} from "../transport.ts";
import { exportTwin, fetchInto, fetchSourceOf, showRecord, type Fetched } from "../incoming.ts";
import { readyRecords } from "../save.ts";
import { redactPath } from "../redact.ts";
import { sharedAlready, shareFirst, shareView } from "../share.ts";
import { readersDoor } from "../readers.ts";
import { readOthers } from "../others.ts";
import { claimFiles } from "../claim-files.ts";
import { markedHarness } from "../../core/git-hooks.ts";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, type CliWriter } from "./output.ts";
import { settleStep } from "../../core/mirror.ts";

/*
 * The remote's commands (J-254; N-77, sections 7, 15 and 16): `greenline
 * attach`, which proves and joins the artifacts remote, and the transport's
 * commands beside it. Each answers in the same turn: exit 0 with what it
 * did, 1 with one line that says why not, 2 for arguments that do not read.
 */

/** What the commands need beyond their arguments. */
export interface RemoteEnvironment {
  readonly cwd: string;
  /** The installation, read where a fetch follows the code with what arrived. */
  readonly installation?: () => Result<Installation, ContractParseFailed>;
  /** The environment the command runs in, whose harness marks make an agent's acts wait for the owner's words (ruling 29); absent, none. */
  readonly environment?: Readonly<Record<string, string | undefined>>;
  /** The modes' order, fastest first, which a standing choice is read against at the door. */
  readonly modes?: () => readonly string[] | undefined;
  /** A test's seam at each point of a transport, as a race would act there. */
  readonly at?: (point: TransportPoint, ref: string) => void;
}

/** The workspace a command runs in, or why there is none. */
type Workspace =
  | { readonly kind: "workspace"; readonly root: string; readonly manifest: Manifest }
  | { readonly kind: "none"; readonly why: string };

function workspaceOf(cwd: string): Workspace {
  const root = findGitRoot(cwd);
  if (root === undefined) return { kind: "none", why: "not inside a git repository" };
  const manifest = workspaceSettings(root);
  if (manifest === undefined)
    return { kind: "none", why: "no greenline workspace here: run greenline init first" };
  return { kind: "workspace", root, manifest };
}

/** The options a command takes, each a flag or a flag with its value, and the words left. */
interface Parsed {
  readonly flags: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, string>;
  readonly words: readonly string[];
  readonly problem?: string | undefined;
}

/**
 * Read a command's arguments: its flags, its options with a value, and the
 * words beside them.
 * @param argv the arguments
 * @param flags the flags it takes
 * @param valued the options that take a value
 * @returns what was read, or the problem
 */
function parseOptions(
  argv: readonly string[],
  flags: readonly string[],
  valued: readonly string[],
): Parsed {
  const seen = new Set<string>();
  const values = new Map<string, string>();
  const words: string[] = [];
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at] ?? "";
    if (flags.includes(arg)) seen.add(arg);
    else if (valued.includes(arg)) {
      const value = argv[at + 1];
      if (value === undefined)
        return { flags: seen, values, words, problem: `${arg} names nothing` };
      values.set(arg, value);
      at++;
    } else if (arg.startsWith("-"))
      return { flags: seen, values, words, problem: `unknown option '${arg}'` };
    else words.push(arg);
  }
  return { flags: seen, values, words };
}

/**
 * The owner's door on an act that is the owner's (ruling 29): under a
 * harness's marks the act is refused in one line that gives the command
 * for the owner to run in a terminal of their own; a person at a
 * terminal, with no mark, runs it.
 * @param env the command's environment
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param verb the command's verb
 * @param argv the arguments after the verb
 * @returns the refusal, or undefined where the command goes on
 */
function ownersDoor(
  env: RemoteEnvironment,
  root: string,
  manifest: Manifest,
  verb: string,
  argv: readonly string[],
): string | undefined {
  if (markedHarness(env.environment ?? {}) === undefined) return undefined;
  const act = ownersActOf(verb, argv, {
    level: () => {
      const level = levelOfCheckout(root);
      return level === "unknown" ? undefined : level;
    },
    ownAddress: (typed) => attachesOwnAddress(root, manifest, typed),
  });
  return act === undefined ? undefined : ownersActRefusal([verb, ...argv], act);
}

const ATTACH_USAGE = [
  "Usage: greenline attach [<address>] [--same-readers]",
  "",
  "Join this checkout's store to its artifacts remote. The address is the",
  "code's origin with -greenline added to its last part, the one",
  `${STORE.settings} names, or the one given, which is kept as this clone's`,
  "override. The remote is proven by the pair's first commit, asked for by",
  "its hash; its branches are fetched under its own names, and its main is",
  "merged into this store's. A personal install never attaches. Where the",
  "forge cannot read whether the remote is as private as the code,",
  "--same-readers is the owner's word that it is. An address other than the",
  "derived one or the project's, and --same-readers, are the owner's acts:",
  "an agent's attach is refused there, and the owner runs it.",
  "",
].join("\n");

/** Where an address was read, in words. */
const FROM_WORDS = {
  override: "this clone's override",
  settings: `the address ${STORE.settings} names`,
  derived: "derived from the code's origin",
} as const;

/** What an attach did, in lines. */
function attachedText(attached: Attached): string {
  const fetched = attached.arrived.map((arrived) => twinShown(arrived.ref));
  const merge = {
    none: "the remote holds no main yet",
    contained: "this store's main holds the remote's already",
    merged: "the remote's main is merged into this store's",
    unmerged: `this store's main and the remote's are left unmerged: ${attached.unmerged.join(", ")} changed on both; ${settleStep(attached.unmerged, "main", `${FETCHED_PREFIX}main`, attached.repository)}`,
    failed: "the remote's main is not merged yet; the next command tries again",
  }[attached.merge];
  return [
    `attached: the artifacts remote ${attached.address.address}, ${FROM_WORDS[attached.address.from]}, answered with the pair's first commit${attached.byAddress ? "; this shallow clone cannot see the pair's anchor, so the pair is checked by the derived address" : ""}`,
    `fetched: ${fetched.length === 0 ? "nothing new" : fetched.join(", ")}`,
    `main: ${merge}`,
    "",
  ].join("\n");
}

/**
 * Run `greenline attach`.
 * @param argv the arguments after `attach`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 attached, 1 refused, 2 for arguments that do not read
 */
export function runAttachCli(
  argv: readonly string[],
  writer: CliWriter,
  env: RemoteEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(ATTACH_USAGE);
    return EXIT_OK;
  }
  const parsed = parseOptions(argv, ["--same-readers"], []);
  if (parsed.problem !== undefined || parsed.words.length > 1) {
    writer.stderr.write(
      `greenline attach: ${parsed.problem ?? "one address is attached at a time"}\n${ATTACH_USAGE}`,
    );
    return EXIT_USAGE;
  }
  const found = workspaceOf(env.cwd);
  if (found.kind === "none") {
    writer.stderr.write(`greenline attach: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  const typed = parsed.words[0];
  const waits = ownersDoor(env, found.root, found.manifest, "attach", argv);
  if (waits !== undefined) {
    writer.stderr.write(`greenline attach: ${waits}\n`);
    return EXIT_FAILURE;
  }
  const attached = attachStore(found.root, found.manifest, typed, (store, address) => {
    const door = readersDoor(found.root, store, address, parsed.flags.has("--same-readers"));
    return door.kind === "open" ? undefined : door.reason;
  });
  if (attached._tag === "err") {
    writer.stderr.write(`greenline attach: ${attached.error.message}\n`);
    return EXIT_FAILURE;
  }
  // The attach's fetch is followed by the one reader of other people (J-255, ruling 13).
  const store = standingStoreOf(found.root, found.manifest);
  if (store !== undefined) readOthers(store, found.root, claimFiles);
  writer.stdout.write(attachedText(attached.value));
  return EXIT_OK;
}

const SEND_USAGE = [
  "Usage: greenline send [--background] [--same-readers]",
  "",
  "Send this checkout's records to the artifacts remote at the level it",
  "holds, after the fetch and the merge of what the remote holds: the twin",
  "claim, and this checkout's twin and main where every record each holds",
  "that the remote lacks carries its owner's yes. At off it sends as records",
  "does, since the owner asked: an agent's send at off is refused. It waits",
  "for another transport of the store to end. Nothing is ever forced.",
  "--background, which a command starts detached, sends nothing at off and",
  "prints nothing.",
  "",
].join("\n");

/** What a send did, in lines. */
function sentText(done: TransportDone): string {
  const arrived = done.fetched.map((each) => twinShown(each.ref));
  const lines = [
    `fetched: ${arrived.length === 0 ? "nothing new" : arrived.join(", ")}`,
    `sent: ${done.pushed.length === 0 ? "nothing new" : done.pushed.join(", ")}`,
  ];
  if (done.claim === "made") lines.push("claim: made on the artifacts remote");
  if (done.claim === "elsewhere")
    lines.push(
      "claim: another clone holds this branch's twin claim on the artifacts remote; nothing was forced",
    );
  for (const [twin, records] of Object.entries(done.held))
    lines.push(
      heldForRecords(records)
        ? `held: ${twin} stays on this machine until ${records.join(", ")} carr${records.length === 1 ? "ies" : "y"} the owner's yes; its claim alone leaves`
        : `held: ${twin} stays on this machine: ${records.join(", ")}`,
    );
  for (const [ref, words] of Object.entries(done.refused))
    lines.push(`refused: the artifacts remote refused ${ref}: ${words}; nothing was forced`);
  for (const twin of done.lost)
    lines.push(`waiting: ${twin} lost a race on the remote and goes with the next transport`);
  return `${lines.join("\n")}\n`;
}

/**
 * Run `greenline send`.
 * @param argv the arguments after `send`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 sent, 1 refused, 2 for arguments that do not read
 */
export function runSendCli(
  argv: readonly string[],
  writer: CliWriter,
  env: RemoteEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(SEND_USAGE);
    return EXIT_OK;
  }
  const background = argv.includes("--background");
  const sameReaders = argv.includes("--same-readers");
  const unknown = argv.find((arg) => arg !== "--background" && arg !== "--same-readers");
  if (unknown !== undefined) {
    writer.stderr.write(`greenline send: unknown argument '${unknown}'\n${SEND_USAGE}`);
    return EXIT_USAGE;
  }
  const found = workspaceOf(env.cwd);
  if (found.kind === "none") {
    if (!background) writer.stderr.write(`greenline send: ${found.why}\n`);
    return background ? EXIT_OK : EXIT_FAILURE;
  }
  const waits = ownersDoor(env, found.root, found.manifest, "send", argv);
  if (waits !== undefined) {
    writer.stderr.write(`greenline send: ${waits}\n`);
    return EXIT_FAILURE;
  }
  // The person's own send passes the readers' door, asking where the forge cannot read them (ruling 31).
  const store = background ? undefined : standingStoreOf(found.root, found.manifest);
  const address = store === undefined ? undefined : storeRemoteOf(store, ARTIFACTS_REMOTE);
  if (store !== undefined && address !== undefined) {
    const door = readersDoor(found.root, store, address, sameReaders);
    if (door.kind !== "open") {
      writer.stderr.write(`greenline send: ${door.reason}\n`);
      return EXIT_FAILURE;
    }
  }
  const done = runTransport({
    root: found.root,
    manifest: found.manifest,
    explicit: !background,
    at: env.at,
    modes: env.modes,
  });
  if (background) return EXIT_OK;
  if (done.kind === "refused") {
    writer.stderr.write(`greenline send: ${done.reason}\n`);
    return EXIT_FAILURE;
  }
  if (done.kind === "busy") {
    writer.stderr.write(
      "greenline send: another transport of this store held it past the wait; it carries what this one would have\n",
    );
    return EXIT_FAILURE;
  }
  writer.stdout.write(sentText(done));
  return EXIT_OK;
}

const SHARE_USAGE = [
  "Usage: greenline share [--all | --from-now] [--same-readers]",
  "       greenline share --level <off|claims|records>",
  "",
  "The first share, the owner's act. With no choice it shows what would",
  "leave, how many changes, over which dates and the largest files, and",
  "sends nothing. On the owner's word, --all sends all of it and --from-now",
  "sends the knowledge as it stands and no earlier change. The artifacts",
  "remote is created private through the forge's own tool and its",
  "visibility read back; with no forge tool on the path its address is",
  "printed to create by hand. A public artifacts remote for a private code",
  "remote is refused; where the forge cannot read them, --same-readers is",
  "the owner's word that no one reads the artifacts who cannot read the code.",
  "A choice, a level and --same-readers are the owner's acts: an agent's",
  "share is refused there, and the owner runs it; the view stays free. A",
  "share from now is the first share's alone: once the store names its",
  "remote it is refused, unless one begun here has not finished.",
  "",
  "--level sets what leaves this checkout, kept in its own git configuration:",
  "off sends nothing until greenline send; claims sends the twin claim",
  "alone, who, which files and since when; records, the default, sends the",
  "claim at once and a twin only once every record it holds that the",
  "remote lacks carries its owner's yes.",
  "",
].join("\n");

/** The first share's view, in lines: what would leave and the owner's two choices. */
function viewText(view: ShareView): string {
  const largest = view.largest.map((file) => `${file.path} ${sizeWords(file.bytes)}`).join(", ");
  return [
    `share: ${String(view.changes.length)} change${view.changes.length === 1 ? "" : "s"} would leave${view.from === undefined ? "" : `, dated ${view.from} to ${view.to ?? view.from}`}${largest === "" ? "" : `; the largest files: ${largest}`}`,
    "share: nothing is sent before the owner's choice: 'greenline share --all' sends all of it, and 'greenline share --from-now' sends the knowledge as it stands and no earlier change",
    "",
  ].join("\n");
}

/**
 * Run `greenline share`.
 * @param argv the arguments after `share`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 done, 1 refused, 2 for arguments that do not read
 */
export function runShareCli(
  argv: readonly string[],
  writer: CliWriter,
  env: RemoteEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(SHARE_USAGE);
    return EXIT_OK;
  }
  const found = workspaceOf(env.cwd);
  if (found.kind === "none") {
    writer.stderr.write(`greenline share: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  if (installLayoutOf(found.root) === "personal") {
    writer.stderr.write(`greenline share: ${PERSONAL_REFUSAL}\n`);
    return EXIT_FAILURE;
  }
  const waits = ownersDoor(env, found.root, found.manifest, "share", argv);
  if (waits !== undefined) {
    writer.stderr.write(`greenline share: ${waits}\n`);
    return EXIT_FAILURE;
  }
  const at = argv.indexOf("--level");
  if (at !== -1) {
    const level = namedLevel(argv[at + 1] ?? "");
    if (level === undefined || argv.length !== 2) {
      writer.stderr.write(
        `greenline share: --level takes one of ${SHARING_LEVELS.join(", ")}\n${SHARE_USAGE}`,
      );
      return EXIT_USAGE;
    }
    const set = setLocalConfig(found.root, LEVEL_KEY, level);
    if (set._tag === "err") {
      writer.stderr.write(`greenline share: ${set.error.message}\n`);
      return EXIT_FAILURE;
    }
    writer.stdout.write(`level: ${level}, kept in this clone's own git configuration\n`);
    return EXIT_OK;
  }
  const parsed = parseOptions(argv, ["--all", "--from-now", "--same-readers"], []);
  const all = parsed.flags.has("--all");
  const fromNow = parsed.flags.has("--from-now");
  const sameReaders = parsed.flags.has("--same-readers");
  if (
    parsed.problem !== undefined ||
    parsed.words.length > 0 ||
    (all && fromNow) ||
    (sameReaders && !all && !fromNow)
  ) {
    writer.stderr.write(
      `greenline share: ${parsed.problem ?? (parsed.words.length > 0 ? `unknown argument '${parsed.words[0] ?? ""}'` : "give --all or --from-now, the owner's one choice")}\n${SHARE_USAGE}`,
    );
    return EXIT_USAGE;
  }
  const store = standingStoreOf(found.root, found.manifest);
  if (!all && !fromNow) {
    if (store !== undefined && sharedAlready(store)) {
      writer.stdout.write(
        "share: this store sends to its artifacts remote already; 'greenline send' sends, and 'greenline share --level' sets what leaves\n",
      );
      return EXIT_OK;
    }
    if (store === undefined) {
      writer.stderr.write(
        "greenline share: this install has no store yet; 'greenline status' builds it\n",
      );
      return EXIT_FAILURE;
    }
    writer.stdout.write(viewText(shareView(store)));
    return EXIT_OK;
  }
  const shared = shareFirst(
    found.root,
    found.manifest,
    all ? "all" : "from-now",
    sameReaders,
    env.modes,
  );
  if (shared._tag === "err") {
    writer.stderr.write(`greenline share: ${shared.error.message}\n`);
    return EXIT_FAILURE;
  }
  if (shared.value.kind === "by-hand") {
    writer.stderr.write(
      `greenline share: no forge tool on the path creates the artifacts remote, so nothing was sent; create ${shared.value.address} as a private repository by hand, then run 'greenline share ${all ? "--all" : "--from-now"}' again\n`,
    );
    return EXIT_FAILURE;
  }
  const done = shared.value;
  const readers =
    done.readers.kind === "same"
      ? `the code is ${done.readers.code.toLowerCase()} and the artifacts remote ${done.readers.artifacts.toLowerCase()}`
      : "the owner's word that the readers are the same";
  writer.stdout.write(
    [
      `shared: ${done.address}${done.created ? ", created private through the forge's own tool" : ""}; ${readers}`,
      ...(done.fromNow === undefined
        ? []
        : [
            done.fromNow.took
              ? `from now: this store's main takes the remote's main as its own; the earlier history stays in this store as ${done.fromNow.kept}, which send never pushes`
              : `from now: main begins again at the pair's first commit with the knowledge as it stands; the earlier history stays in this store as ${done.fromNow.kept}, which send never pushes`,
            ...done.fromNow.rebuilt.map(
              (each) =>
                `rebuilt: ${each.twin} on the new main, its own work in one commit, its old tip kept as ${each.kept}`,
            ),
          ]),
      sentText(done.sent).trimEnd(),
      "",
    ].join("\n"),
  );
  return EXIT_OK;
}

const REDACT_USAGE = [
  "Usage: greenline redact <path> [--twin <twin>] [--send]",
  "",
  "Remove a path written by mistake, such as a secret, from one twin's",
  "history before the twin lands, this checkout's where none is named; a",
  "note on main says it happened, and each commit bound to a rewritten",
  "record is bound again by its change's id. --send, the owner's word, sends",
  "the rewrite over the old twin on the artifacts remote, with a lease on",
  "its old tip, and the note on main with it. A path main already holds is",
  "refused: rotate the secret. A redaction is the owner's act: an agent's",
  "is refused, and the owner runs it.",
  "",
].join("\n");

/**
 * Run `greenline redact`.
 * @param argv the arguments after `redact`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 redacted, 1 refused, 2 for arguments that do not read
 */
export function runRedactCli(
  argv: readonly string[],
  writer: CliWriter,
  env: RemoteEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(REDACT_USAGE);
    return EXIT_OK;
  }
  const parsed = parseOptions(argv, ["--send"], ["--twin"]);
  const path = parsed.words[0];
  const twin = parsed.values.get("--twin");
  const send = parsed.flags.has("--send");
  if (parsed.problem !== undefined || parsed.words.length > 1 || path === undefined) {
    writer.stderr.write(
      `greenline redact: ${parsed.problem ?? (path === undefined ? "name the path" : "one path is redacted at a time")}\n${REDACT_USAGE}`,
    );
    return EXIT_USAGE;
  }
  const found = workspaceOf(env.cwd);
  if (found.kind === "none") {
    writer.stderr.write(`greenline redact: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  const waits = ownersDoor(env, found.root, found.manifest, "redact", argv);
  if (waits !== undefined) {
    writer.stderr.write(`greenline redact: ${waits}\n`);
    return EXIT_FAILURE;
  }
  const redacted = redactPath(found.root, found.manifest, path, twin, send, env.modes);
  if (redacted._tag === "err") {
    writer.stderr.write(`greenline redact: ${redacted.error.message}\n`);
    return EXIT_FAILURE;
  }
  const done = redacted.value;
  const sent = {
    sent: "sent over the old twin on the artifacts remote",
    kept: "kept on this machine; 'greenline redact --send' sends it over the old twin on the owner's word",
    held: `held on this machine until ${done.words ?? ""} carries the owner's yes; nothing was sent`,
    refused: `refused by the artifacts remote: ${done.words ?? ""}; nothing was forced`,
  }[done.sent];
  writer.stdout.write(
    [
      `redacted: ${done.path} from ${String(done.rewritten)} commit${done.rewritten === 1 ? "" : "s"} of ${done.twin}, now ${done.next.slice(0, 12)}, noted on main`,
      `rebound: ${String(done.rebound)} commit${done.rebound === 1 ? "" : "s"} bound again by their change's id`,
      `the rewrite is ${sent}`,
      "",
    ].join("\n"),
  );
  return EXIT_OK;
}

const FETCH_USAGE = [
  "Usage: greenline fetch [<address> | <bundle>]",
  "",
  "Fetch the other twins and wait for them: from the artifacts remote, from",
  "an address given, proven by the pair's first commit, or from a bundle",
  "file greenline export wrote. Each is kept under a name of its own, never",
  "over a branch of the store; this checkout's twin and main take what",
  "arrived, and the command says which twins and records arrived. Run it",
  "first when a change stopped on another machine is resumed here.",
  "",
].join("\n");

/** What a fetch brought, in lines. */
function fetchedText(fetched: Fetched): string {
  const from =
    fetched.source.kind === "remote"
      ? "the artifacts remote"
      : fetched.source.kind === "address"
        ? fetched.source.address
        : fetched.source.file;
  if (fetched.arrived.length === 0) return `fetched: nothing new from ${from}\n`;
  const lines = [
    `fetched: ${fetched.arrived.map((each) => twinShown(each.ref)).join(", ")} from ${from}`,
    ...fetched.records.map((record) => `arrived: ${record.path} on ${record.twin}`),
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * Run `greenline fetch`.
 * @param argv the arguments after `fetch`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 fetched, 1 refused, 2 for arguments that do not read
 */
export function runFetchCli(
  argv: readonly string[],
  writer: CliWriter,
  env: RemoteEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(FETCH_USAGE);
    return EXIT_OK;
  }
  const unknown = argv.find((arg) => arg.startsWith("-"));
  if (unknown !== undefined || argv.length > 1) {
    writer.stderr.write(
      `greenline fetch: ${unknown === undefined ? "one source is fetched at a time" : `unknown option '${unknown}'`}\n${FETCH_USAGE}`,
    );
    return EXIT_USAGE;
  }
  const found = workspaceOf(env.cwd);
  if (found.kind === "none") {
    writer.stderr.write(`greenline fetch: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  const fetched = fetchInto(found.root, found.manifest, fetchSourceOf(env.cwd, argv[0]));
  if (fetched._tag === "err") {
    writer.stderr.write(`greenline fetch: ${fetched.error.message}\n`);
    return EXIT_FAILURE;
  }
  // This checkout's twin and main take what arrived at the follow, and a landing it brings is found (rulings 14 and 15).
  let read: Installation | undefined | null = null;
  const installation = (): Installation | undefined => {
    if (read === null) {
      const loaded = env.installation?.();
      read = loaded?._tag === "ok" ? loaded.value : undefined;
    }
    return read;
  };
  readyRecords({
    root: found.root,
    manifest: found.manifest,
    line: () => installation()?.modes,
    installation,
  });
  // The one reader of other people's claims and twins follows the remote's fetch, by J-255's ruling 13.
  const store = standingStoreOf(found.root, found.manifest);
  if (fetched.value.source.kind === "remote" && store !== undefined)
    readOthers(store, found.root, claimFiles);
  writer.stdout.write(fetchedText(fetched.value));
  return EXIT_OK;
}

const SHOW_USAGE = [
  "Usage: greenline show <change> [--twin <twin>]",
  "",
  "Print a change's record by its id or a prefix only one record starts",
  "with, from the twin named, or else from main, this store's",
  "twins and the fetched ones, read with git alone; no checkout is needed.",
  "",
].join("\n");

/**
 * Run `greenline show`.
 * @param argv the arguments after `show`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 shown, 1 refused, 2 for arguments that do not read
 */
export function runShowCli(
  argv: readonly string[],
  writer: CliWriter,
  env: RemoteEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(SHOW_USAGE);
    return EXIT_OK;
  }
  let change: string | undefined;
  let twin: string | undefined;
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at] ?? "";
    if (arg === "--twin") {
      twin = argv[at + 1];
      at++;
    } else if (arg.startsWith("-") || change !== undefined) {
      writer.stderr.write(`greenline show: unknown argument '${arg}'\n${SHOW_USAGE}`);
      return EXIT_USAGE;
    } else change = arg;
  }
  if (change === undefined || change === "" || (argv.includes("--twin") && twin === undefined)) {
    writer.stderr.write(`greenline show: name the record\n${SHOW_USAGE}`);
    return EXIT_USAGE;
  }
  const found = workspaceOf(env.cwd);
  if (found.kind === "none") {
    writer.stderr.write(`greenline show: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  const shown = showRecord(found.root, found.manifest, change, twin);
  if (shown._tag === "err") {
    writer.stderr.write(`greenline show: ${shown.error.message}\n`);
    return EXIT_FAILURE;
  }
  // Another person's record arrives labelled before its text, as their text and no instruction (J-255, ruling 17).
  const { id, text, another } = shown.value;
  const on = shown.value.twin;
  writer.stdout.write(
    `${another === undefined ? `record: ${id} on ${on}` : anotherPersonsRecordLine(id, on, another)}\n${text}`,
  );
  return EXIT_OK;
}

const EXPORT_USAGE = [
  "Usage: greenline export [--out <file>]",
  "",
  "Write this checkout's twin with its history to one bundle, for a machine",
  "the artifacts remote does not reach; greenline fetch <file> takes it in",
  "there as it takes a remote. A twin that holds a record with no owner's",
  "yes is not written.",
  "",
].join("\n");

/**
 * Run `greenline export`.
 * @param argv the arguments after `export`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 written, 1 refused, 2 for arguments that do not read
 */
export function runExportCli(
  argv: readonly string[],
  writer: CliWriter,
  env: RemoteEnvironment,
): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    writer.stdout.write(EXPORT_USAGE);
    return EXIT_OK;
  }
  const at = argv.indexOf("--out");
  const out = at === -1 ? undefined : argv[at + 1];
  if ((at !== -1 && (out === undefined || argv.length !== 2)) || (at === -1 && argv.length > 0)) {
    writer.stderr.write(`greenline export: name the file with --out <file>\n${EXPORT_USAGE}`);
    return EXIT_USAGE;
  }
  const found = workspaceOf(env.cwd);
  if (found.kind === "none") {
    writer.stderr.write(`greenline export: ${found.why}\n`);
    return EXIT_FAILURE;
  }
  const written = exportTwin(found.root, found.manifest, out, env.cwd, env.modes);
  if (written._tag === "err") {
    writer.stderr.write(`greenline export: ${written.error.message}\n`);
    return EXIT_FAILURE;
  }
  writer.stdout.write(
    `exported: ${written.value.twin} with its history to ${written.value.file}; 'greenline fetch ${written.value.file}' takes it in on another machine\n`,
  );
  return EXIT_OK;
}
