import { captureLimitSchema, type CaptureLimit } from "./interface-check.ts";
import { z } from "zod";
import type { Result } from "../commons/result.ts";
import {
  contractFailure,
  contractOk,
  issuesFrom,
  parseJson,
  type ContractParseFailed,
} from "./contract.ts";
import { REGISTERS, type Register } from "./interface-facets.ts";
import { RECORDS } from "./store.ts";

/**
 * The interface ledger home, `ledger/interface/` (J-123 S1; J-253, ruling
 * 13; the generated-files list of `src/core/inspector/contract.ts`): the
 * workspace's own interface record beside the changes, one file for each
 * entry, so two twins that wrote different entries merge with no conflict.
 * `survey/<source>/<fact>.json` is one row of the survey's sheet under its
 * one source: measured by a command at a commit, read by the agent from a
 * file, or confirmed by the owner. `paths/<address>.json` is one address of the
 * interface, its register, its last capture and its last scores, the
 * address written as a file's name. Each file opens with its `generatedBy`
 * key. The sheet and the index are read from the files, never stored, and
 * their schemas are served to the viewer by the inspector's contract.
 */

/** The home, from the repository root. */
const INTERFACE_HOME = RECORDS.interface;
/** The survey's folder, one file for each row. */
export const SURVEY_HOME: string = `${INTERFACE_HOME}/survey`;
/** The path index's folder, one file for each address. */
export const PATHS_HOME: string = `${INTERFACE_HOME}/paths`;

/**
 * A name as a file's name: every character a path cannot hold escaped.
 * @param key the fact or the address
 * @returns the file's name, `.json` after it
 */
function fileOf(key: string): string {
  return `${encodeURIComponent(key).replace(/\./g, "%2E")}.json`;
}

/**
 * The name a file of the home is for, or undefined where its name is none.
 * @param name the file's name
 * @returns the fact or the address
 */
export function keyOfFile(name: string): string | undefined {
  if (!name.endsWith(".json")) return undefined;
  try {
    return decodeURIComponent(name.slice(0, -".json".length));
  } catch {
    return undefined;
  }
}

/** A survey row's source's kinds, each a folder of the survey's. */
export const SURVEY_KINDS = ["measured", "read", "confirmed"] as const;

/**
 * A survey row's file, from the records folder's root: under its source's
 * kind, so a measure written again replaces its own row of a fact and never
 * a row the agent read or the owner confirmed.
 * @param row the row
 * @returns the path
 */
export function surveyRowPath(row: SurveyRow): string {
  return `${SURVEY_HOME}/${row.source.kind}/${fileOf(row.fact)}`;
}

/**
 * An address's file, from the records folder's root.
 * @param address the address
 * @returns the path
 */
export function pathEntryPath(address: string): string {
  return `${PATHS_HOME}/${fileOf(address)}`;
}

const COMMIT = z.string().regex(/^[0-9a-f]{7,40}$/, "a commit's hash, 7 to 40 hex characters");
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "a date, or a date and time");

/** Where a sheet row's value came from. */
export type SurveySource =
  | { readonly kind: "measured"; readonly command: string; readonly commit: string }
  | { readonly kind: "read"; readonly from: string }
  | { readonly kind: "confirmed"; readonly date: string };

/** One row of the survey sheet: a fact of the interface, its value and its one source. */
export interface SurveyRow {
  readonly fact: string;
  readonly value: string;
  readonly source: SurveySource;
}

/** The survey sheet. */
export interface SurveySheet {
  readonly generatedBy: string;
  readonly rows: readonly SurveyRow[];
}

const rowSchema = z
  .object({
    fact: z.string().min(1),
    value: z.string().min(1),
    source: z.discriminatedUnion("kind", [
      z
        .object({ kind: z.literal("measured"), command: z.string().min(1), commit: COMMIT })
        .strict(),
      z.object({ kind: z.literal("read"), from: z.string().min(1) }).strict(),
      z.object({ kind: z.literal("confirmed"), date: DATE }).strict(),
    ]),
  })
  .strict();

/** The survey sheet's schema, which the inspector's contract serves. */
const surveySchema: z.ZodType<SurveySheet> = z
  .object({ generatedBy: z.string().min(1), rows: z.array(rowSchema) })
  .strict();

/** One row's file: its writer and the row. */
const rowFileSchema = z.object({ generatedBy: z.string().min(1), row: rowSchema }).strict();

/** The scores of a check at a path: the findings red by tier, and the floor's word on what was measured. */
export interface PathScores {
  readonly floor: number;
  readonly reflex: number;
  readonly finish: number;
}

/** A path's last capture: the visual it is, the widths taken and the commit. */
export interface PathCapture {
  /** The capture's place in the visual home, `<change-id>/<slug>` or `interface/<slug>`. */
  readonly visual: string;
  readonly widths: readonly number[];
  readonly commit: string;
  readonly at: string;
}

/** The fidelity read: the capture's colours measured against the home's palette. */
export interface PathFidelity {
  /** The share of the capture's sampled pixels whose colour the palette names, 0 to 1. */
  readonly inPalette: number;
  /** The colours seen most that the palette does not name, as hex. */
  readonly offPalette: readonly string[];
}

/** One address of the interface in the index. */
export interface PathEntry {
  readonly address: string;
  readonly register?: Register | undefined;
  readonly capture?: PathCapture | undefined;
  readonly scores?: PathScores | undefined;
  readonly fidelity?: PathFidelity | undefined;
  /** The limit the latest capture of the address met, where it made none; a capture clears it (J-191 S1). */
  readonly limit?: CaptureLimit | undefined;
}

/** The path index. */
export interface PathIndex {
  readonly generatedBy: string;
  readonly paths: readonly PathEntry[];
}

const scoresSchema = z
  .object({
    floor: z.number().int().min(0),
    reflex: z.number().int().min(0),
    finish: z.number().int().min(0),
  })
  .strict();

const entrySchema = z
  .object({
    address: z.string().regex(/^\//, "an address starts with '/'"),
    register: z.enum(REGISTERS).optional(),
    capture: z
      .object({
        visual: z.string().min(1),
        widths: z.array(z.number().int().positive()),
        commit: COMMIT,
        at: DATE,
      })
      .strict()
      .optional(),
    scores: scoresSchema.optional(),
    fidelity: z
      .object({
        inPalette: z.number().min(0).max(1),
        offPalette: z.array(z.string().regex(/^#[0-9a-f]{6}$/)),
      })
      .strict()
      .optional(),
    limit: captureLimitSchema.optional(),
  })
  .strict();

/** The path index's schema, which the inspector's contract serves. */
const pathsSchema: z.ZodType<PathIndex> = z
  .object({ generatedBy: z.string().min(1), paths: z.array(entrySchema) })
  .strict();

/** One address's file: its writer and the entry. */
const entryFileSchema = z.object({ generatedBy: z.string().min(1), entry: entrySchema }).strict();

/**
 * Parse the survey sheet, as the viewer's contract serves it.
 * @param text the sheet's text
 * @returns the sheet, or the issues that refused it
 */
export function parseSurvey(text: string): Result<SurveySheet, ContractParseFailed> {
  const parsed = surveySchema.safeParse(parseJson(text));
  return parsed.success
    ? contractOk(parsed.data)
    : contractFailure(SURVEY_HOME, issuesFrom(parsed.error.issues));
}

/**
 * Parse the path index, as the viewer's contract serves it.
 * @param text the index's text
 * @returns the index, or the issues that refused it
 */
export function parsePaths(text: string): Result<PathIndex, ContractParseFailed> {
  const parsed = pathsSchema.safeParse(parseJson(text));
  return parsed.success
    ? contractOk(parsed.data)
    : contractFailure(PATHS_HOME, issuesFrom(parsed.error.issues));
}

/** One file of the home as read: its writer and its row or entry. */
export interface HomeFile<T> {
  readonly generatedBy: string;
  readonly value: T;
}

/**
 * Parse one row's file.
 * @param text the file's text
 * @param source its path, for the refusal
 * @returns the row with its writer
 */
export function parseSurveyRow(
  text: string,
  source: string,
): Result<HomeFile<SurveyRow>, ContractParseFailed> {
  const parsed = rowFileSchema.safeParse(parseJson(text));
  return parsed.success
    ? contractOk({ generatedBy: parsed.data.generatedBy, value: parsed.data.row })
    : contractFailure(source, issuesFrom(parsed.error.issues));
}

/**
 * Parse one address's file.
 * @param text the file's text
 * @param source its path, for the refusal
 * @returns the entry with its writer
 */
export function parsePathEntry(
  text: string,
  source: string,
): Result<HomeFile<PathEntry>, ContractParseFailed> {
  const parsed = entryFileSchema.safeParse(parseJson(text));
  return parsed.success
    ? contractOk({ generatedBy: parsed.data.generatedBy, value: parsed.data.entry })
    : contractFailure(source, issuesFrom(parsed.error.issues));
}

/**
 * A row's file's text: its JSON, two spaces, `generatedBy` the first key as
 * the convention for generated files asks.
 * @param generatedBy the command that writes it
 * @param row the row
 * @returns the text, ending with a newline
 */
export function surveyRowText(generatedBy: string, row: SurveyRow): string {
  return `${JSON.stringify({ generatedBy, row }, null, 2)}\n`;
}

/**
 * An address's file's text, as {@link surveyRowText} writes a row's.
 * @param generatedBy the command that writes it
 * @param entry the entry
 * @returns the text, ending with a newline
 */
export function pathEntryText(generatedBy: string, entry: PathEntry): string {
  return `${JSON.stringify({ generatedBy, entry }, null, 2)}\n`;
}
