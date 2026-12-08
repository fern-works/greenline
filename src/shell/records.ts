import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { gitObjectId } from "../commons/hash.ts";
import { err, ok, type Result } from "../commons/result.ts";
import {
  CHECKOUT_FILE,
  checkoutName,
  holdingTwin,
  RECORDS,
  twinOf,
  twinShown,
} from "../core/store.ts";
import { idTailOf } from "../core/change.ts";
import { openingLines, type RecordsOpening } from "../core/mirror.ts";
import { readGit } from "./code-tree.ts";
import { atomicWriteFile } from "./fs/io.ts";
import {
  addRecordsWorktree,
  artifactsAt,
  checkoutNameOf,
  codeDefaultBranch,
  codeDefaultTips,
  codeHasRemote,
  codeHeadOf,
  codeRefOf,
  codeTwinOf,
  fetchedTwinsOf,
  folderTwinOf,
  gitDirsOf,
  localPath,
  openStore,
  pairOf,
  recordsGitAt,
  recordsHere,
  refValueOf,
  storeFailure,
  storeFolderOf,
  storeFolderPath,
  StoreWriteFailed,
  worktreeTwins,
  type GitRun,
  type RecordsHere,
} from "./store.ts";
import {
  catchUpFolder,
  commitFolder,
  folderDifference,
  layFolderAt,
  mergeTwin,
  resetFolderIndex,
  writeFolderBase,
  refreshGuardLines,
  savedGuardLines,
  SaveRefused,
  treeFiles,
  withWriterLock,
  WriterBusy,
  type ClaimRefusal,
  type FolderCommit,
  type FolderCommitRequest,
  type GuardLines,
  type Held,
  type MergePoint,
} from "./writer.ts";
import { remoteOpeningLines } from "./remote.ts";
import { othersOpeningLines } from "./others.ts";
import { noteUnmerged, unmergedTwins } from "./unmerged.ts";
import { noteDoneClaims, recordsOwed, writeRecordsOwed, type RecordsOwed } from "./records-owed.ts";
import { landingHeldLine } from "./redactions.ts";

/*
 * A checkout's records folder (J-249, rulings 2, 11, 12 and 13; N-77,
 * sections 5 and 11): its name, drawn once and kept in the checkout's own
 * git directory; the folder, a sparse worktree of the store's repository on
 * the checkout's twin, built by a command and never inside a hook; and the
 * follow of the code's branch, which cuts a new twin carrying the folder's
 * unsaved files, or saves and switches to a twin that stands. A second
 * checkout on a branch whose twin another live checkout holds works on its
 * holding twin, takes the way back once no live checkout holds the twin,
 * and releases a holder whose code folder is gone (J-262); which twin this
 * checkout's records are on is one function's answer, `checkoutTwin`.
 */

/** Why a records folder cannot be had: the workspace has no pair, or the store refused. */
export class RecordsUnavailable extends Error {
  readonly _tag = "RecordsUnavailable" as const;
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
  }
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** Four random letters and digits, a name's tail. */
function tail(): string {
  return [...randomBytes(4)].map((byte) => LETTERS[byte % LETTERS.length] ?? "a").join("");
}

const checkouts = z.record(z.string(), z.string()).catch({});

/** The store's map of checkout names to the path that last used each. */
function readCheckouts(store: string): Record<string, string> {
  try {
    return checkouts.parse(JSON.parse(readFileSync(storeFolderPath(store, "checkouts"), "utf8")));
  } catch {
    return {};
  }
}

/** Whether another checkout at a path still names itself by a name. */
function holdsName(path: string, name: string): boolean {
  return existsSync(path) && checkoutNameOf(path) === name;
}

/**
 * This checkout's name (J-249, ruling 11): the one its git directory keeps,
 * unless that name is still in use at another live path, as in a copy, which
 * draws a new one; a moved checkout keeps its name, and the store's map
 * learns its new path; a git directory made again at a path takes back the
 * name the map gives that path.
 * @param root the code checkout's root
 * @param store the store's folder
 * @returns the name
 */
function nameCheckout(root: string, store: string): Result<string, RecordsUnavailable> {
  const dirs = gitDirsOf(root);
  if (dirs === undefined)
    return err(new RecordsUnavailable(`${root} has no git directory to keep its records' name in`));
  const map = readCheckouts(store);
  // A git directory made again at a path, a fresh clone or a `git init` there, takes back the name the store last gave that path.
  const kept = checkoutNameOf(root) ?? Object.entries(map).find(([, path]) => path === root)?.[0];
  const elsewhere = kept === undefined ? undefined : map[kept];
  const name =
    kept !== undefined &&
    (elsewhere === undefined || elsewhere === root || !holdsName(elsewhere, kept))
      ? kept
      : checkoutName(basename(root), tail());
  if (name !== checkoutNameOf(root))
    void atomicWriteFile(join(dirs.gitDir, CHECKOUT_FILE), `${name}\n`);
  if (map[name] !== root) {
    mkdirSync(storeFolderPath(store, "local"), { recursive: true });
    void atomicWriteFile(
      storeFolderPath(store, "checkouts"),
      `${JSON.stringify({ ...map, [name]: root }, null, 2)}\n`,
    );
  }
  return ok(name);
}

/** The store of a paired workspace, made where it does not stand yet. */
function storeOf(root: string): Result<string, RecordsUnavailable> {
  const pair = pairOf(root);
  if (pair === undefined)
    return err(
      new RecordsUnavailable(
        "the workspace has no pair, so it has no records folder; run greenline init or greenline sync to pair it",
      ),
    );
  const store = storeFolderOf(root, pair.signature);
  if (
    existsSync(storeFolderPath(store, "repository", "HEAD")) &&
    existsSync(storeFolderPath(store, "repository", "hooks", "reference-transaction"))
  )
    return ok(store);
  const made = openStore(root, pair);
  return made._tag === "ok"
    ? ok(made.value)
    : err(new RecordsUnavailable(made.error.message, made.error));
}

/** A change record's state as its front matter names it. */
function stateOf(text: string): string | undefined {
  return /^state:\s*([a-z]+)\s*$/m.exec(text)?.[1];
}

/**
 * The sparse patterns of a records folder (J-249, ruling 12): every path of
 * the twin but the ledger folders of its finished changes, so the folder
 * holds the open changes with their plans, every change's pictures and the
 * pages in use (J-282, ruling 2).
 * @param lines the twin's records as last saved
 * @returns the patterns
 */
export function sparsePatterns(lines: GuardLines | undefined): readonly string[] {
  const finished = Object.entries(lines?.records ?? {})
    .filter(([, text]) => {
      const state = stateOf(text);
      return state === "done" || state === "dropped";
    })
    .map(([id]) => id)
    .sort();
  // A finished change's pictures stay, the knowledge the inspector, the drift and the refresh read once its records reach main (J-282, ruling 2).
  return ["/*", ...finished.map((id) => `!/${RECORDS.ledger}/${id}/`)];
}

/** Move what stands at a folder's path aside, returning where it went. */
function setAside(store: string, folder: string): string | undefined {
  if (!existsSync(folder)) return undefined;
  const aside = storeFolderPath(store, "aside", `${basename(folder)}-${tail()}`);
  mkdirSync(storeFolderPath(store, "aside"), { recursive: true });
  renameSync(folder, aside);
  return aside;
}

/** Lay files set aside back into the built folder, over what the twin holds, as unsaved. */
function layBack(aside: string, folder: string): void {
  for (const name of readdirSync(aside))
    if (name !== ".git")
      cpSync(join(aside, name), join(folder, name), { recursive: true, force: true });
  rmSync(aside, { recursive: true, force: true });
}

/** Make a twin's ref where it does not stand, from another commit, under the lock. */
function makeTwin(held: Held, twin: string, from: string): void {
  artifactsAt(held.store).text(["update-ref", `refs/heads/${twin}`, from, ""], QUIET);
}

/** Move a twin's ref from one commit to another, only while it still names the first, under the lock. */
function moveTwin(held: Held, twin: string, to: string, from: string): void {
  artifactsAt(held.store).text(["update-ref", `refs/heads/${twin}`, to, from], QUIET);
}

/**
 * Whether one commit of the store holds another in its history, read by one
 * git process; a failure reads as no, so nothing is moved or removed on it.
 */
function contains(store: string, tip: string, commit: string): boolean {
  if (tip === commit) return true;
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", commit, tip], QUIET);
    return true;
  } catch {
    return false;
  }
}

/**
 * Why a hook's event reads a checkout's records as last saved, never its
 * records folder (J-274, ruling 4; the run j258c-states-stop-2, whose
 * session start read the folder its own detached build was laying and
 * asked for a save of a record the stop had saved): its start laid the
 * folder, which stood nowhere at the event's start, or started the folder's
 * follow, or found greenline's writer at work, any of which may move the
 * folder's files while the event reads them. The hooks' readers of the
 * records (`savedWithNoFolder`, `recordIdsHere`) read the twin as last
 * saved, and the opening names no difference of the folder.
 */
export type StartLaying = "laid" | "following";

/** The checkouts whose event reads their records as last saved, by the code checkout's root, while that event runs. */
const startLaying = new Map<string, StartLaying>();

/**
 * Read a checkout's records as last saved for the rest of a hook's event
 * (J-274, ruling 4): the hooks' readers of the records folder read the twin
 * as last saved instead, and the opening names no difference of the folder.
 * @param root the code checkout's root
 * @param laying why the event reads them so
 * @returns the release the event runs when it ends
 */
export function readRecordsAsSaved(root: string, laying: StartLaying): () => void {
  startLaying.set(root, laying);
  return () => {
    startLaying.delete(root);
  };
}

/**
 * Why the running event reads a checkout's records as last saved, where it does (J-274, ruling 4).
 * @param root the code checkout's root
 * @returns the reason, or undefined where the folder is read
 */
export function recordsReadAsSaved(root: string): StartLaying | undefined {
  return startLaying.get(root);
}

/** Whether a folder stands built: a worktree whose link file stands. */
export function folderBuilt(here: RecordsHere): boolean {
  return existsSync(join(here.folder, ".git"));
}

/** A twin's holder as the derived index keeps it: the checkout's name and its code folder, null where the store's map names none. */
export interface TwinHolder {
  readonly checkout: string;
  readonly root: string | null;
}

/**
 * The holders the derived index keeps (J-262, ruling 6): which checkout
 * holds each twin, by the twin, and each checkout whose holding twin waits
 * for a merge with its branch's twin, by the checkout.
 */
export interface Holders {
  readonly twins: Readonly<Record<string, TwinHolder>>;
  readonly waiting: Readonly<Record<string, string>>;
}

const holdersIndex: z.ZodType<Holders> = z.object({
  twins: z.record(z.string(), z.object({ checkout: z.string(), root: z.string().nullable() })),
  waiting: z.record(z.string(), z.string()),
});

/** Each twin's holder from the store repository's list of worktrees and the store's map of checkouts, with no git process. */
function holdersFromFiles(store: string): Holders["twins"] {
  const map = readCheckouts(store);
  return Object.fromEntries(
    [...worktreeTwins(store)].map(([twin, checkout]) => [
      twin,
      { checkout, root: map[checkout] ?? null },
    ]),
  );
}

/**
 * The holders as the derived index keeps them, read with no git process
 * (J-262, ruling 6); where the index does not read, each twin's holder is
 * read from the store's list of worktrees and its map of checkouts, with no
 * wait named, as the next command writes the index again.
 * @param store the store's folder
 * @returns the holders
 */
export function holdersOf(store: string): Holders {
  try {
    const parsed = holdersIndex.safeParse(
      JSON.parse(readFileSync(storeFolderPath(store, "holders"), "utf8")),
    );
    if (parsed.success) return parsed.data;
  } catch {
    // No index: read from the files it is derived from.
  }
  return { twins: holdersFromFiles(store), waiting: {} };
}

/**
 * Write the holders into the derived index, under the lock (J-262, ruling
 * 6): each twin's holder read again from the files, the waits of the
 * checkouts still on their holding twins kept, and this checkout's wait set
 * or cleared.
 * @param held proof that the store's lock is held
 * @param name this checkout's name
 * @param waiting the branch's twin this checkout's holding twin waits to merge with, if any
 */
function noteHolders(held: Held, name: string, waiting: string | undefined): void {
  const path = storeFolderPath(held.store, "holders");
  const prior = holdersOf(held.store);
  const twins = holdersFromFiles(held.store);
  const onHolding = new Set(
    Object.entries(twins)
      .filter(([twin, holder]) => twin === holdingTwin(holder.checkout))
      .map(([, holder]) => holder.checkout),
  );
  const kept = Object.fromEntries(
    Object.entries(prior.waiting).filter(
      ([checkout]) => checkout !== name && onHolding.has(checkout),
    ),
  );
  const next: Holders = {
    twins,
    waiting: waiting === undefined || !onHolding.has(name) ? kept : { ...kept, [name]: waiting },
  };
  if (existsSync(path) && JSON.stringify(next) === JSON.stringify(prior)) return;
  mkdirSync(storeFolderPath(held.store, "derived"), { recursive: true });
  // An index that could not be written is read from its files by the next reader, so its failure is no one's.
  void atomicWriteFile(path, `${JSON.stringify(next)}\n`);
}

/**
 * The branch's twin a checkout's holding twin stands in for, while another
 * checkout held it or the two wait for their merge (J-262, ruling 8), read
 * with no git process; none for a holding twin of a checkout with no branch.
 * @param store the store's folder
 * @param name the checkout's name
 * @returns the branch's twin, or undefined
 */
export function holdingFor(store: string, name: string): string | undefined {
  try {
    const twin = readFileSync(storeFolderPath(store, "holding", name), "utf8").trim();
    return twin === "" ? undefined : twin;
  } catch {
    return undefined;
  }
}

/**
 * The holding twins that stand in for a branch's twin, as the store's
 * `holding/<checkout>` notes name them, read with no git process: each live
 * second checkout's on that branch (J-253, ruling 23; Q-17), and a
 * released checkout's whose join at its release was refused (J-296, ruling
 * 3); a released checkout's holding twin that joined has no such note.
 * @param store the store's folder
 * @param twin the branch's twin
 * @returns the holding twins, sorted
 */
export function holdingTwinsFor(store: string, twin: string): readonly string[] {
  let names: string[];
  try {
    names = readdirSync(storeFolderPath(store, "holding"));
  } catch {
    return [];
  }
  return names
    .filter((name) => holdingFor(store, name) === twin)
    .map((name) => holdingTwin(name))
    .sort();
}

/** A live checkout whose holding twin stands in for a branch's twin. */
export interface LiveHolder {
  /** The checkout's name. */
  readonly checkout: string;
  /** Its holding twin, `detached/<checkout>`. */
  readonly holding: string;
  /** The branch's twin it stands in for. */
  readonly twin: string;
  /** The code checkout's folder. */
  readonly folder: string;
}

/**
 * The live checkouts whose holding twins stand in for a branch's twin
 * (J-303, ruling 3), read with no git process: each `holding/<checkout>`
 * note whose checkout the store's map names at a folder that still names
 * itself so, its records folder on that holding twin by the worktree map
 * and its code's HEAD on the branch the twin is of, or detached from it, as
 * in a rebase. A holding twin whose checkout is gone is left to its release
 * (J-296), and one whose clone has switched its code to another branch
 * holds it no more.
 * @param store the store's folder
 * @param folders the store's worktree map, each twin a records folder is on and its checkout
 * @returns the live holders, by checkout
 */
export function liveHolders(
  store: string,
  folders: ReadonlyMap<string, string>,
): readonly LiveHolder[] {
  let names: string[];
  try {
    names = readdirSync(storeFolderPath(store, "holding")).sort();
  } catch {
    return [];
  }
  const map = readCheckouts(store);
  return names.flatMap((checkout): readonly LiveHolder[] => {
    const twin = holdingFor(store, checkout);
    const holding = holdingTwin(checkout);
    const folder = twin === undefined ? undefined : liveOn(map, checkout, twin);
    if (twin === undefined || folder === undefined || folders.get(holding) !== checkout) return [];
    return [{ checkout, holding, twin, folder }];
  });
}

/**
 * The folder of a checkout that holds a branch's twin live, by the test
 * `liveHolders` applies: the store's map names it at a folder that still
 * names itself so, and its code's HEAD is on the branch the twin is of, or
 * detached from it, as in a rebase; undefined for a checkout gone, waiting
 * for its release (J-296), or switched to another branch.
 */
function liveOn(
  map: Readonly<Record<string, string>>,
  checkout: string,
  twin: string,
): string | undefined {
  const folder = map[checkout];
  if (folder === undefined || !holdsName(folder, checkout)) return undefined;
  // A detached HEAD, as in a rebase, keeps the branch held; a switch to another branch does not.
  const code = codeTwinOf(folder, checkout);
  return code === twin || code === holdingTwin(checkout) ? folder : undefined;
}

/**
 * Whether the checkout whose records folder is on a branch's twin holds it
 * live (J-306, ruling 6), by the test `liveHolders` applies, read with no
 * git process: a gone checkout, waiting for its release, holds it no more.
 * @param store the store's folder
 * @param checkout the checkout's name
 * @param twin the branch's twin its records folder is on
 * @returns true where it holds the twin live
 */
export function holdsTwinLive(store: string, checkout: string, twin: string): boolean {
  return liveOn(readCheckouts(store), checkout, twin) !== undefined;
}

/** Note, under the lock, the branch's twin a checkout's holding twin stands in for, or clear it. */
function noteHoldingFor(held: Held, name: string, twin: string | undefined): void {
  const path = storeFolderPath(held.store, "holding", name);
  if (twin === undefined) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(storeFolderPath(held.store, "holding"), { recursive: true });
  void atomicWriteFile(path, `${twin}\n`);
}

/**
 * The twin this checkout's records are on (J-262, ruling 5 as amended), the
 * one answer every reader takes, read with no git process: the twin the
 * records folder is on where another checkout holds the twin of the code's
 * branch, as the derived index names it, or the two wait for their merge,
 * the holding twin where no folder is built yet; otherwise the twin of the
 * code's HEAD, which the folder is on or follows to at the next command. No
 * reader in a checkout reads a twin another checkout holds.
 * @param root the code checkout's root
 * @param here the records folder
 * @returns the twin's branch name
 */
export function checkoutTwin(root: string, here: RecordsHere): string {
  const wanted = codeTwinOf(root, here.name);
  const folder = folderTwinOf(here.store, here.name);
  if (folder === wanted) return wanted;
  const holding = holdingTwin(here.name);
  const holders = holdersOf(here.store);
  const holder = holders.twins[wanted];
  return (holder !== undefined && holder.checkout !== here.name) ||
    holders.waiting[here.name] === wanted ||
    (folder === holding && holdingFor(here.store, here.name) === wanted)
    ? (folder ?? holding)
    : wanted;
}

/**
 * Whether the store's map of checkouts names another code folder for this
 * checkout than one that holds its name, as after a move or a copy, or none
 * (J-262, ruling 9), read with no git process: the next command teaches it
 * the checkout's path, and a hook starts the follower for it.
 * @param here the records folder
 * @returns true where the map is to learn this checkout's path
 */
export function checkoutMoved(here: RecordsHere): boolean {
  const path = readCheckouts(here.store)[here.name];
  return path === undefined || !holdsName(path, here.name);
}

/**
 * The twin a code branch's records are read on from this checkout (J-262,
 * ruling 5): the checkout's own twin for the branch its code is on, and
 * that branch's twin for any other.
 * @param root the code checkout's root
 * @param here the records folder
 * @param branch the code branch's short name
 * @returns the twin's branch name
 */
export function twinOfBranch(root: string, here: RecordsHere, branch: string): string {
  const head = codeHeadOf(root);
  return head.kind === "branch" && head.branch === branch
    ? checkoutTwin(root, here)
    : twinOf({ kind: "branch", branch }, codeDefaultBranch(root, branch), here.name);
}

/**
 * The other checkout that holds the twin of this checkout's code branch, as
 * the derived index names it with no git process (J-262, rulings 6 and 7);
 * none where this checkout holds it, nobody does, or the code has no branch.
 * @param root the code checkout's root
 * @param here the records folder
 * @returns the holder, or undefined
 */
function twinHolderOf(root: string, here: RecordsHere): TwinHolder | undefined {
  const wanted = codeTwinOf(root, here.name);
  const placed = holdingFor(here.store, here.name);
  if (wanted === holdingTwin(here.name) || (placed !== undefined && placed !== wanted))
    return undefined;
  const holder = holdersOf(here.store).twins[wanted];
  return holder !== undefined && holder.checkout !== here.name ? holder : undefined;
}

/**
 * Where this checkout's records are, as `greenline status --json` names it
 * (J-262, ruling 7): the twin its folder is on, and the code folder of the
 * checkout that holds its branch's twin where this one works on its holding
 * twin for it, null where it holds the twin itself.
 * @param root the code checkout's root
 * @returns the twin and the holder, or undefined where no folder stands
 */
export function twinFacts(root: string):
  | {
      readonly twin: string;
      readonly twinHolder: string | null;
      readonly twinHeld: HeldFollow | null;
    }
  | undefined {
  const here = recordsHere(root);
  if (here === undefined || !folderBuilt(here)) return undefined;
  const twin = folderTwinOf(here.store, here.name);
  if (twin === undefined) return undefined;
  const holder = twin === holdingTwin(here.name) ? twinHolderOf(root, here) : undefined;
  return { twin, twinHolder: holder?.root ?? null, twinHeld: heldFollowOf(root, here) ?? null };
}

/**
 * Put a checkout's holding twin where a branch's twin another checkout holds
 * leaves it, under the lock (J-262, ruling 3): cut from that twin as last
 * saved where it does not stand, moved forward to it where it holds no
 * commit of its own, and left as it is where it holds one; the twin it
 * stands in for is noted, which the way back reads.
 * @param held proof that the store's lock is held
 * @param name the checkout's name
 * @param wanted the branch's twin
 */
function placeHolding(held: Held, name: string, wanted: string): void {
  const holding = holdingTwin(name);
  const branch =
    refValueOf(held.store, `refs/heads/${wanted}`) ?? refValueOf(held.store, "refs/heads/main");
  if (branch === undefined) throw new StoreWriteFailed(held.store, `${wanted} does not stand`);
  noteHoldingFor(held, name, wanted);
  const own = refValueOf(held.store, `refs/heads/${holding}`);
  if (own === undefined) makeTwin(held, holding, branch);
  else if (own !== branch && contains(held.store, branch, own))
    moveTwin(held, holding, branch, own);
}

/**
 * Build a checkout's records folder, under the lock (J-249, ruling 12;
 * J-262, ruling 3): a sparse worktree of the store's repository on the
 * code's twin, the twin cut from `main` where it does not stand; where
 * another checkout holds that twin, on the checkout's holding twin, placed
 * from the twin as last saved; files the agent already wrote at the folder's
 * path are set aside, the worktree built, and they are laid back as unsaved.
 */
function build(held: Held, root: string, here: RecordsHere): void {
  const wanted = codeTwinOf(root, here.name);
  const main = refValueOf(here.store, "refs/heads/main");
  if (main === undefined) throw new StoreWriteFailed(here.store, "the store has no main yet");
  const holding = holdingTwin(here.name);
  // A twin fetched from another machine is where this one starts, so a resume reads the stop (J-254, ruling 14).
  if (refValueOf(here.store, `refs/heads/${wanted}`) === undefined)
    makeTwin(held, wanted, fetchedTwinsOf(here.store, wanted)[0]?.[1] ?? main);
  // A folder deleted by hand leaves git's record of its worktree, which would refuse the path.
  artifactsAt(here.store).text(["worktree", "prune"], QUIET);
  const holder = worktreeTwins(here.store).get(wanted);
  // A holding twin that holds a commit the branch's twin lacks takes the folder built again, so the way back reads those commits (ruling 3 as amended).
  const placed = holdingFor(here.store, here.name);
  const own = refValueOf(here.store, `refs/heads/${holding}`);
  const branch = refValueOf(here.store, `refs/heads/${wanted}`);
  const unmerged =
    wanted !== holding &&
    own !== undefined &&
    (placed === undefined || placed === wanted) &&
    branch !== undefined &&
    !contains(here.store, branch, own);
  const onto = (holder !== undefined && holder !== here.name) || unmerged ? holding : wanted;
  if (onto !== wanted) placeHolding(held, here.name, wanted);
  const aside = setAside(here.store, here.folder);
  mkdirSync(storeFolderPath(here.store, "records"), { recursive: true });
  try {
    try {
      addRecordsWorktree(here.store, here.folder, onto);
    } catch (error) {
      if (onto === holding) throw error;
      // git refused a twin its list of worktrees named no holder for: this checkout writes on its holding twin.
      placeHolding(held, here.name, wanted);
      addRecordsWorktree(here.store, here.folder, holding);
    }
  } catch (error) {
    // Nothing was built: what stood at the path goes back as it was.
    if (aside !== undefined) renameSync(aside, here.folder);
    throw error;
  }
  const twin = folderTwinOf(here.store, here.name) ?? wanted;
  refreshGuardLines(held, twin);
  const git = recordsGitAt(here.folder);
  git.text(
    ["sparse-checkout", "set", "--no-cone", ...sparsePatterns(savedGuardLines(here.store, twin))],
    QUIET,
  );
  git.text(["read-tree", "-mu", "HEAD"], QUIET);
  const built = refValueOf(here.store, `refs/heads/${twin}`);
  if (built !== undefined) writeFolderBase(here, built);
  if (aside !== undefined) layBack(aside, here.folder);
  noteHolders(held, here.name, undefined);
}

/**
 * This checkout's records folder, built where it is missing (J-249, ruling
 * 12): the store made where it does not stand, the checkout named, and the
 * folder built under the writer's lock. A command calls it; a hook never
 * does.
 * @param root the code checkout's root
 * @returns the folder, or why there is none
 */
export function ensureRecordsFolder(
  root: string,
): Result<RecordsHere, RecordsUnavailable | WriterBusy> {
  const store = storeOf(root);
  if (store._tag === "err") return store;
  const known = recordsHere(root);
  if (known !== undefined && known.store === store.value && folderBuilt(known)) {
    // A moved or copied checkout goes on to the lock, where the map learns its path (J-262, ruling 9).
    if (readCheckouts(store.value)[known.name] === root) return ok(known);
  }
  // The checkout is named under the lock, so two first commands at once draw one name (J-249, rulings 11 and 21).
  const built = withWriterLock(store.value, (held): Result<RecordsHere, RecordsUnavailable> => {
    const name = nameCheckout(root, store.value);
    if (name._tag === "err") return name;
    const here: RecordsHere = {
      store: store.value,
      name: name.value,
      folder: storeFolderPath(store.value, "records", name.value),
    };
    if (folderBuilt(here)) return ok(here);
    try {
      build(held, root, here);
      return ok(here);
    } catch (error) {
      const failure = storeFailure(store.value, error instanceof Error ? error : String(error));
      return err(
        new RecordsUnavailable(
          `the records folder ${here.folder} could not be built: ${failure.message}`,
          error,
        ),
      );
    }
  });
  return built._tag === "err" ? built : built.value;
}

/**
 * What the follow did: nothing, a cut, a switch, nothing because a save or
 * git refused, or nothing because the holding twin and the branch's twin
 * each hold a commit the other lacks and wait for their merge (J-262,
 * ruling 8). A folder level on its holding twin names the code folder of
 * the checkout that holds the branch's twin.
 */
export type FollowOutcome =
  | { readonly kind: "level"; readonly twin: string; readonly holder?: string | undefined }
  | { readonly kind: "cut"; readonly twin: string; readonly commit: FolderCommit }
  | {
      readonly kind: "switched";
      readonly twin: string;
      readonly from: string;
      /** The save made on the twin the folder left, where it took a file (J-276, ruling 4). */
      readonly saved?: { readonly commit: string; readonly paths: readonly string[] };
    }
  | {
      readonly kind: "held";
      readonly twin: string;
      readonly reason: string;
      readonly refusal?: ClaimRefusal;
      /** The twin a refused save before a switch kept the folder from (J-284, ruling 4). */
      readonly toward?: string;
    }
  | { readonly kind: "waiting"; readonly twin: string; readonly branch: string };

/** A point of a release's work, after each of its steps, where a test may stop it (J-262, ruling 10). */
export type ReleasePoint =
  | "release-moved"
  | "release-snapshot"
  | "release-kept"
  | "release-joined"
  | "release-unmapped"
  | "release-pruned";

/** A point of a follow's work, a release's, a merge of twins' or a landing's, where a test may stop it (J-262, ruling 10; J-253, ruling 19). */
export type FollowPoint = ReleasePoint | MergePoint | "landing-merged";

/** The claims a follow checks, and the save's mode and message, as its caller gives them; with a seam for a test at each step of a release and a merge. */
export type FollowRequest = Pick<FolderCommitRequest, "claims" | "extra" | "options"> & {
  readonly at?: ((point: FollowPoint) => void) | undefined;
  /** The changes this save's claims set done, which its follow lands whether or not their note was written (J-282, ruling 2). */
  readonly recordsOwed?: readonly RecordsOwed[] | undefined;
};

/**
 * Whether a checkout is dead (J-262, ruling 9): the code folder the store's
 * map of checkouts names for it no longer holds its name. A checkout the map
 * names no folder for is dead only where its release has begun, its records
 * folder moved aside, so a map that was lost releases no live checkout.
 */
function deadCheckout(store: string, checkout: string): boolean {
  const path = readCheckouts(store)[checkout];
  if (path !== undefined) return !holdsName(path, checkout);
  return existsSync(storeFolderPath(store, "aside", `released-${checkout}`));
}

/**
 * Whether the store's map of checkouts names a dead checkout other than
 * this one (J-289, ruling 4), read by file reads and no git process, so a
 * command whose code refs did not move still owes the release of a clone
 * removed since.
 * @param here this checkout's records folder
 * @returns true where a release is owed
 */
export function deadCheckoutNamed(here: RecordsHere): boolean {
  return Object.keys(readCheckouts(here.store)).some(
    (checkout) => checkout !== here.name && deadCheckout(here.store, checkout),
  );
}

/** Leave a checkout out of the store's map of checkouts, under the lock. */
function forgetCheckout(store: string, checkout: string): void {
  const map = readCheckouts(store);
  if (map[checkout] === undefined) return;
  const rest = Object.fromEntries(Object.entries(map).filter(([name]) => name !== checkout));
  void atomicWriteFile(storeFolderPath(store, "checkouts"), `${JSON.stringify(rest, null, 2)}\n`);
}

/** A tree's files, each blob by its path. */
type TreeFiles = ReadonlyMap<string, string>;

/** Every file under a folder, by its path in it, a worktree's link aside. */
function filesUnder(folder: string): readonly string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      if (prefix === "" && entry.name === ".git") continue;
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      else if (entry.isFile()) out.push(`${prefix}${entry.name}`);
    }
  };
  walk(folder, "");
  return out;
}

/**
 * Keep a file under a released checkout's folder, overwriting nothing an
 * earlier release kept (J-262, ruling 10): the same bytes at the path are
 * kept once, and other bytes there take the next free `~<n>` beside it.
 */
function keepReleased(released: string, path: string, bytes: Buffer): string {
  const at = join(released, path);
  mkdirSync(dirname(at), { recursive: true });
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? at : `${at}~${String(n)}`;
    if (!existsSync(candidate)) {
      writeFileSync(candidate, bytes);
      return candidate;
    }
    if (readFileSync(candidate).equals(bytes)) return candidate;
  }
}

/**
 * Keep under the released checkout's folder every file of a folder the
 * snapshot's tree does not hold as it stands, a file a door refused among
 * them; a file that cannot be read stops the release, naming it.
 * @param kept where each file kept stands, by its path in the folder, filled as it keeps
 * @returns the path that could not be read, or undefined
 */
function keepUnsaved(
  folder: string,
  tree: TreeFiles,
  released: string,
  kept?: Map<string, string>,
): string | undefined {
  for (const path of filesUnder(folder)) {
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(folder, path));
    } catch {
      return path;
    }
    if (tree.get(path) === gitObjectId("blob", bytes)) continue;
    const at = keepReleased(released, path, bytes);
    kept?.set(path, at);
  }
  return undefined;
}

/**
 * A file a door refused at a release, with the refusal's line (J-276, ruling
 * 3): where it is kept, under `local/released/<checkout>/`, or, for a
 * refusal that left nothing to keep, a deletion or a record held to its
 * check facts as it stands, its path in the records folder, which its twin
 * holds as it was last saved.
 */
export interface ReleaseKept {
  readonly path: string;
  readonly kept: boolean;
  readonly reason: string;
}

/**
 * Release a dead checkout (J-262, rulings 9 and 10; N-77, section 5,
 * statement 12), under the lock, each step safe to run again after a kill:
 * the folder moved out of `records/` first, in one rename, so no write of
 * the dead checkout's lands in the folder the release saves; its unsaved
 * files committed on its twin as a snapshot through the writer's doors;
 * every file the snapshot did not save as it stands, a file a door refused
 * among them, kept under the store's `local/released/<checkout>/`, nothing
 * an earlier release kept overwritten; its holding twin's saves joined to
 * the branch's twin its holding note names, as the way back would have
 * joined them (J-296, rulings 2 and 3), a refused merge keeping the holding
 * twin and its note, and a join git refuses stopping the release before it
 * forgets anything, so the next command takes it again; the checkout's entry out of the map,
 * its worktree pruned, and the moved folder removed last, with what was
 * written at its old path meanwhile kept first. A file that cannot be read
 * stops the release, which removes nothing and says why. A second release
 * finds the folder moved and does each remaining step once.
 * @param held proof that the store's lock is held
 * @param root the live checkout's code root
 * @param checkout the dead checkout's name
 * @param request the claims the snapshot checks, and the test's seams
 * @returns each file a door refused with where it is kept (J-276, ruling 3), or why the release stopped
 */
function release(
  held: Held,
  root: string,
  checkout: string,
  request: FollowRequest,
): Result<readonly ReleaseKept[], SaveRefused | StoreWriteFailed> {
  const { store } = held;
  const folder = storeFolderPath(store, "records", checkout);
  const gone = storeFolderPath(store, "aside", `released-${checkout}`);
  const released = storeFolderPath(store, "released", checkout);
  if (existsSync(folder) && !existsSync(gone)) {
    mkdirSync(storeFolderPath(store, "aside"), { recursive: true });
    renameSync(folder, gone);
  }
  request.at?.("release-moved");
  let tree: TreeFiles = new Map();
  let refused: readonly ClaimRefusal[] = [];
  if (existsSync(join(gone, ".git"))) {
    const dead: RecordsHere = { store, name: checkout, folder: gone };
    // Its code folder gone, its records are held to no install of the live checkout's, unless the
    // live checkout's code stands on the twin the dead one's records are on, the change's own tree (J-300, ruling 2).
    const twin = folderTwinOf(store, checkout);
    const ownTree =
      twin !== undefined && twin === codeTwinOf(root, checkoutNameOf(root) ?? checkout);
    const snapshot = commitFolder(held, dead, {
      mode: "snapshot",
      message: `greenline: snapshot of ${checkout}, released since its code folder is gone`,
      claims: (claims) => {
        const refusals = [
          ...heldOnMain(root, dead, claims),
          ...request.claims(
            ownTree ? claims : claims.map((claim) => ({ ...claim, released: true as const })),
          ),
        ];
        // A record the snapshot sets done is noted on the released checkout's own twin, so its records land (J-282, ruling 2).
        noteDoneClaims(held, folderTwinOf(store, checkout), claims, refusals);
        return refusals;
      },
    });
    if (snapshot._tag === "err") return snapshot;
    refused = snapshot.value.kept;
    request.at?.("release-snapshot");
    try {
      tree = treeFiles(store, snapshot.value.commit);
    } catch (error) {
      return err(storeFailure(store, error instanceof Error ? error : String(error)));
    }
  }
  const keptAt = new Map<string, string>();
  const unread = existsSync(gone) ? keepUnsaved(gone, tree, released, keptAt) : undefined;
  if (unread !== undefined)
    return err(
      new StoreWriteFailed(
        store,
        `${join(gone, unread)} cannot be read, so it is in no save and the release removes nothing; make it readable and run greenline status again`,
      ),
    );
  request.at?.("release-kept");
  // The holding twin's saves join the branch's twin it stood in for before anything of the checkout is forgotten, so a release stopped before its join takes it again (J-296, rulings 2 and 3).
  const joined = joinReleased(held, checkout, request.at);
  if (joined.kind === "failed")
    return err(
      new StoreWriteFailed(
        store,
        `the saves of ${holdingTwin(checkout)}, the twin of ${checkout} whose code folder is gone, are not joined to ${joined.wanted} yet, so the release removes nothing: ${joined.reason}; run greenline status again`,
      ),
    );
  request.at?.("release-joined");
  // The map's entry goes before git's worktree, so a kill between them leaves a holder whose folder stands aside, which the next follow reads as dead and releases again.
  forgetCheckout(store, checkout);
  // A holding twin left unmerged keeps its note, which the landing of its branch's change reads (J-296, ruling 3).
  if (joined.kind !== "unmerged")
    rmSync(storeFolderPath(store, "holding", checkout), { force: true });
  rmSync(storeFolderPath(store, "bases", checkout), { force: true });
  rmSync(storeFolderPath(store, "bases", `${checkout}.files.json`), { force: true });
  // A released checkout's held follow is no hold of any folder (J-284, ruling 4).
  rmSync(storeFolderPath(store, "followed", `${checkout}.held.json`), { force: true });
  request.at?.("release-unmapped");
  try {
    artifactsAt(store).text(["worktree", "prune"], QUIET);
  } catch (error) {
    return err(storeFailure(store, error instanceof Error ? error : String(error)));
  }
  request.at?.("release-pruned");
  // Files written at the folder's old path after its move are kept before that path goes too.
  if (existsSync(folder)) {
    const late = storeFolderPath(store, "aside", `released-${checkout}-late`);
    rmSync(late, { recursive: true, force: true });
    renameSync(folder, late);
    const missed = keepUnsaved(late, new Map(), released);
    if (missed !== undefined) {
      renameSync(late, folder);
      return err(
        new StoreWriteFailed(
          store,
          `${join(folder, missed)} cannot be read, so it is kept where it is; make it readable and run greenline status again`,
        ),
      );
    }
    rmSync(late, { recursive: true, force: true });
  }
  rmSync(gone, { recursive: true, force: true });
  return ok(
    refused.map((refusal) => {
      const at = keptAt.get(refusal.path);
      return at === undefined
        ? { path: refusal.path, kept: false, reason: refusal.reason }
        : { path: at, kept: true, reason: refusal.reason };
    }),
  );
}

/** What the join of a released checkout's holding twin did: nothing to join, its saves joined, the pair left unmerged and noted, or a failure that stops the release. */
type ReleaseJoin =
  | { readonly kind: "none" }
  | { readonly kind: "joined" }
  | { readonly kind: "unmerged"; readonly files: readonly string[] }
  | { readonly kind: "failed"; readonly wanted: string; readonly reason: string };

/**
 * Join a released checkout's holding twin to the branch's twin its note
 * names (J-296, rulings 2 and 3), under the lock, as the way back would
 * have: nothing with no note or no holding twin; a branch's twin that no
 * longer stands cut from the holding twin; otherwise {@link joinHolding},
 * which moves the branch's twin forward or merges, a live folder on that
 * twin brought to the new tip.
 */
function joinReleased(
  held: Held,
  checkout: string,
  at: ((point: MergePoint) => void) | undefined,
): ReleaseJoin {
  const wanted = holdingFor(held.store, checkout);
  const holding = holdingTwin(checkout);
  if (wanted === undefined || wanted === holding) return { kind: "none" };
  const own = refValueOf(held.store, `refs/heads/${holding}`);
  if (own === undefined) return { kind: "none" };
  if (refValueOf(held.store, `refs/heads/${wanted}`) === undefined) {
    try {
      makeTwin(held, wanted, own);
    } catch (error) {
      return {
        kind: "failed",
        wanted,
        reason: storeFailure(held.store, error instanceof Error ? error : String(error)).message,
      };
    }
    refreshGuardLines(held, wanted);
    owedOnJoined(held, holding, wanted);
    return { kind: "joined" };
  }
  const joined = joinHolding(held, holding, wanted, at);
  if (joined.kind === "joined") owedOnJoined(held, holding, wanted);
  return joined.kind === "failed" ? { kind: "failed", wanted, reason: joined.reason } : joined;
}

/**
 * A records landing a done save on a released checkout's holding twin owes
 * is owed on the branch's twin its saves joined (J-296, ruling 2; J-282,
 * ruling 2), under the lock, so it is read there once the holding twin goes.
 */
function owedOnJoined(held: Held, holding: string, wanted: string): void {
  const owed = recordsOwed(held.store);
  if (!owed.some((each) => each.twin === holding)) return;
  const moved = owed.map((each) => (each.twin === holding ? { ...each, twin: wanted } : each));
  // A change noted on both twins is owed once.
  writeRecordsOwed(
    held,
    moved.filter(
      (each, at) =>
        moved.findIndex((one) => one.change === each.change && one.twin === each.twin) === at,
    ),
  );
}

/** What a holding twin's join did: its saves in the branch's twin, the pair left unmerged, or nothing, as git refused. */
type HoldingJoin =
  | { readonly kind: "joined" }
  | { readonly kind: "unmerged"; readonly files: readonly string[] }
  | { readonly kind: "failed"; readonly reason: string };

/**
 * Join a holding twin's saves into the branch's twin it stood in for (J-296,
 * ruling 2; J-262, ruling 8; J-253, Q-17), under the lock, the one move or
 * merge the way back, `keptFor` and the release share: nothing where the
 * branch's twin holds every commit of it; the branch's twin moved forward
 * to it by the writer's guarded move where it holds the branch's tip and no
 * records folder is on the branch's twin; otherwise merged, a folder on the
 * branch's twin brought to the new tip, or, where both changed an authored
 * file apart or the folder holds one unsaved that the merge would take,
 * left unmerged, the pair noted by the holding twin, which a checkout on
 * either twin reads. The pair's note is cleared once they join.
 * @param held proof that the store's lock is held
 * @param holding the holding twin
 * @param wanted the branch's twin it stood in for
 * @param at a test's seam at each point of a merge
 * @returns what the join did
 */
function joinHolding(
  held: Held,
  holding: string,
  wanted: string,
  at: ((point: MergePoint) => void) | undefined,
): HoldingJoin {
  const { store } = held;
  const own = refValueOf(store, `refs/heads/${holding}`);
  const branch = refValueOf(store, `refs/heads/${wanted}`);
  if (own === undefined || branch === undefined)
    return { kind: "failed", reason: `${holding} or ${wanted} does not stand` };
  const joined = (): HoldingJoin => {
    noteUnmerged(held, holding, { with: wanted, files: undefined, by: "holding" });
    return { kind: "joined" };
  };
  if (contains(store, branch, own)) return joined();
  // A folder on the branch's twin, one git lists whose folder stands; a dead checkout's moved aside is none (J-296, the falsifier's C1).
  const holder = worktreeTwins(store).get(wanted);
  const live: RecordsHere | undefined =
    holder === undefined
      ? undefined
      : { store, name: holder, folder: storeFolderPath(store, "records", holder) };
  const standing = live !== undefined && existsSync(join(live.folder, ".git")) ? live : undefined;
  if (standing === undefined && contains(store, own, branch)) {
    try {
      moveTwin(held, wanted, own, branch);
    } catch (error) {
      return {
        kind: "failed",
        reason: storeFailure(store, error instanceof Error ? error : String(error)).message,
      };
    }
    refreshGuardLines(held, wanted);
    return joined();
  }
  // A folder on the branch's twin is the merge's to guard and bring to the new tip (`mergeTwin`).
  const merged = mergeTwin(held, wanted, holding, at, standing);
  if (merged.kind === "unmerged") {
    noteUnmerged(held, holding, { with: wanted, files: merged.files, by: "holding" });
    return { kind: "unmerged", files: merged.files };
  }
  if (merged.kind === "failed") return { kind: "failed", reason: merged.reason };
  return joined();
}

/**
 * Release a checkout whose code folder goes (J-253, ruling 15: `greenline
 * tidy --worktree`), under the lock: its records folder saved as a
 * snapshot on its twin through the writer's doors, a file a door refused
 * kept under `local/released/<checkout>/`, and the folder removed.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root that runs the release
 * @param checkout the checkout's name
 * @param request the claims the snapshot checks
 * @returns each file a door refused with where it is kept, or why the release stopped
 */
export function releaseCheckout(
  held: Held,
  root: string,
  checkout: string,
  request: FollowRequest,
): Result<readonly ReleaseKept[], SaveRefused | StoreWriteFailed> {
  return release(held, root, checkout, request);
}

/** The commits of the store's twins, by the twin, read by one git process. */
function twinTips(store: string): ReadonlyMap<string, string> {
  try {
    return new Map(
      artifactsAt(store)
        .text(["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads/"], QUIET)
        .split("\n")
        .flatMap((line) => {
          const [twin, commit] = line.trim().split(" ");
          return twin === undefined || commit === undefined ? [] : [[twin, commit] as const];
        }),
    );
  } catch {
    return new Map();
  }
}

/** The twins whose tips a commit holds, among those a pattern names, read by one git process. */
function twinsHeldBy(store: string, commit: string, pattern: string): ReadonlySet<string> {
  try {
    return new Set(
      artifactsAt(store)
        .text(["for-each-ref", `--merged=${commit}`, "--format=%(refname:short)", pattern], QUIET)
        .split("\n")
        .map((name) => name.trim())
        .filter((name) => name !== ""),
    );
  } catch {
    return new Set();
  }
}

/** The tips no other tip holds, read by one git process; none where git cannot say. */
function independentTips(store: string, tips: readonly string[]): ReadonlySet<string> | undefined {
  if (tips.length === 0) return new Set();
  try {
    return new Set(
      artifactsAt(store)
        .text(["merge-base", "--independent", ...tips], QUIET)
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== ""),
    );
  } catch {
    return undefined;
  }
}

/** Remove a twin's ref, only while it still names the commit read, under the lock. */
function removeTwin(held: Held, twin: string, commit: string): boolean {
  try {
    artifactsAt(held.store).text(["update-ref", "-d", `refs/heads/${twin}`, commit], QUIET);
    return true;
  } catch {
    // A twin that moved since is read again at a later follow.
    return false;
  }
}

/**
 * Release every dead checkout at a command's follow, before the landings
 * are read (J-253, rulings 15 and 27; Q-17), under the lock, each step safe
 * to run again after a kill: its unsaved files a snapshot on its twin, so a
 * landing's merge takes them, and its holding twin's saves joined to the
 * branch's twin its note names (J-296, ruling 2), the twin otherwise
 * staying until a merge takes its commits; and a folder a killed release left aside, whose worktree git has
 * pruned since, kept under `local/released/<checkout>/` and removed.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 * @param here this checkout's records folder
 * @param request the claims a release's snapshot checks
 */
export function releaseDeadCheckouts(
  held: Held,
  root: string,
  here: RecordsHere,
  request: FollowRequest,
): void {
  for (const checkout of Object.keys(readCheckouts(held.store)))
    if (checkout !== here.name && deadCheckout(held.store, checkout))
      release(held, root, checkout, request);
  keepPrunedAside(held);
}

/**
 * The clean-up at a command's follow, after its merges (J-253, rulings 15
 * and 28; Q-17), under the lock: a landed twin removed once its code branch
 * is gone here and at the remote and `main` holds its commits, never
 * before; and a holding twin removed once another twin holds every commit
 * of it and no folder is on it. One git process for the twins' tips, one
 * for all landed twins and one for all holding twins, whatever their count.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 */
export function cleanUpTwins(held: Held, root: string): void {
  const { store } = held;
  const folders = worktreeTwins(store);
  const tips = twinTips(store);
  const main = tips.get("main");
  const gone = [...tips].filter(([twin]) => {
    if (!twin.startsWith("twin/") || folders.has(twin)) return false;
    const branch = twin.slice("twin/".length);
    return (
      codeRefOf(root, `refs/heads/${branch}`) === undefined &&
      codeRefOf(root, `refs/remotes/origin/${branch}`) === undefined
    );
  });
  if (gone.length > 0 && main !== undefined) {
    const landed = twinsHeldBy(store, main, "refs/heads/twin/");
    for (const [twin, commit] of gone) if (landed.has(twin)) removeTwin(held, twin, commit);
  }
  const holding = [...tips].filter(([twin]) => twin.startsWith("detached/") && !folders.has(twin));
  if (holding.length === 0) return;
  const independent = independentTips(store, [...new Set(tips.values())]);
  if (independent === undefined) return;
  const removed = new Set<string>();
  for (const [twin, commit] of holding) {
    // Held elsewhere: a later tip holds it, or another twin still standing names the same commit.
    const elsewhere =
      !independent.has(commit) ||
      [...tips].some(([other, at]) => other !== twin && !removed.has(other) && at === commit);
    if (!elsewhere || !removeTwin(held, twin, commit)) continue;
    removed.add(twin);
    rmSync(storeFolderPath(store, "holding", twin.slice("detached/".length)), { force: true });
  }
}

/**
 * Keep the files of each folder a killed release left aside whose worktree
 * git pruned since (Q-17): every file under `local/released/<checkout>/`,
 * nothing an earlier release kept overwritten, its holding twin's saves
 * joined to the branch's twin its note names before the checkout is
 * forgotten (J-296, ruling 3), and the folder removed; one that cannot be
 * read, or whose join git refuses, is left where it is for the next follow.
 */
function keepPrunedAside(held: Held): void {
  let names: string[];
  try {
    names = readdirSync(storeFolderPath(held.store, "aside"));
  } catch {
    return;
  }
  for (const name of names) {
    const checkout = /^released-(.+)$/.exec(name)?.[1];
    if (checkout === undefined || checkout.endsWith("-late")) continue;
    if (existsSync(storeFolderPath(held.store, "repository", "worktrees", checkout))) continue;
    const gone = storeFolderPath(held.store, "aside", name);
    const unread = keepUnsaved(gone, new Map(), storeFolderPath(held.store, "released", checkout));
    if (unread !== undefined) continue;
    // A release stopped before its join, its worktree pruned since, joins here before the checkout is forgotten (J-296, ruling 3).
    const joined = joinReleased(held, checkout, undefined);
    if (joined.kind === "failed") continue;
    forgetCheckout(held.store, checkout);
    if (joined.kind !== "unmerged")
      rmSync(storeFolderPath(held.store, "holding", checkout), { force: true });
    rmSync(gone, { recursive: true, force: true });
  }
}

/** Who holds a twin at a follow: no other checkout, another live one by its code folder, or a dead one whose release failed. */
type Holding =
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly root: string | undefined }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * Who holds the code's twin, read under the lock from the store's list of
 * worktrees (J-262, rulings 8 to 10): a dead holder is released first, so a
 * twin it held is free after.
 */
function holderAt(
  held: Held,
  root: string,
  here: RecordsHere,
  wanted: string,
  request: FollowRequest,
): Holding {
  const checkout = worktreeTwins(here.store).get(wanted);
  if (checkout === undefined || checkout === here.name) return { kind: "free" };
  if (!deadCheckout(here.store, checkout))
    return { kind: "held", root: readCheckouts(here.store)[checkout] };
  const released = release(held, root, checkout, request);
  if (released._tag === "err")
    return {
      kind: "refused",
      reason: `the records folder of ${checkout}, whose code folder is gone, could not be released: ${released.error.message}`,
    };
  const after = worktreeTwins(here.store).get(wanted);
  return after === undefined || after === here.name
    ? { kind: "free" }
    : { kind: "held", root: readCheckouts(here.store)[after] };
}

/**
 * Merge a holding twin's saves for a branch's twin into that twin (J-253,
 * Q-17), the folder on the holding twin saved first: `merged-away` where
 * the branch's twin holds every commit of it after, so the holding twin may
 * stand in for another branch, the files named where both changed one apart.
 */
function keptFor(
  held: Held,
  here: RecordsHere,
  placed: string,
  own: string,
  request: FollowRequest,
):
  | { readonly kind: "merged-away" }
  | { readonly kind: "unmerged"; readonly files: readonly string[] }
  | { readonly kind: "refused"; readonly outcome: FollowOutcome }
  | { readonly kind: "failed" } {
  const holding = holdingTwin(here.name);
  if (folderTwinOf(here.store, here.name) === holding) {
    const before = saveBefore(held, here, request, holding, placed);
    // A save a door refuses holds the follow, the record named, its words saying the saves wait to merge, not a move (J-284, ruling 4).
    if (before.kind === "held")
      return before.outcome.kind === "held" && before.outcome.refusal !== undefined
        ? {
            kind: "refused",
            outcome: {
              ...before.outcome,
              reason: `the records folder stays on ${holding}, since its save before its saves for ${placed} merge into that twin was refused: ${before.outcome.refusal.reason}`,
            },
          }
        : { kind: "failed" };
    // The save merges into the twin it was kept for, and the folder moves on without it (J-276, ruling 4).
    if (before.saved !== undefined)
      noteSwitchedSave(here, { from: placed, twin: holding, ...before.saved });
  }
  const merged = joinHolding(held, holding, placed, request.at);
  if (merged.kind === "unmerged") return { kind: "unmerged", files: merged.files };
  if (merged.kind === "failed") return { kind: "failed" };
  const now = refValueOf(here.store, `refs/heads/${holding}`) ?? own;
  const into = refValueOf(here.store, `refs/heads/${placed}`);
  return into !== undefined && contains(here.store, into, now)
    ? { kind: "merged-away" }
    : { kind: "failed" };
}

/** What the save before a switch made: the folder held where it is, or the save, where it took a file. */
type SavedBefore =
  | { readonly kind: "held"; readonly outcome: FollowOutcome }
  | {
      readonly kind: "saved";
      readonly saved: { readonly commit: string; readonly paths: readonly string[] } | undefined;
    };

/** Save the folder on its twin before it leaves it; a refused save holds it there and says why. */
function saveBefore(
  held: Held,
  here: RecordsHere,
  request: FollowRequest,
  current: string,
  next: string,
): SavedBefore {
  const saved = commitFolder(held, here, {
    ...request,
    mode: "save",
    message: `greenline: saved before the switch to ${next}`,
  });
  if (saved._tag === "ok")
    return {
      kind: "saved",
      saved:
        saved.value.paths.length === 0
          ? undefined
          : { commit: saved.value.commit, paths: saved.value.paths },
    };
  return {
    kind: "held",
    outcome:
      saved.error instanceof SaveRefused
        ? {
            kind: "held",
            twin: current,
            reason: `the records folder stays on ${current} and does not move to ${next}, since its save before the switch was refused: ${saved.error.refusal.reason}`,
            refusal: saved.error.refusal,
            toward: next,
          }
        : { kind: "held", twin: current, reason: saved.error.message },
  };
}

/** Switch a saved folder to a twin that stands; a switch git refuses leaves it where it is and says why. */
function switchFolder(
  held: Held,
  here: RecordsHere,
  current: string,
  next: string,
  before?: SavedBefore,
): FollowOutcome {
  try {
    // The folder's own index is brought to its twin first, so git reads the saved files as unchanged.
    resetFolderIndex(here);
    recordsGitAt(here.folder).text(["checkout", "--quiet", next], QUIET);
    const switched = refValueOf(here.store, `refs/heads/${next}`);
    if (switched !== undefined) writeFolderBase(here, switched);
  } catch (error) {
    return {
      kind: "held",
      twin: current,
      reason: `the records folder stays on ${current}: ${storeFailure(here.store, error instanceof Error ? error : String(error)).message}`,
    };
  }
  refreshGuardLines(held, next);
  const saved = before?.kind === "saved" ? before.saved : undefined;
  if (saved === undefined) return { kind: "switched", twin: next, from: current };
  // A save before a switch is noted for the next save to name, whether a follower or the save made it (J-276, ruling 4).
  noteSwitchedSave(here, { from: current, twin: next, ...saved });
  return { kind: "switched", twin: next, from: current, saved };
}

/**
 * Whether the code's default branch holds the code's HEAD, here or at the
 * remote (J-289, ruling 2): a branch made from the base that holds no
 * commit of its own yet. Read by file reads where HEAD is a tip of the
 * default branch, and by one git process a tip otherwise; false where the
 * code has no branch or git cannot say.
 * @param root the code checkout's root
 * @returns true where the default branch holds HEAD
 */
function baseHoldsHead(root: string): boolean {
  if (codeHeadOf(root).kind !== "branch") return false;
  const head = codeRefOf(root, "HEAD");
  if (head === undefined) return false;
  const tips = codeDefaultTips(root);
  if (tips.includes(head)) return true;
  return tips.some(
    (tip) => readGit(root, ["merge-base", "--is-ancestor", head, tip])._tag === "ok",
  );
}

/**
 * Reach the code's twin from another (J-249, ruling 13; J-289, ruling 2): a
 * branch with no twin yet cuts its twin in the folder, carrying the unsaved
 * files, and commits them there; a twin that stands is reached by a save
 * first and a switch after. The new twin is cut from the artifacts' `main`
 * where the caller says the code's branch was made from the base, the
 * folder laid at `main` around its unsaved files; otherwise from the
 * folder's tip, as a branch stacked on another and the way back cut it.
 */
function reach(
  held: Held,
  here: RecordsHere,
  request: FollowRequest,
  current: string,
  wanted: string,
  fromBase = false,
): FollowOutcome {
  if (refValueOf(here.store, `refs/heads/${wanted}`) !== undefined) {
    const before = saveBefore(held, here, request, current, wanted);
    return before.kind === "held"
      ? before.outcome
      : switchFolder(held, here, current, wanted, before);
  }
  const tip = refValueOf(here.store, `refs/heads/${current}`);
  if (tip === undefined)
    return { kind: "held", twin: current, reason: `${current} does not stand` };
  const main = fromBase ? refValueOf(here.store, "refs/heads/main") : undefined;
  const from = main ?? tip;
  try {
    makeTwin(held, wanted, from);
    recordsGitAt(here.folder).text(["symbolic-ref", "HEAD", `refs/heads/${wanted}`], QUIET);
  } catch (error) {
    return {
      kind: "held",
      twin: current,
      reason: storeFailure(here.store, error instanceof Error ? error : String(error)).message,
    };
  }
  if (from !== tip)
    try {
      // The folder's saved files become main's, its unsaved ones stay unsaved over them, as the build lays them back (ruling 2).
      layFolderAt(here, from, tip);
      // The folder's own index follows the new twin, its files left as they are.
      resetFolderIndex(here);
    } catch (error) {
      // The folder is on the new twin; the next command's catch-up lays the rest.
      return {
        kind: "held",
        twin: wanted,
        reason: storeFailure(here.store, error instanceof Error ? error : String(error)).message,
      };
    }
  const committed = commitFolder(held, here, {
    ...request,
    mode: "snapshot",
    message: `greenline: ${wanted} cut from ${from === tip ? current : "main"}`,
  });
  return committed._tag === "ok"
    ? { kind: "cut", twin: wanted, commit: committed.value }
    : { kind: "held", twin: wanted, reason: committed.error.message };
}

/**
 * Remove this checkout's holding twin where the branch's twin it stood in
 * for holds every commit of it and no folder is on it (J-262, ruling 8), by
 * the writer's guarded move, and the note of that twin with it; a git
 * process starts only where the holding twin stands for this branch.
 */
function dropHolding(held: Held, here: RecordsHere, wanted: string): void {
  const holding = holdingTwin(here.name);
  if (wanted === holding || holdingFor(here.store, here.name) !== wanted) return;
  if (worktreeTwins(here.store).has(holding)) return;
  const own = refValueOf(here.store, `refs/heads/${holding}`);
  if (own === undefined) {
    noteHoldingFor(held, here.name, undefined);
    return;
  }
  const branch = refValueOf(here.store, `refs/heads/${wanted}`);
  if (branch === undefined || !contains(here.store, branch, own)) return;
  try {
    artifactsAt(held.store).text(["update-ref", "-d", `refs/heads/${holding}`, own], QUIET);
    noteHoldingFor(held, here.name, undefined);
  } catch {
    // A holding twin left standing is removed at a later follow.
  }
}

/**
 * The way back from the holding twin to the branch's twin no live checkout
 * holds (J-262, ruling 8), at a command's follow and never in a hook, where
 * no commit is lost: a branch with no twin yet cuts it from the holding
 * twin; otherwise the folder saves, and where the branch's twin holds the
 * holding twin's tip the folder switches; where the holding twin holds the
 * branch's, the branch's twin moves forward to it by the writer's guarded
 * move and the folder switches; where each holds a commit the other lacks,
 * the holding twin is merged into the branch's twin and the folder switches
 * (J-253, Q-17), or, where both changed an authored file apart, the folder
 * stays and the two wait for their merge, the file named. A holding twin
 * left behind is removed.
 */
function wayBack(
  held: Held,
  here: RecordsHere,
  request: FollowRequest,
  wanted: string,
): FollowOutcome {
  const holding = holdingTwin(here.name);
  if (refValueOf(here.store, `refs/heads/${wanted}`) === undefined) {
    const cut = reach(held, here, request, holding, wanted);
    if (cut.kind === "cut") dropHolding(held, here, wanted);
    return cut;
  }
  const before = saveBefore(held, here, request, holding, wanted);
  if (before.kind === "held") return before.outcome;
  // The branch's twin moves forward to the holding twin, or each holding a commit the other lacks, the holding twin is merged into it (J-253, Q-17; J-296, ruling 2).
  const joined = joinHolding(held, holding, wanted, request.at);
  if (joined.kind === "unmerged") return { kind: "waiting", twin: holding, branch: wanted };
  if (joined.kind === "failed") return { kind: "held", twin: holding, reason: joined.reason };
  // The branch's twin holds the holding twin's tip, the save before the switch among it, so the switch names none.
  const switched = switchFolder(held, here, holding, wanted);
  if (switched.kind === "switched") dropHolding(held, here, wanted);
  return switched;
}

/**
 * Follow the code's branch (J-249, ruling 13; J-262, rulings 3, 4 and 8 to
 * 10), under the lock the caller holds. Where another live checkout holds
 * the code's twin, the folder works on its holding twin: level there, or
 * reached by a save first and a switch after. A dead holder is released
 * first. A folder on its holding twin whose branch's twin no live checkout
 * holds takes the way back. Otherwise a new branch cuts its twin in the
 * folder from the folder's tip, carrying the unsaved files, and a twin that
 * stands is reached by a save first and a switch after; a save that is
 * refused, or a switch git refuses, leaves the folder where it is and says
 * why. The holders are written into the derived index after.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 * @param here the records folder
 * @param request the claims the save checks
 * @returns what the follow did
 */
export function followHeld(
  held: Held,
  root: string,
  here: RecordsHere,
  request: FollowRequest,
): FollowOutcome {
  const outcome = followTwin(held, root, here, request);
  noteHolders(held, here.name, outcome.kind === "waiting" ? outcome.branch : undefined);
  noteHeldFollow(root, here, outcome);
  return outcome;
}

/** A follow a refused save before a switch held (J-284, ruling 4): the twin the folder stays on, the twin of the code's branch the follow was for, and why. */
export interface HeldFollow {
  readonly twin: string;
  readonly toward: string;
  readonly reason: string;
}

/** The note of a held follow, its `toward` the code's twin the follow was for, so a hold is read only while the code still names it. */
const HELD_NOTE = z.object({ twin: z.string(), toward: z.string(), reason: z.string() }).strict();

/** The note of the follow a refused save holds, which the status and the opening read with no git process. */
function heldNotePath(here: RecordsHere): string {
  return storeFolderPath(here.store, "followed", `${here.name}.held.json`);
}

/**
 * Note the follow a refused save before a switch held, or drop the note
 * once a follow does anything else (J-284, ruling 4), under the lock the
 * follow holds; a note greenline cannot write leaves the hold unnamed by
 * the status, the save's refusal saying it all the same.
 */
function noteHeldFollow(root: string, here: RecordsHere, outcome: FollowOutcome): void {
  try {
    if (outcome.kind === "held" && outcome.refusal !== undefined && outcome.toward !== undefined) {
      mkdirSync(storeFolderPath(here.store, "followed"), { recursive: true });
      const note: HeldFollow = {
        twin: outcome.twin,
        toward: codeTwinOf(root, here.name),
        reason: outcome.reason,
      };
      void atomicWriteFile(heldNotePath(here), `${JSON.stringify(note)}\n`);
    } else rmSync(heldNotePath(here), { force: true });
  } catch {
    // The follow's outcome stands all the same; the next follow notes it again.
  }
}

/**
 * The follow a refused save holds this checkout's folder by (J-284, ruling
 * 4), read from its note with no git process: undefined where no note
 * stands, it does not read, the folder is no longer on the twin it names,
 * the code's branch is no longer the one the held follow was for, or the
 * folder is level, on the code's twin or on its holding twin for a branch
 * whose twin another checkout now holds, as the follow reads it.
 * @param root the code checkout's root
 * @param here the records folder
 * @returns the hold, or undefined
 */
export function heldFollowOf(root: string, here: RecordsHere): HeldFollow | undefined {
  try {
    const read = HELD_NOTE.safeParse(JSON.parse(readFileSync(heldNotePath(here), "utf8")));
    if (!read.success) return undefined;
    const hold = read.data;
    const current = folderTwinOf(here.store, here.name);
    const wanted = codeTwinOf(root, here.name);
    if (current !== hold.twin || wanted !== hold.toward || current === wanted) return undefined;
    // On its holding twin for this branch, whose twin another checkout now holds, the folder is level, as the follow reads it.
    const holder = holdersOf(here.store).twins[wanted];
    const placed = holdingFor(here.store, here.name);
    const level =
      current === holdingTwin(here.name) &&
      holder !== undefined &&
      holder.checkout !== here.name &&
      (placed === wanted || placed === undefined);
    return level ? undefined : hold;
  } catch {
    return undefined;
  }
}

/** A save a follow made on the twin the folder left before a switch, which the next save names (J-276, ruling 4). */
export interface SwitchedSave {
  readonly from: string;
  readonly twin: string;
  readonly commit: string;
  readonly paths: readonly string[];
}

const SWITCHED = z.array(
  z.object({
    from: z.string(),
    twin: z.string(),
    commit: z.string(),
    paths: z.array(z.string()),
  }),
);

/** The note of a checkout's saves before a switch that no save has named yet. */
function switchedNotePath(here: RecordsHere): string {
  return storeFolderPath(here.store, "followed", `${here.name}.switched.json`);
}

/** The saves before a switch the note holds, none where it stands nowhere or does not read. */
function readSwitchedSaves(here: RecordsHere): readonly SwitchedSave[] {
  try {
    const read = SWITCHED.safeParse(JSON.parse(readFileSync(switchedNotePath(here), "utf8")));
    return read.success ? read.data : [];
  } catch {
    return [];
  }
}

/** Note a save before a switch, under the lock the follow holds; a note greenline cannot write leaves it unnamed. */
function noteSwitchedSave(here: RecordsHere, saved: SwitchedSave): void {
  try {
    mkdirSync(storeFolderPath(here.store, "followed"), { recursive: true });
    void atomicWriteFile(
      switchedNotePath(here),
      `${JSON.stringify([...readSwitchedSaves(here), saved])}\n`,
    );
  } catch {
    // The save stands on its twin all the same.
  }
}

/**
 * The saves before a switch no save has named yet, taken under the lock the
 * caller holds, so a save names each once (J-276, ruling 4): each with
 * whether the twin the folder holds now holds its commit.
 * @param held proof that the store's lock is held
 * @param here the records folder
 * @returns the saves, oldest first, each with whether the folder's twin holds it now
 */
export function takeSwitchedSaves(
  held: Held,
  here: RecordsHere,
): readonly (SwitchedSave & { readonly held: boolean })[] {
  const saves = readSwitchedSaves(here);
  if (saves.length === 0) return [];
  rmSync(switchedNotePath(here), { force: true });
  return saves.map((saved) => {
    const tip = refValueOf(held.store, `refs/heads/${saved.twin}`);
    return { ...saved, held: tip !== undefined && contains(held.store, tip, saved.commit) };
  });
}

/** The follow's own work, its holders written by the caller. */
function followTwin(
  held: Held,
  root: string,
  here: RecordsHere,
  request: FollowRequest,
): FollowOutcome {
  const wanted = codeTwinOf(root, here.name);
  const current = folderTwinOf(here.store, here.name);
  if (current === undefined) return { kind: "level", twin: wanted };
  if (current === wanted) {
    dropHolding(held, here, wanted);
    return { kind: "level", twin: wanted };
  }
  const holding = holdingTwin(here.name);
  const placed = holdingFor(here.store, here.name);
  const holder = holderAt(held, root, here, wanted, request);
  if (holder.kind === "refused") return { kind: "held", twin: current, reason: holder.reason };
  if (holder.kind === "held") {
    if (current === holding && (placed === wanted || placed === undefined)) {
      // A note that was lost is written again: the folder is level on its holding twin for this branch.
      if (placed === undefined) noteHoldingFor(held, here.name, wanted);
      return { kind: "level", twin: holding, holder: holder.root };
    }
    // A holding twin that holds saves another twin lacks, a branch's or a checkout with no branch's, is not taken for this one.
    const own = refValueOf(here.store, `refs/heads/${holding}`);
    const branch = refValueOf(here.store, `refs/heads/${wanted}`);
    if (
      own !== undefined &&
      placed !== wanted &&
      (branch === undefined || !contains(here.store, branch, own))
    ) {
      // Saves kept for another branch's twin are merged into that twin first, so this checkout's save passes again (J-253, Q-17).
      const kept = placed === undefined ? undefined : keptFor(held, here, placed, own, request);
      if (kept?.kind === "refused") return kept.outcome;
      if (kept === undefined || kept.kind !== "merged-away")
        return {
          kind: "held",
          twin: current,
          reason:
            kept?.kind === "unmerged"
              ? `the records folder stays on ${current}: another checkout holds ${wanted}, and ${holding} holds saves for ${placed ?? ""} that are left unmerged with it, both having changed ${kept.files.join(", ")}`
              : `the records folder stays on ${current}: another checkout holds ${wanted}, and ${holding} holds saves ${wanted} lacks, for ${placed ?? "a checkout with no branch"}`,
        };
      // The holding twin, whose every commit the branch's twin it stood in for now holds, stands in for this branch from its twin.
      try {
        moveTwin(held, holding, branch ?? refValueOf(here.store, "refs/heads/main") ?? own, own);
      } catch (error) {
        return {
          kind: "held",
          twin: current,
          reason: storeFailure(here.store, error instanceof Error ? error : String(error)).message,
        };
      }
      if (current === holding) catchUpFolder(here);
    }
    const before =
      current === holding ? undefined : saveBefore(held, here, request, current, holding);
    if (before?.kind === "held") return before.outcome;
    try {
      placeHolding(held, here.name, wanted);
    } catch (error) {
      return {
        kind: "held",
        twin: current,
        reason: storeFailure(here.store, error instanceof Error ? error : String(error)).message,
      };
    }
    if (current === holding) return { kind: "level", twin: holding, holder: holder.root };
    return switchFolder(held, here, current, holding, before);
  }
  // The way back is the holding twin's for the branch's twin it stood in for alone; any other twin is reached as J-249 reaches it.
  if (placed === wanted && refValueOf(here.store, `refs/heads/${holding}`) !== undefined) {
    let first: { readonly commit: string; readonly paths: readonly string[] } | undefined;
    if (current !== holding) {
      const before = saveBefore(held, here, request, current, holding);
      if (before.kind === "held") return before.outcome;
      // The first switch is a step of the way back: its save is noted with the twin the way back ends on.
      const moved = switchFolder(held, here, current, holding);
      if (moved.kind !== "switched") return moved;
      first = before.saved;
    }
    const back = wayBack(held, here, request, wanted);
    if (first === undefined) return back;
    // The save made on the twin the folder first left is the one the branch's twin lacks (J-276, ruling 4).
    noteSwitchedSave(here, {
      from: current,
      twin: back.kind === "switched" || back.kind === "cut" ? back.twin : holding,
      ...first,
    });
    return back.kind === "switched" ? { ...back, from: current, saved: first } : back;
  }
  // A branch made from the base starts its records from main, from a holding twin placed for another branch too; a stacked one from the folder's tip, as the way back cuts it, and so does a checkout's own holding twin with no branch, whose saves are its own (J-289, ruling 2).
  const fromBase =
    current !== "main" &&
    !(current === holding && placed === undefined) &&
    refValueOf(here.store, `refs/heads/${wanted}`) === undefined &&
    baseHoldsHead(root);
  return reach(held, here, request, current, wanted, fromBase);
}

/**
 * Whether the folder follows the code (J-249, ruling 13; J-262, rulings 4
 * and 6), read by file reads and no git process, as a hook reads it: the
 * folder holds the twin the code's HEAD names, or it is level on its
 * holding twin, the branch's twin held by another checkout or waiting for
 * their merge, as the derived index names it.
 * @param root the code checkout's root
 * @param here the records folder
 * @returns true where no follow is owed
 */
export function followsCode(root: string, here: RecordsHere): boolean {
  const current = folderTwinOf(here.store, here.name);
  const wanted = codeTwinOf(root, here.name);
  if (current === wanted) return true;
  if (current !== holdingTwin(here.name)) return false;
  const holders = holdersOf(here.store);
  const holder = holders.twins[wanted];
  return (
    (holder !== undefined && holder.checkout !== here.name) || holders.waiting[here.name] === wanted
  );
}

/**
 * The line that follows every refusal of a hook or the writer (J-250,
 * ruling 12): the records folder's whole path on a line of its own, so the
 * refusal's own line keeps its form; none where the checkout names no
 * folder.
 * @param root the code checkout's root
 * @returns the line with its newline, or ""
 */
export function refusalFolderLine(root: string): string {
  const here = recordsHere(root);
  return here === undefined ? "" : `greenline: the records folder is ${here.folder}\n`;
}

/**
 * The lines the status opens with (J-250, rulings 10 and 14): the records
 * folder's whole path, the working files' folder and, where they differ, the
 * folder's files against its last save, read by file reads and no git
 * process. A folder not built yet opens with J-249's line instead, which the
 * caller prints, so this gives none.
 * Other people's lines follow the remote's, read from the derived index:
 * the others' line and each decision not yet told, marked told where a
 * turn's or a session's start prints them (J-255, rulings 15 and 21).
 * @param root the code checkout's root
 * @param change the open change, whose working folder the second line names
 * @param told whether the decisions named are marked told, at a turn's or a session's start
 * @returns the lines, each ending with a newline, or "" where no folder stands
 */
export function openingText(root: string, change: string | undefined, told = false): string {
  const here = recordsHere(root);
  // A folder the event's own start laid is read by nothing more of the event, and a following one names no difference (J-274, ruling 4).
  const laying = recordsReadAsSaved(root);
  if (here === undefined || !folderBuilt(here) || laying === "laid") return "";
  const twin = folderTwinOf(here.store, here.name);
  const notes = unmergedTwins(here.store);
  // The folder's own twin's notes, then main's, where a landing waits whichever twin the folder is on (J-253, ruling 17).
  const waiting = [...new Set([...(twin === undefined ? [] : [twin]), "main"])];
  // A holding twin left unmerged with the folder's twin, a released checkout's among them, which this checkout settles (J-296, ruling 3).
  const joining = Object.entries(notes).flatMap(([on, each]) =>
    waiting.includes(on) || twin === undefined
      ? []
      : each
          .filter((note) => note.by === "holding" && note.with === twin)
          .map((note) => ({ twin: on, with: twin, files: note.files })),
  );
  return openingLines({
    folder: here.folder,
    holding: holdingOpening(root, here),
    held: heldFollowOf(root, here),
    unmerged: [
      ...waiting.flatMap((on) =>
        (notes[on] ?? [])
          .filter((note) => note.by !== "redacted")
          .map((note) => ({
            twin: on,
            with: twinShown(note.with),
            files: note.files,
          })),
      ),
      ...joining,
    ],
    repository: storeFolderPath(here.store, "repository"),
    twin,
    remote: [
      ...remoteOpeningLines(here.store, root),
      ...othersOpeningLines(root, told),
      // A landing a twin's redacted history holds, named with its step (J-254, ruling 35).
      ...(notes["main"] ?? [])
        .filter((note) => note.by === "redacted")
        .map((note) =>
          landingHeldLine(note.with, note.files[0] ?? "<path>", note.change ?? "its change"),
        ),
    ],
    released: releasedFolders(here.store),
    work: localPath(root, "work"),
    change,
    tail: idTailOf(here.name),
    unsaved: laying === undefined ? folderDifference(here) : undefined,
  })
    .map((line) => `${line}\n`)
    .join("");
}

/**
 * The holding twin's line at the status's opening (J-262, ruling 7), read
 * from the derived index with no git process: the checkout's own twin and
 * the code folder that holds its branch's twin, or the branch's twin the
 * holding twin waits to merge with; none where the folder is on the
 * branch's twin or the code has no branch.
 */
function holdingOpening(root: string, here: RecordsHere): RecordsOpening["holding"] {
  const twin = folderTwinOf(here.store, here.name);
  const wanted = codeTwinOf(root, here.name);
  const placed = holdingFor(here.store, here.name);
  if (
    twin !== holdingTwin(here.name) ||
    wanted === twin ||
    (placed !== undefined && placed !== wanted)
  )
    return undefined;
  const holders = holdersOf(here.store);
  const holder = holders.twins[wanted];
  if (holder !== undefined && holder.checkout !== here.name)
    return { twin, branch: wanted, holder: holder.root ?? holder.checkout };
  return holders.waiting[here.name] === wanted ? { twin, branch: wanted } : undefined;
}

/** The folders a release left files in, each by its whole path, read with no git process. */
function releasedFolders(store: string): readonly string[] {
  try {
    return readdirSync(storeFolderPath(store, "released"))
      .sort()
      .map((name) => storeFolderPath(store, "released", name));
  } catch {
    return [];
  }
}

/**
 * The records this checkout's twin holds as last saved (J-249, rulings 13
 * and 16; J-262, ruling 5): the twin {@link checkoutTwin} answers, read
 * from the derived index, or through git once where its stamp does not
 * match.
 * @param root the code checkout's root
 * @returns the lines, or undefined where the checkout has no named folder or the twin does not stand
 */
export function savedHere(root: string): GuardLines | undefined {
  const here = recordsHere(root);
  if (here === undefined) return undefined;
  return savedGuardLines(here.store, checkoutTwin(root, here));
}

/**
 * The open records `open` and a snapshot leave unsaved (J-249, ruling 14):
 * on the artifacts' `main`, in a clone whose code has a remote, an open
 * record waits for the cut of its change's twin.
 * @param root the code checkout's root
 * @param here the records folder
 * @param claims the changed records
 * @returns the refusals that keep them unsaved
 */
export function heldOnMain(
  root: string,
  here: RecordsHere,
  claims: readonly { readonly path: string; readonly after: string | undefined }[],
): readonly ClaimRefusal[] {
  if (folderTwinOf(here.store, here.name) !== "main" || !codeHasRemote(root)) return [];
  return claims.flatMap((claim) =>
    claim.after !== undefined && stateOf(claim.after) === "open"
      ? [
          {
            path: claim.path,
            reason: `an open record waits on the artifacts' main for its change's twin, cut when its branch is made; open-on-main, greenline's writer`,
          },
        ]
      : [],
  );
}
