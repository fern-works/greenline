import { z } from "zod";
import type { Result } from "../commons/result.ts";
import {
  connectorChoiceIssues,
  connectorsSchema,
  type ConnectorEntries,
  type ConnectorsConfiguration,
} from "./connectors/registry.ts";
import {
  checkFormat,
  contractFailure,
  contractOk,
  isJsonObject,
  issuesFrom,
  parseJson,
  type ContractParseFailed,
  type InvalidField,
} from "./contract.ts";
import { kindNamed, type ModesDefinition } from "./modes.ts";
import { declaredCheckSchema, type DeclaredCheck } from "./checks.ts";
import { DEFAULT_FILE_TOKENS } from "./file-tokens.ts";
import type { GroundSetting } from "./ground.ts";
import { FRAMEWORKS, PLATFORMS, type Framework, type Platform } from "./interface-facets.ts";
import { GARDEN_COMMAND } from "./connectors/garden.ts";
import { pairSchema, type Pair } from "./pair.ts";
import { gardenExecutableOf, type PersonalChoices } from "./personal-settings.ts";

/*
 * The settings a workspace installs under (J-248, ruling 4; N-77, section 3,
 * statement 2, and section 4). The project's own are `.greenline.json` at
 * format 1: the pair, the installed version and the lock's digest, the
 * targets, the skills and the trial skills, the checks, the hooks and the
 * interface settings, and no personal preference. The person's three
 * choices, `proceed`, `ground` and the garden executable, live in the
 * greenline home's settings file (`personal-settings.ts`). A `Manifest` is
 * the two read together, as every command and hook reads them.
 */

/** The format number `.greenline.json` carries. */
export const SETTINGS_FORMAT = 1 as const;
export type TargetName = "codex" | "claude-code";
/** The `proceed` setting's value that lets the agent proceed under no mode without waiting. */
export const NO_PROCEED = "none";
/** Repository installation choices, with the person's own read beside them; engineering policy stays in the decision home. */
export interface Manifest {
  readonly format: typeof SETTINGS_FORMAT;
  /** The pair `.greenline.json` carries; absent, the install is unpaired (N-77, section 7, statement 6). */
  readonly pair?: Pair | undefined;
  /** The version of greenline that last installed or synced the workspace. */
  readonly version?: string | undefined;
  /** The digest of the lock's body, which the artifacts hold under it; absent, no lock is known. */
  readonly lock?: string | undefined;
  /** The artifacts remote's address, written only where the project's real one differs from the derived one (N-77, section 3, statement 4; J-254, ruling 11). */
  readonly artifacts?: string | undefined;
  readonly targets: readonly TargetName[];
  readonly skills: { readonly exclude: readonly string[]; readonly include: readonly string[] };
  /** The enabled connectors, each with the person's executable; an absent entry, or an absent map, means disabled. */
  readonly connectors: ConnectorsConfiguration;
  /**
   * The person's `proceed` setting: `none`, the default, or a mode of the
   * modes definition. At a mode the agent proceeds without waiting for that
   * mode and every faster one, and waits for the slower.
   */
  readonly proceed: string;
  /**
   * The person's `ground` setting, their standing preference for where a
   * change's work goes: `branch`, a branch of its own in place, or
   * `worktree`, a worktree of its own; the proposal states it instead of
   * asking. Absent, the proposal offers the two each time.
   */
  readonly ground?: GroundSetting | undefined;
  /** The trial skills this workspace enabled, each a start or a habit; a trial skill not listed is not installed. */
  readonly trials: readonly string[];
  /** The checks this workspace declares (`src/core/checks.ts`): what a recorded command is matched against, and what pre-commit reads before a done. */
  readonly checks: readonly DeclaredCheck[];
  /** Whether init and sync install the git hooks and the harness adapters; each is on by default. */
  readonly hooks: HookSettings;
  /**
   * The file token cap's opt-in (J-114 S4, `src/core/file-tokens.ts`): the
   * cap an authored file stays under, 5,000 tokens by default, and the
   * globs exempt beside the standard ones; absent, the workspace takes no
   * cap and the plan declares no check for it.
   */
  readonly fileTokens?: FileTokensSetting | undefined;
  /**
   * The interface block (J-123 S1; `workshop/components/interface-practice.md`,
   * "The fact"): the roots and the extensions of the workspace's interface,
   * its platform and frameworks with the evidence that named them, whether
   * the owner confirmed them, and the interface check's opt-in. init and
   * sync write it where an interface exists; absent, the workspace has none.
   */
  readonly interface?: InterfaceSetting | undefined;
}
/** The interface block's setting. */
export interface InterfaceSetting {
  readonly roots: readonly string[];
  readonly extensions: readonly string[];
  readonly platform: Platform;
  readonly frameworks: readonly Framework[];
  /** One line per detected fact, `<fact>: <what named it>`. */
  readonly evidence: readonly string[];
  /** Whether the owner confirmed the detected facts through cards; sync detects again until then. */
  readonly confirmed: boolean;
  /** The interface check's opt-in: on, an interface change's plan declares `greenline check interface`. */
  readonly check: boolean;
}
/** The file token cap's setting: the cap in tokens, and the workspace's own exemptions. */
export interface FileTokensSetting {
  readonly cap: number;
  readonly exempt: readonly string[];
}
/** The hooks settings: `git` registers the git hooks, `adapters` writes one adapter per harness present. */
export interface HookSettings {
  readonly git: boolean;
  readonly adapters: boolean;
}
/** Both mechanisms on, the default init writes. */
export const HOOKS_ON: HookSettings = { git: true, adapters: true };
/** What a manifest's names are checked against when the installation is loaded: its skills and its modes. */
export interface ManifestRoster {
  readonly skills: readonly string[];
  /** The trial skills `trials` may name (`trialSkillNames`). */
  readonly trials: readonly string[];
  readonly modes: ModesDefinition;
}
/** An interface root: `.` for the whole repository, or a relative directory that never leaves it. */
const INTERFACE_ROOT = /^(?:\.|(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\\]*[^/\0\\])$/;
const identifier = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, "a name is lower case, digits and hyphens");
const schema = z
  .object({
    format: z.literal(SETTINGS_FORMAT),
    pair: pairSchema.optional(),
    version: z.string().min(1).optional(),
    lock: z
      .string()
      .regex(/^[0-9a-f]{64}$/, "the lock's digest is 64 hex digits")
      .optional(),
    artifacts: z
      .string()
      .regex(/^[^-\s]/, "the artifacts remote's address is a git address, never an option")
      .optional(),
    targets: z.array(z.enum(["codex", "claude-code"])).min(1),
    skills: z
      .object({
        exclude: z.array(z.string().min(1)).default([]),
        include: z.array(z.string().min(1)).default([]),
      })
      .strict()
      .default({ exclude: [], include: [] }),
    connectors: connectorsSchema.default({}),
    // The trials are checked against the installation's trial skills where it loads.
    trials: z.array(identifier).default([]),
    checks: z.array(declaredCheckSchema).default([]),
    hooks: z
      .object({ git: z.boolean().default(true), adapters: z.boolean().default(true) })
      .strict()
      .default(HOOKS_ON),
    fileTokens: z
      .object({
        cap: z.number().int().min(1).default(DEFAULT_FILE_TOKENS),
        exempt: z.array(z.string().min(1)).default([]),
      })
      .strict()
      .optional(),
    interface: z
      .object({
        roots: z
          .array(z.string().regex(INTERFACE_ROOT, "a root is `.` or a directory from the root"))
          .min(1),
        extensions: z
          .array(z.string().regex(/^[a-z0-9]+$/, "an extension, without its dot"))
          .min(1),
        platform: z.enum(PLATFORMS),
        frameworks: z.array(z.enum(FRAMEWORKS)).default([]),
        evidence: z.array(z.string().min(1)).default([]),
        confirmed: z.boolean().default(false),
        check: z.boolean().default(false),
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * The trial skills the workspace's `trials` setting enables by name: each
 * skill flagged `trial` whose kind the definition places beside the line, a
 * start or a habit today (S17 of the plan modes-records-recipes). No step is
 * a trial since J-93 S1, so a skill on the line is never one.
 * @param definition the modes definition
 * @param skills the installation's skills, each with its kind and its flag
 * @returns their names, in the skills' order
 */
export function trialSkillNames(
  definition: ModesDefinition,
  skills: readonly { readonly name: string; readonly kind: string; readonly trial?: true }[],
): readonly string[] {
  return skills
    .filter(
      (skill) => skill.trial === true && kindNamed(definition, skill.kind)?.place === "beside",
    )
    .map((skill) => skill.name);
}

/**
 * The two settings against the loaded installation: `proceed` is none or a
 * mode of the definition, and every entry of `trials` is one of the
 * installation's trial skills.
 */
function settingIssues(
  proceed: string,
  trials: readonly string[],
  roster: ManifestRoster,
): readonly InvalidField[] {
  const { modes } = roster;
  const issues: InvalidField[] = [];
  const modeNames: readonly string[] = modes.modes.map((entry) => entry.name);
  if (proceed !== NO_PROCEED && !modeNames.includes(proceed))
    issues.push({
      path: "proceed",
      message: `proceed is ${[NO_PROCEED, ...modeNames].join(", ")}, not '${proceed}'`,
    });
  const skills =
    roster.trials.length === 0
      ? "the installation holds no trial skill"
      : `the trial skills are ${roster.trials.join(", ")}`;
  for (const [index, name] of trials.entries())
    if (!roster.trials.includes(name))
      issues.push({
        path: `trials[${index}]`,
        message: `'${name}' is not a trial skill; ${skills}`,
      });
  return issues;
}

/**
 * Parse the project's settings, `.greenline.json`, and read the person's
 * choices beside them into the settings a workspace installs under. A
 * personal preference written into the project's file is refused, since the
 * file is reviewed like code and shared by everyone who clones it. With the
 * installation loaded, the skill names, `proceed` and `trials` are checked
 * against its skills and modes; without it they are read as written and
 * checked wherever it loads.
 * @param input the project settings' text
 * @param source where the text came from, for the refusal
 * @param roster the installation's skills and modes, when it is loaded
 * @param personal the person's choices for this codebase; none, the defaults
 * @returns the settings, or every issue found
 */
export function parseManifest(
  input: string,
  source: string,
  roster?: ManifestRoster,
  personal: PersonalChoices = {},
): Result<Manifest, ContractParseFailed> {
  const raw = parseJson(input);
  if (raw === undefined)
    return contractFailure(source, [{ path: "", message: "the settings file is not valid JSON" }]);
  const version = checkFormat(raw, "the settings file", SETTINGS_FORMAT);
  if (version !== undefined) return contractFailure(source, [version]);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return contractFailure(source, issuesFrom(parsed.error.issues));
  for (const [field, values] of [
    ["targets", parsed.data.targets],
    ["skills.include", parsed.data.skills.include],
    ["skills.exclude", parsed.data.skills.exclude],
    ["trials", parsed.data.trials],
  ] as const)
    if (new Set(values).size !== values.length)
      return contractFailure(source, [
        { path: field, message: `Duplicate entry: ${values.join(", ")}` },
      ]);
  const connectorIssues = connectorChoiceIssues(parsed.data.skills, parsed.data.connectors);
  if (connectorIssues.length > 0) return contractFailure(source, connectorIssues);
  // Two declarations under one name would make a matched run's check ambiguous.
  const checkNames = parsed.data.checks.map((check) => check.name);
  if (new Set(checkNames).size !== checkNames.length)
    return contractFailure(source, [
      { path: "checks", message: `Duplicate check name: ${checkNames.join(", ")}` },
    ]);
  const proceed = personal.proceed ?? NO_PROCEED;
  if (roster !== undefined) {
    const known = new Set(roster.skills);
    const issues: InvalidField[] = (["include", "exclude"] as const).flatMap((field) =>
      parsed.data.skills[field].flatMap((name, index) =>
        known.has(name)
          ? []
          : [
              {
                path: `skills.${field}[${index}]`,
                message: `Unknown skill '${name}'; see the installed skill list in AGENTS.md.`,
              },
            ],
      ),
    );
    issues.push(...settingIssues(proceed, parsed.data.trials, roster));
    if (issues.length > 0) return contractFailure(source, issues);
  }
  const { garden, ...entries } = parsed.data.connectors;
  const connectors: ConnectorsConfiguration =
    garden === undefined
      ? entries
      : { ...entries, garden: { ...garden, executable: gardenExecutableOf(personal) } };
  return contractOk({ ...parsed.data, connectors, proceed, ground: personal.ground });
}

const documentPart = z
  .object({
    proceed: identifier,
    ground: z.enum(["branch", "worktree"]).optional(),
    connectors: z
      .object({ garden: z.object({ endpoint: z.string(), executable: z.string() }).optional() })
      .optional(),
  })
  .loose();

/**
 * Whether a settings value a document carries reads as settings (the
 * inspector's contract): the project's part through its own parser, the
 * person's choices beside it.
 * @param text the value as JSON
 * @returns true where it reads
 */
export function isManifestValue(text: string): boolean {
  const raw = parseJson(text);
  const personal = documentPart.safeParse(raw);
  if (!personal.success || raw === undefined || !isJsonObject(raw)) return false;
  const { proceed: _proceed, ground: _ground, connectors: _connectors, ...project } = raw;
  const garden = personal.data.connectors?.garden;
  const entries = garden === undefined ? {} : { garden: { endpoint: garden.endpoint } };
  const choices: PersonalChoices = {
    proceed: personal.data.proceed,
    ground: personal.data.ground,
    garden: garden?.executable,
  };
  const read = parseManifest(
    JSON.stringify({ ...project, connectors: entries }),
    "settings",
    undefined,
    choices,
  );
  return read._tag === "ok";
}

/**
 * The person's choices a workspace's settings hold: what the greenline
 * home's settings file keeps for this codebase.
 * @param manifest the settings
 * @returns the three choices, each where it is set
 */
export function personalChoicesOf(manifest: Manifest): PersonalChoices {
  const garden = manifest.connectors.garden?.executable;
  return {
    proceed: manifest.proceed,
    ground: manifest.ground,
    // The bare command is the default, so it is never saved as a choice.
    garden: garden === GARDEN_COMMAND ? undefined : garden,
  };
}

/**
 * The connectors as the project's file holds them: each entry without the person's executable.
 * @param connectors the connectors with their executables
 * @returns the entries
 */
function connectorEntries(connectors: ConnectorsConfiguration): ConnectorEntries {
  const { garden, ...rest } = connectors;
  return garden === undefined ? rest : { ...rest, garden: { endpoint: garden.endpoint } };
}

/**
 * The project's settings file, `.greenline.json`: deterministic, the format
 * first, then the pair, the version, the lock's digest and the artifacts' address where set, the
 * settings, `fileTokens` and `interface` only where set, and the connectors
 * map only while it holds an entry. The person's choices are never written
 * here.
 * @param manifest the settings
 * @returns the file's bytes
 */
export function serializeManifest(manifest: Manifest): string {
  const head = { format: manifest.format };
  const paired = manifest.pair === undefined ? head : { ...head, pair: manifest.pair };
  const versioned =
    manifest.version === undefined ? paired : { ...paired, version: manifest.version };
  const locked = manifest.lock === undefined ? versioned : { ...versioned, lock: manifest.lock };
  const addressed =
    manifest.artifacts === undefined ? locked : { ...locked, artifacts: manifest.artifacts };
  const settings = {
    ...addressed,
    targets: manifest.targets,
    skills: manifest.skills,
    trials: manifest.trials,
    checks: manifest.checks,
    hooks: manifest.hooks,
  };
  // The file token cap's opt-in follows the hooks only where the workspace takes it.
  const capped =
    manifest.fileTokens === undefined ? settings : { ...settings, fileTokens: manifest.fileTokens };
  // The interface block follows where the workspace has an interface.
  const tail =
    manifest.interface === undefined ? capped : { ...capped, interface: manifest.interface };
  const enabled = Object.values(manifest.connectors).some((entry) => entry !== undefined);
  const document = enabled ? { ...tail, connectors: connectorEntries(manifest.connectors) } : tail;
  return JSON.stringify(document, null, 2) + "\n";
}
