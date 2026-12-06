import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "../commons/result.ts";
import { z } from "zod";
import { contractFailure, parseJson, type ContractParseFailed } from "../core/contract.ts";
import { buildInstallation, parseInstallation, type Installation } from "../core/installation.ts";
import { parseTriggers, type Triggers } from "../core/habits-owed.ts";
import { modesOf, parseModes, type ModesDefinition } from "../core/modes.ts";
import { loadCorpus, loadCorpusIntents, loadLedgerGuide, loadSourcePins } from "./corpus.ts";

/** Compile only governed skill compositions and shared runtime instructions. */
export function compileInstallation(root: string): Result<Installation, ContractParseFailed> {
  // The roster's activation follows the kinds, so the definition is read and
  // refused first, each issue a field path inside the file.
  const modesPath = join(root, "runtime/modes.json");
  let modesText: string;
  try {
    modesText = readFileSync(modesPath, "utf8");
  } catch {
    return contractFailure(root, [
      { path: "runtime", message: "Runtime instructions are unavailable." },
    ]);
  }
  const modes = parseModes(modesText, modesPath);
  if (modes._tag === "err") return modes;
  const skills = loadCorpus(root),
    intents = loadCorpusIntents(root),
    ledger = loadLedgerGuide(root),
    sources = loadSourcePins(root);
  for (const result of [skills, intents, ledger, sources])
    if (result._tag === "err")
      return contractFailure(root, [{ path: "installation", message: result.error.message }]);
  if (
    skills._tag === "err" ||
    intents._tag === "err" ||
    ledger._tag === "err" ||
    sources._tag === "err"
  )
    return contractFailure(root, [
      { path: "installation", message: "Installation inputs are unavailable." },
    ]);
  // The trigger rows the instrument renders from the recipes (J-176 S1), where the corpus holds them.
  const triggersPath = join(root, "runtime/triggers.json");
  let triggers: Triggers | undefined;
  if (existsSync(triggersPath)) {
    const read = parseTriggers(readFileSync(triggersPath, "utf8"), triggersPath);
    if (read._tag === "err") return read;
    triggers = read.value;
  }
  try {
    return buildInstallation({
      skills: skills.value,
      intents: intents.value,
      modes: modes.value,
      sources: sources.value,
      ledgerGuide: ledger.value,
      agentGuide: readFileSync(join(root, "runtime/agent.md"), "utf8"),
      workGuide: readFileSync(join(root, "runtime/work.md"), "utf8"),
      notices: readFileSync(join(root, "../THIRD_PARTY_NOTICES.md"), "utf8"),
      triggers,
    });
  } catch {
    return contractFailure(root, [
      { path: "runtime", message: "Runtime instructions are unavailable." },
    ]);
  }
}

/** An installation payload read for its modes alone. */
const withModes = z.looseObject({ modes: z.json() });

/**
 * The modes definition alone from the installation asset, its JSON read and
 * the definition's own schema checked, the rest of the installation left
 * unbuilt: for a command that needs the line and nothing else, as a save's
 * claims do (J-249, the save's budget).
 * @param directory the folder holding `installation.json`
 * @returns the definition, or undefined where it cannot be read
 */
export function loadModes(directory: string): ModesDefinition | undefined {
  const path = join(directory, "installation.json");
  try {
    // The payload's modes alone, its JSON parsed at this boundary; the definition's own schema reads it below.
    const payload = withModes.safeParse(parseJson(readFileSync(path, "utf8")));
    const modes = payload.success ? payload.data.modes : undefined;
    if (modes === undefined) return undefined;
    const read = modesOf(modes, `${path}#modes`);
    return read._tag === "ok" ? read.value : undefined;
  } catch {
    return undefined;
  }
}

/** Read the package's sole installation asset; nothing is copied into a user cache. */
export function loadInstallation(directory: string): Result<Installation, ContractParseFailed> {
  const path = join(directory, "installation.json");
  try {
    return parseInstallation(readFileSync(path, "utf8"), path);
  } catch {
    return contractFailure(path, [
      {
        path: "installation",
        message: "Reinstall the CLI: its installation asset is unavailable.",
      },
    ]);
  }
}
