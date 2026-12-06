import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isBriefStep } from "../core/brief.ts";
import { parseRecordForm } from "../core/change.ts";
import { recordFacts, recordPath } from "../core/git-hooks.ts";
import { skillsHintNotice } from "../core/record-lint.ts";
import { eventsClosed } from "./hooks.ts";
import { changeLoads } from "./skill-loads.ts";
import { localPath, recordsPath, recordsRoot } from "./store.ts";

/**
 * The hooks' facts set beside the record's lines (J-176 S1; the register's
 * row of 2026-11-05, "The record's lines are the agent's"): where the
 * harness gives hooks, status shows what they saw as a hint the agent
 * reconciles against, and a line that disagrees with a hint is a notice,
 * never a refusal, since a harness without hooks has no such fact. Two
 * readings: the record's `skills` line against the loads the hooks noted,
 * and each fresh agent's report against its brief's nonce, which tells the
 * record the agent read the brief where the harness shows no spawn. A
 * report stands in the change's folder of the records folder and its brief
 * in the change's working folder, where `greenline brief` writes it (J-250,
 * ruling 13); a done or dropped change whose working folder stands nowhere,
 * as after its tidy, gets no brief hint, its briefs being working files
 * (J-276, ruling 2).
 */

/** A brief's nonce, as `greenline brief` writes it in the report's first line it asks for. */
const NONCE = /<!-- brief nonce ([0-9a-f]{4,}) -->/;

/** A brief's file name: its step and number. */
const BRIEF = /^brief-([a-z][a-z0-9-]*)-([1-9]\d*)\.md$/;

/** A fresh agent's report's file name: its step and number. */
const REPORT = /^([a-z][a-z0-9-]*)-([1-9]\d*)\.md$/;

/** The notice for a report whose brief's nonce it does not cite. */
const UNCITED = "so nothing shows the agent read it; say in the section how the agent was started";

/** The notice for a report of a briefed step that stands with no brief the command wrote (J-192 S1). */
const UNBRIEFED =
  "so nothing shows the agent read one; start each fresh agent from the path greenline brief prints";

/** A file's text, undefined where it does not read. */
function textOf(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The files of a change's folder in the records folder and of its working
 * folder, where its reports and its briefs stand; none where the working
 * folder stands nowhere, as after the change's tidy (J-276, ruling 2).
 */
interface Folders {
  readonly reports: string;
  readonly files: readonly string[];
  readonly work: string;
  readonly briefs: readonly string[];
}

/** A folder's file names, undefined where it does not read. */
function namesIn(folder: string): readonly string[] | undefined {
  try {
    return readdirSync(folder);
  } catch {
    return undefined;
  }
}

/**
 * The change's two folders and their files, undefined where its reports'
 * folder does not read, or where its working folder stands nowhere and its
 * record is done or dropped, as after its tidy (J-276, ruling 2), in the
 * records folder or on the change's twin as last saved where this
 * checkout's records are on another (J-289, ruling 5); an open change with
 * no working folder yet holds no brief.
 */
function foldersOf(root: string, id: string): Folders | undefined {
  const reports = recordsPath(root, "ledger", id);
  const work = localPath(root, "work", id);
  const files = namesIn(reports);
  if (files === undefined) return undefined;
  const inWork = namesIn(work);
  if (inWork === undefined) {
    const state = recordFacts(textOf(join(recordsRoot(root), recordPath(id))) ?? "").state;
    // The change's twin as last saved decides where this checkout's records are on another twin (J-289, ruling 5).
    if (state === "done" || state === "dropped" || eventsClosed(root, id)) return undefined;
  }
  return { reports, files, work, briefs: (inWork ?? []).filter((file) => BRIEF.test(file)) };
}

/**
 * The reports in a change's folder that do not cite their brief's nonce:
 * each `<step>-<n>.md` whose `brief-<step>-<n>.md` the working folder holds
 * and whose nonce the report does not carry.
 * @param folders the change's folders
 * @returns the reports, by file name
 */
function uncitedReports(folders: Folders): readonly string[] {
  return folders.briefs.flatMap((file) => {
    const brief = BRIEF.exec(file);
    if (brief === null) return [];
    const nonce = NONCE.exec(textOf(join(folders.work, file)) ?? "")?.[1];
    const report = `${brief[1] ?? ""}-${brief[2] ?? ""}.md`;
    if (!folders.files.includes(report)) return [];
    const text = textOf(join(folders.reports, report));
    return nonce === undefined || text === undefined || text.includes(nonce) ? [] : [report];
  });
}

/**
 * The reports of a briefed step, design's, anticipate's, review's or
 * verify's, that stand with no brief in the working folder (J-192 S1): the
 * command writes every such step's brief, so a report with none was started
 * from a brief the builder wrote, or none.
 * @param folders the change's folders
 * @returns the reports, by file name
 */
function unbriefedReports(folders: Folders): readonly string[] {
  return folders.files.filter((file) => {
    const report = REPORT.exec(file);
    return (
      report !== null &&
      isBriefStep(report[1] ?? "") &&
      !folders.briefs.includes(`brief-${report[1] ?? ""}-${report[2] ?? ""}.md`)
    );
  });
}

/**
 * The after-tool notice for one report a tool wrote (J-192 S1): the hook
 * reads a helper's report for its brief's nonce, anticipate's as review's,
 * and names one that cites none, or one of a briefed step with no brief.
 * @param root the repository root
 * @param id the change
 * @param report the report's file name in the change's folder
 * @returns the notice, or undefined where the report cites its brief's nonce or is no briefed step's
 */
export function reportNonceNotice(root: string, id: string, report: string): string | undefined {
  const folders = foldersOf(root, id);
  if (folders === undefined) return undefined;
  if (uncitedReports(folders).includes(report))
    return `${report} cites no nonce of its brief, ${UNCITED}`;
  if (unbriefedReports(folders).includes(report))
    return `${report} stands with no brief greenline brief wrote, ${UNBRIEFED}`;
  return undefined;
}

/**
 * The hints line the mirror and status print beside an open change, where
 * a record's line disagrees with what the hooks saw, or undefined where
 * nothing disagrees.
 * @param root the repository root
 * @param id the change
 * @returns the line, unindented
 */
export function recordHintsLine(root: string, id: string): string | undefined {
  const text = textOf(join(recordsRoot(root), recordPath(id)));
  if (text === undefined) return undefined;
  const form = parseRecordForm(`${id}.md`, text);
  const loaded = changeLoads(root, id).map((load) => load.skill);
  const skills =
    form._tag === "ok" && loaded.length > 0
      ? skillsHintNotice(form.value.skills, loaded)
      : undefined;
  const folders = foldersOf(root, id);
  const uncited = folders === undefined ? [] : uncitedReports(folders);
  const unbriefed = folders === undefined ? [] : unbriefedReports(folders);
  const notes = [
    ...(skills === undefined ? [] : [skills]),
    ...(uncited.length === 0
      ? []
      : [
          `${uncited.join(", ")} cite${uncited.length === 1 ? "s" : ""} no nonce of ${uncited.length === 1 ? "its" : "their"} brief, ${UNCITED}`,
        ]),
    ...(unbriefed.length === 0
      ? []
      : [
          `${unbriefed.join(", ")} stand${unbriefed.length === 1 ? "s" : ""} with no brief greenline brief wrote, ${UNBRIEFED}`,
        ]),
  ];
  return notes.length === 0 ? undefined : `hints: ${notes.join("; ")}`;
}
