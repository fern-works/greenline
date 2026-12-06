import { rmSync } from "node:fs";
import { err, ok, type Result } from "../commons/result.ts";
import {
  lineById,
  RECORD_TRAILER_KEY,
  type BindingEvent,
  type BindingLine,
} from "../core/binding.ts";
import type { Manifest } from "../core/manifest.ts";
import { ARTIFACTS_REMOTE, FETCHED_PREFIX } from "../core/remote.ts";
import { settleStep } from "../core/mirror.ts";
import { unmergedTwins } from "./unmerged.ts";
import { twinShown } from "../core/store.ts";
import { noteAppended, refreshedTable } from "./bindings.ts";
import { readGit } from "./code-tree.ts";
import {
  fetchRemote,
  mergeRemoteMain,
  PERSONAL_REFUSAL,
  RemoteRefused,
  standingStoreOf,
  transportRun,
} from "./remote.ts";
import { admitsBy, carriesKept, heldRecords, levelOfCheckout } from "./transport.ts";
import { keepRedaction, redactedHistory, redactedWords, redactionNote } from "./redactions.ts";
import { installLayoutOf } from "./personal.ts";
import {
  artifactsAt,
  folderTwinOf,
  gitFirstLine,
  recordsHere,
  refValueOf,
  storeFolderPath,
  storeRemoteOf,
  type GitRun,
} from "./store.ts";
import { appendBindings, catchUpFolder, commitOnMain, withWriterLock } from "./writer.ts";

/*
 * `greenline redact` (J-254, rulings 7 and 27; N-77, section 12, statement
 * 6): a path written by mistake, a secret, removed from one twin's history
 * before that twin lands, each commit the twin holds that `main` lacks
 * rebuilt without it, its author, its date and its message kept; on the
 * owner's word in the command, sent over the old twin on the artifacts
 * remote with a lease on the old tip, the one push greenline ever makes
 * that is not a fast-forward; a note on `main` that it happened; and each
 * code commit whose record trailer named a rewritten record commit bound
 * again by its change's id. A path `main` already holds is refused in one
 * line: its history is never rewritten, so the secret is rotated instead.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** What a redaction did. */
export interface Redacted {
  readonly twin: string;
  readonly path: string;
  readonly old: string;
  readonly next: string;
  readonly rewritten: number;
  readonly sent: "sent" | "kept" | "held" | "refused";
  readonly words?: string | undefined;
  readonly rebound: number;
}

/** Whether a commit's tree holds a path, a file or a folder. */
function holdsPath(store: string, commit: string, path: string): boolean {
  try {
    return (
      artifactsAt(store)
        .text(["ls-tree", "-r", "--name-only", commit, "--", path], QUIET)
        .trim() !== ""
    );
  } catch {
    return false;
  }
}

/** A commit's tree without a path, built through an index of its own. */
function treeWithout(store: string, commit: string, path: string, index: string): string {
  const git = artifactsAt(store);
  const indexed = { ...QUIET, env: { ...process.env, GIT_INDEX_FILE: index } };
  git.text(["read-tree", commit], indexed);
  const listed = git
    .text(["ls-tree", "-r", "-z", "--name-only", commit, "--", path], QUIET)
    .split("\0")
    .filter((file) => file !== "");
  // Each path's removal, as the writer lays one, which git takes with no work tree.
  if (listed.length > 0)
    git.text(["update-index", "--index-info"], {
      ...indexed,
      input: `${listed.map((file) => `0 ${"0".repeat(40)}\t${file}`).join("\n")}\n`,
    });
  return git.text(["write-tree"], indexed).trim();
}

/**
 * Redact a path from one twin's history (rulings 7 and 27).
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param path the path in the artifacts' tree
 * @param twin the twin, this checkout's where none is named
 * @param send the owner's word in the command to send the rewrite over the old twin
 * @returns what it did, or the one line that says why not
 */
export function redactPath(
  root: string,
  manifest: Manifest,
  path: string,
  twin: string | undefined,
  send: boolean,
  modes?: () => readonly string[] | undefined,
): Result<Redacted, RemoteRefused> {
  const store = standingStoreOf(root, manifest);
  const here = recordsHere(root);
  if (store === undefined)
    return err(new RemoteRefused("this install has no store yet; 'greenline status' builds it"));
  const name = twin ?? (here === undefined ? undefined : folderTwinOf(store, here.name));
  if (name === undefined || name === "main" || !name.startsWith("twin/"))
    return err(
      new RemoteRefused(
        `redact rewrites one twin, twin/<branch>, before its landing, and ${name ?? "this checkout's twin"} is none: main's history is never rewritten, so rotate the secret`,
      ),
    );
  const old = refValueOf(store, `refs/heads/${name}`);
  const main = refValueOf(store, "refs/heads/main");
  if (old === undefined || main === undefined)
    return err(new RemoteRefused(`${name} does not stand in the store`));
  const git = artifactsAt(store);
  // The remote's main is read first: a path another machine landed there is no twin's to rewrite (ruling 35).
  if (storeRemoteOf(store, ARTIFACTS_REMOTE) !== undefined) {
    fetchRemote(store);
    const remoteMain = refValueOf(store, `${FETCHED_PREFIX}main`);
    if (
      remoteMain !== undefined &&
      git.text(["log", "--format=%H", "-1", remoteMain, "--", path], QUIET).trim() !== ""
    )
      return err(
        new RemoteRefused(
          `the artifacts remote's main already holds ${path}, and its history is never rewritten; rotate the secret, since everyone who fetched main has it`,
        ),
      );
  }
  const onMain = git.text(["log", "--format=%H", "-1", main, "--", path], QUIET).trim();
  if (onMain !== "")
    return err(
      new RemoteRefused(
        `main already holds ${path}, and its history is never rewritten; rotate the secret, since everyone who fetched main has it`,
      ),
    );
  const commits = git
    .text(["rev-list", "--reverse", "--topo-order", old, "--not", main, "--"], QUIET)
    .split("\n")
    .filter((line) => line !== "");
  if (commits.length === 0)
    return err(
      new RemoteRefused(`${name} holds nothing main lacks: it has landed, so rotate the secret`),
    );
  // The first commit the redaction rewrites for the path: any history that holds it is redacted history (ruling 35).
  const first = commits.find((commit) => holdsPath(store, commit, path));
  if (first === undefined)
    return err(new RemoteRefused(`${name} holds no ${path} in any commit main lacks`));
  const done = withWriterLock(store, (held): Result<Redacted, RemoteRefused> => {
    const index = storeFolderPath(store, "index") + `-redact-${String(process.pid)}`;
    const mapped = new Map<string, string>();
    try {
      for (const commit of commits) {
        const body = git.text(["cat-file", "commit", commit], QUIET);
        const [head = "", ...message] = body.split("\n\n");
        const tree = treeWithout(store, commit, path, index);
        const lines = head
          .split("\n")
          .map((line) => {
            if (line.startsWith("tree ")) return `tree ${tree}`;
            const parent = /^parent ([0-9a-f]+)$/.exec(line)?.[1];
            return parent === undefined ? line : `parent ${mapped.get(parent) ?? parent}`;
          })
          // A signature over the old bytes no longer holds.
          .filter((line) => !line.startsWith("gpgsig") && !line.startsWith(" "));
        const rebuilt = git
          .text(["hash-object", "-t", "commit", "-w", "--stdin"], {
            ...QUIET,
            input: [lines.join("\n"), ...message].join("\n\n"),
          })
          .trim();
        mapped.set(commit, rebuilt);
      }
    } catch (error) {
      return err(new RemoteRefused(gitFirstLine(error instanceof Error ? error : String(error))));
    } finally {
      rmSync(index, { force: true });
    }
    const next = mapped.get(commits.at(-1) ?? "") ?? old;
    try {
      git.text(["update-ref", `refs/heads/${name}`, next, old], QUIET);
    } catch {
      return err(new RemoteRefused(`${name} moved while it was rewritten; redact again`));
    }
    keepRedaction(store, { first, old, next, path, twin: name });
    if (here !== undefined && folderTwinOf(store, here.name) === name) catchUpFolder(here);
    const rebound = rebindByChange(held, root, name, mapped);
    return ok({
      twin: name,
      path,
      old,
      next,
      rewritten: commits.length,
      sent: "kept" as const,
      rebound,
    });
  });
  if (done._tag === "err") return err(new RemoteRefused(done.error.message));
  if (done.value._tag === "err") return done.value;
  const redacted = done.value.value;
  commitOnMain(
    store,
    [redactionNote({ first, old: redacted.old, next: redacted.next, path, twin: redacted.twin })],
    `greenline: ${path} redacted from ${twinShown(redacted.twin)}`,
  );
  if (!send || storeRemoteOf(store, ARTIFACTS_REMOTE) === undefined) return ok(redacted);
  // A personal install never sends to the team's remote (ruling 21; the falsifier's finding 6).
  if (installLayoutOf(root) === "personal")
    return ok({ ...redacted, sent: "refused" as const, words: PERSONAL_REFUSAL });
  // A rewrite goes only over a twin the remote holds, at a level that sends twins (ruling 35).
  const level = levelOfCheckout(root);
  if (level !== "records" && level !== "off")
    return ok({ ...redacted, sent: "refused" as const, words: `the level ${level} sends no twin` });
  if (refValueOf(store, `${FETCHED_PREFIX}${redacted.twin}`) === undefined)
    return ok({
      ...redacted,
      sent: "refused" as const,
      words: `the artifacts remote holds no ${redacted.twin}, and a rewrite is sent only over a twin the remote holds`,
    });
  // The rewrite passes the door a send passes: no record without its owner's yes leaves with it (rulings 3 and 16).
  const lacking = heldRecords(store, redacted.twin, redacted.next, admitsBy(manifest, modes));
  if (lacking.length > 0 || carriesKept(store, redacted.next))
    return ok({
      ...redacted,
      sent: "held" as const,
      words: lacking.length > 0 ? lacking.join(", ") : "history kept from before the first share",
    });
  // The owner's word in the command: the rewrite goes over the old twin, and only over commits it rewrote (the falsifier's finding 4).
  const remote = refValueOf(store, `${FETCHED_PREFIX}${redacted.twin}`);
  if (remote !== undefined && remote !== redacted.old && !ancestorOf(store, remote, redacted.old))
    return ok({
      ...redacted,
      sent: "refused" as const,
      words: `the remote's ${redacted.twin} holds commits this rewrite did not take in; fetch, let the follow take them, and redact again`,
    });
  // The note on main goes in the same act, so every machine reads the redaction (ruling 35).
  const sending = mainToSend(store, manifest, modes);
  if (sending.kind === "held")
    return ok({ ...redacted, sent: "held" as const, words: sending.words });
  try {
    git.text(
      [
        "push",
        "--quiet",
        "--atomic",
        `--force-with-lease=refs/heads/${redacted.twin}:${remote ?? ""}`,
        `--force-with-lease=refs/heads/main:${sending.remote ?? ""}`,
        ARTIFACTS_REMOTE,
        `${redacted.next}:refs/heads/${redacted.twin}`,
        `${sending.tip}:refs/heads/main`,
      ],
      transportRun(),
    );
    return ok({ ...redacted, sent: "sent" });
  } catch (error) {
    return ok({
      ...redacted,
      sent: "refused",
      words: gitFirstLine(error instanceof Error ? error : String(error)),
    });
  }
}

/**
 * Bind again by its change's id each code commit whose record trailer named
 * a record commit the rewrite replaced (N-77, section 12, statement 6): a
 * `rebound` line by the repairer on the rewritten twin, of the prepared
 * line that commit appended, where no line ties the code commit already.
 * @param held proof that the store's lock is held
 * @param root the code checkout's root
 * @param twin the rewritten twin
 * @param mapped each old record commit's new one
 * @param lines the binding lines each old record commit appended, where several old ones became one
 * @returns how many commits were bound again
 */
export function rebindByChange(
  held: { readonly store: string },
  root: string,
  twin: string,
  mapped: ReadonlyMap<string, string>,
  lines?: ReadonlyMap<string, readonly string[]>,
): number {
  if (mapped.size === 0) return 0;
  const read = readGit(root, [
    "log",
    "--all",
    `--format=%H%x00%T%x00%P%x00%(trailers:key=${RECORD_TRAILER_KEY},valueonly,separator=%x1f)`,
  ]);
  if (read._tag === "err") return 0;
  const table = refreshedTable(held.store, held);
  const byId = lineById(table);
  const tied = new Set(
    [...table.lines.values()].flat().flatMap((line) => (line.commit === null ? [] : [line.commit])),
  );
  const events: BindingEvent[] = [];
  for (const entry of read.value.split("\n")) {
    const [hash = "", tree = "", parents = "", records = ""] = entry.split("\0");
    if (!/^[0-9a-f]{40,64}$/.test(hash) || tied.has(hash)) continue;
    const named = records.split("\x1f").map((value) => value.trim());
    const record = named.find((value) => mapped.has(value));
    if (record === undefined) continue;
    const next = mapped.get(record) ?? "";
    // The lines the old record commit appended, where the rewrite laid several in one commit (ruling 32).
    const prepared = (lines?.get(record) ?? table.records.get(next) ?? [])
      .map((id) => byId.get(id))
      .find((line): line is BindingLine => line?.kind === "prepared");
    if (prepared === undefined) continue;
    events.push({
      kind: "rebound",
      change: prepared.change,
      at: new Date().toISOString(),
      by: "repairer",
      branch: prepared.branch,
      tree,
      code: prepared.code,
      parents: parents.split(" ").filter((each) => each !== ""),
      patch: prepared.patch,
      commit: hash,
      of: prepared.id,
      from: null,
    });
  }
  if (events.length === 0) return 0;
  const parent = refValueOf(held.store, `refs/heads/${twin}`) ?? "";
  const appended = appendBindings(held, twin, events, {});
  if (appended._tag === "err") return 0;
  noteAppended(held, parent, appended.value);
  return events.length;
}

/** The `main` a redaction's send carries its note on, or why it is held. */
type MainToSend =
  | { readonly kind: "send"; readonly tip: string; readonly remote: string | undefined }
  | { readonly kind: "held"; readonly words: string };

/**
 * The `main` a redaction's send carries (ruling 35): the store's, the
 * remote's main merged in first where it moved, passing the door a send's
 * `main` passes; held where the two are left unmerged or the door holds it.
 */
function mainToSend(
  store: string,
  manifest: Manifest,
  modes: (() => readonly string[] | undefined) | undefined,
): MainToSend {
  const remote = refValueOf(store, `${FETCHED_PREFIX}main`);
  let tip = refValueOf(store, "refs/heads/main");
  if (tip === undefined) return { kind: "held", words: "the store has no main" };
  if (remote !== undefined && !ancestorOf(store, remote, tip)) {
    mergeRemoteMain(store);
    tip = refValueOf(store, "refs/heads/main") ?? tip;
    if (!ancestorOf(store, remote, tip)) {
      const files =
        (unmergedTwins(store)["main"] ?? []).find((note) => note.with === `${FETCHED_PREFIX}main`)
          ?.files ?? [];
      return {
        kind: "held",
        words: `main is left unmerged with the remote's, so its note cannot go with the rewrite; ${files.length === 0 ? "the status names the step that merges them" : settleStep(files, "main", `${FETCHED_PREFIX}main`, storeFolderPath(store, "repository"))}`,
      };
    }
  }
  const lacking = heldRecords(store, "main", tip, admitsBy(manifest, modes));
  if (lacking.length > 0) return { kind: "held", words: lacking.join(", ") };
  if (carriesKept(store, tip))
    return { kind: "held", words: "main holds history kept from before the first share" };
  const rewritten = redactedHistory(store, tip);
  if (rewritten !== undefined) return { kind: "held", words: redactedWords(rewritten, "main") };
  return { kind: "send", tip, remote };
}

/** Whether one commit of the store is an ancestor of another. */
function ancestorOf(store: string, older: string, newer: string): boolean {
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", older, newer], QUIET);
    return true;
  } catch {
    return false;
  }
}
