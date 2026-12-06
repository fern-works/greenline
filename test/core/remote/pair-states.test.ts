import { describe, expect, it } from "vitest";
import {
  makePair,
  pairState,
  parsePairing,
  PAIRING_FORMAT,
  serializePairing,
  unionPairing,
  type PairingFile,
  type RemoteFacts,
} from "../../../src/core/pair.ts";
import { planMerge } from "../../../src/core/twin-merge.ts";

/**
 * The pair's states a remote decides (J-254, ruling 12) and the pairing
 * file's code addresses, merged by their union so attaching a store that
 * has work never leaves the pair's own file unmerged (ruling 13).
 */
const pair = makePair(new Uint8Array(16).fill(7));
const anchored: PairingFile = {
  format: PAIRING_FORMAT,
  id: pair.id,
  signature: pair.signature,
  anchor: "a".repeat(40),
};
const facts = (remote: Partial<RemoteFacts>): RemoteFacts => ({
  named: true,
  answered: true,
  codeRemote: true,
  byAddress: false,
  ...remote,
});

describe("J-254 S1 the pair's states a remote decides", () => {
  it("reads not-attached where the store names no remote and the code has one", () => {
    expect(pairState({ pair, pairing: anchored, remote: facts({ named: false }) })).toBe(
      "not-attached",
    );
  });

  it("reads unshared where the code has no remote, or the remote did not answer the last transport", () => {
    expect(
      pairState({ pair, pairing: anchored, remote: facts({ named: false, codeRemote: false }) }),
    ).toBe("unshared");
    expect(pairState({ pair, pairing: anchored, remote: facts({ answered: false }) })).toBe(
      "unshared",
    );
  });

  it("reads checked-by-address for a shallow clone, before the anchor it cannot see", () => {
    expect(
      pairState({
        pair,
        pairing: { ...anchored, anchor: null },
        remote: facts({ byAddress: true }),
      }),
    ).toBe("checked-by-address");
  });

  it("reads anchored where the remote answered, unanchored before the anchor, and mismatch first", () => {
    expect(pairState({ pair, pairing: anchored, remote: facts({}) })).toBe("anchored");
    expect(pairState({ pair, pairing: { ...anchored, anchor: null }, remote: facts({}) })).toBe(
      "unanchored",
    );
    expect(
      pairState({ pair, pairing: { ...anchored, id: "0".repeat(32) }, remote: facts({}) }),
    ).toBe("mismatch");
    expect(pairState({ pair, pairing: anchored })).toBe("anchored");
  });
});

describe("J-254 S1 the pairing file's code addresses", () => {
  it("writes the addresses only where any was seen, sorted and each once", () => {
    expect(serializePairing(anchored)).not.toContain("addresses");
    const text = serializePairing({ ...anchored, addresses: ["/b.git", "/a.git", "/b.git"] });
    const read = parsePairing(text, "pairing.json");
    expect(read._tag === "ok" ? read.value.addresses : undefined).toEqual(["/a.git", "/b.git"]);
  });

  it("unites two stores' pairing files: the anchor either holds and every address", () => {
    const ours = serializePairing({ ...anchored, anchor: null, addresses: ["/a.git"] });
    const theirs = serializePairing({ ...anchored, addresses: ["/b.git"] });
    const united = parsePairing(unionPairing(ours, theirs), "pairing.json");
    expect(united._tag === "ok" ? united.value : undefined).toEqual({
      ...anchored,
      addresses: ["/a.git", "/b.git"],
    });
    // Another pair's file keeps the receiver's bytes.
    expect(unionPairing(ours, serializePairing({ ...anchored, id: "1".repeat(32) }))).toBe(ours);
  });

  it("plans the pairing file both changed as a union, never a conflict", () => {
    const plan = planMerge(
      new Map(),
      new Map([["pairing.json", "1".repeat(40)]]),
      new Map([["pairing.json", "2".repeat(40)]]),
    );
    expect(plan.conflicts).toEqual([]);
    expect(plan.unions).toEqual(["pairing.json"]);
  });
});
