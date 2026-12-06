import { z } from "zod";
import type { Result } from "../commons/result.ts";
import {
  checkFormat,
  contractFailure,
  contractOk,
  issuesFrom,
  parseJson,
  type ContractParseFailed,
} from "./contract.ts";
import { GARDEN_COMMAND, GARDEN_EXECUTABLE_RULE, isGardenExecutable } from "./connectors/garden.ts";
import { GROUND_SETTINGS, type GroundSetting } from "./ground.ts";

/*
 * The person's settings (J-248, ruling 13; N-77, section 4 and P9): what
 * belongs to this person on this machine, kept in the greenline home and
 * never in a project. A default holds for every codebase, and an entry per
 * codebase, keyed by its pair's signature, holds where this codebase
 * differs. Three choices live here: `proceed`, the standing mode; `ground`,
 * where a change's work goes; and `garden`, the path of the garden
 * executable. The handle is named in the file's form here and first read in
 * J-255.
 */

/** The `proceed` an unset choice takes: the agent waits under every mode. */
const NO_PROCEED_CHOICE = "none";

/** The person's settings file's format number. */
export const PERSONAL_FORMAT = 1 as const;

/** The choices of one person, as the default or one codebase's entry holds them; an absent one is unset. */
export interface PersonalChoices {
  /** The standing mode: `none`, or a mode of the modes definition. */
  readonly proceed?: string | undefined;
  /** Where a change's work goes: a branch or a worktree of its own; absent, the proposal offers both. */
  readonly ground?: GroundSetting | undefined;
  /** The garden executable: `garden` on the PATH, or an absolute path. */
  readonly garden?: string | undefined;
}

/** The person's settings: the handle, the default, and the codebases that differ, by signature. */
export interface PersonalSettings {
  readonly format: typeof PERSONAL_FORMAT;
  /** The forge login this person writes under (N-77, section 16, statement 4); read from J-255 on. */
  readonly handle?: string | undefined;
  readonly default: PersonalChoices;
  readonly codebases: ReadonlyMap<string, PersonalChoices>;
}

/** No settings yet: an empty default and no codebase. */
export const NO_PERSONAL_SETTINGS: PersonalSettings = {
  format: PERSONAL_FORMAT,
  default: {},
  codebases: new Map(),
};

const choices = z
  .object({
    proceed: z
      .string()
      .regex(/^[a-z][a-z0-9-]*$/, "a mode is lower case, digits and hyphens")
      .optional(),
    ground: z
      .string()
      .refine((value): value is GroundSetting => GROUND_SETTINGS.some((name) => name === value), {
        message: `ground is ${GROUND_SETTINGS.join(" or ")}`,
      })
      .optional(),
    garden: z.string().refine(isGardenExecutable, `garden is ${GARDEN_EXECUTABLE_RULE}`).optional(),
  })
  .strict();

const schema = z
  .object({
    format: z.literal(PERSONAL_FORMAT),
    handle: z.string().min(1).optional(),
    default: choices.default({}),
    codebases: z.record(z.string().regex(/^[0-9a-f]{40}$/), choices).default({}),
  })
  .strict();

/** A choice set as it is built, a field at a time. */
type ChoicesBuilt = { -readonly [Choice in keyof PersonalChoices]?: PersonalChoices[Choice] };

/** A choice set's fields that are set, so an unset one writes no key. */
function setChoices(value: PersonalChoices): PersonalChoices {
  const out: ChoicesBuilt = {};
  if (value.proceed !== undefined) out.proceed = value.proceed;
  if (value.ground !== undefined) out.ground = value.ground;
  if (value.garden !== undefined) out.garden = value.garden;
  return out;
}

/**
 * Parse the person's settings file.
 * @param text the file's text
 * @param source where it came from, for the refusal
 * @returns the settings, or every issue found
 */
export function parsePersonalSettings(
  text: string,
  source: string,
): Result<PersonalSettings, ContractParseFailed> {
  const raw = parseJson(text);
  if (raw === undefined)
    return contractFailure(source, [{ path: "", message: "the settings file is not valid JSON" }]);
  const format = checkFormat(raw, "the person's settings", PERSONAL_FORMAT);
  if (format !== undefined) return contractFailure(source, [format]);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return contractFailure(source, issuesFrom(parsed.error.issues));
  const settings: PersonalSettings = {
    format: PERSONAL_FORMAT,
    default: setChoices(parsed.data.default),
    codebases: new Map(
      Object.entries(parsed.data.codebases).map(([signature, entry]) => [
        signature,
        setChoices(entry),
      ]),
    ),
  };
  return contractOk(
    parsed.data.handle === undefined ? settings : { ...settings, handle: parsed.data.handle },
  );
}

/** The settings file's bytes: the format, the handle where set, the default and the codebases by signature, LF. */
export function serializePersonalSettings(settings: PersonalSettings): string {
  const codebases = Object.fromEntries(
    [...settings.codebases]
      .filter(([, entry]) => Object.keys(setChoices(entry)).length > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([signature, entry]) => [signature, setChoices(entry)]),
  );
  const head = { format: settings.format };
  const named = settings.handle === undefined ? head : { ...head, handle: settings.handle };
  return `${JSON.stringify({ ...named, default: setChoices(settings.default), codebases }, null, 2)}\n`;
}

/**
 * The choices that hold for one codebase: its entry over the default.
 * @param settings the person's settings
 * @param signature the codebase's pair signature; undefined for an unpaired install, which takes the default
 * @returns the choices
 */
export function choicesFor(
  settings: PersonalSettings,
  signature: string | undefined,
): PersonalChoices {
  const entry = signature === undefined ? undefined : settings.codebases.get(signature);
  return setChoices({ ...settings.default, ...entry });
}

/**
 * The settings with one codebase's choices saved where they belong: for a
 * paired codebase, its entry holds each choice that differs from the
 * default and loses one equal to it; for an unpaired install, the default.
 * @param settings the person's settings
 * @param signature the codebase's pair signature, or undefined for an unpaired install
 * @param next the choices that should hold for it
 * @returns the settings to write
 */
export function withChoices(
  settings: PersonalSettings,
  signature: string | undefined,
  next: PersonalChoices,
): PersonalSettings {
  if (signature === undefined) return { ...settings, default: setChoices(next) };
  const base = settings.default;
  const entry: ChoicesBuilt = {};
  // An unset proceed is `none`, so a codebase that waits under every mode differs from no default.
  if (next.proceed !== (base.proceed ?? NO_PROCEED_CHOICE) && next.proceed !== undefined)
    entry.proceed = next.proceed;
  if (next.ground !== base.ground && next.ground !== undefined) entry.ground = next.ground;
  if (next.garden !== base.garden && next.garden !== undefined) entry.garden = next.garden;
  const codebases = new Map(settings.codebases);
  if (Object.keys(entry).length === 0) codebases.delete(signature);
  else codebases.set(signature, entry);
  return { ...settings, codebases };
}

/** The garden executable a codebase's choices name, `garden` on the PATH where none is set. */
export function gardenExecutableOf(choices: PersonalChoices): string {
  return choices.garden ?? GARDEN_COMMAND;
}
