import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { err, ok, type Result } from "../commons/result.ts";
import type { Manifest } from "../core/manifest.ts";
import {
  parsePairing,
  PAIRING_FORMAT,
  serializePairing,
  type Pair,
  type PairingFile,
  type RemoteFacts,
} from "../core/pair.ts";
import {
  ADDRESS_KEY,
  addressOrder,
  ARTIFACTS_REMOTE,
  FETCHED_PREFIX,
  heldForRecords,
  LEVEL_KEY,
  levelOf,
  parseTransportNote,
  withoutCredentials,
  type ArtifactsAddress,
  type TakenOver,
  type TransportNote,
} from "../core/remote.ts";
import { fieldWords, personWords } from "../core/others.ts";
import { claimOfBranch } from "./others.ts";
import { ARTIFACTS } from "../core/store.ts";
import { readGit } from "./code-tree.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { setLocalConfig } from "./git.ts";
import { installLayoutOf } from "./personal.ts";
import {
  artifactsAt,
  bareRepository,
  codeConfigValue,
  codeHasRemote,
  codeOriginOf,
  codeShallow,
  openStore,
  readOnMain,
  refValueOf,
  storeFailure,
  storeFolderOf,
  storeFolderPath,
  storeRemoteOf,
  writeLocalCopy,
  type GitRun,
} from "./store.ts";
import { redactedHistory } from "./redactions.ts";
import { noteUnmerged } from "./unmerged.ts";
import { commitOnMain, mergeTwin, withWriterLock } from "./writer.ts";

/*
 * The artifacts remote, its shell half (J-254, rulings 2, 11, 12, 13 and 21;
 * N-77, sections 3, 4 and 7): the address taken in its order, the remote
 * proven by asking it for the pair's first commit by its hash, the store's
 * remote named with a partial clone's filter, its branches fetched under the
 * remote's own names and never over a branch of the store, the anchor
 * checked, and the remote's `main` merged into this store's by J-253's rule.
 * What the last transport saw is noted in the store's local folder, which
 * the status reads with no git process. Every git process runs through the
 * store's handle; only a transport touches the network.
 */

/** How long one git process of the transport may run before it is cut. */
const TRANSPORT_MS = 120_000;

/** The size past which a blob is fetched only when it is opened (N-77, section 5, statement 11). */
const PARTIAL_FILTER = "blob:limit=1m";

/** A git process of the transport: quiet, never asking for a password, bounded. */
export function transportRun(): GitRun {
  return {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    timeout: TRANSPORT_MS,
    maxBuffer: 64 * 1024 * 1024,
  };
}

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** A transport command refused, with the one line that says why. */
export class RemoteRefused extends Error {
  readonly _tag = "RemoteRefused" as const;
}

/** The one line a personal install's `attach`, `send` and `share` refuse with (ruling 21). */
export const PERSONAL_REFUSAL =
  "a personal install never sends to the team's remote: its records stay on this machine; 'greenline init --team' makes the install the team's, which can attach, send and share";

/**
 * The artifacts remote's address for a checkout, in its order (ruling 11):
 * the clone's override, the address `.greenline.json` holds, the one
 * derived from the code's origin; read with no git process.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @returns the address and where it was read, or undefined
 */
export function artifactsAddressOf(root: string, manifest: Manifest): ArtifactsAddress | undefined {
  const found = addressOrder({
    override: codeConfigValue(root, ADDRESS_KEY),
    settings: manifest.artifacts,
    origin: codeOriginOf(root),
  });
  return found === undefined ? undefined : { ...found, address: fromRoot(root, found.address) };
}

/**
 * Whether `attach` would name the derived address or the project's (ruling
 * 29): the address typed, or else the clone's own override, which counts
 * as typed, compared with the address derived from the code's origin and
 * the one `.greenline.json` holds; read with no git process.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param typed the address typed, where one was
 * @returns true where the address is the derived one or the project's
 */
export function attachesOwnAddress(
  root: string,
  manifest: Manifest,
  typed: string | undefined,
): boolean {
  const own = [
    addressOrder({ settings: manifest.artifacts }),
    addressOrder({ origin: codeOriginOf(root) }),
  ].flatMap((found) => (found === undefined ? [] : [fromRoot(root, found.address)]));
  const address = typed ?? addressOrder({ override: codeConfigValue(root, ADDRESS_KEY) })?.address;
  if (address === undefined) return own.length > 0;
  return own.includes(fromRoot(root, address.trim()));
}

/**
 * An address as the store's git reads it: a path on disk relative to the
 * code's folder made whole, since the store's git runs in the store's own
 * folder; any other address as it stands.
 * @param root the code checkout's root
 * @param address the address
 * @returns the address
 */
function fromRoot(root: string, address: string): string {
  const local =
    !/^[a-z][a-z0-9+.-]*:/i.test(address) && !/^[^/\\]+:/.test(address) && !isAbsolute(address);
  // A path on disk is made whole and plain, `..` and all, as the status names it.
  return local || isAbsolute(address) ? resolve(root, address) : address;
}

/** A share from now begun and not finished: the old `main` it began from, and when (ruling 32). */
export interface ShareBegun {
  readonly old: string;
  readonly at: string;
}

const BEGUN = z.object({ old: z.string(), at: z.string() });

/**
 * The note a share from now leaves before it changes anything (ruling 32),
 * read with no git process; while it stands nothing is sent, nothing
 * fetched is taken, and no landing is made, until the share finishes.
 * @param store the store's folder
 * @returns the note, or undefined where no share from now stands begun
 */
export function shareBegun(store: string): ShareBegun | undefined {
  let text: string;
  try {
    text = readFileSync(storeFolderPath(store, "sharing"), "utf8");
  } catch {
    return undefined;
  }
  try {
    const parsed = BEGUN.safeParse(JSON.parse(text));
    // A note that does not read still stands: nothing is sent until the share is run again.
    return parsed.success ? parsed.data : { old: "", at: "" };
  } catch {
    return { old: "", at: "" };
  }
}

/** The line a command refused while a share from now stands begun says. */
export const SHARE_BEGUN_WORDS =
  "a share from now began here and has not finished, so nothing is sent until it does: run 'greenline share --from-now' again";

/**
 * The note of the last transport, read with no git process.
 * @param store the store's folder
 * @returns the note, or undefined where none ran
 */
export function transportNote(store: string): TransportNote | undefined {
  try {
    return parseTransportNote(readFileSync(storeFolderPath(store, "transport"), "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Write the note of a transport, the fields given over the last note's.
 * @param store the store's folder
 * @param note what this transport saw
 */
export function noteTransport(store: string, note: TransportNote): void {
  mkdirSync(storeFolderPath(store, "local"), { recursive: true });
  // A note not written is written by the next transport; the status reads the last one.
  void atomicWriteFile(storeFolderPath(store, "transport"), `${JSON.stringify(note, null, 2)}\n`);
}

/**
 * The remote's facts for the pair's state, read with no git process
 * (ruling 12): whether the store names a remote, whether it answered the
 * last transport, whether the code has a remote, and whether the pair was
 * checked by its address alone.
 * @param root the code checkout's root
 * @param store the store's folder
 * @returns the facts
 */
export function remoteFactsOf(root: string, store: string): RemoteFacts {
  const named = storeRemoteOf(store, ARTIFACTS_REMOTE);
  const note = named === undefined ? undefined : transportNote(store);
  return {
    named: named !== undefined,
    answered: note?.answered,
    codeRemote: codeHasRemote(root),
    byAddress: note?.byAddress === true,
  };
}

/** What a fetch from the artifacts remote brought: each ref it moved, with its commit before and after. */
export interface Arrived {
  readonly ref: string;
  readonly before: string | undefined;
  readonly after: string;
}

/**
 * The refs under a prefix with their commits, read by one git process.
 * @param store the store's folder
 * @param prefix the prefix
 * @returns each ref's commit
 */
function refsUnder(store: string, prefix: string): ReadonlyMap<string, string> {
  try {
    const listed = artifactsAt(store).text(
      ["for-each-ref", "--format=%(refname) %(objectname)", prefix],
      QUIET,
    );
    return new Map(
      listed.split("\n").flatMap((line): [string, string][] => {
        const [ref, commit] = line.trim().split(" ");
        return ref === undefined || commit === undefined ? [] : [[ref, commit]];
      }),
    );
  } catch {
    return new Map();
  }
}

/**
 * What moved under a prefix between two readings.
 * @param before the refs before
 * @param after the refs after
 * @returns each ref that moved or arrived
 */
export function movedRefs(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): readonly Arrived[] {
  return [...after].flatMap(([ref, commit]) =>
    // A remote's HEAD names a branch and is no twin.
    ref.endsWith("/HEAD") || before.get(ref) === commit
      ? []
      : [{ ref, before: before.get(ref), after: commit }],
  );
}

/**
 * Fetch the artifacts remote's branches into the store, under the remote's
 * own names (ruling 14): one git process, whose ref updates the store's hook
 * lets through as the writer's.
 * @param store the store's folder
 * @returns what arrived, or git's words where the remote did not answer
 */
export function fetchRemote(store: string): Result<readonly Arrived[], RemoteRefused> {
  const before = refsUnder(store, FETCHED_PREFIX);
  try {
    artifactsAt(store).text(
      ["fetch", "--quiet", "--no-tags", "--prune", ARTIFACTS_REMOTE],
      transportRun(),
    );
  } catch (error) {
    return err(
      new RemoteRefused(
        storeFailure(store, error instanceof Error ? error : String(error)).message,
      ),
    );
  }
  return ok(movedRefs(before, refsUnder(store, FETCHED_PREFIX)));
}

/**
 * Prove an address was built for this pair (N-77, section 7, statement 4):
 * ask it for the pair's first commit by its hash, writing no ref.
 * @param store the store's folder
 * @param address the address
 * @param pair the pair
 * @returns nothing, or why it did not answer with the commit
 */
export function proveRemote(
  store: string,
  address: string,
  pair: Pair,
): Result<void, RemoteRefused> {
  // An empty repository of its own asks, since git asks a remote nothing for an object the store holds already.
  const asking = storeFolderPath(store, "local", `prove-${String(process.pid)}.git`);
  try {
    rmSync(asking, { recursive: true, force: true });
    bareRepository(asking).text(
      [
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        "--depth=1",
        address,
        pair.signature,
      ],
      transportRun(),
    );
    return ok(undefined);
  } catch (error) {
    const words = storeFailure(store, error instanceof Error ? error : String(error)).message;
    return err(
      new RemoteRefused(
        `the artifacts remote at ${address} did not answer with the pair's first commit ${pair.signature.slice(0, 12)}, so it was not built for this pair or does not stand yet; 'greenline share' creates it on the owner's word (${firstLine(words)})`,
      ),
    );
  } finally {
    rmSync(asking, { recursive: true, force: true });
  }
}

/** A text's first line. */
function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}

/**
 * Name the artifacts remote in the store: its address, its branches fetched
 * under its own names, and a partial clone's filter, so a large capture is
 * fetched only when it is opened (N-77, section 5, statement 11).
 * @param store the store's folder
 * @param address the address
 */
export function nameRemote(store: string, address: string): void {
  const git = artifactsAt(store);
  if (storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined)
    git.text(["remote", "add", ARTIFACTS_REMOTE, address], QUIET);
  else git.text(["remote", "set-url", ARTIFACTS_REMOTE, address], QUIET);
  git.text(["config", `remote.${ARTIFACTS_REMOTE}.promisor`, "true"], QUIET);
  git.text(["config", `remote.${ARTIFACTS_REMOTE}.partialclonefilter`, PARTIAL_FILTER], QUIET);
  git.text(["config", `remote.${ARTIFACTS_REMOTE}.tagOpt`, "--no-tags"], QUIET);
}

/** The remote's pairing file on its fetched `main`, where it reads. */
function remotePairing(store: string): PairingFile | undefined {
  try {
    const text = artifactsAt(store).text(
      ["cat-file", "blob", `${FETCHED_PREFIX}main:${ARTIFACTS.pairing}`],
      QUIET,
    );
    const parsed = parsePairing(text, ARTIFACTS.pairing);
    return parsed._tag === "ok" ? parsed.value : undefined;
  } catch {
    return undefined;
  }
}

/** What the anchor's check found: the code holds it, or the clone is checked by its address. */
type AnchorCheck =
  | { readonly kind: "held" }
  | { readonly kind: "by-address" }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * Check the remote's anchor against the code (N-77, section 7, statement 2;
 * ruling 12): the code commit that first carried the signature must be in
 * this code's history; a shallow clone that cannot see it is checked by its
 * address where the address is the derived one, and a clone that is not
 * shallow and lacks it is a copy, refused.
 * @param root the code checkout's root
 * @param store the store's folder
 * @param address the address and where it was read
 * @returns what the check found
 */
function checkAnchor(root: string, store: string, address: ArtifactsAddress): AnchorCheck {
  const anchor = remotePairing(store)?.anchor ?? null;
  if (anchor === null) return { kind: "held" };
  if (readGit(root, ["cat-file", "-e", `${anchor}^{commit}`])._tag === "ok")
    return { kind: "held" };
  if (codeShallow(root))
    return address.from === "derived"
      ? { kind: "by-address" }
      : {
          kind: "refused",
          reason: `this shallow clone cannot see the pair's anchor ${anchor.slice(0, 12)}, so it is checked by the address derived from the code's origin alone, and ${address.address} is not that address`,
        };
  return {
    kind: "refused",
    reason: `the remote's pair anchor ${anchor.slice(0, 12)} is not in this code's history, so this code is a copy of the pair's, not the pair's own; 'greenline init' offers a new pair`,
  };
}

/** What an attach did: the address, whether the clone was checked by its address, and the merge of the remote's `main`. */
export interface Attached {
  readonly address: ArtifactsAddress;
  readonly byAddress: boolean;
  readonly arrived: readonly Arrived[];
  readonly merge: "none" | "contained" | "merged" | "unmerged" | "failed";
  readonly unmerged: readonly string[];
  /** The store's repository, by its whole path, from which the remote's text of a file is read (J-265, ruling 5). */
  readonly repository: string;
}

/**
 * Attach a checkout's store to its artifacts remote (rulings 2, 11, 12 and
 * 13): a personal install refused in one line; the typed address set as
 * the clone's override; the remote proven by the pair's first commit; the
 * store's remote named, its branches fetched, the anchor checked, and the
 * remote's `main` merged into this store's by J-253's rule, an authored
 * file both changed leaving the pair unmerged and named; the code's address
 * added to the pairing file the artifacts keep.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param typed the address the person typed, which becomes the override
 * @returns what it did, or the one line that says why not
 */
export function attachStore(
  root: string,
  manifest: Manifest,
  typed?: string,
  readers?: (store: string, address: string) => string | undefined,
  mergeMain = true,
): Result<Attached, RemoteRefused> {
  if (installLayoutOf(root) === "personal") return err(new RemoteRefused(PERSONAL_REFUSAL));
  const pair = manifest.pair;
  if (pair === undefined)
    return err(new RemoteRefused("this install is unpaired; 'greenline init' creates its pair"));
  const opened = openStore(root, pair);
  if (opened._tag === "err") return err(new RemoteRefused(opened.error.message));
  const store = opened.value;
  // A typed address becomes the clone's override once the remote it names is proven.
  const address: ArtifactsAddress | undefined =
    typed === undefined
      ? artifactsAddressOf(root, manifest)
      : { address: fromRoot(root, typed), from: "override" };
  if (address === undefined)
    return err(
      new RemoteRefused(
        "the code names no origin to derive the artifacts remote's address from; give it: greenline attach <address>",
      ),
    );
  const proven = proveRemote(store, address.address, pair);
  if (proven._tag === "err") {
    // A store that names its remote notes that the remote did not answer, which the status reads.
    const named = storeRemoteOf(store, ARTIFACTS_REMOTE);
    if (named !== undefined)
      noteTransport(store, {
        ...(transportNote(store) ?? {}),
        address: named,
        at: new Date().toISOString(),
        answered: false,
      });
    return proven;
  }
  // The same readers before anything is named (ruling 5; the review's finding 3).
  const unread = readers?.(store, address.address);
  if (unread !== undefined) return err(new RemoteRefused(unread));
  const named = storeRemoteOf(store, ARTIFACTS_REMOTE);
  try {
    nameRemote(store, address.address);
  } catch (error) {
    unname(store, named);
    return err(
      new RemoteRefused(
        storeFailure(store, error instanceof Error ? error : String(error)).message,
      ),
    );
  }
  const fetched = fetchRemote(store);
  if (fetched._tag === "err") {
    // A fetch that fails leaves no remote named, as a refused one (ruling 37).
    unname(store, named);
    return fetched;
  }
  const anchor = checkAnchor(root, store, address);
  if (anchor.kind === "refused") {
    // A refused remote stays unnamed, so no later transport reaches it (the review's finding 1).
    unname(store, named);
    return err(new RemoteRefused(anchor.reason));
  }
  // A typed address becomes the clone's override only once its remote is proven, fetched and anchored.
  if (typed !== undefined) {
    const set = setLocalConfig(root, ADDRESS_KEY, typed);
    if (set._tag === "err") {
      unname(store, named);
      return err(new RemoteRefused(set.error.message));
    }
  }
  const merged: MainMerge = mergeMain ? mergeRemoteMain(store) : { kind: "none" };
  const origin = codeOriginOf(root);
  recordCodeAddress(store, pair, origin === undefined ? undefined : withoutCredentials(origin));
  const now = new Date().toISOString();
  noteTransport(store, {
    ...(transportNote(store) ?? {}),
    address: address.address,
    at: now,
    answered: true,
    fetched: now,
    byAddress: anchor.kind === "by-address",
  });
  return ok({
    address,
    byAddress: anchor.kind === "by-address",
    arrived: fetched.value,
    merge: merged.kind,
    unmerged: merged.kind === "unmerged" ? merged.files : [],
    repository: storeFolderPath(store, "repository"),
  });
}

/** What a merge of the remote's `main` into the store's did. */
type MainMerge =
  | { readonly kind: "none" | "contained" | "merged" | "failed" }
  | { readonly kind: "unmerged"; readonly files: readonly string[] };

/**
 * Merge the remote's fetched `main` into the store's (ruling 13), under the
 * store's lock: every store shares the pair's first commit, so the merge
 * has a base; an authored file both changed leaves the pair unmerged and
 * noted, and the next command tries again.
 * @param store the store's folder
 * @returns what the merge did
 */
export function mergeRemoteMain(store: string): MainMerge {
  const fetched = `${FETCHED_PREFIX}main`;
  const tip = refValueOf(store, fetched);
  if (tip === undefined) return { kind: "none" };
  // A main that holds history a redaction rewrote is never merged in (ruling 35).
  if (redactedHistory(store, tip) !== undefined) return { kind: "failed" };
  const done = withWriterLock(store, (held): MainMerge => {
    const merged = mergeTwin(held, "main", fetched);
    const note = { with: fetched, by: "fetch" as const };
    if (merged.kind === "unmerged") {
      noteUnmerged(held, "main", { ...note, files: merged.files });
      return { kind: "unmerged", files: merged.files };
    }
    if (merged.kind !== "failed") noteUnmerged(held, "main", { ...note, files: undefined });
    return { kind: merged.kind };
  });
  return done._tag === "ok" ? done.value : { kind: "failed" };
}

/**
 * Add the code's address to the pairing file on the artifacts' `main`
 * where it is not there yet (ruling 12), and keep the local copy a hook
 * reads; an address already seen, or none, writes nothing.
 * @param store the store's folder
 * @param pair the pair
 * @param address the code's address
 */
function recordCodeAddress(store: string, pair: Pair, address: string | undefined): void {
  const text = readOnMain(store, ARTIFACTS.pairing);
  if (address === undefined) {
    if (text !== undefined) writeLocalCopy(storeFolderPath(store, "pairing"), text);
    return;
  }
  const parsed = text === undefined ? undefined : parsePairing(text, ARTIFACTS.pairing);
  const pairing: PairingFile =
    parsed?._tag === "ok" && parsed.value.id === pair.id
      ? parsed.value
      : { format: PAIRING_FORMAT, id: pair.id, signature: pair.signature, anchor: null };
  if ((pairing.addresses ?? []).includes(address)) {
    // The merge of the remote's main may have brought its anchor: the copy a hook reads follows main.
    if (text !== undefined) writeLocalCopy(storeFolderPath(store, "pairing"), text);
    return;
  }
  const next = serializePairing({ ...pairing, addresses: [...(pairing.addresses ?? []), address] });
  const committed = commitOnMain(
    store,
    [{ path: ARTIFACTS.pairing, content: next }],
    "greenline: the code's address the pair has seen",
  );
  if (committed._tag === "ok") writeLocalCopy(storeFolderPath(store, "pairing"), next);
}

/**
 * The store of a checkout, where its settings name a pair and the store stands.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @returns the store's folder, or undefined
 */
export function standingStoreOf(root: string, manifest: Manifest): string | undefined {
  const pair = manifest.pair;
  if (pair === undefined) return undefined;
  const store = storeFolderOf(root, pair.signature);
  return existsSync(storeFolderPath(store, "repository")) ? store : undefined;
}

/** What the status says of the remote: whether the store names one, its address, the code's remote and the picture's age. */
export interface RemoteHere {
  readonly named: boolean;
  readonly address: string | undefined;
  readonly codeRemote: boolean;
  readonly fetched: string | undefined;
}

/**
 * The remote as the status names it, read with no git process: the store's
 * remote's address, or the address it would take, and when the other twins
 * were last fetched (rulings 12 and 14).
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @returns what the status says, or undefined for an unpaired install
 */
export function remoteHere(root: string, manifest: Manifest): RemoteHere | undefined {
  const pair = manifest.pair;
  if (pair === undefined) return undefined;
  const store = storeFolderOf(root, pair.signature);
  const named = storeRemoteOf(store, ARTIFACTS_REMOTE);
  return {
    named: named !== undefined,
    address: named ?? artifactsAddressOf(root, manifest)?.address,
    codeRemote: codeHasRemote(root),
    fetched: named === undefined ? undefined : transportNote(store)?.fetched,
  };
}

/**
 * The artifacts remote's lines the status and the mirror say at every turn
 * (rulings 6, 16, 18 and 22), read from the transport's note with no git
 * process: work that reaches only the code, a twin held from the remote
 * until its records carry the owner's yes, a push the remote refused, and a
 * twin claim another clone holds. None where the store names no remote.
 * @param store the store's folder
 * @returns the lines, unindented
 */
export function remoteOpeningLines(store: string, root?: string): readonly string[] {
  const named = storeRemoteOf(store, ARTIFACTS_REMOTE);
  if (named === undefined) return [];
  const lines: string[] = [];
  if (shareBegun(store) !== undefined) lines.push(`share: ${SHARE_BEGUN_WORDS}.`);
  // A word that is no level sends nothing, and is named at every turn (ruling 34).
  const word = root === undefined ? undefined : codeConfigValue(root, LEVEL_KEY);
  if (word !== undefined && levelOf(word) === "unknown")
    lines.push(
      `level: '${word}' is no sharing level, so nothing is sent; 'greenline share --level' sets off, claims or records.`,
    );
  const note = transportNote(store);
  if (note === undefined) return lines;
  if (!note.answered)
    lines.push(
      `unshared: the artifacts remote ${named} did not answer the last transport; this session works whole, and its records stay on this machine until a send reaches the remote; 'greenline export' carries the twin as a file.`,
    );
  for (const [twin, records] of Object.entries(note.held ?? {}))
    lines.push(heldLine(twin, records));
  for (const [ref, words] of Object.entries(note.refused ?? {}))
    lines.push(
      // A protected main leaves the saves on a proposed branch, and a pull request from it lands them (J-255, ruling 22).
      ref === "refs/heads/main" && note.proposed !== undefined
        ? `main: the artifacts remote protects main and refused this clone's push of it (${words}), so its saves stand on ${note.proposed} on the artifacts remote; a pull request from ${note.proposed} into main lands them, and greenline opens none.`
        : refusedLine(ref, words),
    );
  for (const branch of note.claimedElsewhere ?? []) {
    // Who holds it, as the index of other people last read it (J-255, rulings 9 and 20).
    const claim = claimOfBranch(store, branch);
    const holder =
      claim === undefined
        ? "another clone"
        : `${personWords(claim.holder)}, from the clone ${fieldWords(claim.holder.clone)},`;
    lines.push(
      `claim: ${holder} holds the twin claim of ${branch} on the artifacts remote, so this clone's claim was not made and its twin of ${branch} stays on this machine; nothing was forced; 'greenline takeover ${branch}', which the owner runs in their own terminal, takes it over.`,
    );
  }
  for (const [branch, taken] of Object.entries(note.takenOver ?? {}))
    lines.push(`taken over: ${takenOverWords(branch, taken)}`);
  return lines;
}

/** The `send:` line of a twin the last transport held on this machine, with what holds it. */
function heldLine(twin: string, records: readonly string[]): string {
  return heldForRecords(records)
    ? `send: ${twin} stays on this machine until ${records.join(", ")} carr${records.length === 1 ? "ies" : "y"} the owner's yes; its claim alone leaves.`
    : `send: ${twin} stays on this machine: ${records.join(", ")}.`;
}

/** The `send:` line of a push the artifacts remote refused, with git's words. */
function refusedLine(ref: string, words: string): string {
  return `send: the artifacts remote refused ${ref}: ${words}; nothing is forced.`;
}

/** A takeover as the note holds it, by its branch and the time it was taken, so one takeover is named once in a turn (J-275, ruling 2). */
function takenOverKey(branch: string, taken: TakenOver): string {
  return `${branch} ${taken.at}`;
}

/**
 * The takeovers the transport's note holds, read with no git process: the
 * keys the opening of a turn names, for a later hook of the same turn to
 * name only a takeover the note gained since (J-275, ruling 2).
 * @param store the store's folder
 * @returns the keys, none where the store names no remote
 */
export function takenOverKeys(store: string): readonly string[] {
  if (storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined) return [];
  return Object.entries(transportNote(store)?.takenOver ?? {}).map(([branch, taken]) =>
    takenOverKey(branch, taken),
  );
}

/** The `taken over:` lines of the takeovers a turn has not named yet, and the keys they name. */
export interface TakenOverSince {
  readonly lines: readonly string[];
  readonly keys: readonly string[];
}

/**
 * The `taken over:` lines of the takeovers the transport's note gained
 * since a turn's opening named the ones it held, read again by file with no
 * git process and no wait (J-275, ruling 2; the run j258c-takeover-unsent,
 * whose turn opened on the note from before the fault was lifted and whose
 * follow's fetch learnt the takeover inside the turn).
 * @param store the store's folder
 * @param shown the keys the turn's opening and its later hooks named
 * @returns the lines, unindented, and the keys they name
 */
export function takenOverSince(store: string, shown: ReadonlySet<string>): TakenOverSince {
  if (storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined) return { lines: [], keys: [] };
  const fresh = Object.entries(transportNote(store)?.takenOver ?? {}).filter(
    ([branch, taken]) => !shown.has(takenOverKey(branch, taken)),
  );
  return {
    lines: fresh.map(([branch, taken]) => `taken over: ${takenOverWords(branch, taken)}`),
    keys: fresh.map(([branch, taken]) => takenOverKey(branch, taken)),
  };
}

/**
 * The artifacts remote's lines of a change's branches, as the opening says
 * them, for `greenline status --change` (J-275, ruling 2): the `taken
 * over:` line of a branch whose twin claim another took over, and the
 * `send:` lines of its twin held on this machine or refused by the remote,
 * read from the transport's note. A branch is the change's where its twin
 * in the store holds the change's record, which the command asks git.
 * @param store the store's folder
 * @param record the record's path in a twin, `ledger/<id>.md`
 * @returns the lines, unindented
 */
export function changeRemoteLines(store: string, record: string): readonly string[] {
  if (storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined) return [];
  const note = transportNote(store);
  if (note === undefined) return [];
  const holds = new Map<string, boolean>();
  // A branch's twin holds the record, asked of git once for each branch the note names.
  const changes = (branch: string): boolean => {
    const known = holds.get(branch);
    if (known !== undefined) return known;
    let held = false;
    try {
      artifactsAt(store).text(["cat-file", "-e", `refs/heads/twin/${branch}:${record}`], QUIET);
      held = true;
    } catch {
      held = false;
    }
    holds.set(branch, held);
    return held;
  };
  const branchOf = (twin: string): string | undefined =>
    twin.startsWith("twin/") ? twin.slice("twin/".length) : undefined;
  const lines: string[] = [];
  for (const [twin, records] of Object.entries(note.held ?? {})) {
    const branch = branchOf(twin);
    if (branch !== undefined && changes(branch)) lines.push(heldLine(twin, records));
  }
  for (const [ref, words] of Object.entries(note.refused ?? {})) {
    const branch = branchOf(ref.replace(/^refs\/heads\//, ""));
    if (branch !== undefined && changes(branch)) lines.push(refusedLine(ref, words));
  }
  for (const [branch, taken] of Object.entries(note.takenOver ?? {}))
    if (changes(branch)) lines.push(`taken over: ${takenOverWords(branch, taken)}`);
  return lines;
}

/**
 * The status's words for a twin claim another took over from this clone
 * (J-255, ruling 19): who took it and when, where this clone's saves
 * stand, that its records folder stays as it is, and the way back.
 * @param branch the code branch
 * @param taken what the transport noted
 * @returns the words
 */
function takenOverWords(branch: string, taken: TakenOver): string {
  const held = (taken.held ?? []).map(fieldWords);
  const where = {
    remote: `this clone's saves the remote's twin lacked stand on the artifacts remote as ${taken.aside}, and its later saves go there`,
    none: "the remote's twin holds every save of this clone, so nothing was set aside",
    machine: `this clone's saves the remote's twin lacks stay on this machine, since this checkout's level sends no records; at records they leave as ${taken.aside}`,
    held: heldForRecords(held)
      ? `this clone's saves the remote's twin lacks stay on this machine until ${held.join(", ")} carr${held.length === 1 ? "ies" : "y"} the owner's yes; then they leave as ${taken.aside}`
      : `this clone's saves the remote's twin lacks stay on this machine: ${held.join(", ")}; they leave as ${taken.aside} with a later transport`,
  }[taken.stand];
  return `${taken.by} took over the twin claim of ${branch} on ${fieldWords(taken.at)}; ${where}; the records folder stays as it is; 'greenline takeover ${branch}', which the owner runs in their own terminal, takes it back.`;
}

/**
 * Take back a remote an attach named and then refused: the remote removed,
 * its fetched branches with it, or its address set back where the store
 * named another before.
 * @param store the store's folder
 * @param before the address the store named before, where it named one
 */
function unname(store: string, before: string | undefined): void {
  try {
    if (before === undefined)
      artifactsAt(store).text(["remote", "remove", ARTIFACTS_REMOTE], QUIET);
    else artifactsAt(store).text(["remote", "set-url", ARTIFACTS_REMOTE, before], QUIET);
  } catch {
    // A remote left named is named in the status, and the next attach names it again.
  }
}
