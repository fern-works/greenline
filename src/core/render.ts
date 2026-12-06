import { SKELETONS_LINE, type Installation } from "./installation.ts";
import type { CorpusIntent } from "./corpus.ts";
import { trialSkillNames, type Manifest } from "./manifest.ts";
import { isSkillMounted } from "./connectors/registry.ts";
import { renderRecordSkeleton } from "./change.ts";
import { renderModeTable, STEP_KIND, type ModesDefinition } from "./modes.ts";
import { displayName, type SkillSource } from "./skill.ts";
import {
  CLAUDE_LOCAL_ADAPTER,
  FILE_ADAPTERS,
  freshJson,
  HARNESSES,
  JSON_ADAPTERS,
  type Harness,
} from "./adapters.ts";
import { guidePlace } from "./store.ts";

/**
 * Renderers (`docs/SPEC.md` §6). Pure and deterministic: identical
 * manifest + skills produce byte-identical output on every platform
 * (LF endings, forward-slash paths, sorted file order). Codex consumes
 * `.agents/skills/<name>/SKILL.md` plus per-skill `agents/openai.yaml`
 * activation policy; Claude Code consumes `.claude/skills/<name>/SKILL.md`;
 * both always-loaded policies share the managed `AGENTS.md`/`CLAUDE.md`
 * blocks. The repo-root `agents/openai.yaml` is the machine-readable
 * activation catalog.
 */

/** The managed-block key for the always-loaded policy region. */
export const POLICY_BLOCK_KEY: string = "policy";

/**
 * Where an install writes (J-251): the team's files, which the team tracks,
 * or one developer's, the same practice in each harness's local, untracked
 * place, every file named in the clone's exclude file.
 */
export type InstallLayout = "team" | "personal";

/**
 * The rules file Claude Code reads the block from on a personal install
 * (J-251, ruling 3): a rules file loads beside the project's instructions
 * and stops none of them, so a team's `AGENTS.md` still loads.
 */
export const CLAUDE_RULES_FILE: string = ".claude/rules/greenline.md";

/**
 * One desired file: a whole file, a managed block's body, or a harness
 * configuration greenline merges its entries into (`json`), whose content is
 * the file a workspace without one gets; the lock owns greenline's entries alone.
 */
export interface DesiredFile {
  readonly path: string;
  readonly kind: "file" | "block" | "json";
  /** The block key when kind is "block". */
  readonly key: string | undefined;
  /** Owned region text: full file content for "file", block body for "block", the new file for "json". */
  readonly content: string;
  /** Written executable, as a git hook's script is, so git runs it and no registration changes its mode. */
  readonly executable?: boolean | undefined;
}

/** Deterministic YAML double-quoted scalar (valid JSON escaping). */
function yamlScalar(value: string): string {
  return JSON.stringify(value);
}

function quoted(fields: {
  readonly name: string;
  readonly description: string;
  readonly explicit: boolean;
}): string {
  const fence = fields.explicit ? "disable-model-invocation: true\n" : "";
  return `---\nname: ${yamlScalar(fields.name)}\ndescription: ${yamlScalar(fields.description)}\n${fence}---\n\n`;
}

/**
 * A rendered SKILL.md: frontmatter + harness-neutral body, one trailing
 * newline. `explicit` is Codex discovery metadata, not another user
 * approval step. The request's authority governs invocation; there is no
 * Claude frontmatter fence: `disable-model-invocation` blocked invocation even
 * after consent, dead-ending every explicit pipeline stage in headless
 * runs (the exam, three hits, both profiles; ADR 0013 supersedes 0009).
 */
export function renderSkillFile(skill: SkillSource): string {
  return (
    quoted({
      name: skill.name,
      description: skill.description,
      explicit: false,
    }) +
    skill.body.trimEnd() +
    "\n"
  );
}

/**
 * Per-skill Codex activation metadata (`agents/openai.yaml` inside the
 * skill directory). Explicit skills opt out of implicit invocation,
 * matching `policy.allow_implicit_invocation`.
 */
export function renderCodexSkillMetadata(skill: SkillSource): string {
  const lines = [
    `interface:`,
    `  display_name: ${yamlScalar(displayName(skill.name))}`,
    `  short_description: ${yamlScalar(skill.description)}`,
  ];
  if (skill.activation === "explicit") {
    lines.push(`policy:`, `  allow_implicit_invocation: false`);
  }
  return lines.join("\n") + "\n";
}

/** The root catalog: which skills are installed, where, their kind, and how they activate. */
export function renderCodexCatalog(skills: readonly SkillSource[]): string {
  const rows = skills.map(
    (skill) =>
      `  - name: ${yamlScalar(skill.name)}\n` +
      `    path: ${yamlScalar(`.agents/skills/${skill.name}`)}\n` +
      `    kind: ${yamlScalar(skill.kind)}\n` +
      `    activation: ${yamlScalar(skill.activation)}`,
  );
  return `version: 1\nskills:\n${rows.join("\n")}\n`;
}

/** What the block is composed from. */
export interface PolicyBlockInput {
  /** The authored prose, `corpus/runtime/agent.md`: working here, the request loop, authority. */
  readonly guide: string;
  /** The modes definition: the mode table, the floors, the kinds and their when-sentences, the line. */
  readonly modes: ModesDefinition;
  /** The skills installed in this workspace, as `renderProjection` decides them. */
  readonly installed: readonly SkillSource[];
  /** Every skill the workspace may install, the excluded left out; an extra among them that is not installed is listed as installing on request. */
  readonly available: readonly SkillSource[];
  /** The manifest's intent rows: the situations that key the skills of a kind beside the line. */
  readonly intents: readonly CorpusIntent[];
}

/** A trial skill beside the line is installed only where `trials` names it, so its row is marked as a trial alone. */
const TRIAL_ROW_MARK = " (trial)";

/** "a", "a or b", "a, b or c". */
function orList(items: readonly string[]): string {
  return items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} or ${items.at(-1) ?? ""}`;
}

/** A kind's name as the first word of a heading or a column, its first letter upper case. */
function capitalized(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The floors, grouped by the mode each raises a proposal to, in the modes' order; empty with none. */
function renderFloors(modes: ModesDefinition): string {
  const groups = modes.modes.flatMap((mode) => {
    const risks = modes.floors.filter((floor) => floor.mode === mode.name).map((f) => f.risk);
    return risks.length === 0 ? [] : [`${mode.name} for ${orList(risks)}`];
  });
  return groups.length === 0
    ? ""
    : `A floor raises your proposal to at least the mode it names: ${groups.join("; ")}.`;
}

/**
 * The always-loaded policy region inside AGENTS.md (`workshop/components/block.md`):
 * the authored prose, then the mode table and the floors from the modes
 * definition, then the roster by kind, each kind in the definition's order
 * introduced once by its when-sentence. A kind placed on the line lists the
 * steps in the line's order with the skill serving each, which the mode
 * runs; a kind placed beside it is a table of the intent rows whose skills
 * are of that kind, keyed by the situation that calls each. A row keeps its
 * installed skills and an extra not installed, marked as installing on
 * request; a row with neither drops, and so does a kind with no row. The
 * steps' rows drop, since the line lists the steps. Descriptions stay in
 * each harness's per-skill metadata.
 */
export function renderAgentsPolicyBlock(input: PolicyBlockInput): string {
  const { modes } = input;
  const installed = new Set(input.installed.map((skill) => skill.name));
  // Every skill the block may name: an installed one, or an extra the
  // workspace has not asked for. Any other skill is absent and unnamed.
  const listed = new Map<string, SkillSource>([
    ...input.available
      .filter((skill) => skill.extra === true && !installed.has(skill.name))
      .map((skill): [string, SkillSource] => [skill.name, skill]),
    ...input.installed.map((skill): [string, SkillSource] => [skill.name, skill]),
  ]);
  const named = (skill: SkillSource, trialMarked: boolean): string => {
    const extra =
      skill.extra !== true
        ? ""
        : installed.has(skill.name)
          ? " (extra)"
          : " (extra, installs on request)";
    return `\`${skill.name}\`${extra}${skill.trial === true && !trialMarked ? TRIAL_ROW_MARK : ""}`;
  };
  const sections = modes.kinds.flatMap((kind) => {
    const ofKind = [...listed.values()].filter((skill) => skill.kind === kind.name);
    const body =
      kind.place === "ordered"
        ? renderLineOfKind(modes, kind.name, ofKind, named)
        : renderRowsOfKind(kind.name, input.intents, listed, named);
    return body === "" ? [] : [`## ${capitalized(kind.name)} skills\n\n${kind.when}\n\n${body}`];
  });
  const floors = renderFloors(modes);
  return [
    "> Owned region, generated by the greenline CLI. Do not edit.",
    input.guide.trim(),
    `## The modes\n\n${renderModeTable(modes).trimEnd()}${floors === "" ? "" : `\n\n${floors}`}`,
    ...sections,
  ].join("\n\n");
}

/**
 * The steps of a kind placed on the line, in the line's order, with the
 * skills serving each. The step kind lists every step, saying so where no
 * skill serves one; another kind lists the steps its skills stand at.
 */
function renderLineOfKind(
  modes: ModesDefinition,
  kindName: string,
  skills: readonly SkillSource[],
  named: (skill: SkillSource, trialMarked: boolean) => string,
): string {
  const lines = modes.steps.flatMap((step) => {
    const serving = skills.filter((skill) => skill.slot === step.name);
    if (serving.length === 0 && kindName !== STEP_KIND) return [];
    const [only] = serving;
    if (serving.length === 0) return [`${step.name}: no skill installed`];
    if (serving.length === 1 && only?.name === step.name) return [named(only, true)];
    return [`${step.name}: ${serving.map((skill) => named(skill, true)).join(", ")}`];
  });
  return lines.map((line, index) => `${index + 1}. ${line}`).join("\n");
}

/**
 * The intent rows whose skills are of a kind beside the line, in the
 * manifest's order, each keyed by its situation; empty when no row names a
 * skill the block may list.
 */
function renderRowsOfKind(
  kindName: string,
  intents: readonly CorpusIntent[],
  listed: ReadonlyMap<string, SkillSource>,
  named: (skill: SkillSource, trialMarked: boolean) => string,
): string {
  const rows = intents.flatMap((entry) => {
    const skills = entry.skills.flatMap((name) => {
      const skill = listed.get(name);
      return skill === undefined ? [] : [skill];
    });
    return skills.length === 0 || skills.some((skill) => skill.kind !== kindName)
      ? []
      : [`| ${entry.intent} | ${skills.map((skill) => named(skill, false)).join(", ")} |`];
  });
  return rows.length === 0
    ? ""
    : [`| The situation | ${capitalized(kindName)} |`, "| --- | --- |", ...rows].join("\n");
}

/**
 * The workspace's ledger guide, `LEDGER.md`: the authored
 * guide with its skeletons line replaced by the skeleton of each mode,
 * generated from the modes definition (`renderRecordSkeleton`), so `sync`
 * regenerates it whenever the definition changes. The CLI's refusals of a
 * record cite this guide.
 * @param guide the authored guide, holding {@link SKELETONS_LINE} once
 * @param modes the modes definition
 * @returns the installed guide
 */
export function renderLedgerGuide(guide: string, modes: ModesDefinition): string {
  const listed = (names: readonly string[]): string =>
    names.length < 2
      ? names.map((name) => `\`${name}\``).join("")
      : `${names
          .slice(0, -1)
          .map((name) => `\`${name}\``)
          .join(", ")} and \`${names.at(-1) ?? ""}\``;
  const split = (holder: "plan" | "ticket"): readonly string[] =>
    modes.steps
      .filter((step) => step.whenSplit === holder || step.whenSplit === "both")
      .map((step) => step.name);
  const splitLine = `When the work is split into tickets, the planning record holds the sections of ${listed(split("plan"))}, and each ticket's record those of ${listed(split("ticket"))}. Each record holds its share whole, a step its mode does not run saying \`none at <mode>\`.`;
  const floorsLine =
    modes.floors.length === 0
      ? []
      : [
          `The \`floors\` field names each floor you found by its name: ${modes.floors.map((floor) => `\`${floor.name}\` for ${floor.risk}`).join("; ")}.`,
          "",
        ];
  const skeletons = [
    splitLine,
    "",
    ...floorsLine,
    ...modes.modes.flatMap((mode) => [
      `### ${mode.name}`,
      "",
      "```markdown",
      renderRecordSkeleton(modes, mode).trimEnd(),
      "```",
      "",
    ]),
  ]
    .join("\n")
    .trimEnd();
  return guide
    .split("\n")
    .map((line) => (line === SKELETONS_LINE ? skeletons : line))
    .join("\n");
}

/** The always-loaded claude policy region inside CLAUDE.md. */
export function renderClaudePolicyBlock(): string {
  return `> Owned region, generated by the greenline CLI. Do not edit.\n\n@AGENTS.md`;
}

function byNameThenPath(a: DesiredFile, b: DesiredFile): number {
  if (a.path < b.path) return -1;
  if (a.path > b.path) return 1;
  return 0;
}

/**
 * The skills a workspace's settings install, by name. A trial skill beside
 * the line installs only where the workspace's `trials` names it, as a
 * connector's skill installs only while it is enabled; no skill on the line
 * is a trial (J-93 S1). The owed skills read the same roster (J-178 S1).
 * @param manifest the workspace's settings
 * @param installation the installation
 * @returns the installed skills, by name
 */
export function installedSkills(
  manifest: Manifest,
  installation: Installation,
): readonly SkillSource[] {
  const trialSkills = new Set(trialSkillNames(installation.modes, installation.skills));
  const mounted = (skill: SkillSource): boolean =>
    isSkillMounted(skill, manifest.skills, manifest.connectors) &&
    (!trialSkills.has(skill.name) || manifest.trials.includes(skill.name));
  return [...installation.skills].filter(mounted).sort((a, b) => (a.name < b.name ? -1 : 1));
}

/**
 * Compose the entire desired set for a workspace: harness projections,
 * the activation catalog, and both managed policy blocks. Blocks are
 * emitted even with zero skills so the owned region always exists.
 * Output is sorted by path and byte-deterministic. A personal install
 * (J-251, rulings 3 and 4) writes the same skills, guides and adapters,
 * the block for Claude Code in its rules file and its hooks in the local
 * settings file, and the `AGENTS.md` block only where Codex is a target;
 * no `CLAUDE.md` is written.
 */
export function renderProjection(
  manifest: Manifest,
  installation: Installation,
  present: ReadonlySet<Harness> = new Set(),
  layout: InstallLayout = "team",
): readonly DesiredFile[] {
  const { skills, intents, ledgerGuide, agentGuide, workGuide } = installation;
  const selected = installedSkills(manifest, installation);
  const trialSkills = new Set(trialSkillNames(installation.modes, skills));
  const files: DesiredFile[] = [];

  if (manifest.targets.includes("codex") && selected.length > 0) {
    files.push({
      path: "agents/openai.yaml",
      kind: "file",
      key: undefined,
      content: renderCodexCatalog(selected),
    });
    for (const skill of selected) {
      files.push({
        path: `.agents/skills/${skill.name}/SKILL.md`,
        kind: "file",
        key: undefined,
        content: renderSkillFile(skill),
      });
      files.push({
        path: `.agents/skills/${skill.name}/agents/openai.yaml`,
        kind: "file",
        key: undefined,
        content: renderCodexSkillMetadata(skill),
      });
      for (const file of skill.supportFiles ?? []) {
        files.push({
          path: `.agents/skills/${skill.name}/${file.path}`,
          kind: "file",
          key: undefined,
          content: file.content,
        });
      }
    }
  }
  if (manifest.targets.includes("claude-code")) {
    for (const skill of selected) {
      files.push({
        path: `.claude/skills/${skill.name}/SKILL.md`,
        kind: "file",
        key: undefined,
        content: renderSkillFile(skill),
      });
      for (const file of skill.supportFiles ?? []) {
        files.push({
          path: `.claude/skills/${skill.name}/${file.path}`,
          kind: "file",
          key: undefined,
          content: file.content,
        });
      }
    }
  }
  // The guides and the notices stand in the roster's folder of each harness the workspace targets, so no greenline folder stands in the project (J-250, ruling 21).
  const ledger = renderLedgerGuide(ledgerGuide, installation.modes);
  for (const target of manifest.targets)
    files.push(
      { path: guidePlace(target, "work"), kind: "file", key: undefined, content: workGuide },
      {
        path: guidePlace(target, "notices"),
        kind: "file",
        key: undefined,
        content: installation.notices,
      },
      { path: guidePlace(target, "ledger"), kind: "file", key: undefined, content: ledger },
    );
  const block = renderAgentsPolicyBlock({
    guide: agentGuide,
    modes: installation.modes,
    installed: selected,
    // An excluded skill is never offered: an exclusion wins over an include.
    available: skills.filter(
      (skill) =>
        !manifest.skills.exclude.includes(skill.name) &&
        (!trialSkills.has(skill.name) || manifest.trials.includes(skill.name)),
    ),
    intents,
  });
  if (layout === "team" || manifest.targets.includes("codex"))
    files.push({ path: "AGENTS.md", kind: "block", key: POLICY_BLOCK_KEY, content: block });
  if (layout === "team")
    files.push({
      path: "CLAUDE.md",
      kind: "block",
      key: POLICY_BLOCK_KEY,
      content: renderClaudePolicyBlock(),
    });
  else if (manifest.targets.includes("claude-code"))
    files.push({ path: CLAUDE_RULES_FILE, kind: "file", key: undefined, content: `${block}\n` });
  files.push(...renderHookFiles(manifest, present, layout));
  return files.sort(byNameThenPath);
}

/** A harness a personal install leaves out, and the tracked file that stops it (J-251, ruling 10). */
export interface LeftOut {
  readonly harness: Harness;
  /** The first file, by path, its install would write that the repository tracks. */
  readonly tracked: string;
}

/** A personal install's files, every one untracked, and the harnesses it leaves out. */
export interface PersonalProjection {
  readonly files: readonly DesiredFile[];
  readonly leftOut: readonly LeftOut[];
}

/**
 * The harness a rendered file belongs to: Codex's block, catalog, skills
 * and hooks, Claude Code's tree, and each adapter's file by its harness;
 * undefined for none.
 * @param path a desired file's path
 * @returns the harness
 */
export function harnessOfFile(path: string): Harness | undefined {
  if (
    path === "AGENTS.md" ||
    path === "agents/openai.yaml" ||
    path.startsWith(".agents/") ||
    path.startsWith(".codex/")
  )
    return "codex";
  if (path === "CLAUDE.md" || path.startsWith(".claude/")) return "claude-code";
  return [...JSON_ADAPTERS, ...FILE_ADAPTERS].find((adapter) => adapter.path === path)?.harness;
}

/**
 * A personal install's files (J-251, rulings 10 and 12): a harness is
 * installed only where every file its install writes is untracked, so a
 * harness with a tracked file among its files is left out with that file
 * named, and no tracked file is ever written or left out of the code's
 * tree, a file of no harness included.
 * @param files the personal layout's files, as {@link renderProjection} renders them
 * @param tracked the paths among them the repository tracks
 * @returns the files kept and the harnesses left out, in the harnesses' order
 */
export function personalProjection(
  files: readonly DesiredFile[],
  tracked: ReadonlySet<string>,
): PersonalProjection {
  const stopped = new Map<Harness, string>();
  for (const file of files) {
    const harness = harnessOfFile(file.path);
    if (harness !== undefined && tracked.has(file.path) && !stopped.has(harness))
      stopped.set(harness, file.path);
  }
  return {
    files: files.filter((file) => {
      const harness = harnessOfFile(file.path);
      return !tracked.has(file.path) && (harness === undefined || !stopped.has(harness));
    }),
    leftOut: HARNESSES.flatMap((harness) => {
      const path = stopped.get(harness);
      return path === undefined ? [] : [{ harness, tracked: path }];
    }),
  };
}

/**
 * The hooks' files (`workshop/components/installation-payload.md`, "The git
 * hooks and the adapters"): while `hooks.adapters` is on, the adapter of
 * each harness present: Claude Code and Codex where the targets name them,
 * the others where the shell found their files, and dsh's always, since its
 * bridge is the owner's to mount. The git hooks write no file into the
 * project: their registration calls the binary (J-248, ruling 12).
 * A personal install merges Claude Code's into the local settings file.
 * @param manifest the workspace's settings
 * @param present the harnesses the repository shows beside the targets
 * @param layout the install's layout
 * @returns the desired files
 */
export function renderHookFiles(
  manifest: Manifest,
  present: ReadonlySet<Harness>,
  layout: InstallLayout = "team",
): readonly DesiredFile[] {
  const files: DesiredFile[] = [];
  if (!manifest.hooks.adapters) return files;
  const harnesses = new Set<Harness>([...present, "dsh"]);
  if (manifest.targets.includes("claude-code")) harnesses.add("claude-code");
  if (manifest.targets.includes("codex")) harnesses.add("codex");
  for (const each of JSON_ADAPTERS) {
    const adapter =
      layout === "personal" && each.harness === "claude-code" ? CLAUDE_LOCAL_ADAPTER : each;
    if (harnesses.has(adapter.harness))
      files.push({ path: adapter.path, kind: "json", key: undefined, content: freshJson(adapter) });
  }
  for (const adapter of FILE_ADAPTERS)
    if (harnesses.has(adapter.harness))
      files.push({ path: adapter.path, kind: "file", key: undefined, content: adapter.content });
  return files;
}
