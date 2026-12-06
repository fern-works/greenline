import { existsSync } from "node:fs";
import { err, ok, type Result } from "../commons/result.ts";
import type { Manifest } from "../core/manifest.ts";
import {
  PAIRING_FORMAT,
  pairState,
  parsePairing,
  serializePairing,
  type Pair,
  type PairingFile,
  type PairState,
} from "../core/pair.ts";
import { ARTIFACTS, lockPlace, STORE } from "../core/store.ts";
import { readGit } from "./code-tree.ts";
import { remoteFactsOf } from "./remote.ts";
import { commitOnMain, type WriterBusy } from "./writer.ts";
import {
  readLocalCopy,
  readOnMain,
  storeFolderOf,
  storeFolderPath,
  writeLocalCopy,
  type StoreWriteFailed,
} from "./store.ts";

/*
 * The pair on this machine (J-248, rulings 5, 11 and 14; N-77, sections 7
 * and 8): the store made for the pair, the lock, the pairing file and the
 * format number committed on the artifacts' `main`, the anchor recorded by
 * the next command once the owner committed the install, and the state a
 * hook reads from the store's local copy with no git process.
 */

/** The artifacts' format number, the one `main` carries (N-77, section 6, statement 5). */
const ARTIFACTS_FORMAT = "1\n";

/**
 * The pairing file `main` last held, as the store's local copy keeps it.
 * @param store the store's folder
 * @returns the pairing, or undefined where no copy reads
 */
function localPairing(store: string): PairingFile | undefined {
  const text = readLocalCopy(storeFolderPath(store, "pairing"));
  if (text === undefined) return undefined;
  const parsed = parsePairing(text, ARTIFACTS.pairing);
  return parsed._tag === "ok" ? parsed.value : undefined;
}

/**
 * The pair's state on this machine, read from `.greenline.json` and the
 * store's local copy of its pairing file, with no git process, as a hook
 * reads it.
 * @param root the workspace's root
 * @param manifest the workspace's settings
 * @returns the state
 */
export function pairStateHere(root: string, manifest: Manifest): PairState {
  const pair = manifest.pair;
  const store = pair === undefined ? undefined : storeFolderOf(root, pair.signature);
  const pairing = store === undefined ? undefined : localPairing(store);
  // The remote's facts are read from the store's and the code's files alone (J-254, ruling 12).
  return pairState({
    pair,
    pairing,
    remote: store === undefined ? undefined : remoteFactsOf(root, store),
  });
}

/**
 * The codebase's store for this machine, where it stands.
 * @param root the workspace's root
 * @param pair the pair
 * @returns the store's folder, or undefined where none stands yet
 */
export function standingStore(root: string, pair: Pair): string | undefined {
  const store = storeFolderOf(root, pair.signature);
  return existsSync(storeFolderPath(store, "repository")) ? store : undefined;
}

/** What `main` holds of the pairing: its file where it reads and names this pair. */
function heldPairing(store: string, pair: Pair): PairingFile | undefined {
  const text = readOnMain(store, ARTIFACTS.pairing);
  if (text === undefined) return undefined;
  const parsed = parsePairing(text, ARTIFACTS.pairing);
  return parsed._tag === "ok" && parsed.value.id === pair.id ? parsed.value : undefined;
}

/**
 * Commit the lock's body under its digest, the pairing file and the format
 * number on the artifacts' `main` (step three of the install), through the
 * store's one committing function, and keep the local copies a hook reads.
 * A pairing `main` already holds for this pair, its anchor with it, stays.
 * @param store the store's folder
 * @param pair the pair
 * @param lock the lock's body and its digest
 * @returns the commit `main` names, or why git refused
 */
export function commitInstall(
  store: string,
  pair: Pair,
  lock: { readonly body: string; readonly digest: string },
): Result<string, StoreWriteFailed | WriterBusy> {
  const pairing = heldPairing(store, pair) ?? {
    format: PAIRING_FORMAT,
    id: pair.id,
    signature: pair.signature,
    anchor: null,
  };
  const pairingText = serializePairing(pairing);
  const committed = commitOnMain(
    store,
    [
      { path: lockPlace(lock.digest), content: lock.body },
      { path: ARTIFACTS.pairing, content: pairingText },
      { path: ARTIFACTS.format, content: ARTIFACTS_FORMAT },
    ],
    `greenline: the install's lock ${lock.digest.slice(0, 12)}`,
  );
  if (committed._tag === "err") return committed;
  writeLocalCopy(storeFolderPath(store, "locks", `${lock.digest}.json`), lock.body);
  writeLocalCopy(storeFolderPath(store, "pairing"), pairingText);
  return ok(committed.value);
}

/**
 * The code commit that first carried the signature in `.greenline.json`,
 * the oldest one whose change to the file added it; undefined where none
 * does yet, as before the owner commits the install, and in a shallow
 * clone, which cannot see it (J-254 checks such a clone by its address).
 * @param root the workspace's root
 * @param signature the pair's signature
 * @returns the commit
 */
function firstCarrier(root: string, signature: string): string | undefined {
  const shallow = readGit(root, ["rev-parse", "--is-shallow-repository"]);
  if (shallow._tag === "err" || shallow.value.trim() !== "false") return undefined;
  const log = readGit(root, [
    "log",
    "--format=%H",
    "--reverse",
    `-S${signature}`,
    "--",
    STORE.settings,
  ]);
  if (log._tag === "err") return undefined;
  return log.value.split("\n").find((line) => /^[0-9a-f]{40,64}$/.test(line));
}

/** Why the anchor was not recorded: the state forbids a write, or git refused it. */
export type AnchorOutcome =
  | { readonly kind: "recorded"; readonly anchor: string }
  | { readonly kind: "unchanged"; readonly state: PairState };

/**
 * Record the anchor (N-77, section 8, statement 1): once the owner has
 * committed the install, the next command finds the code commit that first
 * carried the signature and commits it into the pairing file on `main`. A
 * pair already anchored, unpaired or in a mismatch, a store not yet made, or
 * an install not yet committed leaves everything as it stands; the read of
 * the state starts no git process, so a command run after the anchor pays
 * nothing for it.
 * @param root the workspace's root
 * @param manifest the workspace's settings
 * @returns the anchor recorded, or the state left
 */
export function recordAnchor(
  root: string,
  manifest: Manifest,
): Result<AnchorOutcome, StoreWriteFailed | WriterBusy> {
  const pair = manifest.pair;
  const state = pairStateHere(root, manifest);
  if (pair === undefined || state !== "unanchored") return ok({ kind: "unchanged", state });
  const store = standingStore(root, pair);
  if (store === undefined) return ok({ kind: "unchanged", state });
  const anchor = firstCarrier(root, pair.signature);
  if (anchor === undefined) return ok({ kind: "unchanged", state });
  const pairing: PairingFile = {
    ...(heldPairing(store, pair) ?? {
      format: PAIRING_FORMAT,
      id: pair.id,
      signature: pair.signature,
    }),
    anchor,
  };
  const text = serializePairing(pairing);
  const committed = commitOnMain(
    store,
    [{ path: ARTIFACTS.pairing, content: text }],
    `greenline: the pair's anchor ${anchor.slice(0, 12)}`,
  );
  if (committed._tag === "err") return err(committed.error);
  writeLocalCopy(storeFolderPath(store, "pairing"), text);
  return ok({ kind: "recorded", anchor });
}
