import { h, type ComponentChild } from "preact";
import type {
  BindingsDocument,
  BoundCommitView,
  ChangeBindingsView,
  StateTally,
} from "../../../core/inspector/documents.ts";
import { pathOf } from "./addresses.ts";
import { isStatic } from "./location.ts";
import {
  holderWords,
  landedDetail,
  STATE_MEANING,
  STATES,
  StateTallyLine,
  tallyEntries,
} from "./origin.ts";
import {
  Callout,
  Empty,
  Group,
  ListBox,
  ListSummary,
  RecordLink,
  SectionHead,
  StateWord,
  when,
} from "./ui.ts";

/*
 * The Bindings view (J-256, ruling 13), a tab of Changes at `/bindings`, a
 * change's own at `/bindings/<id>`: every change of this checkout's twin
 * with its commits, each commit with its state in the one vocabulary and
 * the record commit it is tied to, then from each record commit back to the
 * code commits tied to it, and the change's landing. What each of the five
 * states means stands above the list.
 */

/** The five states summed over the changes shown. */
function totals(changes: readonly ChangeBindingsView[]): StateTally {
  const sum = { bound: 0, late: 0, guess: 0, raw: 0, loose: 0 };
  for (const change of changes) for (const state of STATES) sum[state] += change.counts[state];
  return sum;
}

/** One code commit with its state and the record commit it is tied to. */
export function BoundCommitRow(props: { readonly commit: BoundCommitView }): ComponentChild {
  const commit = props.commit;
  return h(
    "li",
    {
      class: "row bound-commit",
      "data-component": "BoundCommitRow",
      "data-state": commit.state,
      "data-item": "",
      tabIndex: -1,
    },
    h("span", { class: "mono", title: commit.hash }, commit.hash.slice(0, 7)),
    h("span", { class: "name" }, commit.subject ?? "its subject does not read"),
    h("span", { title: STATE_MEANING[commit.state] }, h(StateWord, { word: commit.state })),
    h(
      "span",
      { class: "meta" },
      commit.record === null
        ? "no record commit"
        : [
            commit.state === "loose" ? "names " : "record ",
            h("span", { class: "mono", title: commit.record }, commit.record.slice(0, 7)),
          ],
      commit.date === null ? "" : `, ${when(commit.date)}`,
    ),
  );
}

/** One change's commits, then each record commit with the code commits tied to it, and its landing. */
export function ChangeBindings(props: {
  readonly change: ChangeBindingsView;
  readonly open?: boolean | undefined;
}): ComponentChild {
  const change = props.change;
  return h(
    Group,
    {
      id: `bindings-${change.change.id}`,
      title: h(RecordLink, {
        kind: "change",
        id: change.change.id,
        href: change.change.address,
        named: change.change,
      }),
      count: change.commits.length,
      tally: tallyEntries(change.counts),
      open: props.open,
      flat: false,
      anchor: change.change.id,
      component: "ChangeBindings",
    },
    change.landed === null
      ? null
      : h(
          "p",
          { class: "meta landed-line" },
          h(StateWord, { word: "landed" }),
          landedDetail(change.landed),
        ),
    change.commits.length === 0
      ? h(Empty, { title: "No commit of this change stands on a local branch." })
      : h(
          "ul",
          { class: "rows" },
          change.commits.map((commit) => h(BoundCommitRow, { key: commit.hash, commit })),
        ),
    change.records.length === 0
      ? null
      : h(
          "div",
          { class: "by-record", "data-component": "RecordCommits" },
          h("h3", null, "From a record commit back to its commits"),
          h(
            "ul",
            { class: "rows" },
            change.records.map((record) =>
              h(
                "li",
                { class: "row", key: record.record },
                h("span", { class: "mono", title: record.record }, record.record.slice(0, 7)),
                h(
                  "span",
                  { class: "meta" },
                  record.commits.map((hash, at) => [
                    at === 0 ? "" : ", ",
                    h("span", { class: "mono", title: hash }, hash.slice(0, 7)),
                  ]),
                ),
              ),
            ),
          ),
        ),
  );
}

/** What each of the five states means, in the practice's words. */
export function StatesLegend(): ComponentChild {
  return h(
    "dl",
    { class: "states-legend", "data-component": "StatesLegend" },
    STATES.map((state) => [
      h("dt", { key: `${state}-word` }, h(StateWord, { word: state })),
      h("dd", { key: `${state}-means` }, STATE_MEANING[state]),
    ]),
  );
}

/**
 * The Bindings view's body: the summary, the states' meanings and every
 * change with its commits; the change the address names open first.
 */
export function BindingsView(props: {
  readonly document: BindingsDocument;
  readonly focus: string | null;
}): ComponentChild {
  const document = props.document;
  if (document.unavailable !== null)
    return h(Callout, null, `The ledger cannot be read: ${document.unavailable}`);
  const changes =
    props.focus === null
      ? document.changes
      : [
          ...document.changes.filter((change) => change.change.id === props.focus),
          ...document.changes.filter((change) => change.change.id !== props.focus),
        ];
  return h(
    "div",
    { "data-component": "BindingsView" },
    document.twin === null
      ? null
      : h(
          "p",
          { class: "meta" },
          "This checkout's twin ",
          h("span", { class: "mono" }, document.twin.name),
          `, held by ${holderWords(document.twin.holder)}.`,
        ),
    // A static export reads this twin and main alone (ruling 9), so it can name no pair left unmerged.
    isStatic()
      ? h(
          "p",
          { class: "meta" },
          "A static export reads this twin and main alone, so it names no pair of twins left unmerged; greenline status in the checkout names any.",
        )
      : null,
    document.unmerged.map((note) =>
      h(
        Callout,
        { key: note.with },
        "This twin and ",
        h("span", { class: "mono" }, note.with),
        ` are left unmerged: both changed ${note.files.join(", ")}; greenline status names the step that settles them.`,
      ),
    ),
    h(ListSummary, {
      count: changes.length,
      noun: "change with commits",
      nouns: "changes with commits",
      states: tallyEntries(totals(changes)),
      more:
        document.bare === 0
          ? undefined
          : `${String(document.bare)} more with no commit and no landing`,
    }),
    h(StatesLegend, null),
    h(SectionHead, { title: "Each change's commits", count: changes.length }),
    changes.length === 0
      ? h(Empty, {
          title:
            "No change holds a commit yet. A commit made while a change is open is bound to it here.",
        })
      : h(
          ListBox,
          { label: "The changes' commits" },
          changes.map((change) =>
            h(ChangeBindings, {
              key: change.change.id,
              change,
              open: props.focus === null ? undefined : change.change.id === props.focus,
            }),
          ),
        ),
  );
}

/** The change's bindings tally on its page, linking its Bindings. */
export function BindingsLink(props: {
  readonly change: string;
  readonly counts: StateTally;
  readonly landed: ChangeBindingsView["landed"];
}): ComponentChild {
  return h(
    "a",
    {
      href: pathOf({ page: "bindings", change: props.change }),
      class: "bindings-link",
      "data-component": "BindingsLink",
    },
    // The binder counts every commit of the change's branch by its state, beyond the commits the change holds (J-256, ruling 11).
    h("span", { class: "meta" }, "The commits of its branch, by binding: "),
    h(StateTallyLine, { counts: props.counts, landed: props.landed }),
  );
}
