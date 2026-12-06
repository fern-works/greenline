import { h, type ComponentChild } from "preact";
import type {
  ClaimView,
  HandleView,
  OtherChangeView,
  PeopleDocument,
  PictureAge,
  UntoldDecisionView,
} from "../../../core/inspector/documents.ts";
import { authorWords, holderWords, personWords } from "./origin.ts";
import { Callout, Empty, ListBox, SectionHead, StateWord, When, plural } from "./ui.ts";

/*
 * The People view (J-256, rulings 8 and 13), a tab of the Desk at `/people`:
 * who holds which branch, by handle, git's name and clone, the claim's
 * files, since when, when this machine last saw it move and whether it is
 * stale; each open change on another person's twin by its id, state, author
 * and date alone; the handles claimed; and the decisions this checkout has
 * not been told. No line of another person's record is shown here, and the
 * view names `greenline show <id>` for reading one.
 */

/** How old the picture of the other people is, or that there is none (ruling 14). */
function pictureWords(picture: PictureAge, at: Date): string {
  if (!picture.remote)
    return "No picture yet: the store names no artifacts remote, so this machine alone is shown.";
  if (picture.fetched === null)
    return "No picture yet: the store has not fetched the artifacts remote; greenline fetch takes one.";
  return `The picture of the other people was taken ${ageWords(picture.fetched, at)}.`;
}

/**
 * An age in words, as the status says one: under a minute, minutes, hours or days ago.
 * @param from an ISO time
 * @param at the time now
 * @returns the words
 */
export function ageWords(from: string, at: Date): string {
  const seconds = Math.max(0, Math.floor((at.getTime() - Date.parse(from)) / 1000));
  if (!Number.isFinite(seconds) || seconds < 60) return "under a minute ago";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${String(hours)} hour${hours === 1 ? "" : "s"} ago`;
  return `${String(Math.floor(hours / 24))} days ago`;
}

/** Another person's twin claim, by its fields. */
export function ClaimRow(props: { readonly claim: ClaimView; readonly at: Date }): ComponentChild {
  const claim = props.claim;
  return h(
    "li",
    {
      class: "row claim-row",
      "data-component": "ClaimRow",
      "data-stale": claim.stale ? "yes" : "no",
      "data-item": "",
      tabIndex: -1,
    },
    h("span", { class: "name" }, holderWords(claim.holder)),
    h("span", null, "holds ", h("span", { class: "mono" }, claim.branch)),
    claim.stale ? h(StateWord, { word: "stale" }) : null,
    h(
      "span",
      { class: "meta" },
      "since ",
      h(When, { iso: claim.since, at: props.at }),
      "; moved here ",
      ageWords(claim.seen, props.at),
    ),
    h(
      "span",
      { class: "meta" },
      claim.files.length === 0 ? "no file" : plural(claim.files.length, "file"),
      claim.files.length === 0 ? "" : ": ",
      claim.files.map((file, index) => [
        index === 0 ? "" : ", ",
        h("span", { class: "mono" }, file),
      ]),
      claim.common.length === 0 ? "" : `; in common with this checkout: ${claim.common.join(", ")}`,
    ),
  );
}

/** An open change on another person's twin: its id, state, author and date, and the command that reads it. */
export function OtherChangeRow(props: {
  readonly change: OtherChangeView;
  readonly at: Date;
}): ComponentChild {
  const change = props.change;
  return h(
    "li",
    { class: "row", "data-component": "OtherChangeRow", "data-item": "", tabIndex: -1 },
    h("span", { class: "mono name" }, change.id),
    h(StateWord, { word: change.state }),
    h("span", null, `by ${authorWords(change.origin.author)}`),
    change.origin.branch === null
      ? null
      : h("span", { class: "meta" }, "on ", h("span", { class: "mono" }, change.origin.branch)),
    h("span", { class: "meta" }, h(When, { iso: change.stamp, at: props.at })),
    h("code", { class: "meta" }, `greenline show ${change.id}`),
  );
}

/** A handle claimed on the artifacts' main. */
export function HandleRow(props: {
  readonly handle: HandleView;
  readonly at: Date;
}): ComponentChild {
  const handle = props.handle;
  return h(
    "li",
    { class: "row", "data-component": "HandleRow", "data-item": "", tabIndex: -1 },
    h("span", { class: "mono name" }, handle.handle),
    h("span", null, handle.name),
    handle.yours ? h("span", { class: "tag" }, "yours") : null,
    h("span", { class: "meta" }, "since ", h(When, { iso: handle.since, at: props.at })),
  );
}

/** A decision the artifacts' main gained that this checkout has not been told. */
export function DecisionRow(props: {
  readonly decision: UntoldDecisionView;
  readonly at: Date;
}): ComponentChild {
  const decision = props.decision;
  return h(
    "li",
    { class: "row", "data-component": "DecisionRow", "data-item": "", tabIndex: -1 },
    h("span", { class: "name" }, decision.entry),
    h("span", null, `by ${authorWords(decision.author)}`),
    h("span", { class: "meta" }, h(When, { iso: decision.at, at: props.at })),
  );
}

/** One section of the view: its head and its rows, or its empty line. */
function Rows(props: {
  readonly title: string;
  readonly count: number;
  readonly empty: string;
  readonly children: ComponentChild;
}): ComponentChild {
  return h(
    "section",
    null,
    h(SectionHead, { title: props.title, count: props.count }),
    props.count === 0
      ? h(Empty, { title: props.empty })
      : h(ListBox, { label: props.title }, h("ul", { class: "rows" }, props.children)),
  );
}

/** The People view's body (ruling 8). */
export function PeopleView(props: {
  readonly document: PeopleDocument;
  readonly at: Date;
}): ComponentChild {
  const document = props.document;
  const at = props.at;
  return h(
    "div",
    { "data-component": "PeopleView" },
    h("p", { class: "meta", "data-component": "PictureLine" }, pictureWords(document.picture, at)),
    h(
      "p",
      { class: "meta", "data-component": "YouLine" },
      document.you.handle === null
        ? `No handle claimed: git's name${document.you.name === null ? "" : `, ${document.you.name},`} stands for you on the records; greenline handle, which you run in your own terminal, claims the forge's login.`
        : `You write as ${personWords(document.you)}${document.you.clone === null ? "" : `, from the clone ${document.you.clone}`}.`,
    ),
    h(
      Callout,
      { quiet: true },
      "Another person's work shows here as fields alone: no line of their records. greenline show <id> prints a record, labelled with its author.",
    ),
    h(Rows, {
      title: "Who holds which branch",
      count: document.claims.length,
      empty: "No twin claim of another person is known to this machine.",
      children: document.claims.map((claim) =>
        h(ClaimRow, { key: `${claim.branch}-${claim.holder.clone}`, claim, at }),
      ),
    }),
    h(Rows, {
      title: "Open changes on other people's twins",
      count: document.changes.length,
      empty: "No open change on another person's twin is known to this machine.",
      children: document.changes.map((change) =>
        h(OtherChangeRow, { key: `${change.origin.branch ?? ""}-${change.id}`, change, at }),
      ),
    }),
    h(Rows, {
      title: "Decisions not yet told",
      count: document.decisions.length,
      empty: "Every decision the artifacts' main gained has been told to this checkout.",
      children: document.decisions.map((decision) =>
        h(DecisionRow, { key: decision.commit + decision.entry, decision, at }),
      ),
    }),
    h(Rows, {
      title: "Handles claimed",
      count: document.handles.length,
      empty: "No handle is claimed on the artifacts' main yet.",
      children: document.handles.map((handle) => h(HandleRow, { key: handle.handle, handle, at })),
    }),
  );
}
