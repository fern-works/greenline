import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isOk, match } from "../../src/commons/result.ts";
import {
  SETTINGS_FORMAT,
  parseManifest,
  personalChoicesOf,
  serializeManifest,
  type Manifest,
  type ManifestRoster,
} from "../../src/core/manifest.ts";
import { parseModes, type ModesDefinition } from "../../src/core/modes.ts";

const corpusModes = join(import.meta.dirname, "..", "..", "corpus", "runtime", "modes.json");

const SOURCE: string = ".greenline.json";

function manifestJson(body: string): string {
  return `{ "format": ${SETTINGS_FORMAT}, ${body} }`;
}

describe("parseManifest", () => {
  it("parses a valid dual-target manifest", () => {
    const result = parseManifest(
      manifestJson(`"targets": ["codex", "claude-code"], "skills": { "exclude": [] }`),
      SOURCE,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.targets).toEqual(["codex", "claude-code"]);
    expect(result.value.skills.exclude).toEqual([]);
    expect(result.value.format).toBe(SETTINGS_FORMAT);
  });

  it("defaults missing skills to an empty exclusion list", () => {
    const result = parseManifest(manifestJson(`"targets": ["codex"]`), SOURCE);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.skills.exclude).toEqual([]);
  });

  it("rejects a newer format by naming the upgrade, and an older one as unsupported", () => {
    const newer = parseManifest(`{ "format": 99, "targets": ["codex"] }`, SOURCE);
    expect(newer._tag === "err" && newer.error.issues).toEqual([
      {
        path: "format",
        message:
          "the settings file is format 99, newer than this greenline reads (1); upgrade greenline",
      },
    ]);
    const older = parseManifest(`{ "schemaVersion": 6, "targets": ["codex"] }`, SOURCE);
    expect(older._tag === "err" && older.error.issues).toEqual([
      { path: "format", message: "the settings file is not format 1; its format is 'undefined'" },
    ]);
  });

  it("rejects an invalid target with a located error", () => {
    const result = parseManifest(manifestJson(`"targets": ["cursor"]`), SOURCE);
    expect(isOk(result)).toBe(false);
    if (isOk(result)) return;
    expect(result.error.issues[0]?.path).toBe("targets[0]");
  });

  it("rejects an empty target list", () => {
    const result = parseManifest(manifestJson(`"targets": []`), SOURCE);
    expect(isOk(result)).toBe(false);
  });

  it("rejects unknown top-level fields", () => {
    const result = parseManifest(manifestJson(`"targets": ["codex"], "extras": 1`), SOURCE);
    expect(isOk(result)).toBe(false);
    if (isOk(result)) return;
    expect(result.error.issues.some((issue) => issue.message.includes("extras"))).toBe(true);
  });

  it("rejects invalid JSON entirely", () => {
    const result = parseManifest("{ not json", SOURCE);
    expect(isOk(result)).toBe(false);
    if (isOk(result)) return;
    expect(result.error.issues[0]?.message).toContain("valid JSON");
  });

  it("rejects non-object documents", () => {
    const result = parseManifest("[1, 2, 3]", SOURCE);
    expect(isOk(result)).toBe(false);
    if (isOk(result)) return;
    expect(result.error.issues[0]?.path).toBe("format");
  });

  it("rejects duplicate entries in skills.exclude", () => {
    const result = parseManifest(
      manifestJson(`"targets": ["codex"], "skills": { "exclude": ["tdd", "tdd"] }`),
      SOURCE,
    );
    expect(isOk(result)).toBe(false);
    if (isOk(result)) return;
    expect(result.error.issues[0]?.path).toBe("skills.exclude");
    expect(result.error.issues[0]?.message).toContain("tdd");
  });

  it("parses deterministically: identical input yields identical models", () => {
    const json = manifestJson(`"targets": ["codex", "claude-code"]`);
    const first = parseManifest(json, SOURCE);
    const second = parseManifest(json, SOURCE);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("exposes the error source name", () => {
    const result = parseManifest(manifestJson(`"targets": ["nope"]`), SOURCE);
    const message = match(result, {
      ok: (value: Manifest): string => JSON.stringify(value),
      err: (error): string => error.message,
    });
    expect(message).toContain(SOURCE);
  });
});

describe("M7.1 manifest has no blanket review acknowledgement", () => {
  it("refuses the retired review date instead of silently clearing facts", () => {
    expect(
      parseManifest(
        JSON.stringify({
          format: 1,
          targets: ["codex"],
          review: "2026-09-06",
        }),
        "m",
      )._tag,
    ).toBe("err");
  });
});

describe("manifest include list (ADR 0029)", () => {
  const base = {
    format: 1,
    targets: ["codex"],
  };

  it("defaults the include list to empty and serializes it beside exclude", () => {
    const parsed = parseManifest(JSON.stringify(base), "m");
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.skills.include).toEqual([]);
    expect(serializeManifest(parsed.value)).toContain('"include": []');
  });

  it("records the opt-in skills a workspace names and round-trips them", () => {
    const parsed = parseManifest(
      JSON.stringify({ ...base, skills: { include: ["diagram-design"] } }),
      "m",
    );
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.skills.include).toEqual(["diagram-design"]);
    const reparsed = parseManifest(serializeManifest(parsed.value), "m");
    expect(reparsed._tag).toBe("ok");
    if (reparsed._tag !== "ok") return;
    expect(reparsed.value.skills.include).toEqual(["diagram-design"]);
  });

  it("rejects a duplicate include entry with a located error", () => {
    const result = parseManifest(
      JSON.stringify({ ...base, skills: { include: ["architecture-map", "architecture-map"] } }),
      "m",
    );
    expect(result._tag).toBe("err");
    if (result._tag !== "err") return;
    expect(JSON.stringify(result.error)).toContain("skills.include");
  });
});

describe("S16b the proceed and trials settings, by who they belong to (J-248, ruling 13)", () => {
  const base = { format: 1, targets: ["codex"] };
  const modes = (): ModesDefinition => {
    const parsed = parseModes(readFileSync(corpusModes, "utf8"), corpusModes);
    if (parsed._tag === "err") throw parsed.error;
    return parsed.value;
  };
  const roster = (): ManifestRoster => ({
    skills: ["idea-refine", "tdd"],
    trials: ["idea-refine"],
    modes: modes(),
  });
  /** The trials as a test writes them in the project's file, a value possibly of the wrong type. */
  interface WrittenSettings {
    readonly trials?: readonly (string | number)[];
  }
  const issuesOf = (
    value: WrittenSettings,
    given?: ManifestRoster,
    proceed?: string,
  ): readonly string[] => {
    const parsed = parseManifest(JSON.stringify({ ...base, ...value }), "m", given, { proceed });
    return parsed._tag === "err"
      ? parsed.error.issues.map((issue) => `${issue.path}: ${issue.message}`)
      : [];
  };

  it("J-114 S1 takes the ground from the person's choices, never writes it in the project's file, and refuses it there", () => {
    const set = parseManifest(JSON.stringify(base), "m", roster(), { ground: "worktree" });
    expect(set._tag === "ok" ? set.value.ground : undefined).toBe("worktree");
    if (set._tag === "ok") expect(serializeManifest(set.value)).not.toContain('"ground"');
    const unset = parseManifest(JSON.stringify(base), "m", roster());
    expect(unset._tag === "ok" ? unset.value.ground : "read").toBeUndefined();
    const refused = parseManifest(JSON.stringify({ ...base, ground: "worktree" }), "m", roster());
    expect(
      refused._tag === "err" ? refused.error.issues.map((issue) => issue.message) : [],
    ).toEqual([expect.stringContaining("ground")]);
  });

  it("S16b defaults proceed to none and trials to empty, and the serializer writes the trials and never proceed", () => {
    const parsed = parseManifest(JSON.stringify(base), "m", roster());
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.proceed).toBe("none");
    expect(parsed.value.trials).toEqual([]);
    const text = serializeManifest(parsed.value);
    expect(text).not.toContain('"proceed"');
    expect(text).toContain('"trials": []');
  });

  it("S16b takes proceed at a mode of the definition from the person and an enabled trial skill, round-tripped", () => {
    const parsed = parseManifest(
      JSON.stringify({ ...base, trials: ["idea-refine"] }),
      "m",
      roster(),
      { proceed: "regular" },
    );
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.proceed).toBe("regular");
    expect(parsed.value.trials).toEqual(["idea-refine"]);
    expect(personalChoicesOf(parsed.value)).toEqual({
      proceed: "regular",
      ground: undefined,
      garden: undefined,
    });
    const again = parseManifest(serializeManifest(parsed.value), "m", roster(), {
      proceed: "regular",
    });
    expect(again._tag === "ok" ? again.value : again).toEqual(parsed.value);
  });

  it("refuses proceed written into the project's file, which holds no personal preference", () => {
    const parsed = parseManifest(JSON.stringify({ ...base, proceed: "regular" }), "m");
    expect(parsed._tag === "err" ? parsed.error.issues.map((issue) => issue.message) : []).toEqual([
      expect.stringContaining("proceed"),
    ]);
  });

  it("S16b refuses a proceed that is neither none nor a mode of the definition, naming the values", () => {
    expect(issuesOf({}, roster(), "fastest")).toEqual([
      "proceed: proceed is none, quick, regular, careful, not 'fastest'",
    ]);
  });

  it("S17 and J-93 S1 refuse a trial entry that is not a trial skill, a step of the line included, naming the trial skills", () => {
    expect(issuesOf({ trials: ["anticipate", "sketch", "tdd"] }, roster())).toEqual([
      "trials[0]: 'anticipate' is not a trial skill; the trial skills are idea-refine",
      "trials[1]: 'sketch' is not a trial skill; the trial skills are idea-refine",
      "trials[2]: 'tdd' is not a trial skill; the trial skills are idea-refine",
    ]);
  });

  it("S17 takes a trial skill, round-tripped", () => {
    const parsed = parseManifest(
      JSON.stringify({ ...base, trials: ["idea-refine"] }),
      "m",
      roster(),
    );
    expect(parsed._tag === "ok" ? parsed.value.trials : parsed).toEqual(["idea-refine"]);
  });

  it("S17 says so when the installation holds no trial skill", () => {
    expect(issuesOf({ trials: ["sketch"] }, { ...roster(), trials: [] })).toEqual([
      "trials[0]: 'sketch' is not a trial skill; the installation holds no trial skill",
    ]);
  });

  it("S16b refuses a trial named twice, and a trial that is not a name, without the modes", () => {
    expect(issuesOf({ trials: ["idea-refine", "idea-refine"] })).toEqual([
      "trials: Duplicate entry: idea-refine, idea-refine",
    ]);
    expect(issuesOf({ trials: [3] })).toHaveLength(1);
  });

  it("S16b reads the settings as written when no installation is loaded", () => {
    expect(issuesOf({ trials: ["sketch"] }, undefined, "fastest")).toEqual([]);
  });
});

describe("the project's settings file at format 1 (J-248, ruling 4)", () => {
  const pair = {
    id: "0123456789abcdef0123456789abcdef",
    signature: "a".repeat(40),
  };

  it("carries the pair, the version and the lock's digest, written first after the format", () => {
    const parsed = parseManifest(
      JSON.stringify({
        format: 1,
        pair,
        version: "0.3.0",
        lock: "b".repeat(64),
        targets: ["codex"],
      }),
      SOURCE,
    );
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.pair).toEqual(pair);
    expect(Object.keys(JSON.parse(serializeManifest(parsed.value))).slice(0, 5)).toEqual([
      "format",
      "pair",
      "version",
      "lock",
      "targets",
    ]);
  });

  it("reads an install with no pair as unpaired, and refuses a pair of the wrong form", () => {
    const unpaired = parseManifest(JSON.stringify({ format: 1, targets: ["codex"] }), SOURCE);
    expect(unpaired._tag === "ok" && unpaired.value.pair).toBeUndefined();
    const short = parseManifest(
      JSON.stringify({ format: 1, pair: { id: "abc", signature: "d" }, targets: ["codex"] }),
      SOURCE,
    );
    expect(short._tag === "err" ? short.error.issues.map((issue) => issue.path) : []).toEqual([
      "pair.id",
      "pair.signature",
    ]);
  });

  it("keeps garden's endpoint in the project and its executable in the person's choices", () => {
    const parsed = parseManifest(
      JSON.stringify({
        format: 1,
        targets: ["codex"],
        connectors: { garden: { endpoint: "https://garden.example/" } },
      }),
      SOURCE,
      undefined,
      { garden: "/opt/garden" },
    );
    expect(parsed._tag === "ok" && parsed.value.connectors.garden).toEqual({
      endpoint: "https://garden.example/",
      executable: "/opt/garden",
    });
    if (parsed._tag !== "ok") return;
    expect(JSON.parse(serializeManifest(parsed.value)).connectors).toEqual({
      garden: { endpoint: "https://garden.example/" },
    });
    const refused = parseManifest(
      JSON.stringify({
        format: 1,
        targets: ["codex"],
        connectors: { garden: { endpoint: "https://garden.example/", executable: "garden" } },
      }),
      SOURCE,
    );
    expect(refused._tag).toBe("err");
  });
});
