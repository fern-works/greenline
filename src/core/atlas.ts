import { z } from "zod";
import type { Result } from "../commons/result.ts";
import {
  contractFailure,
  contractOk,
  issuesFrom,
  parseJson,
  type ContractParseFailed,
} from "./contract.ts";
import { REFRESH_CAP, UNNAMED_CURE } from "./git-hooks.ts";
import type { Tier } from "./inspector/documents.ts";
import { STAMPED_FIELDS, type Stamped } from "./pages.ts";
import { VISUALS_HOME } from "./visuals.ts";
import { CHANGE_ID } from "./store.ts";

/**
 * The atlas (J-110 S7; J-253, ruling 13; the visual system, "The atlas"):
 * the repository's subsystems, one file for each page, so two twins that
 * drew different pages merge with no conflict. Under `visuals/atlas/`:
 * `layers.json`, the map's bands in order; `pages/<name>.json`, one
 * subsystem's entry, its title, layer, summary, the files it covers, the
 * date it was read and the subsystems it calls, with the content of those
 * files greenline stamps (`src/core/pages.ts`); and `refreshes/<change>.json`,
 * one refresh with its cost. The page itself, in the explain form, stands at
 * `visuals/subsystems/<name>.md`, its journeys under `subsystems/<name>/`,
 * each a visual with its manifest. No index is stored: the atlas is read
 * from its files, and a page is current exactly while the content it names
 * is the tree's.
 */

/** The atlas's folder, from the records folder's root. */
const ATLAS_HOME: string = `${VISUALS_HOME}/atlas`;

/** The map's bands in order. */
export const ATLAS_LAYERS: string = `${ATLAS_HOME}/layers.json`;

/** The folder of the pages' entries. */
export const ATLAS_PAGES: string = `${ATLAS_HOME}/pages`;

/** The folder of the refreshes. */
export const ATLAS_REFRESHES: string = `${ATLAS_HOME}/refreshes`;

/** A page entry's schema identifier. */
const ATLAS_PAGE_SCHEMA = "greenline.atlas-page/v1";

/** The layers file's schema identifier. */
const ATLAS_LAYERS_SCHEMA = "greenline.atlas-layers/v1";

/** A refresh's schema identifier. */
const ATLAS_REFRESH_SCHEMA = "greenline.atlas-refresh/v1";

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COVERED = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\\]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}/;

/**
 * A subsystem's entry, from the atlas's folder.
 * @param name the subsystem's name
 * @returns the path
 */
export function atlasPagePath(name: string): string {
  return `${ATLAS_PAGES}/${name}.json`;
}

/**
 * The subsystem a path of the atlas's pages names, or undefined for any other path.
 * @param path the path from the records folder's root
 * @returns the subsystem's name
 */
export function atlasPageOf(path: string): string | undefined {
  const prefix = `${ATLAS_PAGES}/`;
  if (!path.startsWith(prefix) || !path.endsWith(".json")) return undefined;
  const name = path.slice(prefix.length, -".json".length);
  return NAME.test(name) ? name : undefined;
}

const pageSchema = z
  .object({
    schema: z.literal(ATLAS_PAGE_SCHEMA),
    title: z.string().trim().min(1),
    layer: z.string().trim().min(1),
    summary: z.string().trim().min(1),
    files: z.array(z.string().regex(COVERED, "a path inside the repository")).min(1),
    read: z.string().regex(DATE, "the date it was read"),
    calls: z.array(z.string().regex(NAME)),
    ...STAMPED_FIELDS,
  })
  .strict();

const layersSchema = z
  .object({
    schema: z.literal(ATLAS_LAYERS_SCHEMA),
    layers: z.array(z.string().trim().min(1)),
  })
  .strict();

const refreshSchema = z
  .object({
    schema: z.literal(ATLAS_REFRESH_SCHEMA),
    change: z.string().regex(CHANGE_ID, "the change that refreshed it"),
    whole: z.boolean(),
    pages: z.array(z.string().regex(NAME)),
    greenline: z.string().regex(/^\d+\.\d+\.\d+/, "the greenline version it ran under"),
    cost: z.string().trim().min(1).optional(),
  })
  .strict();

/** One subsystem of the atlas, as its page's entry holds it. */
export interface AtlasSubsystem extends Stamped {
  readonly name: string;
  readonly title: string;
  /** Its band of the map, one of the atlas's layers. */
  readonly layer: string;
  readonly summary: string;
  /** The repository paths its page covers; a path ending in `/` covers a directory. */
  readonly files: readonly string[];
  readonly read: string;
  /** The subsystems it calls, by name. */
  readonly calls: readonly string[];
}

/** One refresh of the atlas, recorded by the change that made it. */
export interface AtlasRefresh {
  readonly change: string;
  /** Whether it re-read the whole atlas, which runs at most once per minor version unless the owner names it. */
  readonly whole: boolean;
  /** The pages it rewrote. */
  readonly pages: readonly string[];
  readonly greenline: string;
  /** What the refresh cost, as the change's record states it: the agent a method started, named apart, and its time (J-147 S1). */
  readonly cost?: string | undefined;
}

/** The atlas as its files give it: the layers, the subsystems in name order and the refreshes in change order. */
export interface Atlas {
  /** The map's bands in order, from the entry points to the foundations. */
  readonly layers: readonly string[];
  readonly subsystems: readonly AtlasSubsystem[];
  readonly refreshes: readonly AtlasRefresh[];
}

/** One file of the atlas that does not read, with why. */
export interface AtlasUnread {
  readonly path: string;
  readonly message: string;
}

/** The atlas as its files give it, and each of its files that does not read. */
export interface AtlasRead {
  readonly atlas: Atlas;
  readonly unread: readonly AtlasUnread[];
}

/**
 * Parse a subsystem's entry.
 * @param input the file's text
 * @param source its path, for the refusal
 * @returns the entry's fields, its name aside
 */
export function parseAtlasPage(
  input: string,
  source: string,
): Result<Omit<AtlasSubsystem, "name">, ContractParseFailed> {
  const json = parseJson(input);
  if (json === undefined) return contractFailure(source, [{ path: "", message: "not JSON" }]);
  const parsed = pageSchema.safeParse(json);
  if (!parsed.success) return contractFailure(source, issuesFrom(parsed.error.issues));
  const { schema: _schema, ...page } = parsed.data;
  return contractOk(page);
}

/**
 * Parse the layers file.
 * @param input the file's text
 * @param source its path, for the refusal
 * @returns the layers in order
 */
export function parseAtlasLayers(
  input: string,
  source: string,
): Result<readonly string[], ContractParseFailed> {
  const json = parseJson(input);
  if (json === undefined) return contractFailure(source, [{ path: "", message: "not JSON" }]);
  const parsed = layersSchema.safeParse(json);
  if (!parsed.success) return contractFailure(source, issuesFrom(parsed.error.issues));
  return contractOk(parsed.data.layers);
}

/**
 * Parse a refresh's file.
 * @param input the file's text
 * @param source its path, for the refusal
 * @returns the refresh
 */
export function parseAtlasRefresh(
  input: string,
  source: string,
): Result<AtlasRefresh, ContractParseFailed> {
  const json = parseJson(input);
  if (json === undefined) return contractFailure(source, [{ path: "", message: "not JSON" }]);
  const parsed = refreshSchema.safeParse(json);
  if (!parsed.success) return contractFailure(source, issuesFrom(parsed.error.issues));
  const { schema: _schema, ...refresh } = parsed.data;
  return contractOk(refresh);
}

/** The files of the atlas as read: the layers where their file stands, each page by its name and each refresh, each read or refused. */
export interface AtlasFiles {
  readonly layers?: Result<readonly string[], ContractParseFailed> | undefined;
  readonly pages: ReadonlyMap<string, Result<Omit<AtlasSubsystem, "name">, ContractParseFailed>>;
  readonly refreshes: readonly Result<AtlasRefresh, ContractParseFailed>[];
}

/**
 * The atlas from its files: a file that does not read is named with why and
 * left out, and so is a page whose layer the layers do not name or whose
 * calls name no page, so one twin's page never hides the rest.
 * @param files the files as read
 * @returns the atlas and the files left out
 */
export function assembleAtlas(files: AtlasFiles): AtlasRead {
  const unread: AtlasUnread[] = [];
  const refused = (error: ContractParseFailed): void => {
    unread.push({
      path: error.source,
      message: error.issues
        .map((issue) => (issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`))
        .join("; "),
    });
  };
  let layers: readonly string[] = [];
  if (files.layers?._tag === "err") refused(files.layers.error);
  else if (files.layers?._tag === "ok") layers = files.layers.value;
  const read = [...files.pages]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([name, page]): AtlasSubsystem[] => {
      if (page._tag === "err") {
        refused(page.error);
        return [];
      }
      return [{ name, ...page.value }];
    });
  const names = new Set(read.map((page) => page.name));
  const subsystems = read.filter((page) => {
    const missing = page.calls.find((called) => !names.has(called));
    const message = !layers.includes(page.layer)
      ? `layer: the layer '${page.layer}' is not one the atlas's layers name`
      : missing === undefined
        ? undefined
        : `calls: '${missing}' is no subsystem of the atlas`;
    if (message !== undefined) unread.push({ path: atlasPagePath(page.name), message });
    return message === undefined;
  });
  const refreshes = files.refreshes
    .flatMap((refresh) => {
      if (refresh._tag === "ok") return [refresh.value];
      refused(refresh.error);
      return [];
    })
    .sort((a, b) => (a.change < b.change ? -1 : a.change > b.change ? 1 : 0));
  return { atlas: { layers, subsystems, refreshes }, unread };
}

/**
 * A subsystem's page, from the repository root.
 * @param name the subsystem's name
 * @returns the page's path
 */
export function subsystemPage(name: string): string {
  return `${VISUALS_HOME}/subsystems/${name}.md`;
}

/**
 * The subsystems that call one, by name, in the atlas's order.
 * @param atlas the atlas
 * @param name the subsystem's name
 * @returns the callers' names
 */
export function calledBy(atlas: Atlas, name: string): readonly string[] {
  return atlas.subsystems.filter((entry) => entry.calls.includes(name)).map((entry) => entry.name);
}

/**
 * A major change since the map, a fact the atlas line names (J-147 S1;
 * the register's row of 2026-10-28 on the visual system's flow): a new
 * top-level module with code, a commit touching a schema, a migration, a
 * state machine or a flow, a change spanning two or more atlas subsystems,
 * or a third of the atlas's pages drifting. No commit is counted since a
 * page was drawn (J-253, ruling 13).
 */
export type MajorChange =
  | { readonly kind: "module"; readonly module: string }
  | { readonly kind: "model"; readonly path: string }
  | { readonly kind: "span"; readonly subsystems: readonly string[] }
  | { readonly kind: "pages"; readonly drifting: number; readonly pages: number };

/** The subsystems one change spans that make a major change. */
const MAJOR_SPAN = 2;

/** What git and the index answer for the major-change reading, since the map's commit. */
export interface MajorFacts {
  /** The top-level folders HEAD holds with code that the map's commit did not hold. */
  readonly newModules: readonly string[];
  /** The files changed since the map's commit whose path names a schema, a migration, a state machine or a flow. */
  readonly modelPaths: readonly string[];
  /** The atlas subsystems the open change's files touch, by name. */
  readonly spanned: readonly string[];
  readonly drifting: number;
  readonly pages: number;
}

/**
 * The first major change the facts hold, in the order the row names them,
 * or undefined where none does.
 * @param facts git's and the index's answers
 * @returns the major change
 */
export function majorChange(facts: MajorFacts): MajorChange | undefined {
  const module = facts.newModules[0];
  if (module !== undefined) return { kind: "module", module };
  const path = facts.modelPaths[0];
  if (path !== undefined) return { kind: "model", path };
  if (facts.spanned.length >= MAJOR_SPAN) return { kind: "span", subsystems: facts.spanned };
  if (facts.pages > 0 && facts.drifting * 3 >= facts.pages)
    return { kind: "pages", drifting: facts.drifting, pages: facts.pages };
  return undefined;
}

/**
 * A major change in the owner's words, as the atlas line and the viewer say it.
 * @param change the fact
 * @returns the words
 */
export function majorWords(change: MajorChange): string {
  switch (change.kind) {
    case "module":
      return `a new top-level module, ${change.module}/, holds code`;
    case "model":
      return `a commit touched ${change.path}, a shape the map draws`;
    case "span":
      return `this change spans ${change.subsystems.join(" and ")}`;
    case "pages":
      return `${String(change.drifting)} of the atlas's ${String(change.pages)} pages drift`;
  }
}

/** What the atlas line states (J-147 S1). */
export interface AtlasStanding {
  /** The subsystem pages the atlas holds. */
  readonly pages: number;
  readonly drifting: number;
  /** The map's tier by the content it covers (J-253, ruling 13); null where no map stands. */
  readonly map: Tier | null;
  /** A major change since the map, undefined where none. */
  readonly major?: MajorChange | undefined;
  /** At the close, the pages, journeys and the map the change touched, which the close refreshes. */
  readonly touched?: readonly string[] | undefined;
  /**
   * At the close, the pages, journeys and the map the change rewrote that
   * the record's `refreshes` line does not name, which the done door holds
   * (J-227 S1).
   */
  readonly unnamed?: readonly string[] | undefined;
}

/**
 * The atlas line the mirror and `greenline status` print after the drift
 * line (J-147 S1): `atlas: none`, or the pages, the drifting ones and the
 * map's tier, a major change since the map, and at the close the
 * pages the change touched and those it rewrote that the record's
 * `refreshes` line does not name (J-227 S1). A fact the agent reads; no
 * offer follows from it (J-176 S1).
 * @param standing what the line states
 * @returns the line, unindented
 */
export function atlasLine(standing: AtlasStanding): string {
  const count = standing.touched?.length ?? 0;
  const touched =
    standing.touched === undefined || count === 0
      ? ""
      : count > REFRESH_CAP
        ? `; this change touched ${String(count)} pages, more than the three the close refreshes: the rest wait for the owner's ask`
        : `; this change touched ${standing.touched.join(", ")}: the close refreshes ${count === 1 ? "it" : "them"}`;
  const major =
    standing.major === undefined
      ? ""
      : `; a major change since the map: ${majorWords(standing.major)}`;
  // The pages the change rewrote that its refreshes line does not name, as the done door names them (J-227 S1).
  const rewrote =
    standing.unnamed === undefined || standing.unnamed.length === 0
      ? ""
      : `; this change rewrote ${standing.unnamed.join(", ")}, which the record's refreshes line does not name: ${UNNAMED_CURE}`;
  if (standing.pages === 0) return `atlas: none${major}${touched}${rewrote}`;
  const pages = `${String(standing.pages)} page${standing.pages === 1 ? "" : "s"}, ${String(standing.drifting)} drifting`;
  const map =
    standing.map === null ? "" : `; map ${standing.map === "fresh" ? "current" : standing.map}`;
  return `atlas: ${pages}${map}${major}${touched}${rewrote}`;
}

/** The words a path that holds a shape names: a schema, a migration, a state machine, a flow. */
const MODEL_WORDS = new Set([
  "schema",
  "schemas",
  "migration",
  "migrations",
  "state",
  "statemachine",
  "machine",
  "machines",
  "fsm",
]);

/** A word naming a flow, alone or in the compounds a path writes as one word, a data flow or a CI pipeline's. */
const FLOW_WORD = /^(?:work|data|control)?flows?$/;

/** The extensions of a file that is a schema whatever its name. */
const SCHEMA_EXTENSIONS = new Set(["sql", "prisma", "graphql", "gql", "proto", "avsc"]);

/**
 * Whether a changed file holds a shape the map draws: its path names a
 * schema, a migration, a state machine or a flow, or its extension is a
 * schema's. Read from the path alone, so a shape the files do not name is
 * not seen.
 * @param path the file, from the root, `/`-separated
 * @returns true for a shape's file outside greenline's folder
 */
export function isModelFile(path: string): boolean {
  const lower = path.toLowerCase();
  const extension = lower.includes(".") ? (lower.split(".").at(-1) ?? "") : "";
  if (SCHEMA_EXTENSIONS.has(extension)) return true;
  return lower.split(/[^a-z]+/).some((word) => MODEL_WORDS.has(word) || FLOW_WORD.test(word));
}
