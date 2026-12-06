import { err, ok, type Result } from "../commons/result.ts";
import type { Manifest } from "../core/manifest.ts";
import { fieldWords, personWords } from "../core/others.ts";
import {
  ARTIFACTS_REMOTE,
  CLAIM_FILE,
  claimBranch,
  FETCHED_PREFIX,
  parseClaim,
} from "../core/remote.ts";
import { holderHere } from "./authorship.ts";
import { claimFiles } from "./claim-files.ts";
import { readOthers } from "./others.ts";
import { installLayoutOf } from "./personal.ts";
import {
  fetchRemote,
  noteTransport,
  PERSONAL_REFUSAL,
  RemoteRefused,
  SHARE_BEGUN_WORDS,
  shareBegun,
  standingStoreOf,
  transportNote,
  transportRun,
} from "./remote.ts";
import {
  artifactsAt,
  gitSaid,
  recordsHere,
  refValueOf,
  storeRemoteOf,
  type GitRun,
} from "./store.ts";
import {
  CLAIM_ELSEWHERE,
  claimCommit,
  codeBranchOf,
  levelOfCheckout,
  readBlob,
  withTransportLock,
} from "./transport.ts";

/*
 * The takeover (J-255, rulings 9, 18 and 25; N-77, section 16, statement
 * 3): the person's own act, never an agent's, which moves a twin claim
 * another clone holds to this clone. It fetches first, then makes one
 * atomic push: the claim moved to a commit naming the new holder, on top of
 * the claim's fetched tip, with a lease on that tip, and the twin's fetched
 * tip pushed under a lease in the same push, so the remote takes it only if
 * neither moved since the fetch. Nothing is forced. This machine's twin
 * then takes the remote's at the follow, as any fetched twin of its own;
 * the old holder's machine sets its saves aside at its next fetch.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** A point of a takeover where a test may act, as another machine's push would. */
export type TakeoverPoint = "before-push";

/** What starts a takeover: the checkout, its settings, the branch, and a test's seam. */
export interface TakeoverRequest {
  readonly root: string;
  readonly manifest: Manifest;
  readonly branch: string;
  readonly at?: ((point: TakeoverPoint) => void) | undefined;
}

/** What a takeover did: the branch, whom it was taken from, and the claim's new commit. */
export interface TakenOverHere {
  readonly branch: string;
  readonly from: string;
  readonly holder: string;
  readonly claim: string;
}

/**
 * Take a twin claim over (rulings 9, 18 and 25): refused on a personal
 * install, where the store names no remote, at the level `off`, outside a
 * checkout of the branch, and where the claim is free or this clone's
 * already; otherwise the fetch, then the one guarded push.
 * @param request what starts it
 * @returns what it did, or the one line that says why not
 */
export function takeOver(request: TakeoverRequest): Result<TakenOverHere, RemoteRefused> {
  const { root, manifest, branch } = request;
  if (installLayoutOf(root) === "personal") return err(new RemoteRefused(PERSONAL_REFUSAL));
  const store = standingStoreOf(root, manifest);
  if (store === undefined || storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined)
    return err(
      new RemoteRefused(
        "the store names no artifacts remote, so no twin claim stands to take over; 'greenline attach' joins the remote",
      ),
    );
  const level = levelOfCheckout(root);
  if (level !== "claims" && level !== "records")
    return err(
      new RemoteRefused(
        `this checkout's level is ${level}, which sends nothing, so a takeover, a push of the claim, is refused; 'greenline share --level claims' or 'records' lets it leave`,
      ),
    );
  if (codeBranchOf(root) !== branch)
    return err(
      new RemoteRefused(
        `a takeover runs from a checkout of ${branch}, whose twin it takes; switch to ${branch} first`,
      ),
    );
  if (shareBegun(store) !== undefined) return err(new RemoteRefused(SHARE_BEGUN_WORDS));
  const done = withTransportLock(store, () => pushTakeover(request, store));
  return (
    done ??
    err(
      new RemoteRefused(
        "another transport of this store held it past the wait; run the takeover again once it ends",
      ),
    )
  );
}

/** The fetch and the one guarded push, under the store's transport lock. */
function pushTakeover(
  request: TakeoverRequest,
  store: string,
): Result<TakenOverHere, RemoteRefused> {
  const { root, branch } = request;
  const fetched = fetchRemote(store);
  if (fetched._tag === "err") return fetched;
  const name = claimBranch(branch);
  const claimTip = refValueOf(store, `${FETCHED_PREFIX}${name}`);
  if (claimTip === undefined)
    return err(
      new RemoteRefused(
        `no twin claim of ${branch} stands on the artifacts remote, so there is nothing to take over; this clone's next send makes the claim`,
      ),
    );
  const claim = parseClaim(readBlob(store, `${claimTip}:${CLAIM_FILE}`) ?? "");
  const clone = recordsHere(root)?.name;
  if (claim?.holder.clone !== undefined && claim.holder.clone === clone)
    return err(new RemoteRefused(`this clone holds the twin claim of ${branch} already`));
  const twin = `twin/${branch}`;
  const twinTip = refValueOf(store, `${FETCHED_PREFIX}${twin}`);
  const from = claim === undefined ? "another clone" : personWords(claim.holder);
  const holder = holderHere(root);
  const now = new Date().toISOString();
  let commit: string;
  try {
    // The commit names who took the twin over and when, and quotes no words (ruling 9).
    commit = claimCommit(
      store,
      { branch, holder, files: claimFiles(root), since: now },
      claimTip,
      `greenline: the twin claim of ${branch} taken over at ${now} by ${holder.clone}`,
    );
  } catch (error) {
    return err(new RemoteRefused(gitSaid(error instanceof Error ? error : String(error))));
  }
  request.at?.("before-push");
  const moved = `the artifacts remote's twin claim or twin of ${branch} moved after this fetch, so nothing was taken over and nothing changed; run 'greenline takeover ${branch}' again, which reads them anew`;
  // Nothing of a takeover deletes a branch on the remote: where the fetch found no twin, the push moves the claim alone, and a twin that stands on the remote by then, as the remote answers now, refuses it.
  if (twinTip === undefined && twinOnRemote(store, twin)) return err(new RemoteRefused(moved));
  try {
    artifactsAt(store).text(
      [
        "push",
        "--atomic",
        "--porcelain",
        `--force-with-lease=refs/heads/${name}:${claimTip}`,
        ...(twinTip === undefined ? [] : [`--force-with-lease=refs/heads/${twin}:${twinTip}`]),
        ARTIFACTS_REMOTE,
        `${commit}:refs/heads/${name}`,
        // The twin's fetched tip, pushed under its lease, which git checks against what the remote advertises at the push.
        ...(twinTip === undefined ? [] : [`${twinTip}:refs/heads/${twin}`]),
      ],
      transportRun(),
    );
  } catch (error) {
    const words = gitSaid(error instanceof Error ? error : String(error));
    // The porcelain's ref lines say why, and never the branch's or the address's own words (the second falsifier's 2).
    const refs = words.split("\n").filter((line) => /^[!=*+ -]\t/.test(line));
    const tipMoved = refs.some((line) =>
      /\t\[rejected\] \((?:stale info|fetch first|non-fast-forward)\)$/.test(line),
    );
    const remote = refs.some((line) => /\t\[remote (?:rejected|failure)\]/.test(line));
    // The remote's own words first, then the refused refs, each a field: never the address nor an up-to-date ref.
    const said = [
      ...words.split("\n").filter((line) => line.trim().startsWith("remote:")),
      ...refs.filter((line) => line.startsWith("!")),
    ]
      .slice(0, 2)
      .map((line) => fieldWords(line.replace(/^remote:\s*/, "")))
      .join("; ");
    return err(
      new RemoteRefused(
        tipMoved && !remote
          ? moved
          : `the artifacts remote refused the takeover of ${branch}: ${said === "" ? "no reason given" : said}; nothing was forced`,
      ),
    );
  }
  artifactsAt(store).text(["update-ref", `refs/claims/${branch}`, commit], QUIET);
  // This clone holds the claim now: no line says another holds it, nor that it was taken from here.
  const note = transportNote(store);
  if (note !== undefined) {
    const elsewhere = (note.claimedElsewhere ?? []).filter((each) => each !== branch);
    const takenOver = Object.fromEntries(
      Object.entries(note.takenOver ?? {}).filter(([each]) => each !== branch),
    );
    // The hold the old claim made on the twin goes with it, so the command's send carries the twin and the send: line names no other holder (J-275, ruling 3; the run j258c-takeover-unsent f2).
    const claimHeld = (note.held?.[twin] ?? []).join("\n") === CLAIM_ELSEWHERE;
    const held = Object.fromEntries(
      Object.entries(note.held ?? {}).filter(([each]) => !claimHeld || each !== twin),
    );
    const heldAt = Object.fromEntries(
      Object.entries(note.heldAt ?? {}).filter(([each]) => !claimHeld || each !== twin),
    );
    noteTransport(store, {
      ...note,
      held: Object.keys(held).length === 0 ? undefined : held,
      heldAt: Object.keys(heldAt).length === 0 ? undefined : heldAt,
      claimedElsewhere: elsewhere.length === 0 ? undefined : elsewhere,
      takenOver: Object.keys(takenOver).length === 0 ? undefined : takenOver,
    });
  }
  readOthers(store, root, claimFiles);
  return ok({ branch, from, holder: personWords(holder), claim: commit });
}

/**
 * Whether the remote holds a branch now, as it answers at this moment: one
 * `ls-remote`, read before a takeover that found no twin pushes its claim;
 * an answer that does not come counts as a twin standing, so nothing is
 * taken over on a guess.
 * @param store the store's folder
 * @param twin the twin's branch, `twin/<branch>`
 * @returns true where the remote holds it or did not answer
 */
function twinOnRemote(store: string, twin: string): boolean {
  try {
    return (
      artifactsAt(store)
        .text(["ls-remote", "--heads", ARTIFACTS_REMOTE, `refs/heads/${twin}`], transportRun())
        .trim() !== ""
    );
  } catch {
    return true;
  }
}
