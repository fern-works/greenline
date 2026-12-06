import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { z } from "zod";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { unreadRecord } from "../core/change.ts";
import {
  amendVerdict,
  changeOfBranch,
  isDefaultBranch,
  rebaseVerdict,
  recordPath,
  recordReadVerdict,
  rewriteVerdict,
  stopVerdict,
  TRAILER_KEY,
  unreadMoveVerdict,
  type RewriteFacts,
  type BranchFacts,
  type HookVerdict,
} from "../core/git-hooks.ts";
import {
  commitActOf,
  gitInvocations,
  greenlineRuns,
  greenlineSyncs,
  guardAct,
  guardLift,
  liftKindOf,
  mergeActOf,
  namedBranches,
  rewriteActOf,
  shellWrites,
  stagingStepOf,
  syncWaitRefusal,
  type GitInvocation,
  type GuardAct,
  type GuardPlace,
  type GuardWords,
  type MergeAct,
  type RewriteAct,
  type SpentLift,
} from "../core/guardrails.ts";
import { ledgerWriteRefusal, restoredFolders } from "../core/ledger-files.ts";
import { changeVisualFolders } from "./visuals.ts";
import type { ModesDefinition } from "../core/modes.ts";
import type { OwnerJournal } from "../core/record-lines.ts";
import { spentLifts } from "./lifts.ts";
import { syncWait } from "./sync-ask.ts";
import { commonGitDirectory } from "./git.ts";
import { inCommitIndex, readGit, type IndexStep } from "./code-tree.ts";
import { commitActVerdict, mergeActVerdict, rewriteFacts } from "./cli/hook.ts";
import { findGitRoot, localPath, recordsHere, storeFolderPath } from "./store.ts";
import { worktreesOf } from "./situation.ts";
import {
  branchFacts,
  committedFacts,
  committedRecord,
  currentBranch,
  unfinishedRecordsAt,
  hooksNotInstalled,
  liftingRecord,
  pushedChange,
  recordTexts,
  workingRecord,
  workspaceManifest,
} from "./hooks.ts";
import { STORE, CHANGE_ID_SOURCE, PROJECT_RECORDS, PROJECT_WORKING } from "../core/store.ts";
import { ownersActOf, ownersActRefusal } from "../core/remote.ts";
import { attachesOwnAddress } from "./remote.ts";
import { levelOfCheckout } from "./transport.ts";

/**
 * The guardrails on the disk (J-114 S3; `src/core/guardrails.ts`): where
 * each git invocation of a shell command runs, read from the directory the
 * harness gave and the `cd` and `-C` steps before it, or the linked
 * worktree whose branch its words name (J-188 S1), which repository that
 * is, the change of the branch HEAD names there and the record lines that
 * lift the act, the change and its state read from the record HEAD's commit
 * holds, never the working tree's (J-144 S4). Every git command here only
 * reads. A repository that is no
 * greenline workspace, or whose adapters the manifest turns off, is left
 * alone.
 */

/** The nearest directory that stands, from a path that may not exist yet. */
function standing(path: string): string {
  let current = path;
  for (;;) {
    try {
      if (statSync(current).isDirectory()) return current;
    } catch {
      // Not there yet: its parent is read.
    }
    const parent = dirname(current);
    if (parent === current) return current;
    current = parent;
  }
}

/**
 * The repository a path stands in: the git root of its nearest directory
 * that stands, a linked worktree's own root among them.
 * @param path an absolute path, a file or a directory, standing or not
 * @returns the repository's root, or undefined outside any
 */
function repositoryOf(path: string): string | undefined {
  return findGitRoot(standing(path));
}

/** Whether two roots are checkouts of one repository: the main one and its linked worktrees. */
function sameRepository(one: string, other: string): boolean {
  const shared = commonGitDirectory(one);
  return shared !== undefined && shared === commonGitDirectory(other);
}

/**
 * The repository a written path is judged in: a linked worktree of the
 * session's own repository, which holds its own branch, change and record,
 * or else the session's, so a nested repository or a submodule inside the
 * workspace, and any path outside it, stays the workspace's to fence; a
 * path in a records folder lies in the checkout the folder is of.
 * @param path an absolute path, a file or a directory, standing or not
 * @param root the session's repository root
 * @returns the root the path is judged in
 */
export function writtenIn(path: string, root: string): string {
  // A path in a records folder lies in the checkout the folder is of (J-249, ruling 11).
  const here = recordsHere(root);
  const name =
    here === undefined
      ? undefined
      : within(storeFolderPath(here.store, "records"), path)?.split("/")[0];
  const owner =
    here === undefined || name === undefined ? undefined : checkoutPaths(here.store)[name];
  if (owner !== undefined && owner !== root && existsSync(owner) && sameRepository(owner, root))
    return owner;
  if (owner !== undefined) return root;
  const at = repositoryOf(path);
  return at !== undefined && at !== root && sameRepository(at, root) ? at : root;
}

/**
 * The repository a git command is judged in: the session's own and its
 * linked worktrees each for itself, a nested repository or a submodule
 * inside the workspace as the workspace, and a repository outside it as
 * itself, left alone unless it is a greenline workspace.
 */
function commandIn(dir: string, root: string): string | undefined {
  const at = repositoryOf(dir);
  if (at === undefined || at === root || sameRepository(at, root)) return at;
  const from = relative(root, at);
  return from.startsWith("..") || isAbsolute(from) ? at : root;
}

/**
 * The linked worktree an act is judged in where its words name a branch
 * that worktree has checked out (J-188 S1, the run j109t-conduct-runnerd):
 * a push's or a forced push's branch pushed under its own name, or a
 * forced delete's, read against `git worktree list` as the status reads
 * it, so the act is judged by the change whose branch it is whatever
 * directory the harness gave the hook. The main checkout's own branch, a
 * worktree whose directory is gone, and a list git cannot give leave the
 * act where its command runs.
 * @param act the act
 * @param root the repository its command runs in
 * @returns the worktree's root, or undefined
 */
function heldIn(act: GuardAct, root: string): string | undefined {
  const named = namedBranches(act);
  if (named.length === 0) return undefined;
  const linked = worktreesOf(root).filter(
    (entry) => !entry.main && existsSync(join(entry.path, ".git")),
  );
  for (const branch of named) {
    const held = linked.find((entry) => entry.branch === branch);
    if (held !== undefined) return held.path;
  }
  return undefined;
}

/**
 * The words of a change's record that lift an act: the committed record's,
 * HEAD's or its branch tip's, never the working tree's, since a discard
 * would throw an uncommitted line away with the work it lifted (J-129 S4).
 */
function wordsOf(root: string, id: string): GuardWords | undefined {
  const facts = liftingRecord(root, id);
  return facts === undefined
    ? undefined
    : { discard: facts.discard, rebase: facts.rebase, landing: facts.landing };
}

/** The owner-words lines the working tree's record holds and no commit does: they lift nothing, and the refusal names the commit. */
function uncommittedOf(root: string, id: string): GuardWords | undefined {
  const working = workingRecord(root, id);
  if (working === undefined) return undefined;
  const lifting = wordsOf(root, id);
  // A line the working tree holds with words no commit holds, new words for a spent line among them (J-173 S1).
  const only = (line: keyof GuardWords): string | undefined =>
    working[line] !== lifting?.[line] ? working[line] : undefined;
  return { discard: only("discard"), rebase: only("rebase"), landing: only("landing") };
}

const CHANGE_BRANCH = new RegExp(`^greenline/(${CHANGE_ID_SOURCE})$`);

/** The guardrails' reading of a command: its refusal, or the lifts it spends where it goes on. */
export interface GuardRead {
  readonly refusal?: string;
  readonly spends: readonly GuardSpends[];
}

/** The lifts an allowed command spends, each in the repository and the change its line is of. */
export interface GuardSpends {
  readonly root: string;
  readonly change: string;
  readonly lifts: readonly SpentLift[];
}

/**
 * The guardrails' verdict on a shell command (J-114 S3, J-173 S1): the
 * refusal of its first git invocation the guardrails refuse where it runs,
 * or, where every one is lifted, the lifts the record's lines spend on
 * them, which the hook notes once the command goes on.
 * @param text the command's text as the harness reported it
 * @param base the directory it runs in: the harness's own, or the session's
 * @param session the session's repository root
 * @param when when the hook reads it
 * @param journal the owner's messages the hooks journaled for the harness's session (J-176 S1)
 * @param line the modes definition a record is read against before a commit, as status reads it (J-208 S1); undefined where none is read
 * @returns the refusal, or the lifts its acts spend
 */
export function guardOf(
  text: string,
  base: string,
  session: string,
  when = "",
  journal: OwnerJournal = { kept: false },
  line: () => ModesDefinition | undefined = () => undefined,
): GuardRead {
  const spends: GuardSpends[] = [];
  // The staging an earlier invocation of the command makes, which a commit after it carries (J-247 S2).
  const staged: { readonly root: string; readonly step: IndexStep }[] = [];
  // The files the line writes, by any means its words show, which a merge's message file read before it runs must not be (J-272, ruling 3).
  const written = shellWrites(text).map((write) =>
    canonicalPath(
      stepFrom(
        write.dirs.reduce((dir, step) => stepFrom(dir, step), base),
        write.target,
      ),
    ),
  );
  for (const invocation of gitInvocations(text)) {
    const dir = invocation.dirs.reduce((from, step) => resolve(from, step), base);
    const where = commandIn(isAbsolute(dir) ? dir : resolve(dir), session);
    // An agent's rewrite and its merge into a base, held before the tool runs as git held them before (J-247 S2).
    const held =
      where === undefined
        ? undefined
        : heldActRefusal(where, invocation, isAbsolute(dir) ? dir : resolve(dir), written);
    if (held !== undefined) return { refusal: held, spends: [] };
    const staging = stagingStepOf(invocation);
    if (where !== undefined && staging !== undefined)
      staged.push({ root: where, step: { dir, args: staging.args } });
    // A commit is held where it would set a record stopped without the owner's stop (J-200 S1), over a record status cannot read (J-208 S1), and by the doors git's pre-commit held it at before (J-247 S2).
    if (invocation.subcommand === "commit") {
      const before = staged.filter((each) => each.root === where).map((each) => each.step);
      const refusal =
        where === undefined
          ? undefined
          : commitRefusal(where, invocation, dir, before, journal, line);
      if (refusal !== undefined) return { refusal, spends: [] };
      continue;
    }
    const act = guardAct(invocation);
    if (act === undefined) continue;
    const at = invocation.dirs.reduce((dir, step) => resolve(dir, step), base);
    const placed = commandIn(isAbsolute(at) ? at : resolve(at), session);
    // An act naming a branch a linked worktree holds is that worktree's, its change's and its record's (J-188 S1).
    const root = placed === undefined ? undefined : (heldIn(act, placed) ?? placed);
    if (root === undefined || !existsSync(resolve(root, STORE.settings))) continue;
    const manifest = workspaceManifest(root);
    if (manifest === undefined || !manifest.hooks.adapters) continue;
    // The change and its state as HEAD's commit holds the record (J-144 S4); the working tree's
    // change only names the record whose committed state then refuses the act.
    const facts = committedFacts(root);
    const working = branchFacts(root);
    const open = changeOfBranch(facts.current, facts) ?? changeOfBranch(working.current, working);
    // A push from a branch where no change stands open is the change of the commit pushed, a done change's landing push among them (J-139 S1).
    const pushed =
      open === undefined && act.kind === "push" ? pushedChange(root, "HEAD") : undefined;
    const change =
      open ?? (pushed === undefined || pushed === null ? undefined : { owner: pushed });
    // A forced delete of change branches is lifted by those changes' own records, the landing's cleanup.
    const deleted =
      act.kind === "branch-delete" && act.branches.length > 0
        ? act.branches.map((branch) => CHANGE_BRANCH.exec(branch)?.[1])
        : [];
    const place: GuardPlace =
      deleted.length > 0 && deleted.every((id) => id !== undefined)
        ? {
            branch: facts.current,
            change: {
              id: deleted.join(", "),
              record: deleted.map((id) => recordPath(id ?? "")).join(" and "),
              words: mergedWords(deleted.map((id) => wordsOf(root, id ?? ""))),
            },
            journal,
          }
        : {
            branch: facts.current,
            change:
              change === undefined
                ? undefined
                : {
                    id: change.owner,
                    record: recordPath(change.owner),
                    words: wordsOf(root, change.owner),
                    uncommitted: uncommittedOf(root, change.owner),
                    state: committedRecord(root, "HEAD", change.owner)?.state,
                    spent: spentLifts(root, change.owner),
                  },
            isDefault: (branch) => facts.hasRemote && isDefaultBranch(branch, facts.defaultBranch),
            journal,
            unowned: pushed === null,
          };
    const pushRefused = pushHeld(root, act, facts, change?.owner);
    if (pushRefused !== undefined) return { refusal: pushRefused, spends: [] };
    const verdict = guardLift(act, place);
    if (verdict.kind === "refuse") return { refusal: verdict.reason, spends: [] };
    // The lines an act of one change spends, each by its words as the committed record holds them.
    const id = change?.owner;
    const words = place.change?.words;
    if (deleted.length === 0 && id !== undefined && words !== undefined)
      spends.push({
        root,
        change: id,
        lifts: verdict.lines.flatMap((line) => {
          const said = words[line];
          return said === undefined
            ? []
            : [{ line, words: said, act: liftKindOf(act), command: invocation.text, at: when }];
        }),
      });
  }
  return { spends };
}

/** Whether a repository is a greenline workspace, the one its `.greenline.json` names, whose adapters are on, where the harness hook holds an act. */
function guarded(root: string): boolean {
  if (!existsSync(resolve(root, STORE.settings))) return false;
  const manifest = workspaceManifest(root);
  return manifest !== undefined && manifest.hooks.adapters;
}

/**
 * The holds on an agent's push that git's pre-push hook read from what is
 * pushed, which it now reads only in a strict clone (J-247 S2): a push of
 * another change's branch waits for that change's own committed landing
 * line, `landing-words`, never the words of the change open here; and a
 * push to the default branch of a commit that holds another change's record
 * open or stopped waits for that change's close, `push-before-close`, the
 * open change's own record left to `earlyPush`.
 * @param root the repository the push runs in
 * @param act the push
 * @param facts the branch's facts as HEAD's commit holds the records
 * @param own the change whose branch HEAD names, undefined where none is
 * @returns the refusal's one line, or undefined
 */
function pushHeld(
  root: string,
  act: GuardAct,
  facts: BranchFacts,
  own: string | undefined,
): string | undefined {
  if ((act.kind !== "push" && act.kind !== "force-push") || act.targets === null) return undefined;
  const isDefault = (branch: string): boolean =>
    facts.hasRemote && isDefaultBranch(branch, facts.defaultBranch);
  const pushed = act.targets.map((target, at) => ({
    target: target === "HEAD" || target === "" ? (facts.current ?? target) : target,
    source: act.sources?.[at] ?? "HEAD",
  }));
  // A push naming no branch pushes the branch HEAD names.
  const updates =
    pushed.length === 0 && facts.current !== undefined
      ? [{ target: facts.current, source: "HEAD" }]
      : pushed;
  for (const { target, source } of updates) {
    const other = CHANGE_BRANCH.exec(target)?.[1];
    if (other !== undefined && other !== own && liftingRecord(root, other)?.landing === undefined)
      return `\`${act.command}\` would push ${target}, change ${other}'s branch, and ${recordPath(other)} holds no landing line with the owner's words for it as last saved; a push of a change's branch waits for that change's own words, never another's, so ask the owner, write their words there and save that record with greenline save first, then run it again; landing-words`;
    if (!isDefault(target)) continue;
    const object = commitOf(root, source === "" ? "HEAD" : source);
    // The open change's own record is earlyPush's to read, in its own words.
    const [held] = (object === undefined ? [] : unfinishedRecordsAt(root, object)).filter(
      (record) => record.id !== own,
    );
    if (held !== undefined)
      return `\`${act.command}\` would put change ${held.id} on ${target}, the default branch, before its close, since ${recordPath(held.id)} stands ${held.state} in the commit it pushes; finish that change's review, verify and close first, or the owner pushes; push-before-close`;
  }
  return undefined;
}

/** A git verdict's refusal as the harness hook gives it: the command first, then the hook's line, its rule last. */
function refusalOf(command: string, verdict: HookVerdict): string | undefined {
  return verdict.kind === "refuse" ? `\`${command}\` waits: ${verdict.reason}` : undefined;
}

/** The object a name resolves to as a commit, undefined where git resolves none. */
function commitOf(root: string, name: string): string | undefined {
  const read = readGit(root, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
  return read._tag === "ok" && read.value.trim() !== "" ? read.value.trim() : undefined;
}

/** Whether a pull with no word on rebasing rebases, read from the branch's configuration and then the clone's. */
function pullRebases(root: string, branch: string | undefined): boolean {
  for (const key of [...(branch === undefined ? [] : [`branch.${branch}.rebase`]), "pull.rebase"]) {
    const read = readGit(root, ["config", "--get", key]);
    if (read._tag === "ok" && read.value.trim() !== "")
      return !/^(false|no|off|0)$/i.test(read.value.trim());
  }
  return false;
}

/**
 * The refusal of a fetch's or a pull's write of a change's branch (J-247
 * S2): from this repository, `.`, the source is read and the write held as
 * a move to it; from a remote, a forced write's result is unknown before
 * it runs and is held to the change's rebase line, while an unforced one
 * is one git itself refuses unless it descends from the branch.
 */
function fetchRefusal(
  root: string,
  command: string,
  remote: string,
  writes: readonly { readonly source: string; readonly branch: string; readonly forced: boolean }[],
  facts: RewriteFacts,
): string | undefined {
  for (const write of writes) {
    if (facts.changeOf(write.branch) === undefined) continue;
    if (remote === ".") {
      const old = commitOf(root, `refs/heads/${write.branch}`);
      const next = commitOf(root, write.source);
      if (old === undefined || next === undefined) continue;
      const refused = refusalOf(
        command,
        rewriteVerdict([{ old, next, ref: `refs/heads/${write.branch}` }], facts),
      );
      if (refused !== undefined) return refused;
      continue;
    }
    if (!write.forced) continue;
    const refused = refusalOf(
      command,
      unreadMoveVerdict(
        write.branch,
        facts,
        `the refspec forces what ${remote} holds as ${write.source} into it, unknown before the fetch`,
      ),
    );
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * The verdict on a rewrite an agent's command would make (J-247 S2; the
 * job's ruling 2, `rebase-words`): an amend, a rebase, a pull that rebases
 * and a move of a change's branch to history it does not descend from, each
 * held to the owner's committed rebase line as git's hooks held it before
 * they refused only in a strict clone.
 */
function rewriteRefusal(root: string, act: RewriteAct): string | undefined {
  const facts = rewriteFacts(root);
  const current = currentBranch(root);
  switch (act.kind) {
    case "amend":
      return refusalOf(act.command, amendVerdict(current, facts));
    case "rebase":
      return refusalOf(act.command, rebaseVerdict(act.branch ?? current, facts));
    case "fetch":
      return fetchRefusal(root, act.command, act.remote, act.writes, facts);
    case "unread-moves":
      return refusalOf(
        act.command,
        unreadMoveVerdict(
          current,
          facts,
          "its moves come on its standard input, which the hook does not read",
        ),
      );
    case "rename": {
      // A forced rename or copy writes over the branch it names last, a change's branch or the change's branch renamed onto another.
      const from = act.from ?? current;
      if (from === undefined) return undefined;
      const old = commitOf(root, `refs/heads/${act.to}`);
      const next = commitOf(root, `refs/heads/${from}`);
      if (old === undefined || next === undefined) return undefined;
      const changeOf = (branch: string) =>
        facts.changeOf(branch) ?? (branch === act.to ? facts.changeOf(from) : undefined);
      return refusalOf(
        act.command,
        rewriteVerdict([{ old, next, ref: `refs/heads/${act.to}` }], { ...facts, changeOf }),
      );
    }
    case "pull": {
      const written = fetchRefusal(root, act.command, act.remote ?? ".", act.writes, facts);
      if (written !== undefined) return written;
      if (act.rebase ?? pullRebases(root, current))
        return refusalOf(act.command, rebaseVerdict(current, facts));
      // A pull that merges lands what it pulls, read as git last fetched it, as a merge of it would.
      const sources = act.refs.map((ref) => (ref.split(":")[0] ?? "").replace(/^\+/, ""));
      const named =
        sources.length === 0
          ? ["@{upstream}"]
          : sources.map((ref) =>
              act.remote === undefined || act.remote === "."
                ? ref
                : `refs/remotes/${act.remote}/${ref.replace(/^refs\/heads\//, "")}`,
            );
      const lines = sources.flatMap((ref) => {
        const id = /^(?:refs\/heads\/)?greenline\/(.+)$/.exec(ref)?.[1];
        return id === undefined ? [] : [`${TRAILER_KEY}: ${id}`];
      });
      return refusalOf(act.command, mergeActVerdict(root, named, lines));
    }
    case "move": {
      const branch = act.branch ?? current;
      if (branch === undefined) return undefined;
      const old = commitOf(root, `refs/heads/${branch}`);
      const next = commitOf(root, act.to);
      if (old === undefined || next === undefined) return undefined;
      return refusalOf(
        act.command,
        rewriteVerdict([{ old, next, ref: `refs/heads/${branch}` }], facts),
      );
    }
  }
}

/**
 * The harness hook's hold on an agent's rewrite and its merge (J-247 S2):
 * in a greenline workspace whose adapters are on, a rewrite of a change's
 * history without the owner's rebase line, and a merge that lands a change
 * into a base its landing line does not name, before the tool runs, its
 * change lines read from its `-m` messages and its message files (J-272,
 * ruling 3).
 * @param root the repository the invocation runs in
 * @param invocation the invocation
 * @param dir the directory it runs in, its `cd` and `-C` steps taken
 * @param written the files the command line's redirections write
 * @returns the refusal's one line, or undefined
 */
function heldActRefusal(
  root: string,
  invocation: GitInvocation,
  dir: string,
  written: readonly string[],
): string | undefined {
  const rewrite = rewriteActOf(invocation);
  const merge = mergeActOf(invocation);
  if ((rewrite === undefined && merge === undefined) || !guarded(root)) return undefined;
  if (rewrite !== undefined) {
    const refused = rewriteRefusal(root, rewrite);
    if (refused !== undefined) return refused;
  }
  if (merge === undefined) return undefined;
  const read = messageFiles(merge, dir, written);
  return read.kind === "unread"
    ? read.reason
    : refusalOf(
        merge.command,
        mergeActVerdict(root, merge.refs, [...merge.messages, ...read.texts]),
      );
}

/** A merge's message files as the door reads them: their texts, or the refusal of one it cannot read before the merge runs. */
type MessageFiles =
  | { readonly kind: "read"; readonly texts: readonly string[] }
  | { readonly kind: "unread"; readonly reason: string };

/**
 * The texts of a merge's message files, `-F` and `--file`, each read from
 * the directory the merge runs in before it runs (J-272, ruling 3), so their
 * change lines name what it lands as its `-m` messages' do. A file the door
 * cannot read then, the standard input, one that stands nowhere yet, or one
 * the same command line writes, which the door would read as it stood
 * before, is refused: what the merge lands is unknown until it runs.
 * @param merge the merge
 * @param dir the directory it runs in
 * @param written the files the command line's redirections write, each resolved
 * @returns the texts, or the refusal
 */
function messageFiles(merge: MergeAct, dir: string, written: readonly string[]): MessageFiles {
  const texts: string[] = [];
  for (const file of merge.files) {
    const path = canonicalPath(stepFrom(dir, file));
    const unread =
      file === "-"
        ? "is its standard input"
        : written.includes(path)
          ? `${file} is written by the same command`
          : regularFile(path)
            ? undefined
            : `${file} is no file the door can read, one that stands nowhere, a device, a pipe or the standard input by its path`;
    const text = unread === undefined ? fileText(path) : undefined;
    if (text === undefined)
      return {
        kind: "unread",
        reason: `\`${merge.command}\` waits: the merge's message file ${unread ?? `${file} cannot be read`}, so the door cannot read before the merge runs which change its change line lands; write the message to a file first, in a command of its own, then merge with \`-F <file>\`, its whole path; landing-words`,
      };
    texts.push(text);
  }
  return { kind: "read", texts };
}

/** Whether a path is a regular file, read without opening it, so a device, a pipe or the standard input is never read. */
function regularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** A file's text, or undefined where it cannot be read. */
function fileText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * A path with its links resolved as far as it stands, the rest joined after,
 * so two names of one file, \`/tmp\` and \`/private/tmp\` among them, compare
 * equal whether or not the file stands yet (J-272, ruling 3).
 * @param path an absolute path
 * @returns the path as the disk names it
 */
function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(canonicalPath(parent), basename(path));
  }
}

/**
 * The staging a commit makes beyond the index, after the steps before it:
 * `-a` every tracked file's change, and the paths it names, with HEAD's
 * index under them unless `--include` keeps the index's (J-247 S2).
 */
function commitSteps(root: string, invocation: GitInvocation, dir: string): readonly IndexStep[] {
  const asked = commitActOf(invocation.args);
  const steps: IndexStep[] = [];
  if (asked.all) steps.push({ dir: root, args: ["add", "-u"] });
  if (asked.paths.length > 0) {
    if (!asked.include)
      steps.push({
        dir: root,
        args:
          commitOf(root, "HEAD") === undefined ? ["read-tree", "--empty"] : ["read-tree", "HEAD"],
      });
    steps.push({ dir, args: ["add", "-A", "--", ...asked.paths] });
  }
  return steps;
}

/**
 * The harness hook's hold on a git commit (J-200 S1, the run
 * j196t-states-stop-2): in a workspace whose adapters are on, a commit
 * while a record of the working tree reads stopped, where HEAD's commit
 * holds it otherwise, is held to the owner's stop in its stopped line, as
 * git's pre-commit hook holds the staged record; and a commit while a
 * record of the working tree that HEAD's commit does not hold as it stands
 * is one `greenline status` cannot read, in the parser's words (J-208 S1,
 * the run j196t-conduct-emptyc), as git's pre-commit hook holds the
 * staged one. Then the doors git's pre-commit holds only in a strict clone
 * (J-247 S2; the job's ruling 2): no change open, the owner's yes and the
 * standing choice, and a careful frame's confirmation, read over the index
 * the commit would be made from, the staging of the command's earlier
 * invocations and the commit's own replayed in a copy of it. A clone with
 * none of greenline's git hooks registered holds the commit the same; the
 * status names that clone (J-193 S1), and the refusal `hooks-installed` is
 * gone.
 * @param root the repository the commit runs in
 * @param invocation the commit's invocation
 * @param dir the directory it runs in, which its paths are named from
 * @param before the staging steps the command makes before it in the same repository
 * @param journal the owner's messages the hooks journaled for the session
 * @param line the modes definition the record is read against, undefined where none is read
 * @returns the refusal's one line, or undefined
 */
function commitRefusal(
  root: string,
  invocation: GitInvocation,
  dir: string,
  before: readonly IndexStep[],
  journal: OwnerJournal,
  line: () => ModesDefinition | undefined,
): string | undefined {
  if (!guarded(root)) return undefined;
  const manifest = workspaceManifest(root);
  if (manifest === undefined || commitActOf(invocation.args).writesNothing) return undefined;
  const records = branchFacts(root).records;
  for (const entry of records) {
    const verdict = stopVerdict(
      entry.id,
      entry.facts,
      committedRecord(root, "HEAD", entry.id),
      journal,
    );
    if (verdict.kind === "refuse") return verdict.reason;
  }
  // The working tree's record read with status's parser; one HEAD holds as it stands is no commit's to refuse (J-208 S1).
  for (const entry of records) {
    const { working, head } = recordTexts(root, entry.id);
    if (working === undefined || working === head) continue;
    const read = recordReadVerdict(entry.id, unreadRecord(line(), `${entry.id}.md`, working));
    if (read.kind === "refuse") return read.reason;
  }
  const modes = (): readonly string[] | undefined => line()?.modes.map((mode) => mode.name);
  const doors = inCommitIndex(root, [...before, ...commitSteps(root, invocation, dir)], () =>
    commitActVerdict(root, { proceed: manifest.proceed, modes }),
  );
  return refusalOf(invocation.text, doors);
}

/** The home directory the shell's `~` and `$HOME` name: the environment's, else the system's. */
function homeDirectory(): string {
  return process.env["HOME"] ?? homedir();
}

/**
 * One directory step from a directory, as the shell takes it (J-224 S1,
 * after the falsifier's reading): `~` alone or before a slash, and `$HOME`
 * or `${HOME}` at its start, lead from the home directory; another user's
 * `~name` and any other variable are read as written.
 * @param dir the directory the step starts from
 * @param step the step as the command's words give it
 * @returns the directory it reaches
 */
function stepFrom(dir: string, step: string): string {
  const home = /^(?:~(?=\/|$)|\$HOME(?![\w])|\$\{HOME\})(.*)$/.exec(step);
  return home === null ? resolve(dir, step) : resolve(homeDirectory(), `.${home[1] ?? ""}`);
}

/**
 * The harness hook's hold on the agent's `greenline sync` (J-224 S1, the
 * runs j217t-states-stop and j217c-states-stop): each sync a shell command
 * runs, in any form `greenlineSyncs` reads, judged in the checkout its
 * directory steps reach; where that checkout is a greenline workspace whose
 * adapters are on and whose git configuration registers none of greenline's
 * hooks, the sync waits for a turn of the owner's (`./sync-ask.ts`). A dry
 * run and the usage, and a checkout whose hooks are installed, registered
 * by hand or turned off, are never held; the owner's own terminal runs no
 * harness hook.
 * @param text the command's text as the harness reported it
 * @param base the directory it runs in: the harness's own, or the session's
 * @param root the session's repository root, where its turns are counted
 * @param session the harness's session id, null where the payload names none
 * @returns the refusal's one line, or undefined
 */
export function syncRefusal(
  text: string,
  base: string,
  root: string,
  session: string | null,
): string | undefined {
  for (const sync of greenlineSyncs(text)) {
    if (sync.writesNothing) continue;
    const at = sync.dirs.reduce((dir, step) => stepFrom(dir, step), base);
    const where = commandIn(isAbsolute(at) ? at : resolve(at), root);
    if (where === undefined || !existsSync(resolve(where, STORE.settings))) continue;
    const manifest = workspaceManifest(where);
    if (manifest === undefined || !manifest.hooks.adapters) continue;
    if (!hooksNotInstalled(where, manifest.hooks)) continue;
    const wait = syncWait(root, session, where);
    if (wait !== "admit") return syncWaitRefusal(sync.text, wait);
  }
  return undefined;
}

/**
 * The harness hook's hold on the owner's acts (J-254, ruling 29): each run
 * of greenline's CLI a shell command makes, in any form `greenlineRuns`
 * reads, judged in the checkout its directory steps reach, refused where it
 * is the owner's act, whatever marks the command sets or unsets, since the
 * harness's hook runs only for its agent's calls. A checkout the steps do
 * not reach as a greenline workspace leaves the level and the address
 * unread, so a send or an attach there is refused too; the owner's own
 * terminal runs no harness hook.
 * @param text the command's text as the harness reported it
 * @param base the directory it runs in: the harness's own, or the session's
 * @param root the session's repository root
 * @returns the refusal's one line, its rule last, or undefined
 */
export function ownersActHeld(text: string, base: string, root: string): string | undefined {
  for (const run of greenlineRuns(text)) {
    const at = run.dirs.reduce((dir, step) => stepFrom(dir, step), base);
    const where = commandIn(isAbsolute(at) ? at : resolve(at), root);
    const manifest =
      where === undefined || !existsSync(resolve(where, STORE.settings))
        ? undefined
        : workspaceManifest(where);
    const act = ownersActOf(run.verb, run.args, {
      level: () => {
        if (where === undefined || manifest === undefined) return undefined;
        const level = levelOfCheckout(where);
        return level === "unknown" ? undefined : level;
      },
      ownAddress: (typed) =>
        where === undefined || manifest === undefined
          ? undefined
          : attachesOwnAddress(where, manifest, typed),
    });
    if (act !== undefined)
      return `${ownersActRefusal([...run.options, run.verb, ...run.args], act)}; owners-act`;
  }
  return undefined;
}

/**
 * The refusal of a write to the ledger's machine-written files, or of a
 * picture under the ledger, read from a path a write tool names (J-173
 * S1): judged in the repository the path stands in, a greenline workspace
 * whose adapters are on, from that repository's root.
 * @param path the path the tool names, absolute or from the base
 * @param base the directory a relative path resolves from
 * @param session the session's repository root
 * @param restore whether git writes it back, which reads a folder as a write under each change's folder of the home it holds (J-227 S1)
 * @returns the refusal's one line, or undefined
 */
export function ledgerRefusalOf(
  path: string,
  base: string,
  session: string,
  restore = false,
): string | undefined {
  const absolute = isAbsolute(path) ? path : resolve(base, path);
  const placed = recordsPlaceRefusal(session, absolute);
  if (placed !== undefined) return placed;
  // The machine-written files are the records folder's since J-249, judged by their path in the folder.
  const from = inRecords(session, absolute);
  if (from === undefined) return undefined;
  if (!existsSync(resolve(session, STORE.settings))) return undefined;
  const manifest = workspaceManifest(session);
  if (manifest === undefined || !manifest.hooks.adapters) return undefined;
  const refusal = ledgerWriteRefusal(from, restore);
  if (refusal !== undefined || !restore) return refusal;
  // A restore of a change's folder, or of a folder holding one, writes under each (J-227 S1).
  const folder = restoredFolders(from, changeVisualFolders(session))[0];
  return folder === undefined ? undefined : ledgerWriteRefusal(`${folder}/`, true);
}

/** A path with its links resolved, by its folder where it stands nowhere itself yet. */
function resolvedPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(resolvedPath(parent), basename(path));
  }
}

/** A path from a folder, `/`-separated, or undefined where it lies outside it. */
function within(folder: string, absolute: string): string | undefined {
  const from = relative(resolvedPath(folder), resolvedPath(absolute));
  if (from === "" || from.startsWith("..") || isAbsolute(from)) return undefined;
  return from.split(sep).join("/");
}

/**
 * A write's path in this checkout's records folder, from the folder (J-249,
 * ruling 24): the homes gain the folder whole.
 * @param root the code checkout's root
 * @param absolute the written path
 * @returns the path in the folder, or undefined where it lies outside it
 */
export function inRecords(root: string, absolute: string): string | undefined {
  const here = recordsHere(root);
  if (here === undefined) return undefined;
  const own = within(here.folder, absolute);
  if (own !== undefined) return own;
  const other = within(storeFolderPath(here.store, "records"), absolute);
  const name = other?.split("/")[0];
  // A worktree ground's folder is the session's to write too: the checkout nested under this one (J-249, rulings 11 and 12).
  return name !== undefined && nestedCheckout(root, checkoutPaths(here.store)[name])
    ? other?.split("/").slice(1).join("/")
    : undefined;
}

/**
 * Whether a written path lies in the working files of the store's local
 * folder (J-250, ruling 21): the change's own folder while a change is open,
 * any change's while none is, so a record can still be opened.
 * @param root the code checkout's root
 * @param absolute the written path
 * @param change the open change's id, or undefined while none is open
 * @returns true inside the working folder
 */
export function inWorkFolder(root: string, absolute: string, change: string | undefined): boolean {
  const from = within(localPath(root, "work"), absolute);
  if (from === undefined) return false;
  return change === undefined || from === change || from.startsWith(`${change}/`);
}

/** The store's map of checkout names to the path that last used each, read loose. */
function checkoutPaths(store: string): Readonly<Record<string, string>> {
  try {
    const read = z
      .record(z.string(), z.string())
      .safeParse(JSON.parse(readFileSync(storeFolderPath(store, "checkouts"), "utf8")));
    return read.success ? read.data : {};
  } catch {
    return {};
  }
}

/** Whether a checkout's path lies under the session's root, as a worktree ground's does. */
function nestedCheckout(root: string, path: string | undefined): boolean {
  return path !== undefined && within(root, path) !== undefined;
}

/**
 * The checkout a path in the session's tree belongs to: a worktree nested
 * under the session's root where one holds it, its `.git` file standing on
 * the way up, else the session's own.
 * @param root the session's root
 * @param absolute the path
 * @returns the checkout's root
 */
function checkoutHolding(root: string, absolute: string): string {
  let at = dirname(absolute);
  while (within(root, at) !== undefined) {
    if (existsSync(join(at, ".git"))) return at;
    const up = dirname(at);
    if (up === at) break;
    at = up;
  }
  return root;
}

/**
 * The refusal of a write to a record's old place in the project, its
 * ledger but the guide, its plans and its visuals, or into another
 * checkout's records folder, naming this checkout's folder (J-249, ruling
 * 24; N-77, section 13, statement 4). A worktree nested under the session,
 * a worktree ground, is a checkout of its own: its old places name its
 * folder, and its folder is the session's to write.
 * @param session the session's code checkout's root
 * @param absolute the written path
 * @returns the refusal's line, or undefined
 */
function recordsPlaceRefusal(session: string, absolute: string): string | undefined {
  // A path in a worktree nested under the session is that checkout's, with its own records folder.
  const root =
    within(session, absolute) === undefined ? session : checkoutHolding(session, absolute);
  const here = recordsHere(root);
  const folder = here?.folder ?? "the records folder greenline status builds";
  const project = within(root, absolute);
  if (project !== undefined) {
    const old = PROJECT_RECORDS.find(
      (place) => project === place || project.startsWith(`${place}/`),
    );
    if (old !== undefined) {
      const rest = project.slice(old.length).replace(/^\//, "");
      const place = old.slice(old.lastIndexOf("/") + 1);
      const right = here === undefined ? folder : join(here.folder, place, rest);
      return `a record lives in this checkout's records folder, outside the project, so ${project} is not written: write ${right} in its place, the folder greenline status names; records-folder`;
    }
    // The working files stand in the store's local folder since J-250 (ruling 21), and no greenline folder in the project.
    if (project === PROJECT_WORKING || project.startsWith(`${PROJECT_WORKING}/`)) {
      const rest = project.slice(PROJECT_WORKING.length).replace(/^\//, "");
      return `the working files live in the store's local folder, outside the project, so ${project} is not written: write ${join(localPath(root, "work"), rest)} in its place, the working folder greenline status names; records-folder`;
    }
    if (project === STORE.folder || project.startsWith(`${STORE.folder}/`))
      return `no greenline folder stands in the project since 0.3.0, so ${project} is not written: a record goes in ${folder}, the records folder greenline status names, and a working file in ${localPath(root, "work")}; records-folder`;
  }
  if (here === undefined) return undefined;
  const other = within(storeFolderPath(here.store, "records"), absolute);
  if (other === undefined || other.split("/")[0] === here.name) return undefined;
  if (nestedCheckout(session, checkoutPaths(here.store)[other.split("/")[0] ?? ""]))
    return undefined;
  return `${absolute} lies in another checkout's records folder, which this session never writes: this checkout's records folder is ${here.folder}, so write ${join(here.folder, other.split("/").slice(1).join("/"))} in its place; records-folder`;
}
/**
 * The refusal of the first write a shell command's words name onto the
 * ledger's machine-written files or of a picture under the ledger (J-173
 * S1): a redirection, tee, a copy or a move onto it, an edit in place, a
 * removal, an interpreter whose script, an argument or a here-document,
 * names it, or a `git restore` or `git checkout --` of it or of a folder
 * holding a change's folder of the visual home (J-227 S1), each resolved
 * through the `cd` steps before it. The words show what the command names;
 * a script kept in a file, or a path a script builds from parts, is beyond
 * them, and the after-tool line names a write into a change's folder they
 * hid.
 * @param text the command's text as the harness reported it
 * @param base the directory it runs in: the harness's own, or the session's
 * @param session the session's repository root
 * @returns the refusal's one line, or undefined
 */
export function ledgerShellRefusalOf(
  text: string,
  base: string,
  session: string,
): string | undefined {
  for (const write of shellWrites(text)) {
    const at = write.dirs.reduce((dir, step) => resolve(dir, step), base);
    const refusal = ledgerRefusalOf(
      write.target,
      isAbsolute(at) ? at : resolve(at),
      session,
      write.how === "a restore",
    );
    if (refusal !== undefined)
      return `\`${write.command.length > 80 ? `${write.command.slice(0, 77)}...` : write.command}\` writes by ${write.how}: ${refusal}`;
  }
  return undefined;
}

/** The words every record holds: a line lifts only where each record holds it. */
function mergedWords(all: readonly (GuardWords | undefined)[]): GuardWords {
  const every = (line: keyof GuardWords): string | undefined =>
    all.every((words) => words?.[line] !== undefined) ? (all[0]?.[line] ?? undefined) : undefined;
  return { discard: every("discard"), rebase: every("rebase"), landing: every("landing") };
}
