import { z } from "zod";
import { gitObjectId } from "../commons/hash.ts";
import type { Result } from "../commons/result.ts";
import {
  contractFailure,
  contractOk,
  issuesFrom,
  parseJson,
  checkFormat,
  type ContractParseFailed,
} from "./contract.ts";
import { ARTIFACTS, STORE } from "./store.ts";

/*
 * The pair (J-248, ruling 5; N-77, section 7): what ties a code repository
 * to its artifacts. The pair's id is random and `.greenline.json` carries
 * it with the signature. The artifacts' first commit is built from the id
 * alone, an empty tree, a fixed author and a fixed date, so its hash, the
 * signature, is computed here with no git process, and a machine that holds
 * only the code rebuilds the same commit. The anchor is the code commit that
 * first carried the signature, recorded in the artifacts' pairing file by
 * the next command after the owner commits the install. This module decides
 * the pair's state from what the settings and the store hold; the states a
 * remote decides are J-254's.
 */

/** A pair's id: 32 lower-case hex digits, drawn at random. */
const PAIR_ID = /^[0-9a-f]{32}$/;
/** A commit's id in a repository of git's default object format. */
const COMMIT_ID = /^[0-9a-f]{40}$/;

/** The pair `.greenline.json` carries: the random id and the signature built from it. */
export interface Pair {
  readonly id: string;
  readonly signature: string;
}

/** The empty tree's id, in git's default object format. */
const EMPTY_TREE: string = gitObjectId("tree", "");

/** The fixed author and committer of the first commit, at the fixed date. */
const PAIR_PERSON = "greenline <pair@greenline.invalid> 0 +0000";

/**
 * The artifacts' first commit, as git stores its object: the empty tree, the
 * fixed author and committer at the fixed date, and the id as its message.
 * @param id the pair's id
 * @returns the commit object's bytes
 */
export function pairCommit(id: string): string {
  return [
    `tree ${EMPTY_TREE}`,
    `author ${PAIR_PERSON}`,
    `committer ${PAIR_PERSON}`,
    "",
    `greenline pair ${id}`,
    "",
  ].join("\n");
}

/**
 * The pair's signature: the hash of the first commit built from its id.
 * @param id the pair's id
 * @returns the signature
 */
export function pairSignature(id: string): string {
  return gitObjectId("commit", pairCommit(id));
}

/**
 * A new pair from random bytes the shell drew.
 * @param random sixteen random bytes
 * @returns the pair, its signature built from its id
 */
export function makePair(random: Uint8Array): Pair {
  const id = Buffer.from(random).toString("hex");
  return { id, signature: pairSignature(id) };
}

/** The pair's grammar in `.greenline.json`. */
export const pairSchema: z.ZodType<Pair> = z
  .object({
    id: z.string().regex(PAIR_ID, "a pair's id is 32 lower-case hex digits"),
    signature: z.string().regex(COMMIT_ID, "a pair's signature is a commit's 40 hex digits"),
  })
  .strict();

/** The pairing file's format number. */
export const PAIRING_FORMAT = 1 as const;

/** The artifacts' pairing file on `main`: the pair, and the anchor once the next command recorded it. */
export interface PairingFile {
  readonly format: typeof PAIRING_FORMAT;
  readonly id: string;
  readonly signature: string;
  /** The code commit that first carried the signature; null until it is recorded. */
  readonly anchor: string | null;
  /** The code's addresses the artifacts have seen, an optional field (J-254, ruling 12; N-77, section 7, statement 2). */
  readonly addresses?: readonly string[] | undefined;
}

const pairingSchema = z
  .object({
    format: z.literal(PAIRING_FORMAT),
    id: z.string().regex(PAIR_ID),
    signature: z.string().regex(COMMIT_ID),
    anchor: z.string().regex(COMMIT_ID).nullable(),
    addresses: z.array(z.string()).optional(),
  })
  .strict();

/**
 * Parse the artifacts' pairing file.
 * @param text the file's text
 * @param source where it came from, for the refusal
 * @returns the pairing, or every issue found
 */
export function parsePairing(
  text: string,
  source: string,
): Result<PairingFile, ContractParseFailed> {
  const raw = parseJson(text);
  if (raw === undefined)
    return contractFailure(source, [{ path: "", message: "the pairing file is not valid JSON" }]);
  const version = checkFormat(raw, "the pairing file", PAIRING_FORMAT);
  if (version !== undefined) return contractFailure(source, [version]);
  const parsed = pairingSchema.safeParse(raw);
  return parsed.success
    ? contractOk(parsed.data)
    : contractFailure(source, issuesFrom(parsed.error.issues));
}

/** The pairing file's bytes: fixed field order, LF, the addresses only where any was seen. */
export function serializePairing(pairing: PairingFile): string {
  const addresses = [...new Set(pairing.addresses ?? [])].sort();
  const base = {
    format: pairing.format,
    id: pairing.id,
    signature: pairing.signature,
    anchor: pairing.anchor,
  };
  const fields: PairingFile = addresses.length === 0 ? base : { ...base, addresses };
  return `${JSON.stringify(fields, null, 2)}\n`;
}

/**
 * Two twins' pairing files united, so the pair's own file never leaves a
 * merge unmerged (J-254, ruling 13): the receiver's anchor where it holds
 * one, else the other's, and every code address either has seen. A file
 * that does not read, or another pair's, keeps the receiver's bytes.
 * @param ours the receiving twin's text
 * @param theirs the other twin's text
 * @returns the united text
 */
export function unionPairing(ours: string, theirs: string): string {
  const mine = parsePairing(ours, ARTIFACTS.pairing);
  const other = parsePairing(theirs, ARTIFACTS.pairing);
  if (mine._tag === "err") return other._tag === "ok" ? theirs : ours;
  if (other._tag === "err" || other.value.id !== mine.value.id) return ours;
  return serializePairing({
    ...mine.value,
    anchor: mine.value.anchor ?? other.value.anchor,
    addresses: [...(mine.value.addresses ?? []), ...(other.value.addresses ?? [])],
  });
}

/**
 * The states of a pairing (N-77, section 7, statement 5), with the unpaired
 * install of statement 6: `unpaired`, `mismatch`, `unanchored` and
 * `anchored` need no remote; `not-attached`, `unshared` and
 * `checked-by-address` are decided by the remote (J-254, ruling 12).
 */
export type PairState =
  | "unpaired"
  | "unanchored"
  | "anchored"
  | "not-attached"
  | "unshared"
  | "checked-by-address"
  | "mismatch";

/** What the store and the code hold of the remote, each read with no git process (J-254, ruling 12). */
export interface RemoteFacts {
  /** Whether the store names an artifacts remote. */
  readonly named: boolean;
  /** Whether the remote answered the last transport; undefined where none ran yet. */
  readonly answered: boolean | undefined;
  /** Whether the code names a remote of its own. */
  readonly codeRemote: boolean;
  /** Whether the pair was checked by its derived address alone, a shallow clone that cannot see the anchor. */
  readonly byAddress: boolean;
}

/** What the pair's state is read from: the settings' pair and what this machine's store holds of it. */
export interface PairFacts {
  /** The pair `.greenline.json` carries; undefined for an unpaired install. */
  readonly pair: Pair | undefined;
  /** The store's pairing file, undefined where no store holds one yet. */
  readonly pairing: PairingFile | undefined;
  /** The remote's facts, where they were read; absent, the state is decided without a remote. */
  readonly remote?: RemoteFacts | undefined;
}

/**
 * The pair's state: unpaired where the settings carry no pair; a mismatch
 * where the signature is not the one the id builds (N-77, P4) or the
 * store's pairing names another pair; checked by address where a shallow
 * clone attached by its derived address (J-254, ruling 12); unanchored
 * before the store's pairing names the anchor; and, once it does, not
 * attached where the store names no artifacts remote and the code has one,
 * unshared where the remote did not answer the last transport or the code
 * has no remote, and anchored where it answered.
 * @param facts the settings' pair, the store's pairing and the remote's facts
 * @returns the state
 */
export function pairState(facts: PairFacts): PairState {
  const { pair, pairing, remote } = facts;
  if (pair === undefined) return "unpaired";
  if (pairSignature(pair.id) !== pair.signature) return "mismatch";
  if (pairing !== undefined && (pairing.id !== pair.id || pairing.signature !== pair.signature))
    return "mismatch";
  if (remote?.named === true && remote.byAddress) return "checked-by-address";
  if (pairing === undefined || pairing.anchor === null) return "unanchored";
  if (remote === undefined) return "anchored";
  if (!remote.named) return remote.codeRemote ? "not-attached" : "unshared";
  return remote.answered === false || !remote.codeRemote ? "unshared" : "anchored";
}

/**
 * Whether greenline may write under this pair (N-77, section 7, statement
 * 3): before it writes anything it verifies the pairing and declines its
 * own write on a mismatch.
 * @param state the pair's state
 * @returns true where greenline's own write goes on
 */
export function pairAllowsWrite(state: PairState): boolean {
  return state !== "mismatch";
}

/**
 * Why a pair in a mismatch is declined, for the status and every refusal.
 * @param pair the settings' pair
 * @returns the sentence naming the remedy
 */
export function mismatchReason(pair: Pair | undefined): string {
  return pair !== undefined && pairSignature(pair.id) !== pair.signature
    ? `the signature ${STORE.settings} carries is not the one its pair id builds`
    : `this machine's store holds another pair than ${STORE.settings} names`;
}
