import { readFileSync } from "node:fs";
import { ok, type Result } from "../commons/result.ts";
import type { ContractParseFailed } from "../core/contract.ts";
import {
  NO_PROCEED,
  parseManifest,
  personalChoicesOf,
  type Manifest,
  type ManifestRoster,
} from "../core/manifest.ts";
import {
  choicesFor,
  NO_PERSONAL_SETTINGS,
  parsePersonalSettings,
  serializePersonalSettings,
  withChoices,
  type PersonalSettings,
} from "../core/personal-settings.ts";
import { lockPlace, STORE } from "../core/store.ts";
import { atomicWriteFile, type AtomicWriteFailed } from "./fs/io.ts";
import { parseLock, type LockFile } from "../core/lock.ts";
import { homePath, lockBody, settingsPath, storeFolderOf } from "./store.ts";

/*
 * The settings, by who they belong to (J-248, rulings 4 and 13; N-77,
 * section 4): the project's `.greenline.json` at a workspace's root and the
 * person's settings file in the greenline home, read together into the
 * settings a command or a hook works under, and each saved where it belongs.
 */

/**
 * The person's settings, read from the greenline home; none yet where the
 * file does not stand.
 * @returns the settings, or why the file does not read
 */
function readPersonalSettings(): Result<PersonalSettings, ContractParseFailed> {
  const path = homePath("settings");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return ok(NO_PERSONAL_SETTINGS);
  }
  return parsePersonalSettings(text, path);
}

/**
 * The handle this person claimed, kept in the greenline home's settings
 * (J-255, ruling 10), read with no git process; none where none is claimed
 * or the file does not read.
 * @returns the handle, or undefined
 */
export function personalHandle(): string | undefined {
  const read = readPersonalSettings();
  return read._tag === "ok" ? read.value.handle : undefined;
}

/**
 * Keep a handle in the person's settings (J-255, ruling 10), the rest of
 * the file as it stands.
 * @param handle the handle
 * @returns nothing, or why the file could not be read or written
 */
export function savePersonalHandle(
  handle: string,
): Result<void, ContractParseFailed | AtomicWriteFailed> {
  const current = readPersonalSettings();
  if (current._tag === "err") return current;
  if (current.value.handle === handle) return ok(undefined);
  return atomicWriteFile(
    homePath("settings"),
    serializePersonalSettings({ ...current.value, handle }),
  );
}

/**
 * A workspace's settings from the project's file's text, with the person's
 * choices for this codebase beside them.
 * @param text the text of `.greenline.json`
 * @param roster the installation's skills and modes, when it is loaded
 * @returns the settings, or every issue found in either file
 */
export function settingsFromText(
  text: string,
  roster?: ManifestRoster,
): Result<Manifest, ContractParseFailed> {
  const personal = readPersonalSettings();
  if (personal._tag === "err") return personal;
  const project = parseManifest(text, STORE.settings);
  if (project._tag === "err") return project;
  return parseManifest(
    text,
    STORE.settings,
    roster,
    choicesFor(personal.value, project.value.pair?.signature),
  );
}

/**
 * A workspace's settings read without the installation, as a hook reads
 * them; undefined where `.greenline.json` does not stand or either file does
 * not read, so the hook lets the work go on.
 * @param root the workspace's root
 * @returns the settings
 */
export function workspaceSettings(root: string): Manifest | undefined {
  let text: string;
  try {
    text = readFileSync(settingsPath(root), "utf8");
  } catch {
    return undefined;
  }
  const read = settingsFromText(text);
  if (read._tag === "ok") return read.value;
  // A person's settings file that does not read leaves the workspace held under the default
  // choices, never unheld; the status names the file (GL0102).
  const project = parseManifest(text, STORE.settings);
  return project._tag === "ok" ? project.value : undefined;
}

/**
 * Save the person's choices a workspace's settings hold into the greenline
 * home's settings file, for this codebase where it is paired and as the
 * default where it is not; nothing is written where they already hold.
 * @param manifest the settings whose personal choices are saved
 * @returns nothing, or why the file could not be written or read
 */
export function savePersonalChoices(
  manifest: Manifest,
): Result<void, ContractParseFailed | AtomicWriteFailed> {
  const current = readPersonalSettings();
  if (current._tag === "err") return current;
  const signature = manifest.pair?.signature;
  const wanted = personalChoicesOf(manifest);
  // Choices that already hold, the defaults among them, write nothing.
  const held = choicesFor(current.value, signature);
  if (
    (held.proceed ?? NO_PROCEED) === wanted.proceed &&
    held.ground === wanted.ground &&
    held.garden === wanted.garden
  )
    return ok(undefined);
  const next = withChoices(current.value, signature, wanted);
  const bytes = serializePersonalSettings(next);
  if (bytes === serializePersonalSettings(current.value)) return ok(undefined);
  return atomicWriteFile(homePath("settings"), bytes);
}

/**
 * The lock a workspace's settings name, read from the codebase's store in
 * the home: the local copy, or `main`'s file under the digest. Undefined
 * for an unpaired install, a digest the artifacts do not hold, or a body
 * that does not parse; `sync` rebuilds it.
 * @param root the workspace's root
 * @param manifest the settings, read here when not given
 * @returns the lock
 */
export function storedLock(
  root: string,
  manifest: Manifest | undefined = workspaceSettings(root),
): LockFile | undefined {
  if (manifest?.pair === undefined || manifest.lock === undefined) return undefined;
  const body = lockBody(storeFolderOf(root, manifest.pair.signature), manifest.lock);
  if (body === undefined) return undefined;
  const parsed = parseLock(body, lockPlace(manifest.lock));
  return parsed._tag === "ok" ? parsed.value : undefined;
}
