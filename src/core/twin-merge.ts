import { isBindingsPath, parseBindingLines } from "./binding.ts";
import { ATLAS_LAYERS, ATLAS_PAGES, atlasPagePath } from "./atlas.ts";
import { PATHS_HOME, SURVEY_HOME } from "./interface-home.ts";
import { ARTIFACTS } from "./store.ts";
import { DOCUMENTS_HOME, MANIFEST_SUFFIX, VISUALS_HOME } from "./visuals.ts";

/** The pairing file's path in the artifacts' tree. */
const PAIRING_FILE: string = ARTIFACTS.pairing;

/*
 * The merge of twins, its pure rule (J-253, ruling 10; N-77, sections 11
 * and 12): which file of the receiving twin a merge takes from the other.
 * A file one twin alone changed is taken. A change's `bindings.jsonl`
 * merges by the union of its lines by id, in the order written, so it never
 * conflicts. A page greenline can redraw that both twins changed takes the
 * lander's version, and its entry is marked for redrawing. An authored file
 * both changed apart leaves the twin unmerged, and the merge is not made:
 * nothing of either twin is dropped. The writer makes the commit
 * (`src/shell/writer.ts`).
 */

/** How a merge reads one path: a change's bindings, a page greenline redraws with the file its mark goes in, or an authored file. */
export type MergeKind =
  | { readonly kind: "bindings" }
  | { readonly kind: "pairing" }
  | { readonly kind: "page"; readonly mark: string | undefined }
  | { readonly kind: "authored" };

/** The stem of a visual's file: its path without its extension. */
function stemOf(path: string): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  return dot > slash ? path.slice(0, dot) : path;
}

/**
 * How a merge of twins reads a path (ruling 10): a change's bindings; a page
 * of the knowledge greenline redraws, the atlas's pages, a subsystem's page
 * and its journeys, the map, the documents and the interface home's entries,
 * with the entry its redraw's mark goes in; any other file is authored.
 * @param path the path in the artifacts' tree
 * @returns its kind
 */
export function mergeKindOf(path: string): MergeKind {
  if (isBindingsPath(path)) return { kind: "bindings" };
  // The pair's own file merges by the union of its fields, so attaching a store that has work never leaves it unmerged (J-254, ruling 13).
  if (path === PAIRING_FILE) return { kind: "pairing" };
  if (path.startsWith(`${ATLAS_PAGES}/`)) return { kind: "page", mark: path };
  if (path === ATLAS_LAYERS) return { kind: "page", mark: undefined };
  if (path.startsWith(`${DOCUMENTS_HOME}/`)) return { kind: "page", mark: path };
  if (path.startsWith(`${PATHS_HOME}/`) || path.startsWith(`${SURVEY_HOME}/measured/`))
    return { kind: "page", mark: undefined };
  const subsystems = `${VISUALS_HOME}/subsystems/`;
  if (path.startsWith(subsystems)) {
    const parts = path.slice(subsystems.length).split("/");
    const [name, file] = parts;
    if (parts.length === 1 && name?.endsWith(".md") === true)
      return { kind: "page", mark: atlasPagePath(name.slice(0, -".md".length)) };
    if (parts.length === 2 && name !== undefined && file !== undefined)
      return {
        kind: "page",
        mark: path.endsWith(MANIFEST_SUFFIX) ? path : `${stemOf(path)}${MANIFEST_SUFFIX}`,
      };
  }
  const map = `${VISUALS_HOME}/map/`;
  if (path.startsWith(map) && !path.slice(map.length).includes("/"))
    return {
      kind: "page",
      mark: path.endsWith(MANIFEST_SUFFIX) ? path : `${stemOf(path)}${MANIFEST_SUFFIX}`,
    };
  return { kind: "authored" };
}

/** What a merge of twins lays on the receiving twin's tree, or the files that keep it from being made. */
export interface MergePlan {
  /** The other twin's blobs taken, null for a path it deleted. */
  readonly take: readonly { readonly path: string; readonly blob: string | null }[];
  /** The bindings both twins appended to, whose lines are united, and the pairing file, whose fields are. */
  readonly unions: readonly string[];
  /** The entries marked for redrawing, the lander's taken. */
  readonly marks: readonly string[];
  /** The authored files both twins changed apart, which keep the merge from being made. */
  readonly conflicts: readonly string[];
}

/** Paths in their sorted order. */
function sorted(paths: Iterable<string>): string[] {
  return [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The plan of a merge of the other twin into the receiving one (ruling 10),
 * from the three trees' files: their common base's, the receiver's and the
 * other's, each blob by its path.
 * @param base the merge base's files
 * @param ours the receiving twin's files
 * @param theirs the other twin's files, the lander's
 * @returns the plan
 */
export function planMerge(
  base: ReadonlyMap<string, string>,
  ours: ReadonlyMap<string, string>,
  theirs: ReadonlyMap<string, string>,
): MergePlan {
  const take: { path: string; blob: string | null }[] = [];
  const unions: string[] = [];
  const marks = new Set<string>();
  const conflicts: string[] = [];
  for (const path of sorted(new Set([...base.keys(), ...ours.keys(), ...theirs.keys()]))) {
    const was = base.get(path);
    const mine = ours.get(path);
    const other = theirs.get(path);
    if (other === mine || other === was) continue;
    if (mine === was) {
      take.push({ path, blob: other ?? null });
      continue;
    }
    const kind = mergeKindOf(path);
    if (
      (kind.kind === "bindings" || kind.kind === "pairing") &&
      mine !== undefined &&
      other !== undefined
    )
      unions.push(path);
    else if (kind.kind === "page") {
      take.push({ path, blob: other ?? null });
      if (kind.mark !== undefined) marks.add(kind.mark);
    } else conflicts.push(path);
  }
  return { take, unions, marks: sorted(marks), conflicts };
}

/** The files a settle names and the side whose text stands for each (J-265, ruling 2). */
export interface KeptSide {
  /** `ours` where the receiving twin's text stands, `theirs` where the other's does. */
  readonly side: "ours" | "theirs";
  readonly files: ReadonlySet<string>;
}

/**
 * A merge's plan with the files a settle names kept from one side (J-265,
 * ruling 2; Q-18): each named file no longer keeps the merge from being
 * made, and the text that stands for it is the side's, a deletion where
 * that side holds none; every other file stays as the merge's rule planned
 * it, a conflict not named among them.
 * @param plan the merge's plan by the rule
 * @param ours the receiving twin's files
 * @param theirs the other twin's files
 * @param kept the files named and the side whose text stands
 * @returns the plan
 */
export function keepSide(
  plan: MergePlan,
  ours: ReadonlyMap<string, string>,
  theirs: ReadonlyMap<string, string>,
  kept: KeptSide,
): MergePlan {
  const take = plan.take.filter((file) => !kept.files.has(file.path));
  if (kept.side === "theirs")
    for (const path of kept.files)
      if (theirs.get(path) !== ours.get(path)) take.push({ path, blob: theirs.get(path) ?? null });
  return {
    take: take.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    unions: plan.unions.filter((path) => !kept.files.has(path)),
    marks: plan.marks,
    conflicts: plan.conflicts.filter((path) => !kept.files.has(path)),
  };
}

/**
 * Two twins' texts of one change's bindings united (ruling 10): every line
 * of both, each once by its id, in the order written; a line that does not
 * read is kept once as it stands, after the lines that read.
 * @param ours the receiving twin's text
 * @param theirs the other twin's text
 * @returns the united text
 */
export function unionBindings(ours: string, theirs: string): string {
  const lines = new Map<string, { readonly at: string; readonly text: string }>();
  const unread: string[] = [];
  for (const text of [ours, theirs])
    for (const raw of text.split("\n")) {
      if (raw.trim() === "") continue;
      const [parsed] = parseBindingLines(raw);
      if (parsed === undefined) {
        if (!unread.includes(raw)) unread.push(raw);
        continue;
      }
      if (!lines.has(parsed.id)) lines.set(parsed.id, { at: parsed.at, text: raw });
    }
  const read = [...lines.values()]
    .map((entry, order) => ({ ...entry, order }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.order - b.order))
    .map((entry) => entry.text);
  return [...read, ...unread].map((raw) => `${raw}\n`).join("");
}
