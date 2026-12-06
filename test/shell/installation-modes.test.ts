import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseModes } from "../../src/core/modes.ts";
import { loadModes } from "../../src/shell/installation.ts";

/**
 * The modes definition alone from the installation asset (J-249, the save's
 * budget): `greenline save` reads the payload's `modes` through the
 * definition's own schema and builds nothing else of the installation.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const MODES = join(import.meta.dirname, "..", "..", "corpus", "runtime", "modes.json");

function asset(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "greenline-modes-"));
  dirs.push(dir);
  writeFileSync(join(dir, "installation.json"), text);
  return dir;
}

describe("loadModes", () => {
  it("reads the payload's modes as parseModes reads the definition, the rest of the payload left as it is", () => {
    const text = readFileSync(MODES, "utf8");
    const expected = parseModes(text, MODES);
    if (expected._tag === "err") throw expected.error;
    const dir = asset(JSON.stringify({ skills: "not read", modes: JSON.parse(text) }));
    expect(loadModes(dir)).toEqual(expected.value);
  });

  it("gives none for a missing asset, a payload with no modes and a definition its schema refuses", () => {
    expect(loadModes(join(tmpdir(), "greenline-no-such-folder"))).toBeUndefined();
    expect(loadModes(asset("{}"))).toBeUndefined();
    expect(loadModes(asset("not json"))).toBeUndefined();
    expect(loadModes(asset(JSON.stringify({ modes: { schemaVersion: 999 } })))).toBeUndefined();
  });
});
