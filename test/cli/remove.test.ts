/**
 * `greenline remove` (J-248, ruling 6; N-77, section 8, statement 3): it
 * deletes what the lock lists, the block and `.greenline.json`, takes
 * greenline's entries out of the harness wiring and unregisters the git
 * hooks, lists a file the owner edited and leaves it, prints where the
 * artifacts are, which stay, and leaves a project `init` installs again.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/shell/cli/runner.ts";
import { fixtureInstallation, fixtureSkills } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const VERSION = "0.3.0";
const cleanup: string[] = [];
const originalHome = process.env["GREENLINE_HOME"];
afterEach(() => {
  process.env["GREENLINE_HOME"] = originalHome;
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

function scratch(prefix: string): string {
  const path = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(path);
  return path;
}

const git = (root: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

interface Envelope {
  readonly ok: boolean;
  readonly store?: string;
  readonly effects: readonly { readonly kind: string; readonly path: string }[];
  readonly diagnostics: readonly {
    readonly code: string;
    readonly severity: string;
    readonly path?: string;
  }[];
}

/** One CLI run's exit code and its envelope. */
interface Ran {
  readonly code: number;
  readonly json: Envelope;
}

function run(cwd: string, args: readonly string[]): Ran {
  const writer = new RecordingWriter();
  const code = runCli([...args, "--json"], writer.writer, VERSION, {
    cwd,
    version: VERSION,
    installation: fixtureInstallation({ skills: fixtureSkills }),
  });
  // SAFETY: --json prints the envelope the output contract owns; the fields read are asserted below.
  return { code, json: JSON.parse(writer.out) as Envelope };
}

/** An installed repository on a home of its own, the owner's rules above the block and a Claude Code setting of theirs. */
function installed(): string {
  process.env["GREENLINE_HOME"] = scratch("greenline-remove-home-");
  const root = scratch("greenline-remove-");
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "# shelf\n");
  writeFileSync(join(root, "AGENTS.md"), "# The owner's rules\n\nKeep the shelf sorted.\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "the code");
  const init = run(root, ["init", "--yes"]);
  expect(init.code, JSON.stringify(init.json.diagnostics)).toBe(0);
  return root;
}

const tracked = (root: string): readonly string[] =>
  git(root, "ls-files", "--others", "--cached", "--exclude-standard")
    .split("\n")
    .filter((line) => line !== "");

describe("J-248 greenline remove", () => {
  it("takes out what the lock lists, the block, the settings file, the hook entries and the registration, and says where the artifacts are", () => {
    const root = installed();
    const removed = run(root, ["remove"]);
    expect(removed.code, JSON.stringify(removed.json.diagnostics)).toBe(0);
    expect(tracked(root)).toEqual(["AGENTS.md", "README.md"]);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(
      "# The owner's rules\n\nKeep the shelf sorted.\n",
    );
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
    expect(existsSync(join(root, ".claude/settings.json"))).toBe(false);
    expect(existsSync(join(root, ".claude/skills/grilling"))).toBe(false);
    expect(git(root, "config", "--local", "--list")).not.toContain("hook.greenline-");
    expect(removed.json.effects).toContainEqual({ kind: "remove", path: ".greenline.json" });
    expect(removed.json.store).toMatch(/stores\/greenline-remove-[^/]+$/);
    expect(existsSync(join(removed.json.store ?? "", "repo.git"))).toBe(true);
  });

  it("lists a file the owner edited and leaves it, and keeps the owner's own hook entries", () => {
    const root = installed();
    const skill = ".claude/skills/grilling/SKILL.md";
    writeFileSync(
      join(root, skill),
      `${readFileSync(join(root, skill), "utf8")}\nThe owner's note.\n`,
    );
    const settings = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8"));
    writeFileSync(
      join(root, ".claude/settings.json"),
      JSON.stringify({ ...settings, model: "the owner's" }, null, 2),
    );
    const removed = run(root, ["remove"]);
    expect(removed.code).toBe(0);
    expect(removed.json.diagnostics).toEqual([
      expect.objectContaining({ code: "GL0112", severity: "warning", path: skill }),
    ]);
    expect(readFileSync(join(root, skill), "utf8")).toContain("The owner's note.");
    expect(JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8"))).toEqual({
      model: "the owner's",
    });
  });

  it("leaves a project init installs again, with a new pair", () => {
    const root = installed();
    const before = JSON.parse(readFileSync(join(root, ".greenline.json"), "utf8")).pair;
    expect(run(root, ["remove"]).code).toBe(0);
    const again = run(root, ["init", "--yes"]);
    expect(again.code, JSON.stringify(again.json.diagnostics)).toBe(0);
    const after = JSON.parse(readFileSync(join(root, ".greenline.json"), "utf8")).pair;
    expect(after.signature).not.toBe(before.signature);
    expect(existsSync(join(root, ".claude/skills/grilling/SKILL.md"))).toBe(true);
  });

  it("previews the removal on a dry run and writes nothing", () => {
    const root = installed();
    const before = tracked(root);
    const preview = run(root, ["remove", "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.json.effects).toContainEqual({ kind: "remove", path: ".greenline.json" });
    expect(tracked(root)).toEqual(before);
  });

  it("refuses where nothing is installed", () => {
    process.env["GREENLINE_HOME"] = scratch("greenline-remove-home-");
    const root = scratch("greenline-remove-none-");
    git(root, "init", "--quiet", "-b", "main");
    expect(run(root, ["remove"]).json.diagnostics.map((item) => item.code)).toEqual(["GL0101"]);
  });
});

describe("J-248 greenline unpair", () => {
  it("takes the pair out of .greenline.json and leaves the store, the install unpaired", () => {
    const root = installed();
    const unpaired = run(root, ["unpair"]);
    expect(unpaired.code).toBe(0);
    expect(unpaired.json.effects).toEqual([{ kind: "update", path: ".greenline.json" }]);
    expect(JSON.parse(readFileSync(join(root, ".greenline.json"), "utf8")).pair).toBeUndefined();
    expect(existsSync(join(unpaired.json.store ?? "", "repo.git"))).toBe(true);
    expect(run(root, ["status"]).json).toMatchObject({ pair: "unpaired" });
    expect(run(root, ["unpair"]).json.effects).toEqual([]);
  });
});
