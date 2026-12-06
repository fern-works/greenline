import type {
  BindingsDocument,
  BoundCommitView,
  ChangeBindingsView,
  RecordCommitView,
  Unread,
} from "../../core/inspector/documents.ts";
import { INSPECT_SCHEMA } from "../../core/inspector/contract.ts";
import type { CliEnvironment } from "../cli/command-environment.ts";
import { bindingsOnce, readChanges, type CommitLog } from "./ledger.ts";
import { changePaths, commitBinding, landingOf, originsOf, tallyOf } from "./origins.ts";
import { twinShown } from "../../core/store.ts";
import { recordsHere } from "../store.ts";
import { unmergedTwins } from "../unmerged.ts";

/*
 * The Bindings view's document (J-256, ruling 13): every change of this
 * checkout's twin that holds a commit or a landing, each commit with its
 * state and the record commit it is tied to, as the binder gives them
 * (`changeBindings`), and from each record commit back to the code commits
 * tied to it. A change with neither is counted, not listed.
 */

/**
 * The record commits of a change's commits, each with the code commits tied
 * to it, the first tied first.
 * @param commits the change's commits, newest first
 * @returns the record commits
 */
function recordsOf(commits: readonly BoundCommitView[]): readonly RecordCommitView[] {
  const byRecord = new Map<string, string[]>();
  for (const commit of [...commits].reverse()) {
    if (commit.record === null) continue;
    byRecord.set(commit.record, [...(byRecord.get(commit.record) ?? []), commit.hash]);
  }
  return [...byRecord].map(([record, tied]) => ({ record, commits: tied }));
}

/**
 * The Bindings view's document.
 * @param root the code checkout's root
 * @param env the environment it reads under
 * @param today the date the list's ages are counted to
 * @param log the subject and date of each commit
 * @returns the document
 */
export function bindingsDocument(
  root: string,
  env: CliEnvironment,
  today: Date,
  log: CommitLog,
): Unread<BindingsDocument> {
  const origins = originsOf(root);
  const here = recordsHere(root);
  const waits =
    here === undefined || origins.twin === null
      ? []
      : (unmergedTwins(here.store)[origins.twin.name] ?? []);
  const envelope = {
    schema: INSPECT_SCHEMA,
    kind: "bindings",
    branch: origins.branch,
    twin: origins.twin,
    unmerged: waits.map((note) => ({ with: twinShown(note.with), files: note.files, by: note.by })),
  } as const;
  const { list } = readChanges(root, env, today);
  if (list.unavailable !== null)
    return { ...envelope, changes: [], bare: 0, unavailable: list.unavailable };
  const bound = bindingsOnce(
    root,
    origins,
    list.changes.map((change) => change.id),
  );
  const logged = log([...bound.values()].flatMap((each) => each.commits.map((c) => c.commit.hash)));
  const changes: ChangeBindingsView[] = [];
  let bare = 0;
  for (const change of list.changes) {
    const bindings = bound.get(change.id);
    if (
      bindings === undefined ||
      (bindings.commits.length === 0 && bindings.landed === undefined)
    ) {
      bare += 1;
      continue;
    }
    const commits = bindings.commits.map((each): BoundCommitView => {
      const found = logged.get(each.commit.hash);
      return {
        hash: each.commit.hash,
        subject: found?.subject ?? null,
        date: found?.date ?? null,
        state: each.state.state,
        change:
          each.state.state === "raw" || each.state.state === "loose" ? null : each.state.change,
        record: each.record,
        origin: origins.of(changePaths(change.id), commitBinding(each.state, each.record)),
      };
    });
    changes.push({
      change: change.ref,
      state: change.state,
      counts: tallyOf(bindings),
      landed: landingOf(bindings),
      commits,
      records: recordsOf(commits),
      origin: origins.change(change.id, bindings),
    });
  }
  return { ...envelope, changes, bare, unavailable: null };
}
