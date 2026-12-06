import { z } from "zod";
import { isJsonObject, parseJson, type JsonValue } from "./contract.ts";
import type { Tier } from "./inspector/documents.ts";

/*
 * The knowledge's pages (J-253, rulings 13 and 14; N-77, section 17): the
 * atlas's pages and journeys, the map, the indexed documents and the
 * interface home, one file for each page or entry. A page names the content
 * of the code files it covers by git's own ids of those files, its
 * `content`, which greenline stamps from the code's HEAD and never the
 * agent; and the blob of its own drawing it was stamped beside, its `drawn`,
 * so a drawing written again is stamped again. A page is current exactly
 * while the ids it names are the tree's, whoever drew it and on whichever
 * branch, and no commit is counted. A page a merge of twins took from the
 * lander where both twins redrew it carries `redraw`, owed until it is drawn
 * again. This half is pure.
 */

/** A page's staleness by its content: its tier, and no commits counted. */
export interface ContentStaleness {
  readonly tier: Tier;
  readonly commitsSince: null;
}

/** The ids of the code files a page covers, by the path as its `files` names it: an object's id at the tree, null where the tree held none. */
export type PageContent = Readonly<Record<string, string | null>>;

const OBJECT = /^[0-9a-f]{40,64}$/;

/** A page's content as its file holds it. */
const contentSchema: z.ZodType<PageContent> = z.record(
  z.string().min(1),
  z.string().regex(OBJECT, "git's id of an object").nullable(),
);

/** The fields greenline stamps into a page's file, beside the fields its drawer writes. */
export interface Stamped {
  /** The ids of the code files the page covers, stamped by greenline at the code's HEAD. */
  readonly content?: PageContent | undefined;
  /** The blob of the page's own drawing it was stamped beside. */
  readonly drawn?: string | undefined;
  /** Set by a merge of twins that took the lander's page where both twins redrew it: owed until drawn again. */
  readonly redraw?: boolean | undefined;
}

/** The schemas of the fields greenline stamps, by the field. */
export interface StampedSchemas {
  readonly content: z.ZodOptional<z.ZodType<PageContent>>;
  readonly drawn: z.ZodOptional<z.ZodString>;
  readonly redraw: z.ZodOptional<z.ZodBoolean>;
}

/** The stamped fields' schemas, spread into each page's own schema. */
export const STAMPED_FIELDS: StampedSchemas = {
  content: contentSchema.optional(),
  drawn: z.string().regex(OBJECT, "git's id of a blob").optional(),
  redraw: z.boolean().optional(),
};

/**
 * A covered path as git's tree names it: its trailing slashes gone, so a
 * directory reads as its tree.
 * @param path the path as a page's `files` names it
 * @returns the path in the tree
 */
export function treePath(path: string): string {
  return path.replace(/\/+$/, "");
}

/**
 * Whether a page is owed its stamp: it names no content, the files it names
 * are not the ones its content was stamped for, or its drawing is not the
 * one it was stamped beside, as after a redraw.
 * @param page the page's stamped fields and the files it covers
 * @param drawing the blob of the page's drawing as it stands, undefined where it has none
 * @returns true where greenline stamps it again
 */
export function owesStamp(
  page: Stamped & { readonly files: readonly string[] },
  drawing: string | undefined,
): boolean {
  const content = page.content;
  if (content === undefined) return true;
  const keys = Object.keys(content).sort();
  const files = [...new Set(page.files)].sort();
  if (keys.length !== files.length || keys.some((key, at) => key !== files[at])) return true;
  return drawing !== undefined && page.drawn !== drawing;
}

/**
 * A page's content at a tree: each covered path's id, null where the tree
 * holds none.
 * @param files the covered paths
 * @param ids the tree's ids by their paths in the tree
 * @returns the content
 */
export function contentAt(files: readonly string[], ids: ReadonlyMap<string, string>): PageContent {
  return Object.fromEntries(files.map((file) => [file, ids.get(treePath(file)) ?? null]));
}

/**
 * A page's staleness by its content (ruling 13): fresh while every id it
 * names is the tree's, or while it is owed its stamp, since the stamp names
 * the tree it is read at; stale where a covered file it named is gone;
 * drifting where an id moved, or where a merge marked it for redrawing. No
 * commit is counted.
 * @param page the page's stamped fields and the files it covers
 * @param ids the tree's ids by their paths in the tree
 * @param drawing the blob of the page's drawing as it stands
 * @returns the tier, and no commits
 */
export function contentStaleness(
  page: Stamped & { readonly files: readonly string[] },
  ids: ReadonlyMap<string, string>,
  drawing: string | undefined,
): ContentStaleness {
  if (page.redraw === true && (drawing === undefined || page.drawn === drawing))
    return { tier: "drifting", commitsSince: null };
  if (owesStamp(page, drawing)) return { tier: "fresh", commitsSince: null };
  const content = page.content ?? {};
  let moved = false;
  for (const [path, id] of Object.entries(content)) {
    const now = ids.get(treePath(path));
    if (id !== null && now === undefined) return { tier: "stale", commitsSince: null };
    if (id !== (now ?? null)) moved = true;
  }
  return { tier: moved ? "drifting" : "fresh", commitsSince: null };
}

/**
 * Whether a page's content is the tree's (ruling 14): what a page on another
 * twin must hold to be taken before a refresh.
 * @param page the page's stamped fields and the files it covers
 * @param ids the tree's ids by their paths in the tree
 * @returns true where it names content and every id is the tree's
 */
export function currentAt(
  page: Stamped & { readonly files: readonly string[] },
  ids: ReadonlyMap<string, string>,
): boolean {
  if (page.content === undefined || page.redraw === true) return false;
  const keys = Object.keys(page.content);
  if (keys.length === 0 || keys.length !== new Set(page.files).size) return false;
  return Object.entries(page.content).every(
    ([path, id]) => page.files.includes(path) && id === (ids.get(treePath(path)) ?? null),
  );
}

/**
 * A page file's text with its stamp: the content and the drawing's blob
 * written, the redraw's mark gone, the other keys kept in their order.
 * @param fields the file's fields as it stands
 * @param content the content stamped
 * @param drawing the drawing's blob, undefined where the page has none
 * @returns the text, two spaces and a closing newline
 */
export function stampedText(
  fields: { readonly [key: string]: JsonValue },
  content: PageContent,
  drawing: string | undefined,
): string {
  const kept = Object.entries(fields).filter(
    ([key]) => key !== "content" && key !== "drawn" && key !== "redraw",
  );
  const stamp: [string, JsonValue][] = [["content", { ...content }]];
  if (drawing !== undefined) stamp.push(["drawn", drawing]);
  return `${JSON.stringify(Object.fromEntries([...kept, ...stamp]), null, 2)}\n`;
}

/**
 * A page file's text marked for redrawing (ruling 10): `redraw` set, the
 * other keys kept; undefined where the text is no JSON object.
 * @param text the file's text
 * @returns the marked text
 */
export function markedText(text: string): string | undefined {
  const json = parseJson(text);
  if (json === undefined || !isJsonObject(json)) return undefined;
  const kept = Object.entries(json).filter(([key]) => key !== "redraw");
  return `${JSON.stringify(Object.fromEntries([...kept, ["redraw", true]]), null, 2)}\n`;
}
