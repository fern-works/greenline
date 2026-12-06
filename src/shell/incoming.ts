import { existsSync, realpathSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { sha256Hex } from "../commons/hash.ts";
import { err, ok, type Result } from "../commons/result.ts";
import { CHANGE_ID_SOURCE, RECORDS, twinRef, twinShown } from "../core/store.ts";
import type { Manifest } from "../core/manifest.ts";
import { ARTIFACTS_REMOTE, FETCHED_ROOT } from "../core/remote.ts";
import {
  fetchRemote,
  movedRefs,
  noteTransport,
  proveRemote,
  RemoteRefused,
  SHARE_BEGUN_WORDS,
  shareBegun,
  standingStoreOf,
  transportNote,
  transportRun,
  type Arrived,
} from "./remote.ts";
import { admitsBy, carriesKept, heldRecords } from "./transport.ts";
import { authorshipOf, samePerson, type Person } from "../core/others.ts";
import { personHere } from "./authorship.ts";
import { claimOfBranch } from "./others.ts";
import {
  artifactsAt,
  codeTwinOf,
  gitFirstLine,
  folderTwinOf,
  recordsHere,
  refValueOf,
  storeRefsUnder,
  storeRemoteOf,
  storeTwinNames,
  type GitRun,
} from "./store.ts";

/*
 * What comes in, and what is carried by hand (J-254, rulings 6, 14 and 20;
 * N-77, section 15, statements 4 and 5): `greenline fetch` from the
 * artifacts remote, from an address the person types, or from a bundle
 * file, each laid under a name of its own below `refs/remotes/`, never over
 * a branch of the store, and refused where it does not hold the pair's
 * first commit; what arrived, by its twins and their records; `greenline
 * show`, a record from `main`, a twin of the store or a fetched one, with
 * git alone; and `greenline export`, this checkout's twin with its history
 * written to one bundle, held by the same door as a send.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** Where a fetch came from: the artifacts remote, a typed address, or a bundle file. */
export type FetchSource =
  | { readonly kind: "remote" }
  | { readonly kind: "address"; readonly address: string }
  | { readonly kind: "bundle"; readonly file: string };

/**
 * A fetch's source as the person gave it: none for the artifacts remote, a
 * file that stands for a bundle, and anything else for an address.
 * @param cwd the directory the command ran in
 * @param given the argument, where one was given
 * @returns the source
 */
export function fetchSourceOf(cwd: string, given: string | undefined): FetchSource {
  if (given === undefined) return { kind: "remote" };
  const path = resolve(cwd, given);
  try {
    if (existsSync(path) && statSync(path).isFile()) return { kind: "bundle", file: path };
    // A folder on disk named from here is taken as the store's git, in its own folder, reads it: whole.
    if (existsSync(path)) return { kind: "address", address: path };
  } catch {
    // Not a file: an address.
  }
  return { kind: "address", address: given };
}

/** The name a typed address or a bundle's twins are fetched under, its own beside the remote's. */
function sourceName(source: FetchSource): string {
  if (source.kind === "remote") return ARTIFACTS_REMOTE;
  if (source.kind === "address") return `address-${sha256Hex(source.address).slice(0, 8)}`;
  let real = source.file;
  try {
    real = realpathSync(source.file);
  } catch {
    // Named as given.
  }
  return `bundle-${sha256Hex(real).slice(0, 8)}`;
}

/** One record that arrived, by its twin and its path. */
export interface ArrivedRecord {
  readonly twin: string;
  readonly path: string;
}

/** What a fetch brought: each twin that moved, and the records each brought. */
export interface Fetched {
  readonly source: FetchSource;
  readonly arrived: readonly Arrived[];
  readonly records: readonly ArrivedRecord[];
}

/** The change and discussion records a twin's move changed, read by one git process. */
function recordsMoved(store: string, arrived: Arrived): readonly ArrivedRecord[] {
  const records = new RegExp(`^${RECORDS.ledger}/(?:discussions/)?${CHANGE_ID_SOURCE}\\.md$`);
  try {
    const listed = artifactsAt(store).text(
      arrived.before === undefined
        ? ["ls-tree", "-r", "--name-only", arrived.after, "--", `${RECORDS.ledger}/`]
        : ["diff", "--name-only", arrived.before, arrived.after, "--", `${RECORDS.ledger}/`],
      QUIET,
    );
    return listed
      .split("\n")
      .filter((path) => records.test(path))
      .map((path) => ({ twin: twinShown(arrived.ref), path }));
  } catch {
    return [];
  }
}

/** Whether a fetched ref holds the pair's first commit in its history. */
function ofThePair(store: string, ref: string, signature: string): boolean {
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", signature, ref], QUIET);
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch twins into a checkout's store (rulings 6, 14 and 20): from the
 * artifacts remote, which it waits for; from an address the person typed,
 * proven by the pair's first commit as `attach` proves one; or from a
 * bundle, whose branches must hold that commit. Each is laid under its own
 * name below `refs/remotes/`, and a branch that is not this pair's is taken
 * out again.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param source where it fetches from
 * @returns what arrived, or why nothing did
 */
export function fetchInto(
  root: string,
  manifest: Manifest,
  source: FetchSource,
): Result<Fetched, RemoteRefused> {
  const pair = manifest.pair;
  const store = standingStoreOf(root, manifest);
  if (pair === undefined || store === undefined)
    return err(new RemoteRefused("this install has no store yet; 'greenline status' builds it"));
  if (source.kind === "remote") {
    const address = storeRemoteOf(store, ARTIFACTS_REMOTE);
    if (address === undefined)
      return err(
        new RemoteRefused(
          "the store names no artifacts remote: 'greenline attach' joins one, or give an address or a bundle file",
        ),
      );
    const fetched = fetchRemote(store);
    const now = new Date().toISOString();
    if (fetched._tag === "err") {
      noteTransport(store, { ...(transportNote(store) ?? {}), address, at: now, answered: false });
      return fetched;
    }
    noteTransport(store, {
      ...(transportNote(store) ?? {}),
      address,
      at: now,
      answered: true,
      fetched: now,
    });
    return ok({
      source,
      arrived: fetched.value,
      records: fetched.value.flatMap((arrived) => recordsMoved(store, arrived)),
    });
  }
  const name = sourceName(source);
  const prefix = `${FETCHED_ROOT}${name}/`;
  const from = source.kind === "address" ? source.address : source.file;
  if (source.kind === "address") {
    const proven = proveRemote(store, source.address, pair);
    if (proven._tag === "err") return proven;
  }
  const before = storeRefsUnder(store, prefix);
  try {
    artifactsAt(store).text(
      ["fetch", "--quiet", "--no-tags", "--prune", from, `+refs/heads/*:${prefix}*`],
      transportRun(),
    );
  } catch (error) {
    return err(
      new RemoteRefused(
        `nothing arrived from ${from}: ${gitFirstLine(error instanceof Error ? error : String(error))}`,
      ),
    );
  }
  const after = storeRefsUnder(store, prefix);
  const foreign = [...after.keys()].filter((ref) => !ofThePair(store, ref, pair.signature));
  for (const ref of foreign)
    try {
      artifactsAt(store).text(["update-ref", "-d", ref], QUIET);
    } catch {
      // A ref left stands outside every reader's names but this one's.
    }
  if (foreign.length > 0 && foreign.length === after.size)
    return err(
      new RemoteRefused(
        `${from} holds no branch of this pair: none starts from the pair's first commit ${pair.signature.slice(0, 12)}`,
      ),
    );
  const arrived = movedRefs(before, storeRefsUnder(store, prefix));
  return ok({
    source,
    arrived,
    records: arrived.flatMap((each) => recordsMoved(store, each)),
  });
}

/** A record `show` found: its text, the twin that holds it, its id, and its author where it is another person's. */
export interface Shown {
  readonly id: string;
  readonly twin: string;
  readonly text: string;
  /** Who wrote it, where it is another person's record (J-255, ruling 17); undefined where it is this person's own. */
  readonly another?: Person | undefined;
}

/**
 * Whether a record read on a twin is another person's (J-255, ruling 17),
 * and who wrote it: the trailers of the last commit that touched it, or,
 * where they name no one, the holder of the branch's twin claim on a twin
 * fetched from another clone.
 */
function anotherAuthor(
  store: string,
  root: string,
  twin: string,
  path: string,
): Person | undefined {
  let said: Person = {};
  try {
    const message = artifactsAt(store).text(
      ["log", "-1", "--no-merges", "--format=%B", twinRef(twin), "--", path],
      QUIET,
    );
    const trailers = authorshipOf(message);
    said = { handle: trailers.handle, name: trailers.name };
  } catch {
    // A history that does not read names no one.
  }
  const me = personHere(root);
  if (said.handle !== undefined || said.name !== undefined)
    return samePerson(said, me) ? undefined : said;
  const branch = /^refs\/remotes\/[^/]+\/twin\/(.+)$/.exec(twin)?.[1];
  if (branch === undefined) return undefined;
  const claim = claimOfBranch(store, branch);
  if (claim?.own === true) return undefined;
  return claim === undefined ? { name: "an unknown author" } : claim.holder;
}

/**
 * Print a change's record from any twin with git alone (ruling 20), by its
 * whole id or a prefix only one record starts with,
 * from the twin named, or else from `main`, the store's own twins and the
 * fetched ones, in that order; the first twin that holds it.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param change the id or a prefix of one
 * @param twin the twin to read, by its name or a fetched twin's shown name
 * @returns the record, or why none was found
 */
export function showRecord(
  root: string,
  manifest: Manifest,
  change: string,
  twin?: string,
): Result<Shown, RemoteRefused> {
  const store = standingStoreOf(root, manifest);
  if (store === undefined)
    return err(new RemoteRefused("this install has no store yet; 'greenline status' builds it"));
  const names = storeTwinNames(store);
  const twins =
    twin === undefined
      ? [...names.filter((name) => name === "main"), ...names.filter((name) => name !== "main")]
      : names.filter((name) => name === twin || twinShown(name) === twin);
  if (twins.length === 0)
    return err(new RemoteRefused(`no twin named ${twin ?? ""} stands in the store`));
  const git = artifactsAt(store);
  const ids = new Set<string>();
  const held: { readonly twin: string; readonly id: string; readonly path: string }[] = [];
  for (const name of twins) {
    let listed: string;
    try {
      listed = git.text(["ls-tree", "--name-only", `${twinRef(name)}:${RECORDS.ledger}`], QUIET);
    } catch {
      continue;
    }
    for (const file of listed.split("\n")) {
      const id = /^(.+)\.md$/.exec(file.trim())?.[1];
      if (id === undefined || !id.startsWith(change)) continue;
      ids.add(id);
      held.push({ twin: name, id, path: `${RECORDS.ledger}/${file.trim()}` });
    }
  }
  if (ids.size === 0)
    return err(
      new RemoteRefused(
        `no record's id starts with ${change} on ${twins.map(twinShown).join(", ")}`,
      ),
    );
  if (ids.size > 1)
    return err(
      new RemoteRefused(
        `${change} starts ${String(ids.size)} records' ids: ${[...ids].sort().join(", ")}; give more of one`,
      ),
    );
  const first = held[0];
  if (first === undefined) return err(new RemoteRefused(`no record's id starts with ${change}`));
  return ok({
    id: first.id,
    twin: twinShown(first.twin),
    text: git.text(["cat-file", "blob", `${twinRef(first.twin)}:${first.path}`], QUIET),
    another: anotherAuthor(store, root, first.twin, first.path),
  });
}

/** What an export wrote: the twin and the file. */
export interface Exported {
  readonly twin: string;
  readonly file: string;
}

/**
 * Write this checkout's twin with its history to one bundle (ruling 20):
 * held by the same door as a send, so a twin that holds a record with no
 * owner's yes is not written; the bundle carries commits alone, so no file
 * of the store's local folder is ever in it.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param out the file to write, where the person named one
 * @param cwd the directory the command ran in
 * @returns what it wrote, or why it did not
 */
export function exportTwin(
  root: string,
  manifest: Manifest,
  out: string | undefined,
  cwd: string,
  modes?: () => readonly string[] | undefined,
): Result<Exported, RemoteRefused> {
  const store = standingStoreOf(root, manifest);
  const here = recordsHere(root);
  if (store === undefined || here === undefined)
    return err(new RemoteRefused("this install has no store yet; 'greenline status' builds it"));
  if (shareBegun(store) !== undefined) return err(new RemoteRefused(SHARE_BEGUN_WORDS));
  const twin = folderTwinOf(store, here.name) ?? codeTwinOf(root, here.name);
  // The door reads one tip, and the bundle is that tip or nothing (the falsifier's finding 1).
  const tip = refValueOf(store, `refs/heads/${twin}`);
  const lacking = heldRecords(store, twin, tip, admitsBy(manifest, modes));
  if (lacking.length > 0)
    return err(
      new RemoteRefused(
        `${twin} holds ${lacking.join(", ")} with no owner's yes, so it is not written to a file that leaves this machine`,
      ),
    );
  if (tip !== undefined && carriesKept(store, tip))
    return err(
      new RemoteRefused(
        `${twin} carries history kept from before the first share, which no send and no bundle carries`,
      ),
    );
  const file = resolve(cwd, out ?? `greenline-${twin.replace(/[^A-Za-z0-9._-]+/g, "-")}.bundle`);
  try {
    artifactsAt(store).text(["bundle", "create", "--quiet", file, `refs/heads/${twin}`], QUIET);
    const heads = artifactsAt(store).text(["bundle", "list-heads", file], QUIET);
    if (!heads.split("\n").some((line) => line.startsWith(`${tip ?? ""} `))) {
      rmSync(file, { force: true });
      return err(new RemoteRefused(`${twin} moved while it was written; export again`));
    }
  } catch (error) {
    return err(
      new RemoteRefused(
        `git wrote no bundle: ${gitFirstLine(error instanceof Error ? error : String(error))}`,
      ),
    );
  }
  return ok({ twin, file });
}
