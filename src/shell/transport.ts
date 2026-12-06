import {
  closeSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { proceedAdmits } from "../core/git-hooks.ts";
import type { Manifest } from "../core/manifest.ts";
import {
  ARTIFACTS_REMOTE,
  CLAIM_FILE,
  PICTURE_FRESH_MS,
  claimBranch,
  FETCHED_PREFIX,
  KEPT_PREFIX,
  levelOf,
  LEVEL_KEY,
  parseClaim,
  recordFileOf,
  recordHasYes,
  recordOfPath,
  serializeClaim,
  type LevelRead,
  type TakenOver,
  type TransportNote,
  type TwinClaim,
} from "../core/remote.ts";
import { personWords, withAuthorship } from "../core/others.ts";
import { readOthers } from "./others.ts";
import { claimFiles } from "./claim-files.ts";
import { holderHere, writerAuthorship } from "./authorship.ts";
import { readGit } from "./code-tree.ts";
import { installLayoutOf } from "./personal.ts";
import { workspaceSettings } from "./settings.ts";
import {
  fetchRemote,
  mergeRemoteMain,
  noteTransport,
  PERSONAL_REFUSAL,
  SHARE_BEGUN_WORDS,
  shareBegun,
  standingStoreOf,
  transportNote,
  transportRun,
  type Arrived,
} from "./remote.ts";
import {
  artifactsAt,
  codeConfigValue,
  codeDefaultBranch,
  codeHeadOf,
  findGitRoot,
  folderTwinOf,
  pairOf,
  storeFolderOf,
  recordsHere,
  refValueOf,
  storeFolderPath,
  storeRefsUnder,
  gitSaid,
  storeRemoteOf,
  type GitRun,
} from "./store.ts";
import { noteUnmerged, unmergedTwins } from "./unmerged.ts";
import { readersHold } from "./readers.ts";
import { redactedHistory, redactedWords, redactionsKnown, type Redaction } from "./redactions.ts";
import { twinShown } from "../core/store.ts";
import { settleStep } from "../core/mirror.ts";
import { mergeTwin, withWriterLock } from "./writer.ts";

/*
 * The transport out (J-254, rulings 3, 4, 16, 17, 18, 19 and 21; N-77,
 * sections 15 and 16): `send`, one transport at a time for a store, started
 * detached by a command and never by a hook. It fetches the artifacts
 * remote, merges its tips by J-253's rule, and sends what the checkout's
 * level lets leave: at `claims` the twin claim alone, a branch of its own
 * made by a first push that fails where the name exists; at `records` the
 * claim at once, and this checkout's twin and `main` only while every
 * record each holds that the remote lacks carries its owner's yes; at `off`
 * nothing until `greenline send`. Every push carries a lease on the tip it
 * merged and is never forced, so no push takes a commit off a branch of the
 * remote; one that loses a race goes with the next round. No file of the
 * store's local folder is ever in a commit, so none ever leaves.
 */

/** How long `greenline send` waits for another transport of the store to end. */
const SEND_WAIT_MS = 60_000;

/** How many rounds one transport runs while a race is lost or another asked for one. */
const ROUNDS = 3;

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** A point of a transport where a test may act, as a race would. */
export type TransportPoint = "before-push";

/** What starts a transport: the person's `greenline send`, or a command's start in the background. */
export interface TransportRequest {
  readonly root: string;
  readonly manifest: Manifest;
  /** True for `greenline send`, which waits for another transport and sends at `off` too. */
  readonly explicit: boolean;
  /** A test's seam at each point. */
  readonly at?: ((point: TransportPoint, ref: string) => void) | undefined;
  /** The modes' order, fastest first, which a standing choice is read against; absent, a standing choice holds no yes. */
  readonly modes?: (() => readonly string[] | undefined) | undefined;
}

/** What one transport did. */
export interface TransportDone {
  readonly kind: "done";
  readonly level: LevelRead;
  readonly fetched: readonly Arrived[];
  readonly pushed: readonly string[];
  readonly held: Readonly<Record<string, readonly string[]>>;
  readonly refused: Readonly<Record<string, string>>;
  readonly claim: "made" | "held" | "elsewhere" | "taken" | "none";
  readonly lost: readonly string[];
}

/** What a transport came to: done, another holding the store's transport, or refused in one line. */
export type TransportOutcome =
  | TransportDone
  | { readonly kind: "busy" }
  | { readonly kind: "refused"; readonly reason: string };

/** Whether the process a lock names still runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** Take the store's transport lock, once; false where a live transport holds it. */
function takeLock(store: string): boolean {
  const path = storeFolderPath(store, "transportLock");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx");
      writeSync(fd, `${String(process.pid)}\n`);
      closeSync(fd);
      return true;
    } catch {
      let holder = Number.NaN;
      try {
        holder = Number.parseInt(readFileSync(path, "utf8").trim(), 10);
      } catch {
        // Gone as it was read: take it again.
        continue;
      }
      const old = (() => {
        try {
          return Date.now() - statSync(path).mtimeMs > 2_000;
        } catch {
          return false;
        }
      })();
      if ((Number.isInteger(holder) && holder > 0 && !alive(holder)) || (!(holder > 0) && old))
        rmSync(path, { force: true });
      else return false;
    }
  }
  return false;
}

/** Release the store's transport lock where this process holds it. */
function releaseLock(store: string): void {
  const path = storeFolderPath(store, "transportLock");
  try {
    if (readFileSync(path, "utf8").trim() === String(process.pid)) rmSync(path, { force: true });
  } catch {
    // Gone already.
  }
}

const block = new Int32Array(new SharedArrayBuffer(4));

/**
 * Run a function under the store's transport lock (J-255, ruling 18), so no
 * transport of this store fetches or pushes between a takeover's fetch and
 * its push: waited for as `greenline send` waits.
 * @param store the store's folder
 * @param run the function
 * @returns its value, or undefined where another transport held the lock past the wait
 */
export function withTransportLock<T>(store: string, run: () => T): T | undefined {
  const deadline = Date.now() + SEND_WAIT_MS;
  while (!takeLock(store)) {
    if (Date.now() >= deadline) return undefined;
    Atomics.wait(block, 0, 0, 50);
  }
  try {
    return run();
  } finally {
    releaseLock(store);
  }
}

/**
 * The level a checkout holds (rulings 16 and 34), read through git so a
 * level an included file sets holds, for `redact`'s send as for the
 * transport's.
 * @param root the code checkout's root
 * @returns the level
 */
export function levelOfCheckout(root: string): LevelRead {
  return levelHere(root);
}

/** The level a checkout holds, read through git. */
function levelHere(root: string): LevelRead {
  // Through git, so a level an included file sets holds (ruling 34); a key not set reads as the default by git's own
  // default, and a configuration git cannot read sends nothing (ruling 37).
  const read = readGit(root, ["config", "--default", "", "--get", LEVEL_KEY]);
  if (read._tag === "err") return "unknown";
  const value = read.value.trim();
  return levelOf(value === "" ? undefined : value);
}

/**
 * The level a checkout's configuration file names, read with no git
 * process, for a command's cheap reading of what a transport owes; where the
 * file includes another, the transport's own reading through git decides.
 * @param root the code checkout's root
 * @returns the level
 */
function levelInFile(root: string): LevelRead {
  if (codeConfigValue(root, "include.path") !== undefined) return "records";
  return levelOf(codeConfigValue(root, LEVEL_KEY));
}

/**
 * Run one transport for a checkout's store (rulings 17 and 19): refused on
 * a personal install and where the store names no remote; one at a time,
 * `greenline send` waiting for another and a background start leaving a
 * mark the running one reads, so it runs once more and carries what came
 * since.
 * @param request what starts it
 * @returns what it did
 */
export function runTransport(request: TransportRequest): TransportOutcome {
  const { root, manifest } = request;
  if (installLayoutOf(root) === "personal") return { kind: "refused", reason: PERSONAL_REFUSAL };
  const store = standingStoreOf(root, manifest);
  if (store === undefined || storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined)
    return {
      kind: "refused",
      reason:
        "the store names no artifacts remote: 'greenline share' sends the records on the owner's word, and 'greenline attach' joins a remote that stands",
    };
  // A share from now begun and not finished sends nothing until it finishes (ruling 32).
  if (shareBegun(store) !== undefined) return { kind: "refused", reason: SHARE_BEGUN_WORDS };
  const deadline = Date.now() + SEND_WAIT_MS;
  while (!takeLock(store)) {
    if (!request.explicit || Date.now() >= deadline) {
      // The running transport runs once more and carries what this one would have.
      try {
        writeFileSync(storeFolderPath(store, "transportAgain"), `${String(process.pid)}\n`);
      } catch {
        // The next command's transport carries it.
      }
      return { kind: "busy" };
    }
    Atomics.wait(block, 0, 0, 50);
  }
  try {
    // The background reads the same readers again a day after the last reading, and holds everything where the artifacts read above the code (ruling 31).
    const address = storeRemoteOf(store, ARTIFACTS_REMOTE) ?? "";
    const hold = request.explicit ? undefined : readersHold(root, store, address);
    if (hold !== undefined) {
      const held = { everything: [hold] };
      noteTransport(store, {
        ...(transportNote(store) ?? { address, at: new Date().toISOString(), answered: true }),
        held,
      });
      return {
        kind: "done",
        level: levelHere(root),
        fetched: [],
        pushed: [],
        held,
        refused: {},
        claim: "none",
        lost: [],
      };
    }
    let done: TransportOutcome = { kind: "busy" };
    for (let round = 0; round < ROUNDS; round++) {
      rmSync(storeFolderPath(store, "transportAgain"), { force: true });
      done = transportRound(request, store);
      if (done.kind !== "done") return done;
      const again = (() => {
        try {
          statSync(storeFolderPath(store, "transportAgain"));
          return true;
        } catch {
          return false;
        }
      })();
      if (done.lost.length === 0 && !again) return done;
    }
    return done;
  } finally {
    releaseLock(store);
  }
}

/** One round of a transport: the fetch, the merges, the claim and the pushes, noted for the status. */
function transportRound(request: TransportRequest, store: string): TransportOutcome {
  const { root } = request;
  const level = levelHere(root);
  const address = storeRemoteOf(store, ARTIFACTS_REMOTE) ?? "";
  const fetched = fetchRemote(store);
  const now = new Date().toISOString();
  if (fetched._tag === "err") {
    noteTransport(store, { ...(transportNote(store) ?? {}), address, at: now, answered: false });
    return { kind: "refused", reason: fetched.error.message };
  }
  mergeRemoteMain(store);
  const here = recordsHere(root);
  const twin = here === undefined ? undefined : folderTwinOf(here.store, here.name);
  const branch = codeBranchOf(root);
  // A twin claim this clone held that another took over: its records folder stays as it is, and its saves go to the set-aside name (J-255, ruling 19).
  const found =
    branch !== undefined && twin === `twin/${branch}`
      ? takenOverHere(store, branch, here?.name)
      : undefined;
  if (twin !== undefined && twin !== "main" && found === undefined) takeFetchedTwin(store, twin);
  // At off nothing leaves until the person's own send; then it leaves as records does. A word that is no level sends nothing (ruling 34).
  const sends = level !== "unknown" && (request.explicit || level !== "off");
  const claims = sends && (level !== "off" || request.explicit);
  const records = sends && (level === "records" || (request.explicit && level === "off"));
  const held: Record<string, readonly string[]> = {};
  const refused: Record<string, string> = {};
  const pushed: string[] = [];
  const lost: string[] = [];
  const prior = transportNote(store);
  const elsewhere = new Set(prior?.claimedElsewhere ?? []);
  const takenOver = new Map<string, TakenOver>(Object.entries(prior?.takenOver ?? {}));
  // The set-aside name a takeover first gave stays the name later saves go to (ruling 19; the falsifier's reading).
  const keptAside = (each: Taken | undefined): Taken | undefined => {
    const before = each === undefined ? undefined : prior?.takenOver?.[each.branch];
    return each === undefined || before === undefined
      ? each
      : { ...each, taken: { ...each.taken, aside: before.aside } };
  };
  const taken = keptAside(found);
  // Only a checkout on the branch's own twin reads its takeover; a sibling on a holding twin leaves the note as it stands (the second falsifier's 3).
  if (branch !== undefined && taken === undefined && twin === `twin/${branch}`)
    takenOver.delete(branch);
  let claim: TransportDone["claim"] = taken === undefined ? "none" : "taken";
  if (
    taken === undefined &&
    claims &&
    branch !== undefined &&
    twin === `twin/${branch}` &&
    twinWritten(store, twin)
  ) {
    claim = sendClaim(store, root, branch, request);
    if (claim === "elsewhere") elsewhere.add(branch);
    else elsewhere.delete(branch);
  }
  if (taken !== undefined && branch !== undefined) elsewhere.delete(branch);
  const admits = proceedAdmitting(request);
  // The tips a door or the level keeps on this machine, so a command starts no transport for them until they move.
  const kept: string[] = [];
  let proposed = prior?.proposed;
  if (records)
    for (const name of [
      ...new Set(["main", ...(twin?.startsWith("twin/") === true ? [twin] : [])]),
    ]) {
      // One tip is read, judged and pushed, so a save made meanwhile leaves with the next transport, judged then.
      const tip = refValueOf(store, `refs/heads/${name}`);
      if (taken !== undefined && name === twin) {
        const aside = setAside(store, name, tip, admits, taken, request);
        takenOver.set(taken.branch, aside.taken);
        if (aside.kept) kept.push(name);
        if (aside.pushed) pushed.push(taken.taken.aside);
        if (aside.lost) lost.push(taken.taken.aside);
        continue;
      }
      const reason = heldFor(store, name, tip, admits, branch, elsewhere);
      if (reason !== undefined) {
        held[name] = reason;
        continue;
      }
      request.at?.("before-push", name);
      const result = pushTwin(store, name, tip);
      if (result.kind === "pushed") pushed.push(name);
      else if (result.kind === "lost") lost.push(name);
      else if (result.kind === "refused") {
        refused[`refs/heads/${name}`] = result.words;
        // A push of main the remote refuses leaves the saves on a proposed branch, from which a pull request lands them (J-255, ruling 22).
        if (name === "main") proposed = proposeMain(store, root, tip) ?? proposed;
      } else if (name === "main") proposed = undefined;
    }
  else if (taken !== undefined && branch !== undefined) {
    // At claims the saves stay on this machine, and the status says so (J-255, ruling 19).
    takenOver.set(branch, { ...taken.taken, stand: "machine" });
    if (twin !== undefined) kept.push(twin);
  }
  // A claim this store made of another branch, taken over while this checkout works elsewhere, is learnt at this fetch too, and that twin's saves set aside (ruling 19; the review's finding 2).
  for (const other of storeRefsUnder(store, "refs/claims/").keys()) {
    const otherBranch = other.slice("refs/claims/".length);
    if (otherBranch === branch) continue;
    const away = keptAside(takenOverHere(store, otherBranch, here?.name));
    if (away === undefined) {
      // A note of another checkout's claim stays its own to clear.
      const local = refValueOf(store, other);
      const own = parseClaim(
        local === undefined ? "" : (readBlob(store, `${local}:${CLAIM_FILE}`) ?? ""),
      );
      if (own?.holder.clone === here?.name) takenOver.delete(otherBranch);
      continue;
    }
    const otherTwin = `twin/${otherBranch}`;
    if (!records) {
      takenOver.set(otherBranch, { ...away.taken, stand: "machine" });
      kept.push(otherTwin);
      continue;
    }
    const tip = refValueOf(store, `refs/heads/${otherTwin}`);
    const aside = setAside(store, otherTwin, tip, admits, away, request);
    takenOver.set(otherBranch, aside.taken);
    if (aside.kept) kept.push(otherTwin);
    if (aside.pushed) pushed.push(away.taken.aside);
    if (aside.lost) lost.push(away.taken.aside);
  }
  const tipsOf = (names: readonly string[]): Readonly<Record<string, string>> =>
    Object.fromEntries(
      names.flatMap((name) => {
        const tip = refValueOf(store, `refs/heads/${name}`);
        return tip === undefined ? [] : [[name, tip] as const];
      }),
    );
  const heldNames = [...Object.keys(held), ...kept];
  const heldAt = tipsOf(heldNames);
  const refusedAt = tipsOf(Object.keys(refused).map((ref) => ref.slice("refs/heads/".length)));
  // A field with nothing in it is left out, so the note says only what holds.
  const note: TransportNote = {
    address,
    at: now,
    answered: true,
    fetched: now,
    byAddress: prior?.byAddress,
    readers: prior?.readers,
    held: Object.keys(held).length === 0 ? undefined : held,
    heldAt: heldNames.length === 0 ? undefined : heldAt,
    refused: Object.keys(refused).length === 0 ? undefined : refused,
    refusedAt: Object.keys(refused).length === 0 ? undefined : refusedAt,
    claimedElsewhere: elsewhere.size === 0 ? undefined : [...elsewhere].sort(),
    takenOver: takenOver.size === 0 ? undefined : Object.fromEntries(takenOver),
    proposed,
  };
  noteTransport(store, note);
  // The one reader of other people's claims and twins, after the fetch, writes what an agent may know of them into the index (J-255, ruling 13).
  readOthers(store, root, claimFiles);
  return { kind: "done", level, fetched: fetched.value, pushed, held, refused, claim, lost };
}

/** A twin claim this clone held that another took over: the branch, and what the status says of it. */
interface Taken {
  readonly branch: string;
  readonly taken: TakenOver;
}

/**
 * Whether another took over a twin claim this clone held (J-255, ruling
 * 19): this store made the branch's claim, and the remote's claim names
 * another clone as its holder.
 * @param store the store's folder
 * @param branch the code branch
 * @param clone this checkout's name
 * @returns who took it over, or undefined
 */
function takenOverHere(
  store: string,
  branch: string,
  clone: string | undefined,
): Taken | undefined {
  const local = refValueOf(store, `refs/claims/${branch}`);
  const remote = refValueOf(store, `${FETCHED_PREFIX}${claimBranch(branch)}`);
  if (local === undefined || remote === undefined || remote === local) return undefined;
  // Only a claim this checkout made is judged here, so its level and its name decide where its saves go; another checkout of the store judges its own.
  const mine = parseClaim(readBlob(store, `${local}:${CLAIM_FILE}`) ?? "");
  if (mine === undefined || clone === undefined || mine.holder.clone !== clone) return undefined;
  const claim = parseClaim(readBlob(store, `${remote}:${CLAIM_FILE}`) ?? "");
  if (claim === undefined || claim.holder.clone === clone) return undefined;
  return {
    branch,
    taken: {
      by: personWords(claim.holder),
      at: claim.since,
      aside: asideBranch(branch, slugOf(mine.holder.handle ?? mine.holder.name, clone)),
      stand: "none",
    },
  };
}

/** This clone as a set-aside or a proposed branch names it: the handle or git's name made safe, and the checkout's name. */
interface BranchHolder {
  readonly slug: string;
  readonly clone: string;
}

/** This clone as its proposed branch names it: the handle or git's name, and the checkout's name. */
function holderOfStore(store: string, clone: string | undefined, twin: string): BranchHolder {
  const person = writerAuthorship(store, twin);
  return slugOf(person.handle ?? person.name, clone);
}

/** A person's handle or git's name made safe for a branch's name, beside the checkout's name. */
function slugOf(person: string | undefined, clone: string | undefined): BranchHolder {
  const slug = (person ?? "someone")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return { slug: slug === "" ? "someone" : slug, clone: clone ?? "a-clone" };
}

/**
 * The name a taken-over twin's saves are set aside under (J-255, ruling
 * 19; N-77, section 6): `aside/<branch>/<handle>-<clone>`.
 * @param branch the code branch
 * @param holder this clone's handle, or git's name, made safe, and its name
 * @returns the branch's name on the remote
 */
function asideBranch(branch: string, holder: BranchHolder): string {
  return `aside/${branch}/${holder.slug}-${holder.clone}`;
}

/** What setting a taken-over twin's saves aside came to. */
interface SetAside {
  readonly taken: TakenOver;
  readonly kept: boolean;
  readonly pushed: boolean;
  readonly lost: boolean;
}

/**
 * Set a taken-over twin's saves aside (J-255, ruling 19): every save the
 * remote's twin lacks is pushed to the set-aside name, through the door
 * that judges a twin, with a lease on that name's fetched tip; a twin the
 * door holds stays on this machine, named in the status; a twin whose every
 * save the remote's twin holds sets nothing aside.
 */
function setAside(
  store: string,
  twin: string,
  tip: string | undefined,
  admits: (mode: string | undefined) => boolean,
  taken: Taken,
  request: TransportRequest,
): SetAside {
  const base = { kept: false, pushed: false, lost: false };
  const remoteTwin = refValueOf(store, `${FETCHED_PREFIX}${twin}`);
  if (tip === undefined || (remoteTwin !== undefined && ancestor(store, tip, remoteTwin)))
    return { ...base, kept: true, taken: { ...taken.taken, stand: "none" } };
  const reason = heldFor(store, twin, tip, admits, undefined, new Set());
  if (reason !== undefined)
    return { ...base, kept: true, taken: { ...taken.taken, stand: "held", held: reason } };
  const aside = taken.taken.aside;
  request.at?.("before-push", aside);
  const result = pushTwin(store, aside, tip);
  if (result.kind === "refused")
    return { ...base, kept: true, taken: { ...taken.taken, stand: "held", held: [result.words] } };
  if (result.kind === "lost")
    return {
      ...base,
      lost: true,
      taken: {
        ...taken.taken,
        stand: "held",
        held: [`a race for ${aside} on the artifacts remote, which the next transport runs again`],
      },
    };
  return { ...base, pushed: result.kind === "pushed", taken: { ...taken.taken, stand: "remote" } };
}

/**
 * Push `main`'s tip, which the remote refused on `main` though the lease
 * would have let it through, to this clone's proposed branch (J-255,
 * ruling 22): `proposed/<handle>-<clone>`, with a lease on its fetched
 * tip; greenline opens no pull request.
 * @param store the store's folder
 * @param root the code checkout's root
 * @param tip main's tip
 * @returns the proposed branch, where the push was taken
 */
function proposeMain(store: string, root: string, tip: string | undefined): string | undefined {
  if (tip === undefined) return undefined;
  const holder = holderOfStore(store, recordsHere(root)?.name, "main");
  const name = `proposed/${holder.slug}-${holder.clone}`;
  const result = pushTwin(store, name, tip);
  return result.kind === "pushed" || result.kind === "same" ? name : undefined;
}

/** What holds a twin on this machine while another clone holds its branch's twin claim, which a takeover drops (J-275, ruling 3). */
export const CLAIM_ELSEWHERE = "the twin claim another clone holds";

/**
 * Why a twin is held from the remote at this tip, or undefined where it may
 * leave: its records that lack the owner's yes; history a share from now
 * kept; the branch's twin claim another clone holds (the review's finding
 * 4), whose twin J-255's takeover moves; or a redaction kept on this
 * machine, which only `greenline redact --send` sends.
 */
function heldFor(
  store: string,
  name: string,
  tip: string | undefined,
  admits: (mode: string | undefined) => boolean,
  branch: string | undefined,
  elsewhere: ReadonlySet<string>,
): readonly string[] | undefined {
  if (tip === undefined) return undefined;
  const lacking = heldRecords(store, name, tip, admits);
  if (lacking.length > 0) return lacking;
  if (carriesKept(store, tip))
    return ["history kept from before the first share, which send never pushes"];
  // A pair left unmerged with the remote's is named, never a lost race (ruling 36).
  const unmerged = (unmergedTwins(store)[name] ?? []).find(
    (note) => note.with === `${FETCHED_PREFIX}${name}`,
  );
  if (unmerged !== undefined)
    return [
      `left unmerged with ${twinShown(unmerged.with)}: ${unmerged.files.join(", ")} changed on both; ${settleStep(unmerged.files, name, unmerged.with, storeFolderPath(store, "repository"))}`,
    ];
  // History that holds the first commit a redaction on any machine rewrote is never pushed; the step is the same redaction here (ruling 35).
  const known = redactionsKnown(store);
  const rewritten = redactedHistory(store, tip, known);
  if (rewritten !== undefined) return [redactedWords(rewritten, name)];
  if (redactionWaits(store, name, known))
    return ["a redaction waits for 'greenline redact --send'"];
  if (branch !== undefined && name === `twin/${branch}` && elsewhere.has(branch))
    return [CLAIM_ELSEWHERE];
  return undefined;
}

/** Whether the `proceed` setting admits a mode, as the hooks read it; where the modes' order cannot be read, a standing choice holds no yes. */
function proceedAdmitting(request: TransportRequest): (mode: string | undefined) => boolean {
  return admitsBy(request.manifest, request.modes);
}

/**
 * Whether a workspace's `proceed` setting admits a mode, as the hooks read
 * it (the falsifier's finding 2): a standing choice is the owner's yes only
 * there, and where the modes' order cannot be read it is none.
 * @param manifest the workspace's settings
 * @param modes the modes' order, fastest first
 * @returns the reading
 */
export function admitsBy(
  manifest: Manifest,
  modes: (() => readonly string[] | undefined) | undefined,
): (mode: string | undefined) => boolean {
  return (mode) =>
    proceedAdmits({ proceed: manifest.proceed, modes: modes ?? (() => undefined) }, mode) === true;
}

/** Whether a twin's fetched tip is a rewritten one this store has not sent over yet. */
function redactionWaits(store: string, twin: string, known: readonly Redaction[]): boolean {
  const fetched = refValueOf(store, `${FETCHED_PREFIX}${twin}`);
  return fetched !== undefined && redactedHistory(store, fetched, known) !== undefined;
}

/** The code branch this checkout is on, where it is not the default and HEAD is not detached. */
export function codeBranchOf(root: string): string | undefined {
  const head = codeHeadOf(root);
  if (head.kind !== "branch" || codeDefaultBranch(root, head.branch)) return undefined;
  return head.branch;
}

/** Whether a twin holds a commit of its own, one `main` lacks: its first write was made. */
function twinWritten(store: string, twin: string): boolean {
  const tip = refValueOf(store, `refs/heads/${twin}`);
  const main = refValueOf(store, "refs/heads/main");
  if (tip === undefined) return false;
  if (main === undefined) return true;
  return !ancestor(store, tip, main);
}

/** Whether one commit of the store is an ancestor of another. */
function ancestor(store: string, older: string, newer: string): boolean {
  if (older === newer) return true;
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", older, newer], QUIET);
    return true;
  } catch {
    return false;
  }
}

/**
 * Take this checkout's fetched twin into its own under the store's lock
 * (ruling 14): a fast-forward, or J-253's merge; an authored file both
 * changed leaves them unmerged and noted.
 * @param store the store's folder
 * @param twin this checkout's twin
 */
function takeFetchedTwin(store: string, twin: string): void {
  const fetched = `${FETCHED_PREFIX}${twin}`;
  const tip = refValueOf(store, fetched);
  // A twin a redaction rewrote never takes the old history back (the review's finding 2).
  if (tip === undefined || refValueOf(store, `refs/heads/${twin}`) === undefined) return;
  if (redactedHistory(store, tip) !== undefined) return;
  withWriterLock(store, (held) => {
    const merged = mergeTwin(held, twin, fetched);
    const note = { with: fetched, by: "fetch" as const };
    if (merged.kind === "unmerged") noteUnmerged(held, twin, { ...note, files: merged.files });
    else if (merged.kind !== "failed") noteUnmerged(held, twin, { ...note, files: undefined });
  });
}

/**
 * The records a twin holds that the remote lacks and that carry no owner's
 * yes (rulings 3 and 16): each record a commit the remote lacks touched,
 * read at the twin's tip; one gone from the tip carries none.
 * @param store the store's folder
 * @param twin the twin
 * @param tip the twin's commit the door reads, the one then sent (the falsifier's finding 1)
 * @param admits whether the `proceed` setting admits a mode, for a standing choice
 * @returns the records' paths that hold the twin back, none where it may leave
 */
export function heldRecords(
  store: string,
  twin: string,
  tip: string | undefined,
  admits: (mode: string | undefined) => boolean,
): readonly string[] {
  if (tip === undefined) return [];
  const remote = [...storeRefsUnder(store, FETCHED_PREFIX).values()];
  const git = artifactsAt(store);
  let paths: readonly string[];
  try {
    paths = git
      .text(["log", "--format=", "--name-only", "--no-renames", tip, "--not", ...remote, "--"], {
        ...QUIET,
        maxBuffer: 64 * 1024 * 1024,
      })
      .split("\n")
      .filter((path) => path !== "");
  } catch {
    // A history that does not read is held back whole.
    return [`the history of ${twin}`];
  }
  const records = new Map<string, ReturnType<typeof recordOfPath>>();
  for (const path of paths) {
    const record = recordOfPath(path);
    if (record !== undefined) records.set(recordFileOf(record), record);
  }
  if (records.size === 0) return [];
  const files = [...records.keys()].sort();
  const texts = blobsAt(store, tip, files);
  return files.filter((file) => {
    const record = records.get(file);
    const text = texts.get(file);
    return record === undefined || text === undefined || !recordHasYes(record.kind, text, admits);
  });
}

/** Files of a commit's tree, by their paths, read by one git process; a path the tree lacks is left out. */
function blobsAt(
  store: string,
  commit: string,
  paths: readonly string[],
): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  if (paths.length === 0) return found;
  const out = artifactsAt(store).bytes(["cat-file", "--batch"], {
    ...QUIET,
    input: `${paths.map((path) => `${commit}:${path}`).join("\n")}\n`,
    maxBuffer: 256 * 1024 * 1024,
  });
  let at = 0;
  for (const path of paths) {
    const newline = out.indexOf(10, at);
    if (newline === -1) break;
    const header = out.subarray(at, newline).toString("utf8").split(" ");
    at = newline + 1;
    if (header.length !== 3) continue;
    const length = Number.parseInt(header[2] ?? "", 10);
    found.set(path, out.subarray(at, at + length).toString("utf8"));
    at += length + 1;
  }
  return found;
}

/**
 * Whether a twin would carry history a share from now kept (ruling 27): a
 * commit the remote lacks that a kept ref holds past the pair's first
 * commit. None where no kept ref stands, read with no git process then.
 * @param store the store's folder
 * @param twin the twin
 * @returns true where the push would carry it
 */
export function carriesKept(store: string, tip: string): boolean {
  const kept = [...storeRefsUnder(store, KEPT_PREFIX).values()];
  if (kept.length === 0) return false;
  const remote = [...storeRefsUnder(store, FETCHED_PREFIX).values()];
  const git = artifactsAt(store);
  try {
    const sending = new Set(
      git
        .text(["rev-list", tip, "--not", ...remote, "--"], QUIET)
        .split("\n")
        .filter((line) => line !== ""),
    );
    const roots = git
      .text(["rev-list", "--max-parents=0", ...kept], QUIET)
      .split("\n")
      .filter((line) => line !== "");
    return git
      .text(["rev-list", ...kept, "--not", ...roots, "--"], QUIET)
      .split("\n")
      .some((commit) => sending.has(commit));
  } catch {
    return true;
  }
}

/** What one push came to. */
type Pushed =
  | { readonly kind: "pushed" | "same" | "lost" }
  | { readonly kind: "refused"; readonly words: string };

/**
 * Push a twin with a lease on the tip it merged (ruling 19): only where the
 * remote's tip, as fetched, is held by the twin, so the push takes no
 * commit off the remote's branch; a lease the remote moved under is lost
 * and goes with the next round, and any other refusal is named, never forced.
 * @param store the store's folder
 * @param twin the twin
 * @returns what the push came to
 */
function pushTwin(store: string, twin: string, tip: string | undefined): Pushed {
  const remote = refValueOf(store, `${FETCHED_PREFIX}${twin}`);
  if (tip === undefined || tip === remote) return { kind: "same" };
  if (remote !== undefined && !ancestor(store, remote, tip)) return { kind: "lost" };
  try {
    artifactsAt(store).text(
      [
        "push",
        "--quiet",
        "--porcelain",
        `--force-with-lease=refs/heads/${twin}:${remote ?? ""}`,
        ARTIFACTS_REMOTE,
        `${tip}:refs/heads/${twin}`,
      ],
      transportRun(),
    );
    return { kind: "pushed" };
  } catch (error) {
    const words = pushWords(error instanceof Error ? error : String(error));
    return /stale info|fetch first|non-fast-forward|rejected/.test(words) &&
      !/protected|denied|forbidden|declined/i.test(words)
      ? { kind: "lost" }
      : { kind: "refused", words: firstLines(words) };
  }
}

/** A failed push's words: its standard output, where `--porcelain` says why, and its standard error. */
function pushWords(error: Error | string): string {
  return gitSaid(error);
}

/** The lines that say why, joined into one. */
function firstLines(words: string): string {
  return words
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("To ") && line !== "Done")
    .slice(0, 3)
    .join("; ");
}

/**
 * Whether a claim's commit is this clone's own (ruling 36; J-255, ruling
 * 20): its file names this checkout as its holder's clone, so a claim whose
 * push the remote took and whose note this clone lost is known again.
 * @param store the store's folder
 * @param commit the claim's commit
 * @param clone this checkout's name
 * @returns true where this clone holds it
 */
function claimOfClone(store: string, commit: string, clone: string | undefined): boolean {
  const claim = parseClaim(readBlob(store, `${commit}:${CLAIM_FILE}`) ?? "");
  return claim !== undefined && clone !== undefined && claim.holder.clone === clone;
}

/**
 * A twin claim's commit (ruling 18; J-255, ruling 20): one small file, its
 * holder named by handle, git's name and clone, on the parent given, by
 * the claim's fixed person with the writer's trailers.
 * @param store the store's folder
 * @param claim the claim
 * @param parent the claim's commit it moves forward, where one stands
 * @param message the commit's message
 * @returns the commit
 */
export function claimCommit(
  store: string,
  claim: TwinClaim,
  parent: string | undefined,
  message: string,
): string {
  const git = artifactsAt(store);
  const blob = git
    .text(["hash-object", "-w", "--stdin"], { ...QUIET, input: serializeClaim(claim) })
    .trim();
  const tree = git
    .text(["mktree"], { ...QUIET, input: `100644 blob ${blob}\t${CLAIM_FILE}\n` })
    .trim();
  return git
    .text(
      [
        "commit-tree",
        tree,
        ...(parent === undefined ? [] : ["-p", parent]),
        "-m",
        withAuthorship(message, writerAuthorship(store)),
      ],
      { ...QUIET, env: { ...process.env, ...CLAIM_PERSON } },
    )
    .trim();
}

/**
 * Send the twin claim of a code branch (ruling 18): a branch of its own,
 * `claim/<branch>`, holding one small file. Made by a first push of a
 * commit with no parent, which fails where the name exists; moved forward
 * by its holder with a plain push of a commit whose parent is the remote's
 * tip. A claim another holds is never pushed over.
 * @param store the store's folder
 * @param root the code checkout's root
 * @param branch the code branch
 * @param request the transport's request
 * @returns what became of the claim
 */
function sendClaim(
  store: string,
  root: string,
  branch: string,
  request: TransportRequest,
): TransportDone["claim"] {
  const name = claimBranch(branch);
  const local = refValueOf(store, `refs/claims/${branch}`);
  const remote = refValueOf(store, `${FETCHED_PREFIX}${name}`);
  const git = artifactsAt(store);
  const files = claimFiles(root);
  const clone = recordsHere(root)?.name;
  // A claim whose push the remote took and whose note this clone lost is known by the clone its file names (ruling 36).
  if (remote !== undefined && (local === undefined || !ancestor(store, remote, local))) {
    if (!claimOfClone(store, remote, clone)) return "elsewhere";
    git.text(["update-ref", `refs/claims/${branch}`, remote], QUIET);
    return "held";
  }
  if (remote !== undefined && local !== undefined) {
    // Held: moved forward only where its files changed.
    const before = parseClaim(readBlob(store, `${remote}:${CLAIM_FILE}`) ?? "");
    if (before !== undefined && sameFiles(before.files, files)) return "held";
  }
  const since =
    (remote === undefined
      ? undefined
      : parseClaim(readBlob(store, `${remote}:${CLAIM_FILE}`) ?? "")
    )?.since ?? new Date().toISOString();
  try {
    const commit = claimCommit(
      store,
      { branch, holder: holderHere(root), files, since },
      remote,
      // The clone's own name makes each clone's claim a commit of its own, so two never push the same object.
      `greenline: the twin claim of ${branch} by ${clone ?? "a clone"}`,
    );
    request.at?.("before-push", name);
    // A plain push: it creates the name where it is free, moves the holder's claim forward, and fails anywhere else.
    try {
      git.text(
        ["push", "--quiet", ARTIFACTS_REMOTE, `${commit}:refs/heads/${name}`],
        transportRun(),
      );
    } catch (error) {
      return /rejected|fetch first|non-fast-forward|already exists/.test(
        pushWords(error instanceof Error ? error : String(error)),
      )
        ? "elsewhere"
        : "none";
    }
    git.text(["update-ref", `refs/claims/${branch}`, commit], QUIET);
    return remote === undefined ? "made" : "held";
  } catch {
    return "none";
  }
}

/** The claim's commit's person, as the writer's. */
const CLAIM_PERSON = {
  GIT_AUTHOR_NAME: "greenline",
  GIT_AUTHOR_EMAIL: "writer@greenline.invalid",
  GIT_COMMITTER_NAME: "greenline",
  GIT_COMMITTER_EMAIL: "writer@greenline.invalid",
};

/** Whether two lists of paths name the same files. */
function sameFiles(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((path, at) => path === other[at]);
}

/** A blob's text by its name, `<commit>:<path>`, or undefined. */
export function readBlob(store: string, name: string): string | undefined {
  try {
    return artifactsAt(store).text(["cat-file", "blob", name], QUIET);
  } catch {
    return undefined;
  }
}

/**
 * Whether a command owes a transport in the background (ruling 17), read
 * with no git process, so a command with nothing to send starts nothing:
 * the store names a remote, the level lets something leave, and `main` or
 * this checkout's twin stands where the remote's fetched tip does not and
 * where the last transport did not hold it, or, at `claims`, the branch's
 * twin stands with no claim made.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @returns true where a transport is owed
 */
export function transportOwed(root: string, manifest: Manifest): boolean {
  if (installLayoutOf(root) === "personal") return false;
  const store = standingStoreOf(root, manifest);
  if (store === undefined || storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined) return false;
  if (shareBegun(store) !== undefined) return false;
  const level = levelInFile(root);
  if (level === "off" || level === "unknown") return false;
  const here = recordsHere(root);
  const twin = here === undefined ? undefined : folderTwinOf(here.store, here.name);
  const branch = codeBranchOf(root);
  const note = transportNote(store);
  // A claim another clone holds, and a refused tip, start no transport until something moves (the review's finding 5).
  const elsewhere = branch !== undefined && (note?.claimedElsewhere ?? []).includes(branch);
  if (
    branch !== undefined &&
    !elsewhere &&
    twin === `twin/${branch}` &&
    refValueOf(store, `refs/claims/${branch}`) === undefined &&
    refValueOf(store, `refs/heads/${twin}`) !== refValueOf(store, "refs/heads/main")
  )
    return true;
  if (level === "claims") return false;
  const heldAt = { ...note?.heldAt, ...note?.refusedAt };
  // A taken-over twin's saves leave under their set-aside name (J-255, ruling 19).
  const taken = branch === undefined ? undefined : note?.takenOver?.[branch];
  return ["main", ...(twin?.startsWith("twin/") === true ? [twin] : [])].some((name) => {
    const tip = refValueOf(store, `refs/heads/${name}`);
    const remote = taken !== undefined && name === twin ? taken.aside : name;
    return (
      tip !== undefined &&
      tip !== refValueOf(store, `${FETCHED_PREFIX}${remote}`) &&
      tip !== heldAt[name]
    );
  });
}

/**
 * Whether a checkout's store names an artifacts remote, read with no git
 * process: what a session's follow reads before it fetches.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @returns true where it does, on a team install
 */
export function attachedHere(root: string, manifest: Manifest): boolean {
  if (installLayoutOf(root) === "personal") return false;
  const store = standingStoreOf(root, manifest);
  return store !== undefined && storeRemoteOf(store, ARTIFACTS_REMOTE) !== undefined;
}

/**
 * The follow a session's event starts (ruling 17), its arguments, read with
 * no git process: `--transport` where the store names an artifacts remote,
 * so the follow, a command, fetches and sends after its own work; the event
 * itself starts no transport and waits for nothing.
 * @param root the code checkout's root
 * @returns the follow's arguments
 */
export function sessionFollow(root: string): readonly string[] {
  const pair = pairOf(root);
  if (pair === undefined || installLayoutOf(root) === "personal") return ["follow"];
  const store = storeFolderOf(root, pair.signature);
  return storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined
    ? ["follow"]
    : ["follow", "--transport"];
}

/**
 * Whether a session's start owes a fetch, by N-77, section 15, statement 1:
 * the store names an artifacts remote and the picture of the other twins is
 * older than ten minutes or was never taken, or the last transport's fetch
 * did not answer, so a fault lifted since is learnt at the start's follow
 * and a later hook of the turn names what it brought (J-275, ruling 2; the
 * run j258c-takeover-unsent), read with no git process.
 * @param root the code checkout's root
 * @param now the time now
 * @returns true where the session's start starts the follow that fetches
 */
export function fetchOwed(root: string, now: Date = new Date()): boolean {
  if (sessionFollow(root).length === 1) return false;
  const pair = pairOf(root);
  if (pair === undefined) return false;
  const note = transportNote(storeFolderOf(root, pair.signature));
  if (note?.answered === false) return true;
  const fetched = note?.fetched;
  return fetched === undefined || now.getTime() - Date.parse(fetched) > PICTURE_FRESH_MS;
}

/**
 * Start the transport a command owes, detached (ruling 17): after a command
 * that may have committed in the artifacts, where something is owed; a
 * command with nothing to send starts nothing and starts no git process.
 * @param cwd the directory the command ran in
 * @param start the detached starter
 */
export function transportAfter(cwd: string, start: (args: readonly string[]) => void): void {
  try {
    const root = findGitRoot(cwd);
    const manifest = root === undefined ? undefined : workspaceSettings(root);
    if (root !== undefined && manifest !== undefined && transportOwed(root, manifest))
      start(["send", "--background"]);
  } catch {
    // A transport not started is started by the next command.
  }
}
