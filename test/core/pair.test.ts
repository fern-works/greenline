/** The pair's pure half (J-248, ruling 5; N-77, section 7): the id, the first commit, the signature and the states. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  makePair,
  pairAllowsWrite,
  pairCommit,
  pairSignature,
  pairState,
  parsePairing,
  serializePairing,
  type PairingFile,
} from "../../src/core/pair.ts";

const ID = "0123456789abcdef0123456789abcdef";
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

describe("the first commit", () => {
  it("is built from the id alone: an empty tree, a fixed author and a fixed date, the id its message", () => {
    expect(pairCommit(ID)).toBe(
      [
        "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904",
        "author greenline <pair@greenline.invalid> 0 +0000",
        "committer greenline <pair@greenline.invalid> 0 +0000",
        "",
        `greenline pair ${ID}`,
        "",
      ].join("\n"),
    );
  });

  it("has the hash git gives it, so the signature is the commit a store holds", () => {
    const root = mkdtempSync(join(tmpdir(), "pair-"));
    roots.push(root);
    execFileSync("git", ["init", "--quiet", "--bare", root]);
    const written = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
      cwd: root,
      input: pairCommit(ID),
      encoding: "utf8",
    }).trim();
    expect(pairSignature(ID)).toBe(written);
  });

  it("draws a new pair from random bytes, its signature the one its id builds", () => {
    const pair = makePair(new Uint8Array(16).fill(0xab));
    expect(pair.id).toBe("ab".repeat(16));
    expect(pair.signature).toBe(pairSignature(pair.id));
    expect(makePair(new Uint8Array(16).fill(1)).signature).not.toBe(pair.signature);
  });
});

describe("the pairing file", () => {
  const pairing: PairingFile = {
    format: 1,
    id: ID,
    signature: pairSignature(ID),
    anchor: null,
  };

  it("round-trips its fixed fields, the anchor null until recorded", () => {
    const text = serializePairing(pairing);
    expect(JSON.parse(text)).toEqual({ ...pairing });
    const read = parsePairing(text, "pairing.json");
    expect(read._tag === "ok" && read.value).toEqual(pairing);
  });

  it("refuses a newer format by naming the upgrade", () => {
    const read = parsePairing(JSON.stringify({ ...pairing, format: 2 }), "pairing.json");
    expect(read._tag === "err" && read.error.issues).toEqual([
      {
        path: "format",
        message:
          "the pairing file is format 2, newer than this greenline reads (1); upgrade greenline",
      },
    ]);
  });
});

describe("the pair's state, decided with no remote", () => {
  const pair = { id: ID, signature: pairSignature(ID) };
  const held = (anchor: string | null): PairingFile => ({ format: 1, ...pair, anchor });

  it("is unpaired with no pair, unanchored before the anchor, and anchored once it is recorded", () => {
    expect(pairState({ pair: undefined, pairing: undefined })).toBe("unpaired");
    expect(pairState({ pair, pairing: undefined })).toBe("unanchored");
    expect(pairState({ pair, pairing: held(null) })).toBe("unanchored");
    expect(pairState({ pair, pairing: held("a".repeat(40)) })).toBe("anchored");
  });

  it("is a mismatch where the signature is not the id's, or the store holds another pair, and declines the write", () => {
    const forged = { id: ID, signature: "f".repeat(40) };
    expect(pairState({ pair: forged, pairing: undefined })).toBe("mismatch");
    const other = { ...held(null), id: "f".repeat(32) };
    expect(pairState({ pair, pairing: other })).toBe("mismatch");
    expect(pairAllowsWrite("mismatch")).toBe(false);
    expect(pairAllowsWrite("unanchored")).toBe(true);
    expect(pairAllowsWrite("unpaired")).toBe(true);
  });
});
