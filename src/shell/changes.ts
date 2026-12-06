import { BINDINGS_FILE } from "../core/binding.ts";
import { FRAME_MAP_FILE } from "../core/frame-map.ts";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { err, ok, type Result } from "../commons/result.ts";
import { isBriefFile } from "../core/brief.ts";
import { isChangeId, parseChangeRecord, typedChange, type TypedChange } from "../core/change.ts";
import { z } from "zod";
import { contractFailure, ContractParseFailed, parseJson } from "../core/contract.ts";
import { LINKS_FILE } from "../core/visuals.ts";
import { parseChecksFile, type CheckFacts, type HookRun } from "../core/facts.ts";
import type { ModesDefinition } from "../core/modes.ts";
import { agentsCounted } from "../core/mirror.ts";
import { methodAgents, type MethodAgents } from "../core/method-agents.ts";
import { parsePlanDocument, parseTicketsFile } from "../core/plan-documents.ts";
import {
  oldestFirst,
  onePerLoad,
  parseChangeLoads,
  settledLoads,
  type SkillLoadFact,
} from "../core/skill-loads.ts";
import type {
  ChangeEntry,
  ChangeFolder,
  ChangeOnDisk,
  ChangesOnDisk,
  ParsedFile,
  PlanContents,
  PlanOnDisk,
} from "../core/status.ts";
import { listFilesRecursive } from "./fs/walk.ts";
import { RECORDS } from "../core/store.ts";
import { recordsPath, localPath } from "./store.ts";

/**
 * The changes on disk, gathered and never judged: every Markdown file
 * directly under the workspace's `ledger/` is a change record,
 * parsed against the loaded modes; a change's folder of the same name holds
 * its reports and its check facts; and `plans/` holds the plan
 * directories. The ledger's managed `README.md` and every folder that is no
 * change's, such as the garden connector's `receipts/`, are not read. The
 * types it gathers into are the inputs of
 * `src/core/status.ts`, which derives the view from them.
 */

const MANAGED_GUIDE = "README.md";

/** The record files directly under the ledger folder, sorted; none when it is absent. */
function recordFiles(ledger: string): Result<readonly string[], ContractParseFailed> {
  try {
    return ok(
      readdirSync(ledger, { withFileTypes: true })
        .filter(
          (entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== MANAGED_GUIDE,
        )
        .map((entry) => entry.name)
        .sort(),
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return ok([]);
    return err(
      new ContractParseFailed(RECORDS.ledger, [
        { path: "", message: `the ledger folder cannot be read: ${String(error)}` },
      ]),
    );
  }
}

/**
 * The ids of the record files directly under the ledger, read by name and
 * never parsed: what the situation counts, whatever the installation.
 * @param root the repository root
 * @returns the ids, sorted; none when the ledger is absent; undefined when it cannot be read
 */
export function recordIds(root: string): readonly string[] | undefined {
  const names = recordFiles(recordsPath(root, "ledger"));
  return names._tag === "ok" ? names.value.map((name) => name.slice(0, -".md".length)) : undefined;
}

/**
 * The change a typed id names among this checkout's records (J-250, ruling
 * 18): a whole id, or any unique prefix of one; a prefix of several is
 * refused with the ids named. Hooks and guards read whole ids only and never
 * call this.
 * @param root the repository root
 * @param typed what the person typed
 * @returns the id, or the refusal
 */
export function resolveChange(root: string, typed: string): TypedChange {
  return typedChange(recordIds(root) ?? [], typed);
}

/**
 * List and parse every change record of a workspace.
 * @param root the repository root
 * @param definition the loaded modes definition
 * @returns one entry per record file, sorted by id; none when the ledger folder is absent; a refusal when it cannot be read
 */
export function listChangeRecords(
  root: string,
  definition: ModesDefinition,
): Result<readonly ChangeEntry[], ContractParseFailed> {
  const ledger = recordsPath(root, "ledger");
  const names = recordFiles(ledger);
  if (names._tag === "err") return names;
  return ok(
    names.value.map((name) => {
      const id = name.slice(0, -".md".length);
      try {
        const text = readFileSync(join(ledger, name), "utf8");
        return { id, text, record: parseChangeRecord(definition, name, text) };
      } catch (error) {
        return {
          id,
          text: undefined,
          record: contractFailure(name, [{ path: "", message: `unreadable: ${String(error)}` }]),
        };
      }
    }),
  );
}

const TICKETS = "tickets.md";

function read<T>(
  path: string,
  file: string,
  parse: (text: string) => Result<T, ContractParseFailed>,
): ParsedFile<T> {
  try {
    return { file, parsed: parse(readFileSync(path, "utf8")) };
  } catch (error) {
    return {
      file,
      parsed: contractFailure(file, [{ path: "", message: `unreadable: ${String(error)}` }]),
    };
  }
}

/** A folder or directory that could not be listed, kept on its own entry. */
function unreadable(where: string, detail: string): Result<never, ContractParseFailed> {
  return contractFailure(where, [{ path: "", message: `unreadable: ${detail}` }]);
}

/** A links file read for its count alone. */
const linksCount = z.object({ visuals: z.array(z.unknown()) });

/**
 * How many visuals a change's links file lists (J-173 S1), which the record
 * lint holds a done record to link.
 * @param folder the change's folder on the disk
 * @returns the count; none where the file stands nowhere or does not read
 */
function linkedVisualCount(folder: string): number {
  try {
    const read = linksCount.safeParse(parseJson(readFileSync(join(folder, LINKS_FILE), "utf8")));
    return read.success ? read.data.visuals.length : 0;
  } catch {
    return 0;
  }
}

/**
 * A change's folder as the record lint reads it (J-173 S1): its files,
 * relative to it, and how many visuals its links file lists.
 * @param root the repository root
 * @param id the change's id
 * @returns the folder's facts; none where no folder stands
 */
export function lintFolder(
  root: string,
  id: string,
): { readonly files: readonly string[]; readonly visuals: number } | undefined {
  const folder = recordsPath(root, "ledger", id);
  try {
    if (!existsSync(folder) || !statSync(folder).isDirectory()) return undefined;
    return { files: listFilesRecursive(folder), visuals: linkedVisualCount(folder) };
  } catch {
    return undefined;
  }
}

/**
 * The briefs of a change, local files of its working folder (J-250, ruling
 * 13), each with its text, undefined where it cannot be read.
 * @param root the repository root
 * @param id the change's id
 * @returns the briefs, by their file names
 */
export function briefsOf(root: string, id: string): ChangeFolder["briefs"] {
  const folder = localPath(root, "work", id);
  let names: readonly string[];
  try {
    names = readdirSync(folder).filter(isBriefFile).sort();
  } catch {
    return [];
  }
  return names.map((file) => {
    try {
      return { file, text: readFileSync(join(folder, file), "utf8"), path: join(folder, file) };
    } catch {
      return { file, text: undefined, path: join(folder, file) };
    }
  });
}

function folderOf(
  folder: string,
  where: string,
  briefs: ChangeFolder["briefs"],
): Result<ChangeFolder, ContractParseFailed> | undefined {
  let files: readonly string[];
  try {
    // A change whose ledger folder stands nowhere yet still shows the briefs its working folder holds.
    if (!existsSync(folder) || !statSync(folder).isDirectory())
      return briefs.length === 0
        ? undefined
        : ok({ reports: [], loads: [], briefs, checks: [], hookRuns: [], visuals: 0 });
    files = listFilesRecursive(folder);
  } catch (error) {
    return unreadable(where, String(error));
  }
  const isFacts = (file: string): boolean => file.startsWith("checks/") && file.endsWith(".json");
  // The loads the hooks write are generated facts, never a report the record cites.
  const isLoads = (file: string): boolean => /^skills\/[^/]+\.jsonl$/.test(file);
  // The frame map is derived from the record's own frame section (J-117 S1), so it is never a report;
  // nor the change's bindings, which the binder appends (J-252).
  const isFrameMap = (file: string): boolean => file === FRAME_MAP_FILE || file === BINDINGS_FILE;
  const checks: ParsedFile<CheckFacts>[] = [];
  const hookRuns: ParsedFile<HookRun>[] = [];
  for (const file of files.filter(isFacts)) {
    let text: string;
    try {
      text = readFileSync(join(folder, file), "utf8");
    } catch (error) {
      checks.push({
        file,
        parsed: contractFailure(file, [{ path: "", message: `unreadable: ${String(error)}` }]),
      });
      continue;
    }
    // A run a hook recorded sits beside the facts check wrote, read apart from them.
    const read = parseChecksFile(text, file);
    if (read.kind === "hook") hookRuns.push({ file, parsed: read.parsed });
    else checks.push({ file, parsed: read.parsed });
  }
  const loads: SkillLoadFact[] = [];
  for (const file of files.filter(isLoads)) {
    try {
      loads.push(...parseChangeLoads(readFileSync(join(folder, file), "utf8")));
    } catch {
      // A loads file that cannot be read shows no load; the facts are generated, never cited.
    }
  }
  // Each step report's text at the folder's top, whose links cite the folder's files beside the record's (J-291, ruling 6).
  const reportTexts: { file: string; text: string }[] = [];
  for (const file of files.filter((each) => /^[a-z]+-[1-9]\d*\.md$/.test(each))) {
    try {
      reportTexts.push({ file, text: readFileSync(join(folder, file), "utf8") });
    } catch {
      // A report that cannot be read cites nothing, and the record's links still count.
    }
  }
  return ok({
    reports: files.filter((file) => !isFacts(file) && !isLoads(file) && !isFrameMap(file)),
    reportTexts,
    // A read the harness cut, settled into the load it cut (J-203 S1); one fact per load, where two hooks wrote one load twice (J-208 S1).
    loads: settledLoads(oldestFirst(onePerLoad(loads))),
    briefs,
    checks,
    hookRuns,
    visuals: files.includes(LINKS_FILE) ? linkedVisualCount(folder) : 0,
  });
}

function contentsOf(
  directory: string,
  where: string,
  definition: ModesDefinition,
): Result<PlanContents, ContractParseFailed> {
  let markdown: readonly string[];
  try {
    markdown = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    return unreadable(where, String(error));
  }
  return ok({
    tickets: markdown.includes(TICKETS)
      ? read(join(directory, TICKETS), TICKETS, (text) =>
          parseTicketsFile(definition, TICKETS, text),
        )
      : undefined,
    documents: markdown
      .filter((file) => file !== TICKETS)
      .map((file) => read(join(directory, file), file, (text) => parsePlanDocument(file, text))),
  });
}

/**
 * Whether a plan the ledger holds lists tickets: what makes a record that
 * belongs to it, and names no ticket, its planning record (the mirror's
 * progress line, `src/core/progress.ts`).
 * @param root the repository root
 * @param name the plan's name
 * @param definition the modes definition
 * @returns true when the plan reads and lists tickets
 */
export function planHasTickets(root: string, name: string, definition: ModesDefinition): boolean {
  const contents = contentsOf(
    recordsPath(root, "plans", name),
    `${RECORDS.plans}/${name}`,
    definition,
  );
  return contents._tag === "ok" && contents.value.tickets !== undefined;
}

function plansOf(
  root: string,
  definition: ModesDefinition,
): Result<readonly PlanOnDisk[], ContractParseFailed> {
  const plans = recordsPath(root, "plans");
  let names: readonly string[];
  try {
    if (!existsSync(plans)) return ok([]);
    names = readdirSync(plans, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    return unreadable(RECORDS.plans, String(error));
  }
  return ok(
    names.map((name) => ({
      name,
      contents: contentsOf(join(plans, name), `${RECORDS.plans}/${name}`, definition),
    })),
  );
}

/** A raw log line's kind and the method an agent's start names, the fields the count reads. */
const KIND_LINE = z.object({
  kind: z.string(),
  method: z.string().nullable().optional().catch(undefined),
  agent: z.string().nullable().optional().catch(undefined),
});

/** The fresh agents the events counted against the mode's limit, and the agents a method started, by change. */
export interface AgentsFromEvents {
  readonly counted: ReadonlyMap<string, number>;
  readonly methods: ReadonlyMap<string, readonly MethodAgents[]>;
}

/**
 * The fresh agents each change's harness events counted, read from the raw
 * logs under the store's local `work/`, and apart the agents a method started
 * (J-134 S2); a change with none has no entry.
 * @param root the repository root
 * @param working the changes whose working folders to read
 * @returns the two counts, by change
 */
export function agentsFromEvents(root: string, working: readonly string[]): AgentsFromEvents {
  const counted = new Map<string, number>();
  const methods = new Map<string, readonly MethodAgents[]>();
  for (const id of working) {
    let text: string;
    try {
      text = readFileSync(localPath(root, "work", id, "events.jsonl"), "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n").flatMap((line) => {
      const read = KIND_LINE.safeParse(parseJson(line));
      return read.success ? [read.data] : [];
    });
    const count = agentsCounted(lines);
    if (count > 0) counted.set(id, count);
    const started = methodAgents(lines);
    if (started.length > 0) methods.set(id, started);
  }
  return { counted, methods };
}

/**
 * One change as `status` reads it from disk, its text the one given (J-271,
 * ruling 2): the record the save would commit, parsed against the modes,
 * with its folder and its briefs as the checkout holds them.
 * @param root the repository root
 * @param definition the loaded modes definition
 * @param id the change
 * @param text the record's text
 * @returns the change on disk
 */
export function changeHere(
  root: string,
  definition: ModesDefinition,
  id: string,
  text: string,
): ChangeOnDisk {
  return {
    id,
    text,
    record: parseChangeRecord(definition, `${id}.md`, text),
    folder: folderOf(
      recordsPath(root, "ledger", id),
      `${RECORDS.ledger}/${id}`,
      briefsOf(root, id),
    ),
  };
}

/**
 * The plan directories as `status` reads them, none where the plans folder
 * cannot be read, which status names itself.
 * @param root the repository root
 * @param definition the loaded modes definition
 * @returns the plans
 */
export function plansHere(root: string, definition: ModesDefinition): readonly PlanOnDisk[] {
  const plans = plansOf(root, definition);
  return plans._tag === "ok" ? plans.value : [];
}

/**
 * A fresh agent's own scratch folder, `<step>-<n>/` in the change's working folder, by
 * its absolute path: the folder its brief names and `greenline check
 * --round` sets `TMPDIR` to, inside the change's working folder that
 * `greenline tidy` removes.
 * @param root the repository root
 * @param change the change's id
 * @param step the step the agent serves
 * @param round the agent's number, the one its report takes
 * @returns the folder's absolute path
 */
export function scratchFolder(root: string, change: string, step: string, round: number): string {
  return localPath(root, "work", change, `${step}-${String(round)}`);
}

/**
 * The working folders under the store's local `work/`: each entry that is a
 * directory, not a link, and is named by a change id, sorted; none when the
 * folder is absent or cannot be listed, since the folder is git-ignored
 * scratch and a notice about it never hides a change.
 * @param root the repository root
 * @returns the change ids that name a working folder
 */
function workingFolders(root: string): readonly string[] {
  try {
    return readdirSync(localPath(root, "work"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isChangeId(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Gather every input `status` derives from: each change record with its
 * folder's reports and parsed check facts, and each plan directory with its
 * tickets file and plan documents, and the working folders under
 * the store's local `work/`. One file that fails to parse, or one
 * change folder or plan directory that cannot be listed, is kept as a failure
 * on its own entry beside the others; the ledger's earlier formats are left alone.
 * @param root the repository root
 * @param definition the loaded modes definition
 * @returns the changes and plans on disk, or a refusal when the ledger or plans folder cannot be read
 */
export function readChangesOnDisk(
  root: string,
  definition: ModesDefinition,
): Result<ChangesOnDisk, ContractParseFailed> {
  const records = listChangeRecords(root, definition);
  if (records._tag === "err") return records;
  const plans = plansOf(root, definition);
  if (plans._tag === "err") return plans;
  return ok({
    changes: records.value.map((entry) => ({
      ...entry,
      folder: folderOf(
        recordsPath(root, "ledger", entry.id),
        `${RECORDS.ledger}/${entry.id}`,
        briefsOf(root, entry.id),
      ),
    })),
    plans: plans.value,
    working: workingFolders(root),
  });
}
