/**
 * A workspace's settings as a test states them (J-248, ruling 13): the
 * project's fields go to `.greenline.json`, and the person's choices among
 * them, `proceed` and `ground`, to this test file's greenline home as the
 * default, where an unpaired workspace reads them. Every call writes the
 * default anew, so a choice one test made never reaches the next.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lockDigest, serializeLock, type LockFile } from "../../src/core/lock.ts";
import { makePair } from "../../src/core/pair.ts";
import { commitInstall } from "../../src/shell/pairing.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import { lockBody, openStore, storeFolderOf } from "../../src/shell/store.ts";
import { suiteHome } from "./cli.ts";

/** The project's settings a test states, the format among them, and the person's two choices it may state beside them. */
interface PersonalFields {
  readonly format: number;
  readonly proceed?: string | undefined;
  readonly ground?: string | undefined;
}

/** Settings a test wrote, read back loose: the person's choices named, the rest kept as they stand. */
const written = z
  .looseObject({ proceed: z.string().optional(), ground: z.string().optional() })
  .transform(({ proceed: _proceed, ground: _ground, ...project }) => project);

/**
 * Write the person's choices into this test file's home as the default.
 * @param choices the choices; an absent one is unset
 */
export function writePersonalChoices(choices: {
  readonly proceed?: string | undefined;
  readonly ground?: string | undefined;
  readonly garden?: string | undefined;
}): void {
  const home = suiteHome();
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, "settings.json"),
    `${JSON.stringify({ format: 1, default: choices, codebases: {} }, null, 2)}\n`,
  );
}

/**
 * The project's settings file's text for these settings, the person's
 * choices among them written into the home first.
 * @param settings the settings, `proceed` and `ground` among them where the test sets them
 * @returns the text of `.greenline.json`
 */
export function withPersonalChoices<T extends PersonalFields>(settings: T): string {
  const { proceed, ground, ...project } = settings;
  writePersonalChoices({ proceed, ground });
  return `${JSON.stringify(project, null, 2)}\n`;
}

/**
 * The project's settings file's text for a paired workspace whose lock the
 * artifacts hold, as `init` leaves one: a new pair, its store made in this
 * test file's home with the lock's body committed under its digest, and the
 * settings naming both. The person's choices among the fields go to the
 * home as `withPersonalChoices` writes them.
 * @param root the workspace's root, whose folder names the store
 * @param settings the settings the test states
 * @param lock the lock the artifacts hold
 * @returns the text of `.greenline.json`
 */
export function pairedSettings<T extends PersonalFields>(
  root: string,
  settings: T,
  lock: LockFile,
): string {
  const pair = makePair(randomBytes(16));
  const body = serializeLock(lock);
  const digest = lockDigest(body);
  const store = openStore(root, pair);
  if (store._tag === "err") throw store.error;
  const committed = commitInstall(store.value, pair, { body, digest });
  if (committed._tag === "err") throw committed.error;
  return withPersonalChoices({ ...settings, pair: { ...pair }, lock: digest });
}

/**
 * The text of the lock a workspace's settings name, as the artifacts hold it.
 * @param root the workspace's root
 * @returns the lock's body
 */
export function storedLockText(root: string): string {
  const settings = workspaceSettings(root);
  if (settings?.pair === undefined || settings.lock === undefined)
    throw new Error(`${root} names no paired lock`);
  const body = lockBody(storeFolderOf(root, settings.pair.signature), settings.lock);
  if (body === undefined) throw new Error(`the artifacts hold no lock ${settings.lock}`);
  return body;
}

/**
 * Pair a workspace whose `.greenline.json` stands and have the artifacts
 * hold this lock for it, as a sync leaves one: the settings file gains the
 * pair and the lock's digest, its other fields kept.
 * @param root the workspace's root
 * @param lock the lock the artifacts hold
 */
export function storeLock(root: string, lock: LockFile): void {
  pointAtLock(root, serializeLock(lock));
}

/**
 * Have the artifacts hold this lock's body under its digest and point a
 * workspace's `.greenline.json` at it, as a test edits a lock by hand; an
 * unpaired workspace takes a pair first.
 * @param root the workspace's root
 * @param body the lock's body as the test wrote it
 */
export function pointAtLock(root: string, body: string): void {
  const settings = workspaceSettings(root);
  if (settings === undefined) throw new Error(`${root} holds no settings`);
  if (settings.pair === undefined) {
    // An unpaired workspace is paired first, as init or sync leaves one.
    const pair = makePair(randomBytes(16));
    const path = join(root, ".greenline.json");
    const fields = written.parse(JSON.parse(readFileSync(path, "utf8")));
    writeFileSync(path, `${JSON.stringify({ ...fields, pair: { ...pair } }, null, 2)}\n`);
    pointAtLock(root, body);
    return;
  }
  const digest = lockDigest(body);
  const store = openStore(root, settings.pair);
  if (store._tag === "err") throw store.error;
  const committed = commitInstall(store.value, settings.pair, { body, digest });
  if (committed._tag === "err") throw committed.error;
  const path = join(root, ".greenline.json");
  const fields = written.parse(JSON.parse(readFileSync(path, "utf8")));
  writeFileSync(path, `${JSON.stringify({ ...fields, lock: digest }, null, 2)}\n`);
}
