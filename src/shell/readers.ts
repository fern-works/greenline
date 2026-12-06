import { forgeRepository, type TransportNote } from "../core/remote.ts";
import { runForgeTool } from "./process.ts";
import { noteTransport, transportNote } from "./remote.ts";
import { codeOriginOf } from "./store.ts";

/*
 * The same readers (J-254, rulings 5 and 31; N-77, section 15, statement
 * 6): the artifacts are never read by more people than the code. Private
 * reads below internal, and internal below public; a share, an attach or a
 * send is refused where the artifacts read above the code. Both
 * repositories' visibility is read through the forge's own tool; where it
 * cannot read them, `share`, `attach` and an explicit `send` ask for the
 * owner's word, once for an address, which the transport's note keeps. The
 * background transport reads the readers again when its last reading is a
 * day old.
 */

/** The forge's own tool, which greenline runs and never stands in for. */
export const FORGE_TOOL = "gh";

/** How long one reading of the readers stands for the background transport. */
const READING_MS = 24 * 60 * 60 * 1000;

/** Each visibility a forge reads, from the fewest readers to the most. */
const ORDER = ["PRIVATE", "INTERNAL", "PUBLIC"] as const;

/**
 * A repository's visibility as the forge's tool reads it, upper case, or
 * undefined where it cannot or reads a word outside the order.
 * @param root the code checkout's root
 * @param repository the forge's repository, `owner/name`
 * @returns the visibility
 */
export function visibilityOf(root: string, repository: string): string | undefined {
  const read = runForgeTool(
    FORGE_TOOL,
    ["repo", "view", repository, "--json", "visibility", "-q", ".visibility"],
    process.env,
    root,
  );
  const word = read.kind === "answered" && read.code === 0 ? read.stdout.trim().toUpperCase() : "";
  return ORDER.find((each) => each === word);
}

/** What the same-readers check found. */
export type ReadersCheck =
  | { readonly kind: "same"; readonly code: string; readonly artifacts: string }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "unread" };

/**
 * The same-readers check (ruling 31): both repositories' visibility read
 * through the forge's tool, and the artifacts refused where they read above
 * the code; unread where either cannot be read.
 * @param root the code checkout's root
 * @param address the artifacts remote's address
 * @returns what it found
 */
function readersCheck(root: string, address: string): ReadersCheck {
  const origin = codeOriginOf(root);
  const code = origin === undefined ? undefined : forgeRepository(origin);
  const artifacts = forgeRepository(address);
  if (code === undefined || artifacts === undefined) return { kind: "unread" };
  const codeSeen = visibilityOf(root, code);
  const artifactsSeen = visibilityOf(root, artifacts);
  if (codeSeen === undefined || artifactsSeen === undefined) return { kind: "unread" };
  if (rank(artifactsSeen) > rank(codeSeen))
    return {
      kind: "refused",
      reason: `the artifacts remote ${artifacts} is ${artifactsSeen.toLowerCase()} and the code's ${code} is ${codeSeen.toLowerCase()}, so the artifacts would be read by people who cannot read the code; make ${artifacts} ${codeSeen.toLowerCase()} and share again`,
    };
  return { kind: "same", code: codeSeen, artifacts: artifactsSeen };
}

/** A visibility's place in the order. */
function rank(visibility: string): number {
  return ORDER.findIndex((each) => each === visibility);
}

/** What the readers' door decided for a command. */
export type ReadersDoor =
  | { readonly kind: "open"; readonly check: ReadersCheck }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "ask"; readonly reason: string };

/**
 * The readers' door of `share`, `attach` and an explicit `send` (ruling 31):
 * refused where the artifacts read above the code; where the forge cannot
 * read them, open on the owner's word, given now or once before for this
 * address, and asking otherwise. A reading or a word is kept in the
 * transport's note.
 * @param root the code checkout's root
 * @param store the store's folder
 * @param address the artifacts remote's address
 * @param word whether the owner's word that the readers are the same was given now
 * @returns the door's decision
 */
export function readersDoor(
  root: string,
  store: string,
  address: string,
  word: boolean,
): ReadersDoor {
  const check = readersCheck(root, address);
  if (check.kind === "refused") return check;
  const kept = transportNote(store)?.readers;
  if (check.kind === "same" || word || (kept?.address === address && kept.by === "owner")) {
    if (check.kind === "same" || word)
      noteReaders(store, address, check.kind === "same" ? "forge" : "owner");
    return { kind: "open", check };
  }
  return {
    kind: "ask",
    reason: `the forge's tool cannot read whether ${address} is as private as the code, so nothing is sent; the owner, sure that no one reads it who cannot read the code, runs it again with --same-readers in a terminal of their own`,
  };
}

/** Keep a reading of the readers, or the owner's word for them, in the transport's note. */
function noteReaders(store: string, address: string, by: "forge" | "owner"): void {
  const note: TransportNote = transportNote(store) ?? {
    address,
    at: new Date().toISOString(),
    answered: true,
  };
  noteTransport(store, { ...note, readers: { address, by, at: new Date().toISOString() } });
}

/**
 * The background transport's reading of the readers (rulings 31 and 37):
 * read again where the last reading is a day old or more, or its time does
 * not read or lies ahead, and the forge can read them;
 * the reason to hold everything where the artifacts read above the code.
 * @param root the code checkout's root
 * @param store the store's folder
 * @param address the artifacts remote's address
 * @param now the time now
 * @returns the reason everything is held, or undefined
 */
export function readersHold(
  root: string,
  store: string,
  address: string,
  now: Date = new Date(),
): string | undefined {
  const kept = transportNote(store)?.readers;
  // A reading whose time does not read, or lies ahead, is read again (ruling 37).
  const age = kept === undefined ? Number.NaN : now.getTime() - Date.parse(kept.at);
  const stale =
    kept === undefined ||
    kept.address !== address ||
    !Number.isFinite(age) ||
    age < 0 ||
    age >= READING_MS ||
    kept.held !== undefined;
  if (!stale) return undefined;
  const check = readersCheck(root, address);
  const note = transportNote(store);
  if (note !== undefined)
    noteTransport(store, {
      ...note,
      readers: {
        address,
        by: check.kind === "same" ? "forge" : (kept?.by ?? "forge"),
        at: now.toISOString(),
        held: check.kind === "refused" ? check.reason : undefined,
      },
    });
  return check.kind === "refused" ? check.reason : undefined;
}
