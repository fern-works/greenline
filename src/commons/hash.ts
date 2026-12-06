import { createHash } from "node:crypto";

/**
 * SHA-256 hex digest of bytes or a UTF-8 string. Used for the managed-file
 * ownership model (`docs/SPEC.md` §5): the lock records the digest of
 * every managed region and the gate compares digests, never contents.
 */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

/**
 * The id git gives an object of a type and body: the SHA-1 of its header
 * and its bytes, as `git hash-object -t <type>` computes it in a repository
 * of git's default object format.
 * @param type the object's type, such as `commit`
 * @param body the object's bytes, a string as UTF-8
 * @returns the forty hex digits
 */
export function gitObjectId(type: "blob" | "tree" | "commit", body: string | Uint8Array): string {
  const bytes = Buffer.from(body);
  return createHash("sha1").update(`${type} ${bytes.length}\0`).update(bytes).digest("hex");
}
