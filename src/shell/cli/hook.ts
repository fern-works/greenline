import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isChangeId } from "../../core/change.ts";
import {
  changeOfBranch,
  finishedBranchVerdict,
  isDefaultBranch,
  isGitHookName,
  mergeBaseVerdict,
  messageHasText,
  noChangeVerdict,
  orderTrailerBlock,
  outsideClauseVerdict,
  outsideConfirmVerdict,
  pushUpdates,
  pushVerdict,
  rebaseVerdict,
  ruled,
  refUpdates,
  rewriteVerdict,
  AGENT_TRAILER_KEY,
  TRAILER_KEY,
  trailerVerdict,
  withoutGreenlineTrailers,
  yesVerdict,
  markedHarness,
  type BranchChange,
  type BranchFacts,
  type GitHookName,
  type HookVerdict,
  type MergedChange,
  type ProceedSetting,
  type PushFacts,
  type RewriteFacts,
} from "../../core/git-hooks.ts";
import type { Manifest } from "../../core/manifest.ts";
import type { ModesDefinition } from "../../core/modes.ts";
import { carefulFrameGaps } from "../../core/record-lint.ts";
import type { Installation } from "../../core/installation.ts";
import { ownerJournal, yesJournal } from "../owner-words.ts";
import { confirmJournal, frameUnconfirmedAt, indexSource } from "../frame-ask.ts";
import { gitExitCode, readGit } from "../code-tree.ts";
import { addTrailers, replaceTrailers } from "../git.ts";
import { scopedTable } from "../bindings.ts";
import { bindCommit, noteCommitsMade, preparedRecord, repairRewrite } from "../binder.ts";
import { installLayoutOf } from "../personal.ts";
import { recordLine, RECORD_TRAILER_KEY } from "../../core/binding.ts";
import { codeHeadOf, findGitRoot, localPath } from "../store.ts";
import { refusalFolderLine } from "../records.ts";
import {
  ancestry,
  branchFacts,
  changeReader,
  commitChangeReader,
  commitFacts,
  committedRecord,
  liftingRecord,
  currentBranch,
  mergedCommitChanges,
  pushedChange,
  eventsClosed,
  merging,
  stagedPaths,
  stagedRecord,
  stagedRecordText,
  strictClone,
  unfinishedRecordsAt,
  workingRecord,
  workspaceManifest,
} from "../hooks.ts";
import { EXIT_FAILURE, EXIT_OK, type CliWriter } from "./output.ts";

/**
 * `greenline hook <name> [<arg>...]` (`docs/SPEC.md` §4): what the scripts
 * under `.greenline/hooks/` run, with git's own arguments and stdin. It
 * reads git's facts and the change record's and exits 1 with one line
 * naming the fact to refuse, or 0 to let git go on. greenline's own error,
 * a repository with no workspace and hooks the manifest turned off all let
 * git go on, since a refusal rests only on a fact greenline could read. In a
 * strict clone, a trailer git cannot write stops the commit with git's own
 * words, since every commit of a change carries it, and pre-commit also
 * refuses a commit while no change is open on the branch HEAD names, and
 * reads a `standing` choice against the manifest's `proceed` (J-102 S1).
 *
 * Only a strict clone's hooks refuse an act (J-247 S2; `strictClone`): a
 * commit with no change open, before the owner's yes or under an
 * unconfirmed careful frame, a message's change lines, a rewrite, a rebase,
 * a push and a merge into a base. In every other clone the hooks bind the
 * commit and stamp the change's line and refuse nothing: a record's claims
 * are the writer's at `greenline save` (`../claims.ts`), and the harness
 * hook holds an agent's acts before the tool runs (`../guard.ts`).
 */

/** What the hook needs beyond its arguments: where it runs and git's stdin. */
export interface HookEnvironment {
  readonly cwd: string;
  /** The hook's stdin, read whole; git writes the updates or the rewrites there. */
  readonly stdin: () => string;
  /** The modes definition's modes in order, fastest first, read only when a standing choice's mode is not the one `proceed` names; undefined when they cannot be read. */
  readonly modes?: () => readonly string[] | undefined;
  /** The modes definition, read only when a commit sets a record done, for the depths its record lint counts reports against (J-149 S1); undefined when it cannot be read. */
  readonly line?: () => ModesDefinition | undefined;
  /** The installation, read only when a commit sets a record done, for the skills the change owed (J-176 S1); undefined when it cannot be read. */
  readonly installation?: () => Installation | undefined;
  /** The environment the hook runs in, whose harness's mark names an agent's raw commit (J-247 S2); none read where left out. */
  readonly environment?: Readonly<Record<string, string | undefined>>;
  /** Start greenline detached with these arguments and never wait, as post-checkout starts the follower (J-249, ruling 13); nothing is started where left out. */
  readonly start?: (args: readonly string[]) => void;
}

/** The trailers a message carries, as git reads them: each key's values, by the key in lower case, read by one git process. */
function messageTrailers(root: string, file: string): ReadonlyMap<string, readonly string[]> {
  const read = readGit(root, ["interpret-trailers", "--parse", file]);
  const found = new Map<string, string[]>();
  if (read._tag === "err") return found;
  for (const line of read.value.split("\n")) {
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const values = found.get(key) ?? [];
    values.push(line.slice(separator + 1).trim());
    found.set(key, values);
  }
  return found;
}

/** The values of one trailer key among a message's trailers. */
function valuesOf(
  trailers: ReadonlyMap<string, readonly string[]>,
  key: string,
): readonly string[] {
  return trailers.get(key.toLowerCase()) ?? [];
}

/** The agent line of the record a commit is made under: the staged one where the index holds it, the ticket's or the branch's own change's. */
function agentOf(root: string, id: string, owner: string): string | undefined {
  return stagedRecord(root, id)?.agent ?? stagedRecord(root, owner)?.agent;
}

/** The branch HEAD names, the default branch's test and the records a pushed commit holds unfinished, which a push to the default branch reads (J-139 S1). */
function defaultFacts(
  root: string,
): Pick<PushFacts, "current" | "isDefault" | "unfinishedAt" | "pushedChangeOf"> {
  const facts = branchFacts(root);
  return {
    current: facts.current,
    isDefault: (branch) => facts.hasRemote && isDefaultBranch(branch, facts.defaultBranch),
    unfinishedAt: (object) => unfinishedRecordsAt(root, object),
    pushedChangeOf: (object) => pushedChange(root, object),
  };
}

/**
 * What a rewrite's verdict reads in a repository: the change of a branch,
 * its committed and its working record, git's ancestry and the owner's
 * journaled messages; the git hooks and the harness hook read the same.
 * @param root the repository root
 * @returns the facts
 */
export function rewriteFacts(root: string): RewriteFacts {
  return {
    changeOf: changeReader(root),
    recordOf: (id) => liftingRecord(root, id),
    workingOf: (id) => workingRecord(root, id),
    isAncestor: ancestry(root),
    currentObject: (ref) => {
      const read = readGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      return read._tag === "ok" && read.value.trim() !== "" ? read.value.trim() : undefined;
    },
    // A rebase line lifts only on one of the owner's journaled messages whole, every session's of the checkout (J-193 S1).
    journal: ownerJournal(root),
  };
}

/**
 * The commit's own facts and the change it is made under, read as the
 * commit's hooks read them: the landing's last commit is its change's here
 * alone (J-130 S1).
 */
interface CommitPlace {
  readonly paths: readonly string[];
  readonly facts: BranchFacts;
  readonly change: BranchChange | undefined;
  readonly merging: boolean;
}

function commitPlace(root: string): CommitPlace {
  const facts = commitFacts(root);
  const current = facts.current;
  return {
    paths: stagedPaths(root),
    facts,
    change: current === undefined ? undefined : changeOfBranch(current, facts),
    merging: merging(root),
  };
}

/** No commit while no change is open on the branch HEAD names, a merge's conclusion aside (`no-open-change`). */
function openChangeDoor(place: CommitPlace): HookVerdict {
  if (place.change !== undefined || place.merging) return { kind: "allow" };
  return noChangeVerdict(place.facts.current, place.facts);
}

/**
 * No code on a finished change's own branch, read on that branch's twin, a
 * merge's commit aside (J-144 S4; J-249, ruling 17 as amended;
 * `finished-record-alone`).
 */
function finishedDoor(root: string, place: CommitPlace): HookVerdict {
  const { change, facts } = place;
  if (change === undefined || place.merging || facts.current === undefined)
    return { kind: "allow" };
  return finishedBranchVerdict(
    facts.current,
    change.id,
    committedRecord(root, "HEAD", change.id),
    place.paths,
  );
}

/**
 * The owner's yes, held against the messages the hooks journaled (J-176
 * S1) until HEAD's commit carries it settled (J-186 S1), and a standing
 * choice only where `proceed` admits it (`owner-yes`, `standing-choice`).
 */
function yesDoor(root: string, place: CommitPlace, setting: ProceedSetting): HookVerdict {
  const { change } = place;
  const staged = change === undefined ? undefined : stagedRecord(root, change.id);
  return yesVerdict(
    change,
    staged,
    setting,
    change === undefined ? { kept: false } : yesJournal(root, change.id, staged?.yes),
  );
}

/**
 * Nothing outside the homes is committed before a careful frame is
 * confirmed, a ticket's read on its planning change's record, unread in a
 * merge, whose own paths are the merged side's (J-223 S1;
 * `frame-confirmed`); the confirmed line's words are the writer's since
 * J-249 (`../claims.ts`).
 */
function frameDoor(root: string, place: CommitPlace): HookVerdict {
  const { change, paths, facts } = place;
  if (change === undefined || place.merging) return { kind: "allow" };
  const staged = stagedRecord(root, change.id);
  // A ticket's frame is its planning change's, read as the trailers read it (after the falsifier's second reading).
  if (staged?.ticket !== undefined) {
    // The ticket's record and its planning change's are read as the commit carries them, the index's (after the
    // falsifier's third reading); where the working tree would read them otherwise, the refusal says so.
    const carried = frameUnconfirmedAt(root, change.id, indexSource(root, facts.records));
    const apart =
      carried !== undefined && frameUnconfirmedAt(root, change.id) === undefined
        ? `${carried}; the records are read as the commit carries them, the index's, so stage the planning change's record`
        : carried;
    return outsideClauseVerdict(paths, apart);
  }
  const text = stagedRecordText(root, change.id);
  return outsideConfirmVerdict(
    change.id,
    staged,
    text === undefined ? undefined : carefulFrameGaps(change.id, text),
    paths,
    confirmJournal(root, change.id, staged?.confirmed),
  );
}

/**
 * The doors on an agent's commit the harness hook holds before the tool
 * runs (J-247 S2; the job's ruling 2), read over the index as the commit
 * would be made from it, in pre-commit's order: no change open, the
 * owner's yes and the standing choice, and a careful frame's confirmation.
 * @param root the repository root
 * @param setting the manifest's `proceed` and the modes' order
 * @returns the verdict
 */
export function commitActVerdict(root: string, setting: ProceedSetting): HookVerdict {
  const place = commitPlace(root);
  for (const door of [
    () => openChangeDoor(place),
    () => finishedDoor(root, place),
    () => yesDoor(root, place, setting),
    () => frameDoor(root, place),
  ]) {
    const verdict = door();
    if (verdict.kind === "refuse") return verdict;
  }
  return { kind: "allow" };
}

/**
 * pre-commit (J-249, ruling 17): no record rides in a code commit, so a
 * record's claims are the writer's (`../claims.ts`) and refuse nothing here.
 * In a strict clone alone (J-247 S2) the doors the harness hook holds an
 * agent's commit at, each reading the records folder and the twin: no
 * commit while no change is open on the branch HEAD names, a commit that
 * concludes a merge aside; none on a change's branch before the owner's
 * yes; and no path outside the homes before a careful frame is confirmed
 * (J-223 S1).
 */
function preCommit(root: string, setting: ProceedSetting): HookVerdict {
  if (!strictClone(root)) return { kind: "allow" };
  const place = commitPlace(root);
  for (const door of [
    () => openChangeDoor(place),
    () => finishedDoor(root, place),
    () => yesDoor(root, place, setting),
    () => frameDoor(root, place),
  ]) {
    const verdict = door();
    if (verdict.kind === "refuse") return verdict;
  }
  return { kind: "allow" };
}

/**
 * The changes a merge under way lands (J-148 S2): the change a
 * `greenline/<id>` branch at the merged commit names, and each change the
 * merge's message names in its trailer, each whose record the merged
 * commit holds; a merge of a base into a change's branch lands none.
 */
function mergedChanges(root: string, path: string): readonly MergedChange[] {
  const merged = readGit(root, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]);
  if (merged._tag === "err") return [];
  return changesLandedBy(
    root,
    merged.value.trim(),
    valuesOf(messageTrailers(root, path), TRAILER_KEY),
  );
}

/**
 * The changes a merge of a commit lands (J-148 S2, J-247 S2; J-283, ruling
 * 6): the change a `greenline/<id>` branch at the commit names, each change
 * the commits HEAD lacks carry, read through the store as the push door
 * reads a pushed branch's ({@link mergedCommitChanges}), however the merge
 * names the commit, and each change the merge's message names in its
 * trailer, each whose record the merged commit holds; a change worked on the
 * branch merged into, its own branch or one whose HEAD holds its record open
 * or stopped, is no landing there, since that merge updates it from its base.
 * @param root the repository root
 * @param object the commit merged
 * @param trailers the changes the merge's message names in its trailer
 * @returns the changes, each with its record as the merged commit holds it
 */
function changesLandedBy(
  root: string,
  object: string,
  trailers: readonly string[],
): readonly MergedChange[] {
  const own = readGit(root, [
    "for-each-ref",
    "--points-at",
    object,
    "--format=%(refname:short)",
    "refs/heads/greenline/",
  ]);
  const named = [
    ...(own._tag === "err"
      ? []
      : own.value.split("\n").flatMap((line) => {
          const id = line.trim().slice("greenline/".length);
          return isChangeId(id) ? [id] : [];
        })),
    ...mergedCommitChanges(root, object),
  ];
  const current = currentBranch(root);
  const worked = (id: string): boolean => {
    const state = committedRecord(root, "HEAD", id)?.state;
    return current === `greenline/${id}` || state === "open" || state === "stopped";
  };
  const ids = [...new Set([...named, ...trailers])].filter((id) => !worked(id));
  return ids.flatMap((id) => {
    const record = committedRecord(root, object, id);
    return record === undefined ? [] : [{ id, record }];
  });
}

/**
 * Whether a merge an agent's command would start may go on (J-247 S2; the
 * job's ruling 2): each commit it names, read as git resolves it, lands the
 * changes {@link changesLandedBy} finds, the change lines of its `-m`
 * messages and the changes its commits carry among them (J-283, ruling 6),
 * and each goes only into a base its committed landing
 * line names, as the merge commit's own hook held it before it refused only
 * in a strict clone. A name git cannot resolve lands nothing.
 * @param root the repository the merge runs in
 * @param refs the commits the merge names
 * @param messages the messages its words give
 * @returns the verdict
 */
export function mergeActVerdict(
  root: string,
  refs: readonly string[],
  messages: readonly string[],
): HookVerdict {
  const trailers = messages.flatMap((text) =>
    text.split("\n").flatMap((line) => {
      // git reads a trailer with space before its colon as the same trailer (J-272, ruling 3).
      const match = new RegExp(`^${TRAILER_KEY}\\s*:\\s*(\\S+)\\s*$`, "i").exec(line.trim());
      return match?.[1] === undefined ? [] : [match[1]];
    }),
  );
  const landed = refs.flatMap((ref) => {
    const read = readGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    // The commit's changes are read through the store, however the merge names it (J-283, ruling 6).
    return read._tag === "ok" && read.value.trim() !== ""
      ? changesLandedBy(root, read.value.trim(), trailers)
      : [];
  });
  return mergeBaseVerdict(currentBranch(root), landed);
}

/** The message file's text, or undefined when it cannot be read. */
function messageText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The message file's trailer block put in the documented order once the
 * greenline trailers stand in it (J-129 S3, `orderTrailerBlock`): the
 * harness's trailers first, the agent's next, the change's last. A file
 * already in order is not written; one git cannot write keeps its order,
 * since its trailers stand.
 */
function orderedMessage(path: string): HookVerdict {
  const text = messageText(path);
  if (text === undefined) return { kind: "allow" };
  const ordered = orderTrailerBlock(text);
  if (ordered !== text)
    try {
      writeFileSync(path, ordered);
    } catch {
      // The trailers are written; only their order is lost.
    }
  return { kind: "allow" };
}

/** Whether a hook is one of the two that read a commit's message. */
function isMessageHook(name: GitHookName): boolean {
  return name === "prepare-commit-msg" || name === "commit-msg";
}

/**
 * A personal install's message with its greenline trailer lines taken out
 * (J-273, ruling 2), a commit's and a merge's, an agent's and a person's:
 * the message file is written without them, read with the separators git's
 * configuration names, and the line the hook says names the keys taken
 * out. A message with none is left as it stands, and one git's file cannot
 * be read or written keeps its lines, the line saying so.
 * @param root the repository root
 * @param path the message file, whole
 * @param name the hook that runs
 * @returns the hook's line, or undefined where nothing was taken out
 */
function personalMessage(root: string, path: string, name: GitHookName): string | undefined {
  const text = messageText(path);
  // A message that names no greenline key costs no git process.
  if (text === undefined || !/greenline-/i.test(text)) return undefined;
  // git's default separator always counts, since the team's clones and the forge read with it.
  const separators = readGit(root, ["config", "--get", "trailer.separators"]);
  const taken = withoutGreenlineTrailers(
    text,
    separators._tag === "ok" ? separators.value.trim() : "",
  );
  if (taken.keys.length === 0) return undefined;
  const named = taken.keys.map((key) => `'${key}'`).join(" and ");
  try {
    writeFileSync(path, taken.message);
  } catch (error) {
    return `greenline could not take the ${named} trailer${taken.keys.length === 1 ? "" : "s"} out of this message, so the commit keeps ${taken.keys.length === 1 ? "it" : "them"}: ${error instanceof Error ? error.message : String(error)}; a personal install's commits carry no greenline trailer, greenline's ${name} hook`;
  }
  return `greenline took the ${named} trailer${taken.keys.length === 1 ? "" : "s"} out of this message, since a personal install's commits carry no greenline trailer, greenline's ${name} hook`;
}

/**
 * prepare-commit-msg and commit-msg: the binder and the trailers (J-252,
 * rulings 2, 13 and 19). prepare-commit-msg runs under `--no-verify` too:
 * it binds the commit, the record's commit made first (`../binder.ts`),
 * and writes `Greenline-Agent`, `Greenline-Record` and `Greenline-Change`
 * into a message that has text, the change's line last; commit-msg writes
 * them into a message written in the editor, which had no text before. A
 * message that already carries `Greenline-Record` is left alone, a
 * rebase's replay and a cherry-pick among them; a personal install's
 * binder binds in the artifacts alone and writes no trailer, and both hooks
 * take each greenline trailer line out of its message first, a typed one
 * and a merge's among them, and say so in one line (J-273, ruling 2). Only
 * a strict clone refuses a message carrying another change's line.
 */
function message(
  root: string,
  name: GitHookName,
  file: string | undefined,
  environment: Readonly<Record<string, string | undefined>>,
): HookVerdict {
  if (file === undefined) return { kind: "allow" };
  // git names the message file from the root, or whole in a linked worktree.
  const path = resolve(root, file);
  // Only a strict clone's hooks refuse a message; every clone's stamp it (J-247 S2).
  const strict = strictClone(root);
  // A merge that lands a change runs only into the base the owner's words named (J-148 S2).
  if (strict && name === "commit-msg" && merging(root)) {
    const base = mergeBaseVerdict(currentBranch(root), mergedChanges(root, path));
    if (base.kind === "refuse") return base;
  }
  const personal = installLayoutOf(root) === "personal";
  // A personal install's message keeps no greenline trailer, typed or carried, and the hook says what it took out (J-273, ruling 2).
  const note = personal ? personalMessage(root, path, name) : undefined;
  const allow: HookVerdict = note === undefined ? { kind: "allow" } : { kind: "allow", note };
  // A personal install writes no trailer and its binder ran at prepare-commit-msg, so commit-msg has nothing to write (ruling 19).
  if (personal && name === "commit-msg" && !strict) return allow;
  const trailers = messageTrailers(root, path);
  // A message that names a record's commit is left as it stands where that record is this branch's own change's,
  // a replay, or one this store does not know (ruling 13); one that names another change's is bound again here
  // and its trailers replaced (ruling 21). The record's line is read from the index with no git process.
  const recordValue = valuesOf(trailers, RECORD_TRAILER_KEY)[0];
  const carriedLine =
    recordValue === undefined
      ? undefined
      : recordLine(scopedTable(root, { records: [recordValue] }), recordValue);
  const head = codeHeadOf(root);
  const ownReplay =
    recordValue !== undefined &&
    (carriedLine === undefined ||
      (head.kind === "branch" && head.branch === `greenline/${carriedLine.change}`));
  if (ownReplay && !strict) return allow;
  const current = currentBranch(root);
  const change = current === undefined ? undefined : commitChangeReader(root)(current);
  const changeLines = valuesOf(trailers, TRAILER_KEY);
  if (strict && name === "commit-msg" && change !== undefined) {
    const verdict = trailerVerdict(change, changeLines);
    if (verdict.kind === "refuse") return verdict;
  }
  const foreign =
    recordValue !== undefined &&
    carriedLine !== undefined &&
    change !== undefined &&
    !change.trailers.includes(carriedLine.change);
  if (recordValue !== undefined && !foreign) return allow;
  if (change === undefined) return personal ? allow : rawMessage(root, path, environment, trailers);
  // The record's commit first, the code's second (N-77, section 10, statement 2); the binder never stops the commit.
  const record =
    name === "prepare-commit-msg"
      ? bindCommit(root, change, current, environment)?.record
      : preparedRecord(root, change);
  // A personal install binds in the artifacts alone (ruling 19).
  if (personal) return allow;
  const text = messageText(path);
  // An empty message stays empty, so git's own refusal of an empty message still stands.
  if (text === undefined || !messageHasText(text)) return { kind: "allow" };
  // The agent's trailer stands just above the record's, where the record states the agent (J-114 S3).
  const agent = agentOf(root, change.id, change.owner);
  const lacksAgent = agent !== undefined && valuesOf(trailers, AGENT_TRAILER_KEY).length === 0;
  // A message that carries a trailer the branch allows keeps it, a ticket's on its plan's branch among them,
  // and the block's order puts it below the agent's and the record's; another change's carried lines give way.
  const carried = foreign
    ? undefined
    : changeLines.find((value) => change.trailers.includes(value));
  const trailer = `${TRAILER_KEY}: ${carried ?? change.id}`;
  const lines = [
    ...(lacksAgent ? [`${AGENT_TRAILER_KEY}: ${agent}`] : []),
    ...(record === undefined ? [] : [`${RECORD_TRAILER_KEY}: ${record}`]),
    ...(carried === undefined ? [trailer] : []),
  ];
  if (lines.length === 0) return orderedMessage(path);
  const written = foreign ? replaceTrailers(root, path, lines) : addTrailers(root, path, lines);
  // In a strict clone a commit git could not give its change's line stops here, with git's own words; in any
  // other the commit goes on raw, and the status names it (J-247 S2).
  return written._tag === "ok" || !strict
    ? orderedMessage(path)
    : {
        kind: "refuse",
        reason: ruled(
          `the commit stopped because git could not write '${trailer}' into its message: ${written.error.message}; commit again once git can write the message file, since every commit of change ${change.id} carries it`,
          "message-trailer",
        ),
      };
}

/**
 * A commit made while no change is open on the branch HEAD names, which
 * carries no change's line and is raw (J-247 S2; the job's ruling 7): where
 * the harness marks the shell the commit runs in, its message takes the
 * agent's line naming the harness, so the status names the raw commit as an
 * agent's; a message that carries one already, an empty one and a shell no
 * harness marks are left as they stand, and a line git cannot write is lost
 * without stopping the commit.
 * @param root the repository root
 * @param path the message file, whole
 * @param environment the environment the hook runs in
 * @param trailers the message's trailers, as git reads them
 * @returns the verdict, always to go on
 */
function rawMessage(
  root: string,
  path: string,
  environment: Readonly<Record<string, string | undefined>>,
  trailers: ReadonlyMap<string, readonly string[]>,
): HookVerdict {
  const harness = markedHarness(environment);
  if (harness === undefined) return { kind: "allow" };
  const text = messageText(path);
  if (text === undefined || !messageHasText(text)) return { kind: "allow" };
  if (valuesOf(trailers, AGENT_TRAILER_KEY).length > 0) return { kind: "allow" };
  const written = addTrailers(root, path, [`${AGENT_TRAILER_KEY}: ${harness}`]);
  return written._tag === "ok" ? orderedMessage(path) : { kind: "allow" };
}

/**
 * post-rewrite: the repairer's rebound line for each rewritten commit
 * (J-252, ruling 17), and each rewrite of the change's branch recorded in
 * its event log, for status to show.
 */
function postRewrite(root: string, by: string | undefined, input: string): void {
  const pairs = input.split("\n").flatMap((line) => {
    const [old, next] = line.trim().split(" ");
    return old === undefined || next === undefined || next === "" ? [] : [{ old, next }];
  });
  if (pairs.length === 0) return;
  repairRewrite(root, pairs);
  const current = currentBranch(root);
  const change = current === undefined ? undefined : changeReader(root)(current);
  // A done or dropped change's working folder is the tidy's to remove (J-143 S2).
  if (change === undefined || eventsClosed(root, change.id)) return;
  const folder = localPath(root, "work", change.id);
  mkdirSync(folder, { recursive: true });
  appendFileSync(
    join(folder, "events.jsonl"),
    `${JSON.stringify({
      v: 1,
      at: new Date().toISOString(),
      harness: null,
      kind: "rewrite",
      native: "post-rewrite",
      rewrite: { by: by ?? null, branch: current ?? null, pairs },
    })}\n`,
  );
}

/** The hook's verdict, its stdin read only by the hooks that take one. */
function verdictOf(
  root: string,
  manifest: Manifest,
  name: GitHookName,
  args: readonly string[],
  env: HookEnvironment,
): HookVerdict {
  const stdin = env.stdin;
  switch (name) {
    case "pre-commit":
      return preCommit(root, { proceed: manifest.proceed, modes: env.modes ?? (() => undefined) });
    // A branch checkout starts the records folder's follower detached and never fails (J-249, ruling 13).
    case "post-checkout":
      if (args[2] === "1") env.start?.(["follow"]);
      return { kind: "allow" };
    case "prepare-commit-msg":
    case "commit-msg":
      return message(root, name, args[0], env.environment ?? {});
    // A rewrite, a rebase and a push are refused by git only in a strict clone; the harness hook holds an
    // agent's before it runs (J-247 S2).
    case "reference-transaction": {
      if (args[0] !== "prepared") return { kind: "allow" };
      const updates = refUpdates(stdin());
      // Each commit a branch's update makes is noted for its binding, with no git process (J-252, ruling 12).
      noteCommitsMade(root, updates);
      return strictClone(root) ? rewriteVerdict(updates, rewriteFacts(root)) : { kind: "allow" };
    }
    case "pre-rebase":
      return strictClone(root)
        ? rebaseVerdict(args[1] ?? currentBranch(root), rewriteFacts(root))
        : { kind: "allow" };
    case "pre-push":
      if (!strictClone(root)) return { kind: "allow" };
      return pushVerdict(pushUpdates(stdin()), {
        ...rewriteFacts(root),
        hasObject: (object) => gitExitCode(root, ["cat-file", "-e", object]) === 0,
        ...defaultFacts(root),
      });
    case "post-rewrite":
      postRewrite(root, args[0], stdin());
      return { kind: "allow" };
  }
}

/**
 * Run `greenline hook`.
 * @param argv the arguments after `hook`: the hook's name, then git's arguments
 * @param writer greenline's own streams; a refusal's one line goes to stderr
 * @param env where it runs and git's stdin
 * @returns 1 to refuse, 0 to let git go on
 */
export function runHookCli(
  argv: readonly string[],
  writer: CliWriter,
  env: HookEnvironment,
): number {
  const [name, ...args] = argv;
  if (name === undefined || !isGitHookName(name)) {
    writer.stderr.write(
      `greenline hook: '${name ?? ""}' is no hook greenline installs, so git goes on\n`,
    );
    return EXIT_OK;
  }
  try {
    const root = findGitRoot(env.cwd);
    if (root === undefined) return EXIT_OK;
    const manifest = workspaceManifest(root);
    // A linked worktree of a personal install holds none of its untracked files, `.greenline.json` among them, and
    // its commits still carry no greenline trailer (J-273, ruling 2): the message hooks take one out there too.
    if (manifest === undefined && args[0] !== undefined && isMessageHook(name)) {
      const note =
        installLayoutOf(root) === "personal"
          ? personalMessage(root, resolve(root, args[0]), name)
          : undefined;
      if (note !== undefined) writer.stderr.write(`${note}\n`);
      return EXIT_OK;
    }
    // Without a workspace's manifest, or with the hooks turned off, no fact is read.
    if (manifest === undefined || !manifest.hooks.git) return EXIT_OK;
    const verdict = verdictOf(root, manifest, name, args, env);
    if (verdict.kind === "allow") {
      // What the hook did, where it says so, in one line of its own (J-273, ruling 2).
      if (verdict.note !== undefined) writer.stderr.write(`${verdict.note}\n`);
      return EXIT_OK;
    }
    // The owner's sentence and the way forward first, the rule and the hook last (J-144 S3).
    // The records folder's whole path follows on a line of its own (J-250, ruling 12).
    writer.stderr.write(`${verdict.reason}, greenline's ${name} hook\n${refusalFolderLine(root)}`);
    return EXIT_FAILURE;
  } catch (error) {
    writer.stderr.write(
      `greenline hook ${name}: greenline's own error, so git goes on: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return EXIT_OK;
  }
}
