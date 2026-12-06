import { placeOf, viewOf, type Place } from "./addresses.ts";

/*
 * Where the app is (J-256, ruling 9): the address bar's path and query on
 * the inspector's own server, or, in a static export opened from its folder
 * with no server, the same path and query kept after the page's `#`, since a
 * page opened from a folder can change only that part of its address. Every
 * reader and writer of the app's address goes through here.
 */

/** Whether this page is a static export, which the export marks on the page's root element. */
export function isStatic(): boolean {
  return rootData()?.["export"] === "static";
}

/**
 * The page's root element's data, where a page stands: none where the app's
 * components are drawn with no page, as a test draws them.
 * @returns the data, or undefined
 */
export function rootData(): DOMStringMap | undefined {
  return "document" in globalThis ? globalThis.document.documentElement.dataset : undefined;
}

/** The app's address in a static export: the part after `#`, a path from `/`. */
function staticAddress(): URL {
  return addressOf(location.hash.replace(/^#/, ""));
}

/**
 * An address read as a path from `/`, never as a host: leading slashes
 * after the first stay the path's own, and an address the URL parser
 * refuses becomes one segment that names no page.
 * @param kept the address as written
 * @returns the address
 */
function addressOf(kept: string): URL {
  const base = "http://export.invalid";
  try {
    return new URL(`${base}/${kept.replace(/^\/+/, "")}`);
  } catch {
    return new URL(`${base}/${encodeURIComponent(kept)}`);
  }
}

/** The path the app shows. */
export function herePath(): string {
  return isStatic() ? staticAddress().pathname : location.pathname;
}

/** The query of the app's address, with its `?`, or the empty string. */
export function hereSearch(): string {
  return isStatic() ? staticAddress().search : location.search;
}

/**
 * Move the app's address to another path, keeping the page: a new entry of
 * the history, or the current one replaced.
 * @param path the path with its query
 * @param replace whether the current entry is replaced
 */
export function moveTo(path: string, replace = false): void {
  if (isStatic()) {
    // A page opened from a folder changes only the part after `#`, and never to a page it leaves out.
    if (!exportHolds(path)) return;
    if (replace) location.replace(`#${path}`);
    else location.hash = path;
    return;
  }
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
}

/** The places a static export holds: the desk, the changes and the knowledge (J-256, ruling 9). */
const EXPORTED_VIEWS: ReadonlySet<string> = new Set(["desk", "changes", "knowledge"]);

/**
 * Whether a static export holds the page an address shows (J-256, ruling 9):
 * a page of the desk, the changes or the knowledge, but People, which is
 * another person's, and the decisions book's and the house rulings' editors.
 * @param path the address's path
 * @returns true where the export holds it
 */
export function exportHolds(path: string): boolean {
  // The path alone, its query and fragment left out, read as a path whatever slashes lead it.
  const place = placeOf(path.replace(/[?#][\s\S]*$/u, ""));
  if (place === undefined || !EXPORTED_VIEWS.has(viewOf(place))) return false;
  if (place.page === "people" || place.page === "rulings") return false;
  // A change's deal and a changed file's lines are not in the export: they read the code's tree and the catalog.
  if (place.page === "change" && (place.part === "deal" || place.changed !== undefined))
    return false;
  return !(place.page === "home" && place.home === "decisions");
}

/**
 * An address the page may link: any on the viewer's own server, and in a
 * static export one it holds; null where the export leaves the page out.
 * @param path the address
 * @returns the address, or null
 */
export function linkHeld(path: string): string | null {
  return !isStatic() || exportHolds(path) ? path : null;
}

/** What the app draws at an address: its place, none where no page stands, or the words that an export does not hold it. */
export type Shown =
  | { readonly held: true; readonly place: Place | undefined }
  | { readonly held: false; readonly path: string };

/**
 * What the app draws at an address, the one placement its first draw, a
 * link, a key and the history share (J-256, ruling 9): in a static export,
 * an address it does not hold, typed or shared, draws only the words that
 * it is not held.
 * @param path the address's path
 * @returns what is drawn
 */
export function shownAt(path: string): Shown {
  const place = placeOf(path);
  return isStatic() && place !== undefined && !exportHolds(path)
    ? { held: false, path }
    : { held: true, place };
}
