/** The person's settings in the greenline home (J-248, ruling 13; N-77, section 4 and P9): a default and an entry per codebase. */
import { describe, expect, it } from "vitest";
import {
  choicesFor,
  NO_PERSONAL_SETTINGS,
  parsePersonalSettings,
  serializePersonalSettings,
  withChoices,
} from "../../src/core/personal-settings.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

describe("the person's settings", () => {
  it("round-trips the handle, the default and the codebases by signature, sorted, an unset choice writing no key", () => {
    const text = [
      "{",
      '  "format": 1,',
      '  "handle": "owner",',
      '  "default": { "proceed": "quick", "ground": "worktree" },',
      `  "codebases": { "${B}": { "garden": "/opt/garden" }, "${A}": { "proceed": "careful" } }`,
      "}",
    ].join("\n");
    const read = parsePersonalSettings(text, "settings.json");
    expect(read._tag).toBe("ok");
    if (read._tag !== "ok") return;
    expect(read.value.handle).toBe("owner");
    expect(JSON.parse(serializePersonalSettings(read.value))).toEqual({
      format: 1,
      handle: "owner",
      default: { proceed: "quick", ground: "worktree" },
      codebases: { [A]: { proceed: "careful" }, [B]: { garden: "/opt/garden" } },
    });
    expect(Object.keys(JSON.parse(serializePersonalSettings(read.value)).codebases)).toEqual([
      A,
      B,
    ]);
  });

  it("refuses a field it does not know, a garden that is no absolute path, and a newer format", () => {
    expect(parsePersonalSettings('{ "format": 1, "theme": "dark" }', "s")._tag).toBe("err");
    const relative = parsePersonalSettings(
      '{ "format": 1, "default": { "garden": "bin/garden" } }',
      "s",
    );
    expect(relative._tag === "err" && relative.error.issues[0]?.path).toBe("default.garden");
    const newer = parsePersonalSettings('{ "format": 2 }', "s");
    expect(newer._tag === "err" && newer.error.issues[0]?.message).toContain("upgrade greenline");
  });

  it("gives a codebase its entry over the default, and an unpaired install the default", () => {
    const read = parsePersonalSettings(
      JSON.stringify({
        format: 1,
        default: { proceed: "quick", ground: "branch" },
        codebases: { [A]: { proceed: "careful" } },
      }),
      "s",
    );
    if (read._tag !== "ok") throw read.error;
    expect(choicesFor(read.value, A)).toEqual({ proceed: "careful", ground: "branch" });
    expect(choicesFor(read.value, B)).toEqual({ proceed: "quick", ground: "branch" });
    expect(choicesFor(read.value, undefined)).toEqual({ proceed: "quick", ground: "branch" });
  });

  it("saves a codebase's choice in its entry only where it differs from the default, and an unpaired one's as the default", () => {
    const base = withChoices(NO_PERSONAL_SETTINGS, undefined, { proceed: "quick" });
    expect(base.default).toEqual({ proceed: "quick" });
    const differs = withChoices(base, A, { proceed: "careful" });
    expect(differs.codebases.get(A)).toEqual({ proceed: "careful" });
    expect(differs.default).toEqual({ proceed: "quick" });
    const same = withChoices(differs, A, { proceed: "quick" });
    expect(same.codebases.has(A)).toBe(false);
  });
});
