import { readFileSync } from "node:fs";
import { join } from "node:path";
import { err, ok, type Result } from "../commons/result.ts";
import type { Harness, SurfaceFacts } from "../core/adapters.ts";
import type { Installation } from "../core/installation.ts";
import type { Manifest } from "../core/manifest.ts";
import {
  personalProjection,
  renderProjection,
  type DesiredFile,
  type InstallLayout,
  type LeftOut,
} from "../core/render.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { commonGitDirectory, setLocalConfig, unsetLocalConfig } from "./git.ts";
import { gitAt } from "./store.ts";

/*
 * The personal install (J-251; N-77, section 3, statement 5): the same
 * practice for one developer on a team's repository, every file it writes
 * untracked and named between greenline's two lines of the clone's own
 * exclude file, and the mode kept in the clone's own git configuration
 * (ruling 9), so `.greenline.json` is the same file in both installs. A
 * harness is installed only where every file its install writes is
 * untracked (ruling 10), so no tracked byte is ever changed and no file the
 * team tracks leaves the code's tree (ruling 12).
 */

/** A personal install's write outside the project did not happen: the mark, or the exclude file. */
class PersonalWriteFailed extends Error {
  readonly _tag = "PersonalWriteFailed" as const;
}

/** The key of the clone's own git configuration that marks a personal install (J-251, ruling 9). */
const PERSONAL_KEY = "greenline.personal";

/** The line that opens greenline's entries in the clone's exclude file (J-251, ruling 11). */
export const EXCLUDE_BEGIN =
  "# greenline: the personal install's files, written by greenline; edit outside these lines";

/** The line that closes them. */
export const EXCLUDE_END = "# greenline: end of the personal install's files";

/** git's reading of a configuration value as a boolean: a key with no value is true, and true, yes, on and 1 are. */
function configTrue(value: string | undefined): boolean {
  if (value === undefined) return true;
  const bare = value
    .replace(/\s[#;].*$/, "")
    .trim()
    .replace(/^"(.*)"$/, "$1");
  return ["true", "yes", "on", "1"].includes(bare.toLowerCase());
}

/**
 * The install's layout, read from the clone's own git configuration file
 * with no git process, so a hook's read starts none (N-77, section 5,
 * statement 6): personal where `greenline.personal` is true, as
 * `git config --local` wrote it, and the team's elsewhere.
 * @param root the repository root
 * @returns the layout
 */
export function installLayoutOf(root: string): InstallLayout {
  const common = commonGitDirectory(root);
  if (common === undefined) return "team";
  let text: string;
  try {
    text = readFileSync(join(common, "config"), "utf8");
  } catch {
    return "team";
  }
  let section = "";
  let personal = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const header = /^\[\s*([A-Za-z0-9.-]+)\s*(?:"[^"]*")?\s*\]/.exec(line);
    if (header !== null) {
      // A subsection, `[greenline "x"]`, is another section than `[greenline]`.
      section = line.includes('"') ? "" : (header[1] ?? "").toLowerCase();
      continue;
    }
    const entry = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=\s*(.*))?$/.exec(line);
    if (section === "greenline" && entry?.[1]?.toLowerCase() === "personal")
      personal = configTrue(entry[2]);
  }
  return personal ? "personal" : "team";
}

/**
 * Mark the clone's install personal, or take the mark out (J-251, ruling 9).
 * @param root the repository root
 * @param personal true to mark it, false to take the mark out
 * @returns nothing, or why git did not write it
 */
export function markPersonal(root: string, personal: boolean): Result<void, PersonalWriteFailed> {
  const written = personal
    ? setLocalConfig(root, PERSONAL_KEY, "true")
    : unsetLocalConfig(root, PERSONAL_KEY);
  return written._tag === "ok"
    ? ok(undefined)
    : err(new PersonalWriteFailed(`git could not write ${PERSONAL_KEY}: ${written.error.message}`));
}

/**
 * The paths among those given that the repository tracks, by the index
 * the git environment names; undefined where git cannot say.
 * @param root the repository root
 * @param paths the paths, `/`-separated from the root
 * @returns the tracked ones
 */
export function trackedAmong(
  root: string,
  paths: readonly string[],
): ReadonlySet<string> | undefined {
  if (paths.length === 0) return new Set();
  // One short command whatever the list's length: the top-level entries the paths stand under.
  const tops = [...new Set(paths.map((path) => path.split("/")[0] ?? path))].sort();
  try {
    const listed = gitAt(root).text(
      ["ls-files", "-z", "--cached", "--", ...tops.map((top) => `:(literal)${top}`)],
      { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1024 * 1024 * 1024 },
    );
    const tracked = new Set(listed.split("\0"));
    return new Set(paths.filter((path) => tracked.has(path)));
  } catch {
    return undefined;
  }
}

/** What an install writes here: its files, its layout, and the harnesses a personal install leaves out. */
export interface ProjectionHere {
  readonly layout: InstallLayout;
  readonly files: readonly DesiredFile[];
  readonly leftOut: readonly LeftOut[];
}

/**
 * The files an install writes in this clone (J-251, rulings 3, 4 and 10):
 * the team's projection, or a personal install's with every harness that
 * would write a tracked file left out; undefined where a personal
 * install's tracked files cannot be read.
 * @param root the repository root
 * @param manifest the settings
 * @param installation the installed version's payload
 * @param present the harnesses the repository shows beside the targets
 * @param layout the layout, the clone's by default
 * @returns the projection
 */
export function projectionHere(
  root: string,
  manifest: Manifest,
  installation: Installation,
  present: ReadonlySet<Harness>,
  layout: InstallLayout = installLayoutOf(root),
): ProjectionHere | undefined {
  const files = renderProjection(manifest, installation, present, layout);
  if (layout === "team") return { layout, files, leftOut: [] };
  const tracked = trackedAmong(
    root,
    files.map((file) => file.path),
  );
  return tracked === undefined ? undefined : { layout, ...personalProjection(files, tracked) };
}

/**
 * The clone's own exclude file, `info/exclude` in the git directory every
 * worktree shares; undefined where none reads.
 * @param root the repository root
 * @returns its path
 */
function excludeFileOf(root: string): string | undefined {
  const common = commonGitDirectory(root);
  return common === undefined ? undefined : join(common, "info", "exclude");
}

/** An exclude line naming one path from the root, git's pattern characters escaped. */
function excludeLine(path: string): string {
  return `/${path.replace(/[\\*?[]/g, (char) => `\\${char}`).replace(/ $/, "\\ ")}`;
}

/** The exclude file's lines and where greenline's stand, or why the file cannot be read. */
interface ExcludeReading {
  readonly path: string;
  readonly text: string;
  /** The first line of greenline's and the line after its last, where they stand. */
  readonly block: { readonly start: number; readonly end: number } | undefined;
}

function readExclude(root: string): Result<ExcludeReading, PersonalWriteFailed> {
  const path = excludeFileOf(root);
  if (path === undefined)
    return err(new PersonalWriteFailed("the clone's git directory cannot be read"));
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      return err(
        new PersonalWriteFailed(`the exclude file ${path} cannot be read: ${String(error)}`),
      );
  }
  const lines = text.split("\n");
  const start = lines.indexOf(EXCLUDE_BEGIN);
  if (start === -1) return ok({ path, text, block: undefined });
  const close = lines.indexOf(EXCLUDE_END, start);
  if (close === -1)
    return err(
      new PersonalWriteFailed(
        `the exclude file ${path} holds greenline's opening line and no closing one; mend it by hand, since greenline touches no other line`,
      ),
    );
  // Offsets in characters: the block's first character, and the character after its closing line's newline.
  const before = lines.slice(0, start).join("\n");
  const startAt = start === 0 ? 0 : before.length + 1;
  const through = lines.slice(0, close + 1).join("\n").length;
  const end = Math.min(text.length, through + 1);
  return ok({ path, text, block: { start: startAt, end } });
}

/**
 * The paths greenline's lines in the clone's exclude file name, in their
 * order; undefined where the file holds none or cannot be read.
 * @param root the repository root
 * @returns the paths
 */
export function excludedPaths(root: string): readonly string[] | undefined {
  const read = readExclude(root);
  if (read._tag === "err" || read.value.block === undefined) return undefined;
  return read.value.text
    .slice(read.value.block.start, read.value.block.end)
    .split("\n")
    .filter((line) => line.startsWith("/"))
    .map((line) => line.slice(1).replace(/\\(.)/g, "$1"));
}

/**
 * Write greenline's lines in the clone's exclude file (J-251, ruling 11):
 * each path named between the two marker lines, where they stood, or at the
 * file's end; with no path, the lines and their markers are taken out. No
 * other line of the file is touched, and an unchanged file is not written.
 * @param root the repository root
 * @param paths the paths to name; empty to take greenline's lines out
 * @returns nothing, or why the file was not written
 */
export function writeExclude(
  root: string,
  paths: readonly string[],
): Result<void, PersonalWriteFailed> {
  const read = readExclude(root);
  if (read._tag === "err") return read;
  const { path, text, block } = read.value;
  const lines = [...new Set(paths)].sort().map(excludeLine);
  const ours = lines.length === 0 ? "" : `${[EXCLUDE_BEGIN, ...lines, EXCLUDE_END].join("\n")}\n`;
  const next =
    block === undefined
      ? ours === ""
        ? text
        : `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${ours}`
      : `${text.slice(0, block.start)}${ours}${text.slice(block.end)}`;
  if (next === text) return ok(undefined);
  const written = atomicWriteFile(path, next);
  return written._tag === "err"
    ? err(new PersonalWriteFailed(written.error.message))
    : ok(undefined);
}

/**
 * A harness's surface as a personal install reads it (J-251, ruling 8): no
 * worktree, for every harness, since a new worktree holds none of the
 * install's untracked files.
 * @param row the harness's surface
 * @param layout the install's layout
 * @returns the row
 */
export function surfaceOfLayout(row: SurfaceFacts, layout: InstallLayout): SurfaceFacts {
  return layout === "personal" ? { ...row, worktree: "no" } : row;
}
