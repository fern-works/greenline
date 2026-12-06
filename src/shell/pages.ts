import { readFileSync } from "node:fs";
import { parseAtlasPage } from "../core/atlas.ts";
import { isJsonObject, parseJson, type JsonValue } from "../core/contract.ts";
import { contentAt, currentAt, owesStamp, stampedText, type Stamped } from "../core/pages.ts";
import { parseDocumentEntry, parseVisualManifest } from "../core/visuals.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { codeFileBlob, fileBlob, noteTaken } from "./page-content.ts";
import { checkoutTwin } from "./records.ts";
import {
  artifactsAt,
  folderTwinOf,
  placeOf,
  recordsHere,
  refValueOf,
  storeTwinNames,
  type GitRun,
  type RecordsHere,
} from "./store.ts";
import { twinRef, twinShown } from "../core/store.ts";
import {
  drawingOf,
  knowledgePages,
  pagesIds,
  pagesStaleness,
  type KnowledgePage,
} from "./visuals.ts";
import { commitBlobs, folderDifference, withWriterLock, type BlobChange } from "./writer.ts";

/*
 * The knowledge's pages on the writer's side (J-253, rulings 13 and 14):
 * the stamp, which names in each page the content of the files it covers at
 * the code's HEAD where the page names none, covers other files or was drawn
 * again since; and reuse before refresh, which, where a page reads as owed,
 * takes a page another twin holds whose content is the tree's into this
 * checkout's twin with a save, so no agent redraws it. Both run at a command
 * and never at a hook's event.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** A page file's fields, read where it is a JSON object. */
function fieldsOf(root: string, path: string): { readonly [key: string]: JsonValue } | undefined {
  try {
    const json = parseJson(readFileSync(placeOf(root, path), "utf8"));
    return json !== undefined && isJsonObject(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Stamp each page that owes it (ruling 13): the content of the files it
 * covers at the code's HEAD and the blob of its drawing written into its
 * file, its redraw's mark gone, in the records folder for the next save to
 * commit. One git process for every page, and none where no page stands.
 * @param root the code checkout's root
 * @returns the pages stamped, by their files' paths
 */
export function stampPages(root: string): readonly string[] {
  try {
    const pages = knowledgePages(root);
    // A page whose stamp stands for its files and its drawing as they are on disk owes none, read with no git process (J-253, ruling 18).
    if (!pages.some((page) => mayOweStamp(root, page))) return [];
    const ids = pagesIds(root, pages);
    if (ids === undefined) return [];
    const stamped: string[] = [];
    for (const page of pages) {
      const drawing = drawingOf(root, page, ids);
      if (!owesStamp({ ...page.stamped, files: page.files }, drawing)) continue;
      const fields = fieldsOf(root, page.entry);
      if (fields === undefined) continue;
      const text = stampedText(fields, contentAt(page.files, ids), drawing);
      if (atomicWriteFile(placeOf(root, page.entry), text)._tag === "ok") stamped.push(page.entry);
    }
    return stamped;
  } catch {
    // A stamp not written is written by the next command.
    return [];
  }
}

/**
 * Whether a page may owe its stamp, read with no git process: it names no
 * content or other files, or its drawing on disk, the records folder's file
 * or the document in the code's working tree, is not the one it was stamped
 * beside; only then is HEAD's tree read.
 */
function mayOweStamp(root: string, page: KnowledgePage): boolean {
  const drawing =
    page.drawing === undefined
      ? undefined
      : page.drawing.in === "records"
        ? fileBlob(root, page.drawing.path)
        : codeFileBlob(root, page.drawing.path);
  return owesStamp({ ...page.stamped, files: page.files }, drawing);
}

/** The files a page is taken with: its file and its drawing where it stands in the records folder. */
function takenPaths(page: KnowledgePage): readonly string[] {
  return [page.entry, ...(page.drawing?.in === "records" ? [page.drawing.path] : [])];
}

/** A page file's stamped fields and files as another twin holds them, undefined where it does not read. */
function stampedAt(
  page: KnowledgePage,
  text: string,
): (Stamped & { readonly files: readonly string[] }) | undefined {
  if (page.kind === "subsystem") {
    const parsed = parseAtlasPage(text, page.entry);
    return parsed._tag === "ok" ? parsed.value : undefined;
  }
  if (page.kind === "document") {
    const parsed = parseDocumentEntry(text, page.name, page.entry);
    return parsed._tag === "ok" ? parsed.value : undefined;
  }
  const parsed = parseVisualManifest(text, page.entry);
  return parsed._tag === "ok" ? parsed.value : undefined;
}

/** Each object a list of names asks, by the name, one `git cat-file --batch` for them all. */
function objectsByName(store: string, names: readonly string[]): ReadonlyMap<string, Buffer> {
  const found = new Map<string, Buffer>();
  if (names.length === 0) return found;
  const out = artifactsAt(store).bytes(["cat-file", "--batch"], {
    ...QUIET,
    input: `${names.join("\n")}\n`,
    maxBuffer: 256 * 1024 * 1024,
  });
  let at = 0;
  for (const name of names) {
    const newline = out.indexOf(10, at);
    if (newline === -1) break;
    const header = out.subarray(at, newline).toString("utf8").split(" ");
    at = newline + 1;
    if (header.length !== 3) continue;
    const length = Number.parseInt(header[2] ?? "", 10);
    if (!Number.isInteger(length)) break;
    found.set(name, Buffer.from(out.subarray(at, at + length)));
    at += length + 1;
  }
  return found;
}

/** The blobs of paths at commits, by `<commit>:<path>`, one git process for them all. */
function blobsByName(store: string, names: readonly string[]): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  if (names.length === 0) return found;
  const out = artifactsAt(store).text(["cat-file", "--batch-check=%(objectname) %(objecttype)"], {
    ...QUIET,
    input: `${names.join("\n")}\n`,
  });
  out.split("\n").forEach((line, at) => {
    const [id, type] = line.trim().split(" ");
    const name = names[at];
    if (name !== undefined && type === "blob" && id !== undefined) found.set(name, id);
  });
  return found;
}

/** The twins a store holds, `main` first, the fetched twins after the store's own (J-254, ruling 14), the one given aside. */
function otherTwins(store: string, own: string): readonly string[] {
  const listed = storeTwinNames(store).filter((name) => name !== own);
  return [...listed.filter((name) => name === "main"), ...listed.filter((name) => name !== "main")];
}

/** A page another twin holds whose content is the tree's: the twin, and the files it is taken with. */
interface Found {
  readonly page: KnowledgePage;
  readonly twin: string;
  readonly files: readonly BlobChange[];
}

/** The first twin, `main` first, that holds a current page for each page owed. */
function currentElsewhere(
  here: RecordsHere,
  twin: string,
  owed: readonly KnowledgePage[],
  ids: ReadonlyMap<string, string>,
): readonly Found[] {
  const twins = otherTwins(here.store, twin);
  if (twins.length === 0) return [];
  const tips = new Map(
    twins.flatMap((name) => {
      const tip = refValueOf(here.store, twinRef(name));
      return tip === undefined ? [] : [[name, tip] as const];
    }),
  );
  const entries = objectsByName(
    here.store,
    owed.flatMap((page) => [...tips.values()].map((tip) => `${tip}:${page.entry}`)),
  );
  const blobs = blobsByName(
    here.store,
    owed.flatMap((page) =>
      [...tips.values()].flatMap((tip) => [
        `${tip}:${page.entry}`,
        ...(page.drawing?.in === "records" ? [`${tip}:${page.drawing.path}`] : []),
      ]),
    ),
  );
  const found: Found[] = [];
  for (const page of owed)
    for (const [name, tip] of tips) {
      const text = entries.get(`${tip}:${page.entry}`)?.toString("utf8");
      const stamped = text === undefined ? undefined : stampedAt(page, text);
      if (stamped === undefined || !currentAt(stamped, ids)) continue;
      // The page's drawing on that twin is the one its stamp names, so the page is whole there.
      const drawn =
        page.drawing === undefined
          ? undefined
          : page.drawing.in === "code"
            ? ids.get(page.drawing.path)
            : blobs.get(`${tip}:${page.drawing.path}`);
      if (page.drawing !== undefined && (drawn === undefined || drawn !== stamped.drawn)) continue;
      const entryBlob = blobs.get(`${tip}:${page.entry}`);
      if (entryBlob === undefined) continue;
      found.push({
        page,
        twin: name,
        files: [
          { path: page.entry, blob: entryBlob },
          ...(page.drawing?.in === "records" && drawn !== undefined
            ? [{ path: page.drawing.path, blob: drawn }]
            : []),
        ],
      });
      break;
    }
  return found;
}

/** The words for a page as the status names it. */
function pageWords(page: KnowledgePage): string {
  switch (page.kind) {
    case "subsystem":
      return `the atlas's page ${page.name}`;
    case "map":
      return "the map";
    case "journey":
      return `the journey ${page.name.slice("subsystems/".length)}`;
    case "document":
      return `the document ${page.name}`;
  }
}

/**
 * Reuse before refresh (ruling 14), at a command and under the store's
 * lock: for each page the status would name owed, the first twin of the
 * store, `main` first, that holds that page with the content it names the
 * tree's, and its drawing whole, gives it, committed on this checkout's twin
 * with a save and laid in the records folder, so no model runs for it. A
 * page the folder holds edited and unsaved is the agent's redraw and is left
 * to it. Twins fetched from a remote join with J-254.
 * @param root the code checkout's root
 * @returns the status's lines naming each page taken
 */
export function reusePages(root: string): readonly string[] {
  try {
    const here = recordsHere(root);
    if (here === undefined) return [];
    const pages = knowledgePages(root);
    if (pages.length === 0) return [];
    const tiers = pagesStaleness(root, pages);
    const owed = pages.filter((page) => tiers.get(page.entry)?.tier !== "fresh");
    if (owed.length === 0) return [];
    const ids = pagesIds(root, pages);
    if (ids === undefined) return [];
    const twin = folderTwinOf(here.store, here.name) ?? checkoutTwin(root, here);
    const unsaved = folderDifference(here);
    const edited = new Set([...(unsaved?.changed ?? []), ...(unsaved?.added ?? [])]);
    const free = owed.filter((page) => !takenPaths(page).some((path) => edited.has(path)));
    if (free.length === 0) return [];
    const taken = withWriterLock(here.store, (held) => {
      const lines: string[] = [];
      for (const found of currentElsewhere(here, twin, free, ids)) {
        const committed = commitBlobs(
          held,
          twin,
          found.files,
          `greenline: ${pageWords(found.page)} taken from ${twinShown(found.twin)}, current for the files it covers`,
          here,
        );
        if (committed._tag === "err") continue;
        noteTaken(here.store, twin, found.files);
        lines.push(
          `${pageWords(found.page)} was taken from ${twinShown(found.twin)} with a save: its content is the tree's, so no agent redraws it`,
        );
      }
      return lines;
    });
    return taken._tag === "ok" ? taken.value : [];
  } catch {
    // A page not taken reads as owed, and the next command looks again.
    return [];
  }
}
