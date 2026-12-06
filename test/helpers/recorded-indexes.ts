/**
 * A recorded run's single indexes laid as one file for each entry (J-253,
 * ruling 13), for a test whose fixture is a run recorded before 0.3.0: the
 * product reads no single index of the atlas, the documents or the
 * interface home and converts none, so the test lays its fixture's entries
 * as the files greenline reads, and removes the index.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { pathEntryPath, surveyRowPath, type SurveyRow } from "../../src/core/interface-home.ts";
import { recordsOf } from "./records.ts";

const PATHS = z.object({
  generatedBy: z.string(),
  paths: z.array(z.looseObject({ address: z.string() })),
});

const SURVEY = z.object({
  generatedBy: z.string(),
  rows: z.array(
    z.object({
      fact: z.string(),
      value: z.string(),
      source: z.union([
        z.object({ kind: z.literal("measured"), command: z.string(), commit: z.string() }),
        z.object({ kind: z.literal("read"), from: z.string() }),
        z.object({ kind: z.literal("confirmed"), date: z.string() }),
      ]),
    }),
  ),
});

/** Write a file of the records folder, its folder made. */
function lay(folder: string, path: string, text: string): void {
  const file = join(folder, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * Lay a recorded run's interface home as one file for each address and each
 * survey row, and remove its two single indexes.
 * @param root the workspace's root
 */
export function layRecordedIndexes(root: string): void {
  const folder = recordsOf(root);
  const paths = join(folder, "ledger", "interface", "paths.json");
  if (existsSync(paths)) {
    const index = PATHS.parse(JSON.parse(readFileSync(paths, "utf8")));
    for (const entry of index.paths)
      lay(
        folder,
        pathEntryPath(entry.address),
        `${JSON.stringify({ generatedBy: index.generatedBy, entry }, null, 2)}\n`,
      );
    rmSync(paths);
  }
  const survey = join(folder, "ledger", "interface", "survey.json");
  if (existsSync(survey)) {
    const sheet = SURVEY.parse(JSON.parse(readFileSync(survey, "utf8")));
    for (const row of sheet.rows)
      lay(
        folder,
        surveyRowPath(row satisfies SurveyRow),
        `${JSON.stringify({ generatedBy: sheet.generatedBy, row }, null, 2)}\n`,
      );
    rmSync(survey);
  }
}
