import { h, type ComponentChild } from "preact";
import type {
  BindingView,
  CommitStateName,
  ItemAuthor,
  LandingView,
  Origin,
  StateTally,
  TwinHolderView,
} from "../../../core/inspector/documents.ts";
import { personWords as namedPerson } from "../../../core/inspector/person-words.ts";
import { StateWord, when } from "./ui.ts";

/*
 * The four fields as a page shows them (J-256, ruling 11): who wrote an
 * item, or that the record names none; its branch; the twin it is on and
 * who holds it, a person and a clone; and a commit's state, or a change's
 * commits counted by state with its landing. Every state is a word with its
 * mark, in the one vocabulary.
 */

/** The five states in the order a page names them. */
export const STATES: readonly CommitStateName[] = ["bound", "late", "guess", "raw", "loose"];

/** What each of the five states says. */
export interface StateMeanings {
  readonly bound: string;
  readonly late: string;
  readonly guess: string;
  readonly raw: string;
  readonly loose: string;
}

/** What each state says, in the practice's words. */
export const STATE_MEANING: StateMeanings = {
  bound: "bound by the binder's record commit at the commit itself",
  late: "bound at a later greenline command, with no trailer",
  guess: "tied by its branch and its time; greenline bind confirms it",
  raw: "no binding ties it, which is legal; greenline bind ties it",
  loose: "it names a record commit this store does not hold yet; the twin's fetch brings it",
};

/**
 * A person as the records name them, in the one way the product writes
 * one (`personWords` in `src/core/inspector/person-words.ts`, which the
 * core's `src/core/others.ts` shares; J-256, ruling 12): the handle
 * with git's name beside it, or git's name with no handle claimed.
 * @param person the handle and the name
 * @returns the words
 */
export function personWords(person: {
  readonly handle: string | null;
  readonly name: string | null;
}): string {
  return namedPerson({ handle: person.handle ?? undefined, name: person.name ?? undefined });
}

/**
 * Who wrote an item, or that the record names none.
 * @param author the author
 * @returns the words
 */
export function authorWords(author: ItemAuthor | null): string {
  if (author === null) return "not recorded";
  const person = personWords(author);
  return author.agent === null ? person : `${person}, through ${author.agent}`;
}

/**
 * Who holds a twin: this checkout, the checkout of this machine that holds
 * the branch's twin, or another person and their clone; never a path.
 * @param holder the holder
 * @returns the words
 */
export function holderWords(holder: TwinHolderView): string {
  switch (holder.whose) {
    case "this-checkout":
      return `this checkout, ${holder.clone}`;
    case "another-checkout":
      return `the checkout ${holder.clone} of this machine, so this checkout writes on its holding twin`;
    case "another-person":
      return `${personWords(holder)}, from the clone ${holder.clone}`;
  }
}

/** The states a tally holds, each with its count, in their order. */
export function tallyEntries(counts: StateTally): readonly (readonly [CommitStateName, number])[] {
  return STATES.map((state) => [state, counts[state]] as const);
}

/**
 * A landing's facts after its word: the landed commit and how it was found.
 * @param landed the landing
 * @returns the words
 */
export function landedDetail(landed: LandingView): string {
  const commit = landed.commit === null ? "" : ` as ${landed.commit.slice(0, 7)}`;
  const how =
    landed.how === null
      ? ""
      : landed.how === "records"
        ? ", its records alone, with no code commit"
        : `, found by ${landed.how === "word" ? "the owner's word" : `its ${landed.how}`}`;
  return `${commit}${how}, ${when(landed.at)}`;
}

/** A change's commits counted by state, each count with its word, and its landing. */
export function StateTallyLine(props: {
  readonly counts: StateTally;
  readonly landed: LandingView | null;
}): ComponentChild {
  const held = tallyEntries(props.counts).filter(([, count]) => count > 0);
  return h(
    "span",
    { class: "state-tally", "data-component": "StateTallyLine" },
    held.length === 0
      ? h("span", { class: "meta" }, "no commit yet")
      : held.map(([state, count]) =>
          h("span", { class: "summary-state" }, String(count), " ", h(StateWord, { word: state })),
        ),
    props.landed === null
      ? null
      : [
          " ",
          h(StateWord, { word: "landed" }),
          h("span", { class: "meta" }, landedDetail(props.landed)),
        ],
  );
}

/** A binding state: a commit's word, or a change's tally. */
function BindingWords(props: { readonly binding: BindingView }): ComponentChild {
  const binding = props.binding;
  return binding.kind === "commit"
    ? h(
        "span",
        { title: STATE_MEANING[binding.state] },
        h(StateWord, { word: binding.state }),
        binding.record === null
          ? null
          : h(
              "span",
              { class: "mono meta", title: binding.record },
              ` record ${binding.record.slice(0, 7)}`,
            ),
      )
    : h(StateTallyLine, { counts: binding.counts, landed: binding.landed });
}

/**
 * An item's four fields as one line (J-256, ruling 11): by whom, on which
 * branch, on which twin and held by whom, and its binding state where it has one.
 */
export function OriginLine(props: { readonly origin: Origin }): ComponentChild {
  const { author, branch, twin, binding } = props.origin;
  return h(
    "p",
    { class: "origin-line meta", "data-component": "OriginLine" },
    h(
      "span",
      { "data-field": "author" },
      "by ",
      author === null ? h(StateWord, { word: "not recorded" }) : authorWords(author),
    ),
    branch === null
      ? null
      : h("span", { "data-field": "branch" }, "on ", h("span", { class: "mono" }, branch)),
    twin === null
      ? null
      : h(
          "span",
          { "data-field": "twin" },
          "twin ",
          h("span", { class: "mono" }, twin.name),
          `, held by ${holderWords(twin.holder)}`,
        ),
    binding === null ? null : h("span", { "data-field": "binding" }, h(BindingWords, { binding })),
  );
}
