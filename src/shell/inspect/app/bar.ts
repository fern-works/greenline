import { h, type ComponentChild } from "preact";
import type { PictureAge } from "../../../core/inspector/documents.ts";
import { VIEWS, type ViewEntry, type ViewName } from "./addresses.ts";
import { ageWords } from "./people.ts";
import { exportHolds, isStatic, rootData } from "./location.ts";
import { Icon, type LiveReading } from "./ui.ts";

/*
 * The bar's parts (J-164 S1): the five places as words above 768 px and as
 * a foot bar of five below it, each an icon over its word with the place lit
 * in ink on the accent's top edge, Interface only where the workspace has an
 * app, the read age as a dot with its words, and beside it the picture's
 * age, the store's last fetch of the other people's twins (J-256, ruling
 * 14). The shell draws them; the catalogue draws them from fixtures.
 */

/** How long the picture of the other twins stays fresh, as a turn's start reads it (N-77, section 15, statement 1). */
const PICTURE_FRESH_MS = 10 * 60 * 1000;

/** The picture's state: none taken, fresh within ten minutes, or older. */
function pictureState(picture: PictureAge, at: Date): "none" | "fresh" | "old" {
  if (picture.fetched === null) return "none";
  return at.getTime() - Date.parse(picture.fetched) <= PICTURE_FRESH_MS ? "fresh" : "old";
}

/**
 * The picture's age in the bar (ruling 14): when the store last fetched the
 * other twins, as the status says it, or that there is no picture where it
 * names no remote or never fetched. The page's own read age stays beside it.
 */
export function PictureDot(props: {
  readonly picture: PictureAge;
  readonly at: Date;
}): ComponentChild {
  const state = pictureState(props.picture, props.at);
  const words =
    props.picture.fetched === null
      ? "No picture"
      : `Picture ${ageWords(props.picture.fetched, props.at)}`;
  return h(
    "a",
    {
      class: "live picture-age",
      href: "/people",
      "data-picture": state,
      "data-component": "PictureAge",
      title: !props.picture.remote
        ? "No picture of the other people: the store names no artifacts remote."
        : props.picture.fetched === null
          ? "No picture of the other people yet: the store has not fetched the artifacts remote."
          : `The other people's twins as fetched ${ageWords(props.picture.fetched, props.at)}.`,
    },
    h("span", { class: "live-words" }, words),
  );
}

/**
 * The places the bar shows: every one, Interface only where the workspace
 * has an app or the page is one of its own.
 * @param hasApp whether the workspace has an app, undefined while it is read
 * @param current the place lit
 * @returns the places
 */
export function placesShown(
  hasApp: boolean | undefined,
  current: ViewName | "catalogue" | undefined,
): readonly ViewEntry[] {
  // A static export holds the places of the records alone; the practice and the interface stay with the viewer (J-256, ruling 9).
  if (isStatic()) return VIEWS.filter((view) => exportHolds(view.path));
  return VIEWS.filter(
    (view) => view.name !== "interface" || hasApp !== false || current === "interface",
  );
}

/** When a static export was written, which the export marks on the page's root element. */
function exportedAt(): string | undefined {
  return rootData()?.["exported"];
}

/** A static export's age in the bar, in place of the read age: when it was written, read only. */
export function ExportedDot(): ComponentChild {
  const at = exportedAt();
  return h(
    "span",
    { class: "live", "data-live": "behind", "data-component": "ExportedDot" },
    h(
      "span",
      { class: "live-words" },
      at === undefined ? "Exported" : `Exported ${at.slice(0, 10)}`,
    ),
  );
}

/** One place as a link: its word, with its icon over it in the foot bar. */
function PlaceLink(props: {
  readonly view: ViewEntry;
  readonly current: ViewName | "catalogue" | undefined;
  readonly icon: boolean;
}): ComponentChild {
  const { view } = props;
  return h(
    "a",
    {
      href: view.path,
      "aria-current": props.current === view.name ? "page" : undefined,
      title: `g ${view.key}`,
      "data-place": view.name,
    },
    props.icon ? h(Icon, { name: view.name }) : null,
    h("span", null, view.label),
  );
}

/** The places as words in the bar, above 768 px. */
export function PlaceLinks(props: {
  readonly places: readonly ViewEntry[];
  readonly current: ViewName | "catalogue" | undefined;
}): ComponentChild {
  return h(
    "nav",
    { class: "views", "aria-label": "Places", "data-component": "PlaceLinks" },
    props.places.map((view) => h(PlaceLink, { view, current: props.current, icon: false })),
  );
}

/**
 * The foot bar below 768 px: a cell per place, 56 px over the safe area, an
 * icon over an 11 px word, the place lit in ink with the accent's top edge.
 * The catalogue draws it in place, where the page's own stays fixed.
 */
export function FootBar(props: {
  readonly places: readonly ViewEntry[];
  readonly current: ViewName | "catalogue" | undefined;
  readonly inPlace?: boolean;
}): ComponentChild {
  return h(
    "nav",
    {
      class: props.inPlace === true ? "foot-bar in-place" : "foot-bar",
      "aria-label": "Places",
      "data-component": "FootBar",
      style: `--places: ${String(props.places.length)}`,
    },
    props.places.map((view) => h(PlaceLink, { view, current: props.current, icon: true })),
  );
}

/** The read age: a dot in the state's tone with its words, Live, Read 3 min ago or Stopped. */
export function LiveDot(props: {
  readonly live: LiveReading;
  readonly readAt: Date;
}): ComponentChild {
  return h(
    "span",
    {
      class: "live",
      "data-live": props.live.state,
      "data-component": "LiveDot",
      "aria-live": "polite",
      title: `Read at ${props.readAt.toTimeString().slice(0, 8)}; the page reads again on Reload, on r and when its window regains focus.`,
    },
    h("span", { class: "live-words" }, props.live.words),
  );
}
