import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Result } from "../commons/result.ts";
import type { ContractParseFailed } from "../core/contract.ts";
import {
  keyOfFile,
  parsePathEntry,
  parseSurveyRow,
  pathEntryPath,
  pathEntryText,
  PATHS_HOME,
  surveyRowPath,
  surveyRowText,
  SURVEY_HOME,
  SURVEY_KINDS,
  type PathEntry,
  type SurveyRow,
} from "../core/interface-home.ts";
import { atomicWriteFile } from "./fs/io.ts";
import { placeOf } from "./store.ts";

/*
 * The interface home on disk (J-253, ruling 13): one file for each survey
 * row and each address, read and written here alone, so the check, the
 * capture and the viewer read the same files.
 */

/** One file of the home that does not read, with why. */
export interface HomeUnread {
  readonly path: string;
  readonly message: string;
}

/** The survey's rows as their files give them, and each file that does not read. */
export interface SurveyRead {
  readonly rows: readonly SurveyRow[];
  readonly unread: readonly HomeUnread[];
}

/** The path index's entries as their files give them, and each file that does not read. */
export interface PathsRead {
  readonly entries: readonly PathEntry[];
  readonly unread: readonly HomeUnread[];
}

/** One address's entry as its file holds it, or the refusal's words where it does not read. */
export interface PathEntryRead {
  readonly entry: PathEntry | undefined;
  readonly unread?: string | undefined;
}

/** The names of the files a folder of the home holds, sorted. */
function namesIn(root: string, folder: string): readonly string[] {
  try {
    return readdirSync(placeOf(root, folder))
      .filter((name) => keyOfFile(name) !== undefined)
      .sort();
  } catch {
    return [];
  }
}

/** A file's text, or undefined. */
function textAt(root: string, path: string): string | undefined {
  try {
    return readFileSync(placeOf(root, path), "utf8");
  } catch {
    return undefined;
  }
}

/** A refusal's issues in one line. */
function issuesOf(result: Result<unknown, ContractParseFailed>): string {
  return result._tag === "err" ? result.error.issues.map((issue) => issue.message).join("; ") : "";
}

/**
 * The survey's rows, each from its file, the measured first and in the
 * order of their facts, with each file that does not read named.
 * @param root the code checkout's root
 * @returns the rows and the files that do not read
 */
export function surveyRows(root: string): SurveyRead {
  const rows: SurveyRow[] = [];
  const unread: HomeUnread[] = [];
  for (const kind of SURVEY_KINDS)
    for (const name of namesIn(root, `${SURVEY_HOME}/${kind}`)) {
      const path = `${SURVEY_HOME}/${kind}/${name}`;
      const parsed = parseSurveyRow(textAt(root, path) ?? "", path);
      if (parsed._tag === "ok") rows.push(parsed.value.value);
      else unread.push({ path, message: issuesOf(parsed) });
    }
  return { rows, unread };
}

/**
 * Write survey rows, each to its own file under its source's kind.
 * @param root the code checkout's root
 * @param generatedBy the command that writes them
 * @param rows the rows
 * @returns the first file that could not be written, or undefined
 */
export function writeSurveyRows(
  root: string,
  generatedBy: string,
  rows: readonly SurveyRow[],
): string | undefined {
  for (const row of rows) {
    const path = placeOf(root, surveyRowPath(row));
    mkdirSync(dirname(path), { recursive: true });
    if (atomicWriteFile(path, surveyRowText(generatedBy, row))._tag === "err") return path;
  }
  return undefined;
}

/**
 * Every address's entry, each from its file in the order of the files'
 * names, with each file that does not read named.
 * @param root the code checkout's root
 * @returns the entries and the files that do not read
 */
export function pathEntries(root: string): PathsRead {
  const entries: PathEntry[] = [];
  const unread: HomeUnread[] = [];
  for (const name of namesIn(root, PATHS_HOME)) {
    const path = `${PATHS_HOME}/${name}`;
    const parsed = parsePathEntry(textAt(root, path) ?? "", path);
    if (parsed._tag === "ok") entries.push(parsed.value.value);
    else unread.push({ path, message: issuesOf(parsed) });
  }
  return { entries, unread };
}

/**
 * One address's entry as its file holds it: undefined where none stands,
 * or the refusal's words where it does not read.
 * @param root the code checkout's root
 * @param address the address
 * @returns the entry
 */
export function pathEntryOf(root: string, address: string): PathEntryRead {
  const path = pathEntryPath(address);
  const text = textAt(root, path);
  if (text === undefined) return { entry: undefined };
  const parsed = parsePathEntry(text, path);
  return parsed._tag === "ok"
    ? { entry: parsed.value.value }
    : { entry: undefined, unread: issuesOf(parsed) };
}

/**
 * Write one address's entry to its file.
 * @param root the code checkout's root
 * @param generatedBy the command that writes it
 * @param entry the entry
 * @returns true where it was written
 */
export function writePathEntry(root: string, generatedBy: string, entry: PathEntry): boolean {
  const path = placeOf(root, pathEntryPath(entry.address));
  mkdirSync(join(path, ".."), { recursive: true });
  return atomicWriteFile(path, pathEntryText(generatedBy, entry))._tag === "ok";
}
