import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { err, ok, type Result } from "../../commons/result.ts";

/**
 * The filesystem adapter for managed writes (`docs/CODE-STANDARDS.md`
 * §4: real filesystem lives in the shell). Every write is atomic:
 * content goes to a temp file in the destination directory, is
 * fsynced, then renamed over the target — a failure never leaves a
 * partially written target.
 */

export class AtomicWriteFailed extends Error {
  readonly _tag = "AtomicWriteFailed" as const;
  readonly path: string;
  readonly step: string;
  constructor(path: string, step: string, message: string) {
    super(`atomic write to '${path}' failed during ${step}: ${message}`);
    this.path = path;
    this.step = step;
  }
}

/** Atomically replace (or create) a file's content, executable when asked, as a git hook's script is. */
export function atomicWriteFile(
  path: string,
  content: string,
  executable = false,
): Result<void, AtomicWriteFailed> {
  return replaceThrough(path, content, executable, true);
}

/**
 * Replace a file's content through a temporary file and a rename, as
 * `atomicWriteFile` does, with no fsync: for a derived file or a note that a
 * crash may lose, since its readers rebuild or recover what it held (J-252,
 * ruling 10: each fsync costs a commit's hook about 3 ms).
 * @param path the file
 * @param content its new content
 * @returns ok, or why the write failed
 */
export function replaceFile(path: string, content: string): Result<void, AtomicWriteFailed> {
  return replaceThrough(path, content, false, false);
}

function replaceThrough(
  path: string,
  content: string,
  executable: boolean,
  durable: boolean,
): Result<void, AtomicWriteFailed> {
  const tempPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    mkdirSync(dirname(path), { recursive: true });
    const fd = openSync(tempPath, "w");
    try {
      writeSync(fd, content, null, "utf8");
      if (durable) fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // The mode is set on the temporary file, so the target is never seen without it.
    if (executable) chmodSync(tempPath, 0o755);
    renameSync(tempPath, path);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // Best-effort cleanup; the temp path is uniquely named and inert.
    }
    return err(new AtomicWriteFailed(path, "write", String(error)));
  }
  return ok(undefined);
}

/** The filesystem capabilities a file plan needs, injectable for tests. */
export interface FileIo {
  readonly write: (
    path: string,
    content: string,
    executable?: boolean,
  ) => Result<void, AtomicWriteFailed>;
  readonly read: (path: string) => Result<string, AtomicWriteFailed>;
  readonly remove: (path: string) => Result<void, AtomicWriteFailed>;
}

/**
 * The real filesystem adapter. Reads and removals that fail are tagged
 * failures; the planner treats a missing file as an absent file, and
 * preimage capture distinguishes a missing file from an unreadable one.
 */
export function createNodeFileIo(): FileIo {
  return {
    write: (path: string, content: string, executable?: boolean): Result<void, AtomicWriteFailed> =>
      atomicWriteFile(path, content, executable),
    read: (path: string): Result<string, AtomicWriteFailed> => {
      try {
        return ok(readFileSync(path, "utf8"));
      } catch (error) {
        const absent = z.object({ code: z.literal("ENOENT") }).safeParse(error).success;
        return err(new AtomicWriteFailed(path, absent ? "absent" : "read", String(error)));
      }
    },
    remove: (path: string): Result<void, AtomicWriteFailed> => {
      try {
        unlinkSync(path);
        return ok(undefined);
      } catch (error) {
        return err(new AtomicWriteFailed(path, "remove", String(error)));
      }
    },
  };
}
