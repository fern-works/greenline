import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../src/core/contract.ts";
import { parseManifest, serializeManifest } from "../../src/core/manifest.ts";

/*
 * The connectors map of the project's settings (J-248, ruling 13): garden's
 * entry holds its endpoint alone, and the executable's path is the
 * person's, given beside the file and `garden` on the PATH where unset.
 */

const SOURCE = ".greenline.json";
const choices = {
  format: 1,
  targets: ["codex", "claude-code"],
  skills: { exclude: [], include: [] },
  // The settings the serializer always writes, at their defaults (S16b; J-93 S3 the checks and the hooks).
  trials: [],
  checks: [],
  hooks: { git: true, adapters: true },
};
const entry = { endpoint: "https://garden.example/" };

/** The issue paths and messages a refused manifest carries. */
function refusal(document: {
  readonly [key: string]: JsonValue;
}): readonly { path: string; message: string }[] {
  const parsed = parseManifest(JSON.stringify(document), SOURCE);
  if (parsed._tag === "ok") throw new Error("the manifest was accepted");
  return parsed.error.issues;
}

describe("the settings' connectors at format 1", () => {
  it("reads a manifest without a connectors map as every connector disabled", () => {
    const parsed = parseManifest(JSON.stringify(choices), SOURCE);
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.connectors).toEqual({});
    expect(parsed.value.connectors.garden).toBeUndefined();
  });

  it("writes a manifest with no connector enabled without a connectors map", () => {
    const parsed = parseManifest(JSON.stringify({ ...choices, connectors: {} }), SOURCE);
    if (parsed._tag !== "ok") throw new Error("format 1 with an empty map was refused");
    expect(serializeManifest(parsed.value)).toBe(`${JSON.stringify(choices, null, 2)}\n`);
  });

  it("reads and writes the garden entry, the bytes round-tripping exactly, the executable the person's", () => {
    const text = `${JSON.stringify({ ...choices, connectors: { garden: entry } }, null, 2)}\n`;
    const parsed = parseManifest(text, SOURCE);
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.connectors).toEqual({ garden: { ...entry, executable: "garden" } });
    expect(serializeManifest(parsed.value)).toBe(text);
    const named = parseManifest(text, SOURCE, undefined, { garden: "/opt/garden" });
    expect(named._tag === "ok" && named.value.connectors.garden?.executable).toBe("/opt/garden");
    if (named._tag === "ok") expect(serializeManifest(named.value)).toBe(text);
  });

  it("canonicalizes the garden endpoint as it parses it", () => {
    const parsed = parseManifest(
      JSON.stringify({
        ...choices,
        connectors: { garden: { ...entry, endpoint: "https://garden.example/v1" } },
      }),
      SOURCE,
    );
    expect(parsed._tag === "ok" ? parsed.value.connectors.garden?.endpoint : undefined).toBe(
      "https://garden.example/v1/",
    );
  });

  it("refuses a 0.2 manifest without converting it", () => {
    const { format: _format, ...rest } = choices;
    const issues = refusal({ ...rest, schemaVersion: 6 });
    expect(issues).toEqual([
      { path: "format", message: "the settings file is not format 1; its format is 'undefined'" },
    ]);
  });

  it("refuses a connector the registry does not hold, a plugin among them", () => {
    const issues = refusal({ ...choices, connectors: { garden: entry, "./plugin.mjs": {} } });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toBe("connectors");
    expect(issues[0]?.message).toContain('Unknown connector "./plugin.mjs"');
  });

  it("refuses a credential, or any field garden's entry does not define", () => {
    for (const extra of [{ key: "gdn_secret" }, { token: "secret" }, { env: "GARDEN_API_KEY" }]) {
      const issues = refusal({ ...choices, connectors: { garden: { ...entry, ...extra } } });
      expect(issues.map((issue) => issue.path)).toEqual(["connectors.garden"]);
    }
  });

  it("refuses an entry missing its endpoint, and one naming the executable, which is the person's", () => {
    expect(refusal({ ...choices, connectors: { garden: {} } }).map((issue) => issue.path)).toEqual([
      "connectors.garden.endpoint",
    ]);
    expect(
      refusal({ ...choices, connectors: { garden: { ...entry, executable: "garden" } } }).map(
        (issue) => issue.path,
      ),
    ).toEqual(["connectors.garden"]);
  });

  it("refuses an endpoint with a credential", () => {
    expect(
      refusal({
        ...choices,
        connectors: { garden: { endpoint: "https://reader:secret@garden.example/" } },
      }).map((issue) => issue.path),
    ).toEqual(["connectors.garden.endpoint"]);
  });

  it("refuses including the connector's skill, which only its connector installs", () => {
    const issues = refusal({ ...choices, skills: { include: ["use-garden"], exclude: [] } });
    expect(issues.map((issue) => issue.path)).toEqual(["skills.include[0]"]);
    expect(issues[0]?.message).toContain("greenline connectors enable garden");
  });

  it("refuses excluding the connector's skill while the connector is enabled", () => {
    const issues = refusal({
      ...choices,
      skills: { include: [], exclude: ["use-garden"] },
      connectors: { garden: entry },
    });
    expect(issues.map((issue) => issue.path)).toEqual(["skills.exclude[0]"]);
    expect(issues[0]?.message).toContain("greenline connectors disable garden");
  });

  it("keeps an exclusion of the connector's skill while the connector is disabled", () => {
    const parsed = parseManifest(
      JSON.stringify({ ...choices, skills: { include: [], exclude: ["use-garden"] } }),
      SOURCE,
    );
    expect(parsed._tag === "ok" ? parsed.value.skills.exclude : undefined).toEqual(["use-garden"]);
  });
});
