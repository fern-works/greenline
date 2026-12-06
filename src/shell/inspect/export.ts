import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { parseJson, type JsonValue } from "../../core/contract.ts";
import { recordFileOf, recordHasYes, recordOfPath, type RecordOfPath } from "../../core/remote.ts";
import type { CliEnvironment } from "../cli/command-environment.ts";
import { workspaceSettings } from "../settings.ts";
import {
  artifactsAt,
  bareRepository,
  folderTwinOf,
  greenlineHome,
  recordsHere,
  refValueOf,
  storeFolderPath,
  type GitRun,
} from "../store.ts";
import { admitsBy } from "../transport.ts";
import { bindingTable } from "../bindings.ts";
import { buildHere } from "./builder.ts";
import { atlasDocumentAddress } from "./app/addresses.ts";
import { renderStaticPage } from "./page.ts";

/*
 * The static export (J-256, ruling 9): `greenline inspect --export
 * <folder>` writes this checkout's twin as last saved as read-only pages a
 * team may host. It holds what a send would carry: never an unsaved edit of
 * the records folder, only the records that have their owner's yes by the
 * door a send passes (`recordHasYes`, with the `proceed` the send reads),
 * and the project's knowledge beside them. The documents are built by the
 * viewer's own readers in a scratch home that holds that tree alone, so
 * nothing of the store's local folder, no personal setting and nothing of
 * another person, whose twins and claims no scratch store holds, reaches
 * them; a path of this machine a document names is written as words. The
 * pages carry their documents and the client app inline, open from the
 * folder with no server, and offer no save, sync, capture or pick: their
 * policy admits no request and no form. It writes into the folder it is
 * given, refuses a folder that holds a file it did not write, and sends
 * nothing.
 */

/** The export's own files: the page, and the note of what it wrote, which a later export reads. */
const PAGE = "index.html";
const NOTE = ".greenline-export.json";

/** What a folder's note of an earlier export holds. */
const noteSchema = z.object({ format: z.literal(1), files: z.array(z.string()) }).strict();

/** The paths of the artifacts' tree an export never carries: another person's handle and the pair's own files. */
const NEVER = /^(?:people\/|locks\/|redactions\/|pairing\.json$|format$)/;

/** The words a path of this machine is written as in an exported document. */
const MACHINE_PATH = "a folder on the exporting machine";

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** What the export came to. */
export type ExportOutcome =
  | {
      readonly kind: "written";
      readonly folder: string;
      readonly documents: number;
      readonly records: number;
      readonly held: number;
    }
  | { readonly kind: "refused"; readonly reason: string };

/** Why a folder cannot take the export, or undefined where it can: a file there the export did not write. */
function folderRefusal(folder: string): string | undefined {
  if (!existsSync(folder)) return undefined;
  if (!lstatSync(folder).isDirectory()) return `${folder} is not a folder`;
  const entries = readdirSync(folder);
  if (entries.length === 0) return undefined;
  let written: readonly string[] = [];
  try {
    const note = noteSchema.safeParse(parseJson(readFileSync(join(folder, NOTE), "utf8")));
    if (note.success) written = note.data.files;
  } catch {
    // No note: every file there is someone else's.
  }
  const own = new Set([NOTE, ...written]);
  const foreign = entries.find((entry) => !own.has(entry));
  return foreign === undefined
    ? undefined
    : `${folder} holds ${foreign}, which no export wrote; give an empty folder or one an export wrote`;
}

/** Whether a path stands inside a folder, or is it: no step of its way from the folder leaves it, a child named `..site` among those inside. */
function inside(path: string, folder: string): boolean {
  const from = relative(folder, path);
  return !(from === ".." || from.startsWith(`..${sep}`) || isAbsolute(from));
}

/**
 * A folder as the system names it (J-256, ruling 9): the nearest standing
 * part of its path resolved with the system's own spelling, a link in it
 * followed, a link that leads nowhere yet followed to where it leads, and
 * the rest as given; the case is the disk's, so a volume that ignores case
 * reads one folder by one spelling.
 * @param path the path
 * @param depth how many links were followed, at most forty
 * @returns the path
 */
function real(path: string, depth = 0): string {
  try {
    return realpathSync.native(path);
  } catch {
    // A link whose end does not stand yet is followed to where it leads.
    try {
      if (depth < 40 && lstatSync(path).isSymbolicLink())
        return real(resolve(dirname(path), readlinkSync(path)), depth + 1);
    } catch {
      // No entry at all: its parent is read.
    }
    const parent = dirname(path);
    return parent === path ? path : join(real(parent, depth), basename(path));
  }
}

/** Files of a commit's tree, by their paths, read by one git process. */
function treeFiles(
  store: string,
  tip: string,
  paths: readonly string[],
): ReadonlyMap<string, Buffer> {
  const found = new Map<string, Buffer>();
  if (paths.length === 0) return found;
  const out = artifactsAt(store).bytes(["cat-file", "--batch"], {
    ...QUIET,
    input: `${paths.map((path) => `${tip}:${path}`).join("\n")}\n`,
    maxBuffer: 1024 * 1024 * 1024,
  });
  let at = 0;
  for (const path of paths) {
    const newline = out.indexOf(10, at);
    if (newline === -1) break;
    const header = out.subarray(at, newline).toString("utf8").split(" ");
    at = newline + 1;
    if (header.length !== 3) continue;
    const length = Number.parseInt(header[2] ?? "", 10);
    found.set(path, out.subarray(at, at + length));
    at += length + 1;
  }
  return found;
}

/** The tree's paths that may leave, how many records they hold, and how many the door held back. */
interface Leaving {
  readonly paths: readonly string[];
  readonly records: number;
  readonly held: number;
  /** The ids of the records the door held back, which no exported document names. */
  readonly heldIds: readonly string[];
}

/** The tree's paths that may leave, by the door a send passes, and how many records it held back. */
function leaving(
  store: string,
  tip: string,
  admits: (mode: string | undefined) => boolean,
): Leaving {
  const all = artifactsAt(store)
    .text(["ls-tree", "-r", "-z", "--name-only", tip], { ...QUIET, maxBuffer: 256 * 1024 * 1024 })
    .split("\0")
    .filter((path) => path !== "" && !NEVER.test(path));
  const records = new Map<string, RecordOfPath>();
  for (const path of all) {
    const record = recordOfPath(path);
    if (record !== undefined) records.set(recordFileOf(record), record);
  }
  const texts = treeFiles(store, tip, [...records.keys()]);
  const yes = new Set(
    [...records].flatMap(([file, record]) => {
      const text = texts.get(file)?.toString("utf8");
      return text !== undefined && recordHasYes(record.kind, text, admits) ? [file] : [];
    }),
  );
  return {
    paths: all.filter((path) => {
      const record = recordOfPath(path);
      return record === undefined || yes.has(recordFileOf(record));
    }),
    records: yes.size,
    held: records.size - yes.size,
    heldIds: [...records].flatMap(([file, record]) => (yes.has(file) ? [] : [record.id])),
  };
}

/**
 * The branches of the scratch store an export reads, as `git update-ref
 * --stdin` takes them (J-256, ruling 9): two alone, this twin at the tip the
 * export read, so no later save is read past the door, and `main`; no other
 * twin of the person's is indexed.
 * @param store the store
 * @param twin this checkout's twin
 * @param tip the twin's commit the export read
 * @returns the lines
 */
export function scratchBranches(store: string, twin: string, tip: string): string {
  const main = twin === "main" ? undefined : refValueOf(store, "refs/heads/main");
  return [
    `create refs/heads/${twin} ${tip}\n`,
    ...(main === undefined ? [] : [`create refs/heads/main ${main}\n`]),
  ].join("");
}

/** The addresses a static export carries: the lists and every record of the places it holds. */
export function addressesOf(build: (address: string) => JsonValue | undefined): readonly string[] {
  const lists = [
    "/api/contract",
    "/api/search",
    "/api/desk",
    "/api/changes",
    "/api/plans",
    "/api/discussions",
    "/api/bindings",
    "/api/knowledge",
    "/api/pictures",
    "/api/atlas",
  ];
  const each: string[] = [];
  const read = <T>(address: string, schema: z.ZodType<T>): T | undefined => {
    const parsed = schema.safeParse(build(address));
    return parsed.success ? parsed.data : undefined;
  };
  const named = z.looseObject({ id: z.string() });
  const changes = read("/api/changes", z.looseObject({ changes: z.array(named) }))?.changes ?? [];
  for (const { id } of changes) {
    const base = `/api/changes/${encodeURIComponent(id)}`;
    each.push(base);
    for (const part of [
      "commits",
      "changed",
      "checks",
      "loads",
      "frame",
      "pictures",
      "notes",
      "source",
      "interface",
    ])
      each.push(`${base}/${part}`);
    const head = read(
      base,
      z.looseObject({
        change: z.looseObject({
          sections: z.array(z.looseObject({ heading: z.string(), written: z.boolean() })),
          folder: z.array(z.string()),
        }),
      }),
    );
    for (const section of head?.change.sections ?? [])
      if (section.written) each.push(`${base}/steps/${encodeURIComponent(section.heading)}`);
    for (const file of head?.change.folder ?? [])
      each.push(`${base}/files/${file.split("/").map(encodeURIComponent).join("/")}`);
  }
  const plans = read(
    "/api/plans",
    z.looseObject({ plans: z.array(z.looseObject({ name: z.string() })) }),
  );
  for (const plan of plans?.plans ?? []) each.push(`/api/plans/${encodeURIComponent(plan.name)}`);
  const discussions = read(
    "/api/discussions",
    z.looseObject({ discussions: z.looseObject({ items: z.array(named) }) }),
  );
  for (const { id } of discussions?.discussions.items ?? []) {
    const base = `/api/discussions/${encodeURIComponent(id)}`;
    each.push(base);
    const page = read(
      base,
      z.looseObject({ discussion: z.looseObject({ research: z.array(z.string()) }) }),
    );
    for (const file of page?.discussion.research ?? [])
      each.push(`${base}/research/${encodeURIComponent(file)}`);
  }
  const homes = read(
    "/api/knowledge",
    z.looseObject({ homes: z.array(z.looseObject({ id: z.string(), present: z.boolean() })) }),
  );
  // The decisions book's page is not in the export (ruling 9), so its document is not carried.
  for (const home of homes?.homes ?? [])
    if (home.present && home.id !== "decisions")
      each.push(`/api/knowledge/${encodeURIComponent(home.id)}`);
  const pictures = read(
    "/api/pictures",
    z.looseObject({ pictures: z.looseObject({ items: z.array(named) }) }),
  );
  for (const { id } of pictures?.pictures.items ?? [])
    each.push(`/api/pictures/${id.split("/").map(encodeURIComponent).join("/")}`);
  const atlas = read(
    "/api/atlas",
    z.looseObject({
      subsystems: z.looseObject({ items: z.array(z.looseObject({ name: z.string() })) }),
      documents: z.looseObject({ items: z.array(z.looseObject({ path: z.string() })) }),
    }),
  );
  for (const subsystem of atlas?.subsystems.items ?? [])
    each.push(`/api/atlas/subsystems/${encodeURIComponent(subsystem.name)}`);
  for (const document of atlas?.documents.items ?? [])
    each.push(atlasDocumentAddress(document.path));
  return [...lists, ...each];
}

/** A path as rendered HTML writes it, every character the house renderer escapes escaped. */
function htmlSpelled(path: string): string {
  return path
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A document's text with every path of this machine written as words, in
 * each spelling a document holds one: as written, as rendered HTML escapes
 * it, and as a link percent-encodes it, each as JSON escapes it (J-256,
 * ruling 9).
 * @param text the documents' JSON text
 * @param paths the paths of this machine, the longest first
 * @returns the text
 */
export function withoutMachinePaths(text: string, paths: readonly string[]): string {
  const spellings = [
    ...new Set(
      paths.flatMap((path) => [path, htmlSpelled(path), encodeURI(path), encodeURIComponent(path)]),
    ),
  ].sort((a, b) => b.length - a.length);
  let written = text;
  for (const spelling of spellings)
    written = written.split(JSON.stringify(spelling).slice(1, -1)).join(MACHINE_PATH);
  return written;
}

/** The words a held-back record's id is written as, where a binding of another's commit names it. */
const HELD_RECORD = "a record this export holds back";

/**
 * A document's text with the id of every record the door held back written
 * as words (J-256, ruling 9): a commit another change's branch holds may be
 * tied to one, and the binding names it.
 * @param text the documents' JSON text
 * @param ids the held-back records' ids
 * @returns the text
 */
export function withoutHeldIds(text: string, ids: readonly string[]): string {
  let written = text;
  // An id is replaced whole, never where it begins or ends a longer id the export keeps: an id
  // is letters, digits and dashes, so any other character ends it, as does an escape before it,
  // a JSON one such as a line's end or a percent-encoded one such as a path's `%2F`.
  for (const id of [...ids].sort((a, b) => b.length - a.length)) {
    const spelled = JSON.stringify(id)
      .slice(1, -1)
      .replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    written = written.replace(
      new RegExp(
        `(?:(?<![A-Za-z0-9-])|(?<=%[0-9A-Fa-f]{2})|(?<=\\\\[bfnrt])|(?<=\\\\u[0-9A-Fa-f]{4}))${spelled}(?![A-Za-z0-9-])`,
        "gu",
      ),
      HELD_RECORD,
    );
  }
  return written;
}

/**
 * The desk with no item of greenline's health, which the scratch home's
 * status gave and which is no fact of the twin (J-256, ruling 9).
 * @param desk the desk's document as JSON
 * @returns the desk
 */
function withoutHealth(desk: JsonValue): JsonValue {
  const fields = z.record(z.string(), z.json()).safeParse(desk);
  const care = z.array(z.record(z.string(), z.json())).safeParse(fields.data?.["care"]);
  if (!fields.success || !care.success) return desk;
  return {
    ...fields.data,
    care: care.data.filter((item) => item["kind"] !== "errors" && item["kind"] !== "warnings"),
  };
}

/**
 * Write this checkout's twin as last saved as read-only pages into a folder
 * (J-256, ruling 9).
 * @param root the code checkout's root
 * @param env the environment the viewer reads under
 * @param folder the folder to write into
 * @param client the client app's text; undefined where this checkout has not built it
 * @returns what was written, or why nothing was
 */
export function exportInspector(
  root: string,
  env: CliEnvironment,
  folder: string,
  client: string | undefined,
): ExportOutcome {
  const target = resolve(folder);
  if (client === undefined)
    return {
      kind: "refused",
      reason: "the viewer's client is not built in this checkout: run pnpm build first",
    };
  const refusal = folderRefusal(target);
  if (refusal !== undefined) return { kind: "refused", reason: refusal };
  const home = real(greenlineHome());
  if (inside(real(target), home) || inside(real(target), real(root)))
    return {
      kind: "refused",
      reason: `${target} is inside the greenline home or this repository; give a folder outside both`,
    };
  const here = recordsHere(root);
  const manifest = workspaceSettings(root);
  if (here === undefined || manifest === undefined)
    return { kind: "refused", reason: "this checkout has no records folder yet" };
  const twin = folderTwinOf(here.store, here.name);
  const tip = twin === undefined ? undefined : refValueOf(here.store, `refs/heads/${twin}`);
  if (twin === undefined || tip === undefined)
    return { kind: "refused", reason: "nothing is saved on this checkout's twin yet" };
  // The door a send passes, with the standing choice the person's settings hold, read before the scratch home.
  const admits = admitsBy(manifest, () => env.installation.modes.modes.map((mode) => mode.name));
  const scratch = mkdtempSync(join(tmpdir(), "greenline-export-"));
  const before = process.env["GREENLINE_HOME"];
  try {
    // A scratch home of one store, two of its branches, no fetched ref, no local file and no person's settings.
    const scratchHome = join(scratch, "home");
    const store = join(scratchHome, "stores", basename(here.store));
    const repository = storeFolderPath(store, "repository");
    mkdirSync(dirname(repository), { recursive: true });
    // The store's branches over its own objects, read through git's alternates: nothing is copied and nothing written there.
    const scratchGit = bareRepository(repository);
    writeFileSync(
      join(repository, "objects", "info", "alternates"),
      `${join(storeFolderPath(here.store, "repository"), "objects")}\n`,
    );
    scratchGit.text(["update-ref", "--stdin"], {
      ...QUIET,
      input: scratchBranches(here.store, twin, tip),
    });
    const records = storeFolderPath(store, "records", here.name);
    mkdirSync(records, { recursive: true });
    // The worktree's note names the twin the folder holds, as git's own does, so the readers read its twin.
    const worktree = join(repository, "worktrees", here.name);
    mkdirSync(worktree, { recursive: true });
    writeFileSync(join(worktree, "HEAD"), `ref: refs/heads/${twin}\n`);
    writeFileSync(join(worktree, "gitdir"), `${join(records, ".git")}\n`);
    const kept = leaving(store, tip, admits);
    for (const [path, bytes] of treeFiles(store, tip, kept.paths)) {
      const file = join(records, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    process.env["GREENLINE_HOME"] = scratchHome;
    // The scratch store's index of bindings is laid from its twins first, so the lists count each change's commits as its pages do.
    bindingTable(root, true);
    const state = `export ${tip}`;
    const built = new Map<string, JsonValue | undefined>();
    const build = (address: string): JsonValue | undefined => {
      if (built.has(address)) return built.get(address);
      const answer = buildHere(root, env, address, "", state);
      const body = answer.status === 200 ? parseJson(answer.body) : undefined;
      built.set(address, body);
      return body;
    };
    const addresses = addressesOf(build);
    for (const address of addresses) build(address);
    const machine = [
      ...new Set([
        records,
        store,
        scratchHome,
        scratch,
        real(scratch),
        root,
        real(root),
        here.store,
        home,
        homedir(),
        tmpdir(),
        real(tmpdir()),
      ]),
    ].sort((a, b) => b.length - a.length);
    // Each document's text written without the held ids and the machine's paths; an address
    // that names either is left out whole, as the page then says it is not carried.
    const scrubbed = (written: string): string =>
      withoutHeldIds(withoutMachinePaths(written, machine), kept.heldIds);
    const documents = Object.fromEntries(
      [...built].flatMap(([address, body]) =>
        body === undefined || scrubbed(address) !== address
          ? []
          : [
              [
                address,
                parseJson(
                  scrubbed(JSON.stringify(address === "/api/desk" ? withoutHealth(body) : body)),
                ),
              ],
            ],
      ),
    );
    const text = JSON.stringify(documents);
    const exported = new Date().toISOString();
    const page = renderStaticPage(text, client, exported, (script) =>
      createHash("sha256").update(script).digest("base64"),
    );
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, PAGE), page);
    writeFileSync(join(target, NOTE), `${JSON.stringify({ format: 1, files: [PAGE] }, null, 2)}\n`);
    return {
      kind: "written",
      folder: target,
      documents: Object.keys(documents).length,
      records: kept.records,
      held: kept.held,
    };
  } finally {
    if (before === undefined) delete process.env["GREENLINE_HOME"];
    else process.env["GREENLINE_HOME"] = before;
    rmSync(scratch, { recursive: true, force: true });
  }
}
