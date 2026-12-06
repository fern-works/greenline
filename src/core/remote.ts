import { z } from "zod";
import { ARTIFACTS, CHANGE_ID_SOURCE, RECORDS } from "./store.ts";

/*
 * The remote, its pure half (J-254; N-77, sections 3, 4, 7, 15 and 16): the
 * artifacts remote's address derived from the code's origin (point P13) and
 * the order an override, the settings' address and the derived one are
 * taken in (ruling 11); the sharing levels (ruling 16); the twin claim's
 * branch and its one small file (ruling 18); the door a twin passes before
 * it leaves, every record it holds that the remote lacks carrying its
 * owner's yes (rulings 3 and 16); and the note of the last transport the
 * status reads with no git process. The shell half, `src/shell/remote.ts`,
 * runs the transport through the store's git handle.
 */

/** What `-greenline` the artifacts' address adds to the last part of the code's path. */
const SUFFIX = "-greenline";

/**
 * The artifacts remote's address derived from the code's origin (N-77,
 * point P13): a trailing `.git` taken off, `-greenline` added to the last
 * part of the path, and the `.git` put back where it stood; a path on disk
 * is treated the same way, and a trailing separator is dropped.
 * @param origin the code's origin, in any form git takes
 * @returns the derived address, or undefined where the origin names no path's last part
 */
export function derivedAddress(origin: string): string | undefined {
  const trimmed = origin.trim().replace(/[\\/]+$/, "");
  const git = /\.git$/i.exec(trimmed);
  const base = git === null ? trimmed : trimmed.slice(0, -git[0].length);
  // The last separator: a slash or a backslash, or the colon of the scp form `host:path`.
  const separator = Math.max(base.lastIndexOf("/"), base.lastIndexOf("\\"), scpColon(base));
  const name = base.slice(separator + 1);
  if (name === "" || /^[a-z][a-z0-9+.-]*:$/i.test(base.slice(0, separator + 1) + name))
    return undefined;
  // A URL with a host and no path (`https://github.com`) has no repository to name.
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/]*$/i.test(base)) return undefined;
  return `${base.slice(0, separator + 1)}${name}${SUFFIX}${git === null ? "" : git[0]}`;
}

/** The colon of git's scp form, `user@host:path`, where the address is one; -1 elsewhere. */
function scpColon(address: string): number {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) return -1;
  // A drive letter, `C:\`, is a path on disk, not a host.
  if (/^[a-z]:[\\/]/i.test(address)) return -1;
  const colon = address.indexOf(":");
  const slash = address.indexOf("/");
  return colon !== -1 && (slash === -1 || colon < slash) ? colon : -1;
}

/** Where an address was taken from: the clone's override, the settings, or the code's origin. */
export type AddressFrom = "override" | "settings" | "derived";

/** The places an address may be read from, each where it stands. */
export interface AddressSources {
  /** The code clone's own git configuration's override (ruling 11). */
  readonly override?: string | undefined;
  /** The address `.greenline.json` holds, written only where the project's real one differs. */
  readonly settings?: string | undefined;
  /** The code's origin, from which the address is derived. */
  readonly origin?: string | undefined;
}

/** The address greenline uses for the artifacts remote, and where it was read. */
export interface ArtifactsAddress {
  readonly address: string;
  readonly from: AddressFrom;
}

/**
 * The artifacts remote's address, in its order (ruling 11): the clone's
 * override wins over the settings' address, which wins over the address
 * derived from the code's origin.
 * @param sources what stands of each
 * @returns the address, or undefined where none stands
 */
export function addressOrder(sources: AddressSources): ArtifactsAddress | undefined {
  // An address git would read as an option is no address (the falsifier's finding 11).
  const given = (value: string | undefined): string | undefined =>
    value === undefined || value.trim() === "" || value.trim().startsWith("-")
      ? undefined
      : value.trim();
  const override = given(sources.override);
  if (override !== undefined) return { address: override, from: "override" };
  const settings = given(sources.settings);
  if (settings !== undefined) return { address: settings, from: "settings" };
  const origin = given(sources.origin);
  const derived = origin === undefined ? undefined : derivedAddress(origin);
  return derived === undefined ? undefined : { address: derived, from: "derived" };
}

/**
 * The forge's repository an address names, `owner/name`, for the forge's
 * own tool (ruling 27): a GitHub address in its https, ssh or scp form;
 * none for any other, which the person creates by hand.
 * @param address the address
 * @returns the repository, or undefined
 */
export function forgeRepository(address: string): string | undefined {
  const match =
    /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/:]+@)github\.com(?::\d+)?[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(
      address.trim(),
    );
  return match?.[1] === undefined || match[2] === undefined ? undefined : `${match[1]}/${match[2]}`;
}

/** The sharing levels, each what leaves a checkout (ruling 16). */
export const SHARING_LEVELS = ["off", "claims", "records"] as const;

/** A sharing level. */
export type SharingLevel = (typeof SHARING_LEVELS)[number];

/** The level a checkout holds where its git configuration names none. */
const DEFAULT_LEVEL: SharingLevel = "records";

/** The key of the code clone's own git configuration that holds the level. */
export const LEVEL_KEY = "greenline.share";

/** The key of the code clone's own git configuration that holds the address override. */
export const ADDRESS_KEY = "greenline.artifacts";

/** A level as a checkout's key reads: one of the three, or a word that is none of them. */
export type LevelRead = SharingLevel | "unknown";

/**
 * A level as its key holds it (ruling 34): the default where none is set,
 * and `unknown` for a word that is none of the three, which sends nothing.
 * @param value the key's value
 * @returns the level
 */
export function levelOf(value: string | undefined): LevelRead {
  if (value === undefined || value.trim() === "") return DEFAULT_LEVEL;
  return namedLevel(value) ?? "unknown";
}

/**
 * Whether a word names a level.
 * @param value the word
 * @returns the level, or undefined
 */
export function namedLevel(value: string): SharingLevel | undefined {
  return SHARING_LEVELS.find((level) => level === value.trim().toLowerCase());
}

/** The name the store's artifacts remote takes in the store, under which its branches are fetched. */
export const ARTIFACTS_REMOTE = "origin";

/** The refs a fetch of the artifacts remote lays its branches under, never over a branch of the store (ruling 14). */
export const FETCHED_PREFIX: string = `refs/remotes/${ARTIFACTS_REMOTE}/`;

/** The prefix of every fetched twin, from the remote, a typed address or a bundle. */
export const FETCHED_ROOT = "refs/remotes/";

/** The local refs that hold history a share from now kept, which `send` never pushes (ruling 27). */
export const KEPT_PREFIX = "refs/kept/";

/** The twin claim's branch for a code branch (ruling 18). */
export function claimBranch(branch: string): string {
  return `claim/${branch}`;
}

/** The twin claim's one file in its branch's tree. */
export const CLAIM_FILE = "claim.json";

/**
 * Who holds a twin claim, or wrote a commit of the artifacts (J-255, ruling
 * 20): the handle where one is claimed, git's own name, and the clone, the
 * checkout's name in its store.
 */
export interface Holder {
  readonly handle?: string | undefined;
  readonly name: string;
  readonly clone: string;
}

/** The twin claim's file: its holder, which files and since when (ruling 18; J-255, ruling 20). */
export interface TwinClaim {
  readonly branch: string;
  /** Who holds it: the handle, git's name and the clone. */
  readonly holder: Holder;
  /** Which files: the branch's changed files with the working tree's. */
  readonly files: readonly string[];
  /** Since when, an ISO time. */
  readonly since: string;
}

const holderSchema = z
  .object({ handle: z.string().min(1).optional(), name: z.string(), clone: z.string().min(1) })
  .strict();

/** An ISO time as a claim's `since` holds it: git's or JavaScript's form, nothing else (J-255, the review's finding 1). */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const claimSchema = z
  .object({
    branch: z.string().min(1),
    holder: holderSchema,
    files: z.array(z.string()),
    since: z.string().refine((value) => ISO_TIME.test(value) && Number.isFinite(Date.parse(value))),
  })
  .strict();

/**
 * The twin claim's file's bytes: fixed field order, the handle left out
 * where none is claimed, LF.
 * @param claim the claim
 * @returns the bytes
 */
export function serializeClaim(claim: TwinClaim): string {
  const { handle, name, clone } = claim.holder;
  return `${JSON.stringify(
    {
      branch: claim.branch,
      holder: handle === undefined ? { name, clone } : { handle, name, clone },
      files: [...claim.files],
      since: claim.since,
    },
    null,
    2,
  )}\n`;
}

/**
 * A twin claim's file, read loose.
 * @param text the file's text
 * @returns the claim, or undefined where it does not read
 */
export function parseClaim(text: string): TwinClaim | undefined {
  try {
    const parsed = claimSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return undefined;
    const { handle, name, clone } = parsed.data.holder;
    return {
      ...parsed.data,
      holder: handle === undefined ? { name, clone } : { handle, name, clone },
    };
  } catch {
    return undefined;
  }
}

/** A record the door reads: a change's or a discussion's, by its id. */
export interface RecordOfPath {
  readonly kind: "change" | "discussion";
  readonly id: string;
}

const LEDGER = RECORDS.ledger;
const DISCUSSIONS = new RegExp(`^${RECORDS.discussions}/(${CHANGE_ID_SOURCE})(?:\\.md$|/)`);
const CHANGE_PATHS = new RegExp(
  `^(?:${LEDGER}/(${CHANGE_ID_SOURCE})(?:\\.md$|/)|${RECORDS.plans}/(${CHANGE_ID_SOURCE})(?:/|$)|${RECORDS.visuals}/(${CHANGE_ID_SOURCE})(?:/|$))`,
);

/**
 * The record a path of the artifacts' tree belongs to, whose yes lets it
 * leave (rulings 3 and 16): a change's record, its folder, its plan
 * directory and its pictures by the change's id; a discussion's record and
 * its folder by the discussion's. Any other path, the map, the documents,
 * the atlas, the decisions and the pairing, is the project's knowledge and
 * belongs to no record.
 * @param path the path in the tree
 * @returns the record, or undefined
 */
export function recordOfPath(path: string): RecordOfPath | undefined {
  const discussion = DISCUSSIONS.exec(path)?.[1];
  if (discussion !== undefined) return { kind: "discussion", id: discussion };
  const change = CHANGE_PATHS.exec(path);
  const id = change?.[1] ?? change?.[2] ?? change?.[3];
  return id === undefined ? undefined : { kind: "change", id };
}

/**
 * A record's path in the artifacts' tree.
 * @param record the record
 * @returns the path
 */
export function recordFileOf(record: RecordOfPath): string {
  return record.kind === "discussion"
    ? `${RECORDS.discussions}/${record.id}.md`
    : `${LEDGER}/${record.id}.md`;
}

/** The front matter's fields the door reads, loose. */
function frontFields(text: string): ReadonlyMap<string, string> | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (match?.[1] === undefined) return undefined;
  const fields = new Map<string, string>();
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([a-z][a-z-]*):\s*(.*)$/.exec(line);
    if (field?.[1] !== undefined)
      fields.set(
        field[1],
        (field[2] ?? "")
          .trim()
          .replace(/^"(.*)"$/, "$1")
          .trim(),
      );
  }
  return fields;
}

/**
 * Whether a record holds its owner's yes, so its prose may leave the machine
 * (N-77, section 2, principle 6; rulings 3 and 16): a change's record whose
 * choice the owner made, `owner`, whose `proceed` setting stood for it,
 * `standing`, or whose proposal the owner accepted with the yes quoted,
 * `accepted` and a `yes` line; a discussion's record whose state is past
 * `open` with its `words` line (ruling 30). A record that does not read holds none, and a
 * standing choice holds it only where the `proceed` setting admits the
 * record's mode, as the hooks read it.
 * @param record the record's kind
 * @param text its text
 * @param admits whether the `proceed` setting admits a mode, false where it cannot be read
 * @returns true where it holds the yes
 */
export function recordHasYes(
  record: RecordOfPath["kind"],
  text: string,
  admits: (mode: string | undefined) => boolean,
): boolean {
  const fields = frontFields(text);
  if (fields === undefined) return false;
  // A discussion past open holds the yes with the owner's words line, which the writer holds to the journal (ruling 30).
  if (record === "discussion") {
    const state = fields.get("state");
    return (
      state !== undefined && state !== "" && state !== "open" && ownersWords(fields.get("words"))
    );
  }
  const choice = fields.get("choice");
  if (choice === "owner") return true;
  if (choice === "standing") return admits(fields.get("mode"));
  // The skeleton's placeholder is no one's words (the walk on the candidate).
  return choice === "accepted" && ownersWords(fields.get("yes"));
}

/** Whether a line holds words, neither empty nor the skeleton's placeholder. */
function ownersWords(value: string | undefined): boolean {
  const words = (value ?? "").trim();
  return words !== "" && !/^<[\s\S]*>$/.test(words);
}

/** What the last transport saw, which the status reads with no git process. */
export interface TransportNote {
  /** The address the store's remote names. */
  readonly address: string;
  /** When the last transport ran, an ISO time. */
  readonly at: string;
  /** Whether the remote answered it. */
  readonly answered: boolean;
  /** When the other twins were last fetched, an ISO time, where they were. */
  readonly fetched?: string | undefined;
  /** Whether the pair was checked by its address alone, a shallow clone that cannot see the anchor (ruling 12). */
  readonly byAddress?: boolean | undefined;
  /** Each twin held back by the door, with the records that lack their yes. */
  readonly held?: Readonly<Record<string, readonly string[]>> | undefined;
  /** Each held twin's tip as it was held, so a command starts no transport for it until it moves. */
  readonly heldAt?: Readonly<Record<string, string>> | undefined;
  /** Each push the remote refused, by its ref, with git's words (ruling 22). */
  readonly refused?: Readonly<Record<string, string>> | undefined;
  /** Each refused twin's tip as it was refused, so a command starts no transport for it until it moves. */
  readonly refusedAt?: Readonly<Record<string, string>> | undefined;
  /** Each code branch whose twin claim another holds (ruling 18). */
  readonly claimedElsewhere?: readonly string[] | undefined;
  /** Each code branch whose twin claim this clone held and another took over, and where its saves stand (J-255, ruling 19). */
  readonly takenOver?: Readonly<Record<string, TakenOver>> | undefined;
  /** The branch a push of `main` the remote refused left this clone's saves on (J-255, ruling 22). */
  readonly proposed?: string | undefined;
  /** The last reading of the same readers, or the owner's word for them, and what it held (ruling 31). */
  readonly readers?:
    | {
        readonly address: string;
        readonly by: "forge" | "owner";
        readonly at: string;
        readonly held?: string | undefined;
      }
    | undefined;
}

/**
 * A twin claim another took over from this clone (J-255, ruling 19): who
 * took it and since when, the set-aside name its saves go to, and where
 * they stand: on the remote under that name, on this machine at `claims`,
 * held by the door, or none, the remote's twin holding every one.
 */
export interface TakenOver {
  readonly by: string;
  readonly at: string;
  readonly aside: string;
  readonly stand: "remote" | "machine" | "held" | "none";
  /** What holds the saves on this machine, where the door holds them. */
  readonly held?: readonly string[] | undefined;
}

const takenOverSchema = z.object({
  by: z.string(),
  at: z.string(),
  aside: z.string(),
  stand: z.enum(["remote", "machine", "held", "none"]),
  held: z.array(z.string()).optional(),
});

const transportSchema = z.object({
  address: z.string(),
  at: z.string(),
  answered: z.boolean(),
  fetched: z.string().optional(),
  byAddress: z.boolean().optional(),
  held: z.record(z.string(), z.array(z.string())).optional(),
  heldAt: z.record(z.string(), z.string()).optional(),
  refused: z.record(z.string(), z.string()).optional(),
  refusedAt: z.record(z.string(), z.string()).optional(),
  claimedElsewhere: z.array(z.string()).optional(),
  takenOver: z.record(z.string(), takenOverSchema).optional(),
  proposed: z.string().optional(),
  readers: z
    .object({
      address: z.string(),
      by: z.enum(["forge", "owner"]),
      at: z.string(),
      held: z.string().optional(),
    })
    .optional(),
});

/**
 * The transport's note, read loose.
 * @param text the note's text
 * @returns the note, or undefined where it does not read
 */
export function parseTransportNote(text: string): TransportNote | undefined {
  try {
    const parsed = transportSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How old a picture is, in words: under a minute, minutes, hours or days.
 * @param from when it was taken, an ISO time
 * @param now the time now
 * @returns the age in words
 */
export function ageWords(from: string, now: Date): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - Date.parse(from)) / 1000));
  if (!Number.isFinite(seconds) || seconds < 60) return "under a minute ago";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${String(hours)} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${String(days)} days ago`;
}

/** How long the picture of the other twins stays fresh before a turn's start fetches again (N-77, section 15, statement 1). */
export const PICTURE_FRESH_MS: number = 10 * 60 * 1000;

/**
 * The knowledge a share from now sends as it stands (ruling 27): the pair's
 * own files, the lock bodies and the people, the atlas, the map, the
 * subsystems' pages, the documents, the interface home and the decisions;
 * never a change's record, its folder, its plan or its pictures, nor a
 * discussion's.
 * @param path a path in the artifacts' tree
 * @returns true where the path is the project's knowledge
 */
export function knowledgePath(path: string): boolean {
  const visuals = RECORDS.visuals;
  const folders = [
    `${ARTIFACTS.locks}/`,
    "people/",
    `${visuals}/atlas/`,
    `${visuals}/map/`,
    `${visuals}/subsystems/`,
    `${visuals}/documents/`,
    `${RECORDS.interface}/`,
    "decisions/",
  ];
  return (
    path === ARTIFACTS.pairing ||
    path === ARTIFACTS.format ||
    path === RECORDS.decisions ||
    folders.some((folder) => path.startsWith(folder))
  );
}

/** The first share's view of what would leave (ruling 27; N-77, section 15, statement 3). */
export interface ShareView {
  /** The changes whose records would leave. */
  readonly changes: readonly string[];
  /** The earliest and the latest of their dates. */
  readonly from: string | undefined;
  readonly to: string | undefined;
  /** The largest files, each with its size in bytes, largest first. */
  readonly largest: readonly { readonly path: string; readonly bytes: number }[];
}

/**
 * A size in words: bytes, kilobytes or megabytes.
 * @param bytes the size
 * @returns the words
 */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Whether what holds a twin back names its records, each of which lacks
 * the owner's yes, or a reason of the transport's own.
 * @param held the twin's entries
 * @returns true where they are records' paths
 */
export function heldForRecords(held: readonly string[]): boolean {
  return held.every((entry) => recordOfPath(entry) !== undefined);
}

/**
 * A code address without the credentials a URL may carry, as the pairing
 * file keeps it (the review's proposal): `https://user:token@host/...`
 * becomes `https://host/...`.
 * @param address the address
 * @returns the address without its user part
 */
export function withoutCredentials(address: string): string {
  return address.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, "$1");
}

/** What an owner's act reads of the checkout a command runs in, each read only where the act needs it. */
export interface OwnerActPlace {
  /** The checkout's sharing level, or undefined where it cannot be read. */
  readonly level: () => LevelRead | undefined;
  /**
   * Whether `attach` would name the derived address or the project's: the
   * address typed, or else the one attach takes, the clone's own override
   * counting as typed; undefined where the checkout cannot be read.
   */
  readonly ownAddress: (typed: string | undefined) => boolean | undefined;
}

/**
 * The owner's act a run of greenline's CLI is, in words, or undefined where
 * it is an agent's to run (ruling 29): any command given `--same-readers`;
 * `share` with a choice or a level; `redact`; `send` at the level `off`, or
 * where the level cannot be read; and `attach` to an address that is
 * neither the derived one nor the project's, or where that cannot be read.
 * The usage is no act. The share's view, `attach` to the derived or the
 * project's address, `fetch`, `show`, `export` and `send` at `claims` or
 * `records` stay an agent's. A takeover of a twin claim and the claim of a
 * handle are the person's own acts, whatever their words (J-255, rulings 9
 * and 10).
 * @param verb the command's verb
 * @param args the words after the verb
 * @param place what the act reads of the checkout
 * @returns the act's words, or undefined
 */
export function ownersActOf(
  verb: string,
  args: readonly string[],
  place: OwnerActPlace,
): string | undefined {
  if (
    ![
      "share",
      "redact",
      "send",
      "attach",
      "fetch",
      "show",
      "export",
      "takeover",
      "handle",
    ].includes(verb)
  )
    return undefined;
  if (args.includes("--help") || args.includes("-h")) return undefined;
  if (verb === "takeover") return "the takeover of another person's twin claim";
  if (verb === "handle") return "the claim of the name this person writes under";
  if (args.includes("--same-readers"))
    return "the owner's word that no one reads the artifacts who cannot read the code";
  if (verb === "share") {
    if (args.includes("--all") || args.includes("--from-now"))
      return "the first share's choice of what leaves this machine";
    if (args.some((arg) => arg === "--level" || arg.startsWith("--level=")))
      return "the choice of what leaves this checkout";
    return undefined;
  }
  if (verb === "redact") return "a rewrite of a twin's history";
  if (verb === "send") {
    if (args.includes("--background")) return undefined;
    const level = place.level();
    return level === "claims" || level === "records"
      ? undefined
      : "a send at the level off, where nothing leaves until the owner sends";
  }
  if (verb === "attach") {
    const typed = args.find((arg) => !arg.startsWith("-"));
    return place.ownAddress(typed) === true
      ? undefined
      : "the naming of an artifacts remote other than the derived one or the project's";
  }
  return undefined;
}

/**
 * The one line an owner's act refuses an agent with (ruling 29): the act
 * and the command for the owner to run in a terminal of their own.
 * @param words the command's words after the CLI's name
 * @param act the act, in words
 * @returns the line
 */
export function ownersActRefusal(words: readonly string[], act: string): string {
  const command = ["greenline", ...words.map(shellWord)].join(" ");
  return `${command} is the owner's act, ${act}, and an agent never runs it: tell the owner what it does, and they run it in a terminal of their own: ${command}`;
}

/** A word as a shell reads it back: quoted where it holds anything but plain characters. */
function shellWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}
