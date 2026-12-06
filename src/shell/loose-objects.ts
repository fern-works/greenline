import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

/*
 * git's loose objects read and written with no git process (J-252, ruling
 * 10): the binder's record commit is one appended file, so its trees and
 * its commit are hashed and laid here, as git lays a loose object, and only
 * the ref's move starts git. An object git holds packed is not read here;
 * the caller asks git for it.
 */

/** A loose object's type and bytes. */
export interface LooseObject {
  readonly type: string;
  readonly body: Buffer;
}

/** A loose object's file: the first two hex characters a folder, the rest its name. */
function objectFile(objects: string, id: string): string {
  return join(objects, id.slice(0, 2), id.slice(2));
}

/**
 * A loose object, read and inflated in place.
 * @param objects the repository's objects folder
 * @param id the object's id
 * @returns the object, or undefined where it stands packed or nowhere
 */
export function readLoose(objects: string, id: string): LooseObject | undefined {
  if (!/^[0-9a-f]{40}$/.test(id)) return undefined;
  let bytes: Buffer;
  try {
    bytes = inflateSync(readFileSync(objectFile(objects, id)));
  } catch {
    return undefined;
  }
  const nul = bytes.indexOf(0);
  if (nul === -1) return undefined;
  const [type = "", size = ""] = bytes.subarray(0, nul).toString("latin1").split(" ");
  const body = bytes.subarray(nul + 1);
  return Number(size) === body.length ? { type, body } : undefined;
}

/**
 * The id git gives an object of a type and bytes, in a SHA-1 repository.
 * @param type the object's type
 * @param body its bytes
 * @returns the id
 */
function looseId(type: "blob" | "tree" | "commit", body: Buffer): string {
  return createHash("sha1")
    .update(`${type} ${String(body.length)}\0`)
    .update(body)
    .digest("hex");
}

/**
 * Write a loose object as git writes one: deflated under its id, through a
 * file of its own renamed into place, so a reader never meets half of it;
 * an object that stands already is left.
 * @param objects the repository's objects folder
 * @param type the object's type
 * @param body its bytes
 * @returns its id
 */
export function writeLoose(
  objects: string,
  type: "blob" | "tree" | "commit",
  body: Buffer,
): string {
  const id = looseId(type, body);
  const file = objectFile(objects, id);
  if (existsSync(file)) return id;
  const folder = join(objects, id.slice(0, 2));
  mkdirSync(folder, { recursive: true });
  const temporary = join(folder, `tmp_obj_${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(
      temporary,
      deflateSync(Buffer.concat([Buffer.from(`${type} ${String(body.length)}\0`, "latin1"), body])),
      { mode: 0o444 },
    );
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
  return id;
}
