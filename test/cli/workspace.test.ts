import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { uncommittedInstallation } from "../../src/shell/code-tree.ts";
import { sha256Hex } from "../../src/commons/hash.ts";
import { splitManagedBlock } from "../../src/core/managed-block.ts";
import {
  POLICY_BLOCK_KEY,
  renderAgentsPolicyBlock,
  renderClaudePolicyBlock,
  renderCodexCatalog,
  renderCodexSkillMetadata,
  renderLedgerGuide,
  renderHookFiles,
  renderProjection,
  renderSkillFile,
} from "../../src/core/render.ts";
import { jsonAdapterAt, ownedBytes } from "../../src/core/adapters.ts";
import { writeShim } from "../helpers/cli.ts";
import { SKELETONS_LINE } from "../../src/core/installation.ts";
import { parseLock, serializeLock } from "../../src/core/lock.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { fixtureConfiguration, fixtureSkills, fixtureInstallation } from "../fixtures/corpus.ts";
import type { SkillSource } from "../../src/core/skill.ts";
import { RecordingWriter } from "../helpers/writer.ts";
import type { PromptPort } from "../../src/shell/cli/prompt.ts";
import { pointAtLock, storedLockText, writePersonalChoices } from "../helpers/settings.ts";
import { pairSignature } from "../../src/core/pair.ts";
import { recordsAt, local, at } from "../helpers/records.ts";

function skillAt(index: number): SkillSource {
  const skill = fixtureSkills[index];
  if (skill === undefined) throw new Error(`fixture skill at index ${index} is missing`);
  return skill;
}

/**
 * End-to-end workspace tests against real temp Git repositories:
 * init, sync, status, dry-run, force-managed, override blocking, and
 * fail-closed behavior (`docs/SPEC.md` §12 integration shape).
 */

const VERSION: string = "0.1.0";
const tempDirs: string[] = [];

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "greenline-repo-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function run(root: string, args: readonly string[], prompt?: PromptPort): Run {
  const rec = new RecordingWriter();
  const environment = {
    cwd: root,
    version: VERSION,
    installation: fixtureInstallation({ skills: fixtureSkills }),
  };
  const code = runCli(
    [...args],
    rec.writer,
    VERSION,
    prompt === undefined ? environment : { ...environment, prompt },
  );
  return { code, out: rec.out, err: rec.err };
}

/** A terminal stand-in for the one interactive question: records it, answers once. */
interface Terminal {
  readonly prompt: PromptPort;
  readonly asked: string[];
}

function answering(answer: string): Terminal {
  const asked: string[] = [];
  return {
    asked,
    prompt: {
      choose: (question) => {
        asked.push(question);
        return answer;
      },
    },
  };
}

function read(root: string, rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

function generatedTree(root: string): Record<string, string> {
  return Object.fromEntries(
    renderProjection(fixtureConfiguration, fixtureInstallation()).map((file): [string, string] => [
      file.path,
      read(root, file.path),
    ]),
  );
}

/** The lock's hashes of the hooks' files: each script and file whole, a merged configuration's entries alone (J-93 S3). */
function hookHashes(): Record<string, string> {
  return Object.fromEntries(
    renderHookFiles(fixtureConfiguration, new Set()).map((file) => {
      const adapter = jsonAdapterAt(file.path);
      return [file.path, sha256Hex(adapter === undefined ? file.content : ownedBytes(adapter))];
    }),
  );
}

function sortedFiles(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const expectedLock: string =
  JSON.stringify(
    {
      schemaVersion: 5,
      cliVersion: VERSION,
      installationRevision: fixtureInstallation().revision,
      sources: [],
      files: sortedFiles({
        ...hookHashes(),
        ".agents/skills/delivery-review/SKILL.md": sha256Hex(renderSkillFile(skillAt(0))),
        ".agents/skills/delivery-review/agents/openai.yaml": sha256Hex(
          renderCodexSkillMetadata(skillAt(0)),
        ),
        ".agents/skills/grilling/SKILL.md": sha256Hex(renderSkillFile(skillAt(1))),
        ".agents/skills/grilling/agents/openai.yaml": sha256Hex(
          renderCodexSkillMetadata(skillAt(1)),
        ),
        ".claude/skills/delivery-review/SKILL.md": sha256Hex(renderSkillFile(skillAt(0))),
        ".claude/skills/grilling/SKILL.md": sha256Hex(renderSkillFile(skillAt(1))),
        ...Object.fromEntries(
          [".agents/skills", ".claude/skills"].flatMap((folder) => [
            [`${folder}/THIRD_PARTY_NOTICES.md`, sha256Hex(fixtureInstallation().notices)],
            [`${folder}/WORK.md`, sha256Hex(fixtureInstallation().workGuide)],
            [
              `${folder}/LEDGER.md`,
              sha256Hex(
                renderLedgerGuide(fixtureInstallation().ledgerGuide, fixtureInstallation().modes),
              ),
            ],
          ]),
        ),
        "AGENTS.md": sha256Hex(
          renderAgentsPolicyBlock({
            guide: fixtureInstallation().agentGuide,
            modes: fixtureInstallation().modes,
            installed: fixtureSkills,
            available: fixtureSkills,
            intents: [],
          }),
        ),
        "CLAUDE.md": sha256Hex(renderClaudePolicyBlock()),
        "agents/openai.yaml": sha256Hex(renderCodexCatalog(fixtureSkills)),
      }),
    },
    null,
    2,
  ) + "\n";

it.each(["changed installation", "missing projection"])(
  "G3 status refuses stale installation without a maintenance queue: %s",
  (change) => {
    const root = makeRepo();
    expect(run(root, ["init", "--yes", "--targets", "codex"]).code).toBe(0);
    if (change === "changed installation") {
      const path = join(root, ".greenline.json");
      writeFileSync(
        path,
        JSON.stringify({
          ...JSON.parse(read(root, ".greenline.json")),
          targets: ["codex", "claude-code"],
        }),
      );
    } else rmSync(join(root, ".agents/skills/grilling/SKILL.md"));
    expect(run(root, ["status"]).code).toBe(1);
    expect(run(root, ["sync"]).code).toBe(0);
    expect(run(root, ["status"]).code).toBe(0);
  },
);

it("refuses another greenline writer before touching an initialized workspace", () => {
  const root = makeRepo();
  expect(run(root, ["init", "--yes"]).code).toBe(0);
  const before = readFileSync(join(root, ".greenline.json"), "utf8");
  writeFileSync(local(root, "workspaceLock"), "another writer\n");
  const refused = run(root, ["sync"]);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("another greenline writer");
  expect(readFileSync(join(root, ".greenline.json"), "utf8")).toBe(before);
  rmSync(local(root, "workspaceLock"));
  expect(run(root, ["sync"]).code).toBe(0);
  expect(existsSync(local(root, "workspaceLock"))).toBe(false);
});

it("installs the common ledger guide and protects local edits through the normal managed-file contract", () => {
  const root = makeRepo();
  const env = {
    cwd: root,
    version: VERSION,
    installation: fixtureInstallation({
      skills: fixtureSkills,
      ledgerGuide: `# Change records\n\nOne record per change.\n\n${SKELETONS_LINE}\n`,
    }),
  };
  const rec = new RecordingWriter();
  expect(runCli(["init", "--yes"], rec.writer, VERSION, env)).toBe(0);
  expect(read(root, ".claude/skills/LEDGER.md")).toBe(
    renderLedgerGuide(env.installation.ledgerGuide, env.installation.modes),
  );
  writeFileSync(join(root, ".claude/skills/LEDGER.md"), "A local edit.\n");
  expect(runCli(["sync"], rec.writer, VERSION, env)).toBe(1);
  expect(read(root, ".claude/skills/LEDGER.md")).toBe("A local edit.\n");
});

it("S16b init writes the settings' defaults, sync keeps them, and J-93 S1 no step is a trial the setting names", () => {
  const root = makeRepo();
  const env = { cwd: root, version: VERSION, installation: fixtureInstallation() };
  const rec = new RecordingWriter();
  expect(runCli(["init", "--yes"], rec.writer, VERSION, env)).toBe(0);
  // Every mode keeps the whole record: a skeleton holds every step, a skipped one saying so.
  expect(read(root, ".claude/skills/LEDGER.md")).toContain("## anticipate\n\nnone at quick");
  const path = join(root, ".greenline.json");
  // proceed is the person's, in the home's settings, and sync leaves the project's file as it stands (J-248).
  const settings = read(root, ".greenline.json");
  writePersonalChoices({ proceed: "regular" });
  expect(runCli(["sync"], rec.writer, VERSION, env)).toBe(0);
  expect(read(root, ".greenline.json")).toBe(settings);
  writePersonalChoices({ proceed: "faster" });
  expect(runCli(["sync"], rec.writer, VERSION, env)).toBe(1);
  expect(rec.err + rec.out).toContain("proceed is none, quick, regular, careful, not 'faster'");
  writePersonalChoices({ proceed: "regular" });
  const anticipating = `${JSON.stringify({ ...JSON.parse(settings), trials: ["anticipate"] }, null, 2)}\n`;
  writeFileSync(path, anticipating);
  expect(runCli(["sync"], rec.writer, VERSION, env)).toBe(1);
  expect(rec.err + rec.out).toContain(
    "'anticipate' is not a trial skill; the installation holds no trial skill",
  );
});

it("S17 a workspace installs and shows a trial start only while its trials setting names it", () => {
  const root = makeRepo();
  const trialStart: SkillSource = {
    name: "idea-sharpener",
    description: "A trial start for a vague idea.",
    kind: "start",
    activation: "explicit",
    trial: true,
    body: "Sharpen the idea.",
  };
  const installation = fixtureInstallation({
    skills: [...fixtureSkills, trialStart],
    intents: [{ intent: "An idea is still vague", skills: ["idea-sharpener"] }],
  });
  const env = { cwd: root, version: VERSION, installation };
  const rec = new RecordingWriter();
  expect(runCli(["init", "--yes"], rec.writer, VERSION, env)).toBe(0);
  for (const path of [
    ".claude/skills/idea-sharpener/SKILL.md",
    ".agents/skills/idea-sharpener/SKILL.md",
  ])
    expect(existsSync(at(root, path)), path).toBe(false);
  expect(read(root, "AGENTS.md")).not.toContain("idea-sharpener");
  const settings = join(root, ".greenline.json");
  const enabled = `${JSON.stringify({ ...JSON.parse(read(root, ".greenline.json")), trials: ["idea-sharpener"] }, null, 2)}\n`;
  writeFileSync(settings, enabled);
  expect(runCli(["sync"], rec.writer, VERSION, env)).toBe(0);
  for (const path of [
    ".claude/skills/idea-sharpener/SKILL.md",
    ".agents/skills/idea-sharpener/SKILL.md",
  ])
    expect(existsSync(at(root, path)), path).toBe(true);
  expect(read(root, "AGENTS.md")).toContain(
    "| An idea is still vague | `idea-sharpener` (trial) |",
  );
  writeFileSync(settings, enabled.replace('"idea-sharpener"', '"idea-sharpened"'));
  expect(runCli(["sync"], rec.writer, VERSION, env)).toBe(1);
  expect(rec.err + rec.out).toContain(
    "'idea-sharpened' is not a trial skill; the trial skills are idea-sharpener",
  );
});

describe("init", () => {
  it("installs the full skeleton with a byte-exact lock", () => {
    const root = makeRepo();
    const result = run(root, ["init", "--yes"]);
    expect(result.code).toBe(0);
    const { pair, ...settings } = JSON.parse(read(root, ".greenline.json"));
    expect(pair.signature).toBe(pairSignature(pair.id));
    expect(settings).toEqual({
      format: 1,
      version: VERSION,
      lock: sha256Hex(expectedLock),
      targets: ["codex", "claude-code"],
      skills: { exclude: [], include: [] },
      trials: [],
      checks: [],
      hooks: { git: true, adapters: true },
    });
    expect(storedLockText(root)).toBe(expectedLock);
    for (const path of [
      ".agents/skills/grilling/SKILL.md",
      ".agents/skills/grilling/agents/openai.yaml",
      ".claude/skills/delivery-review/SKILL.md",
      "agents/openai.yaml",
    ]) {
      expect(existsSync(at(root, path))).toBe(true);
    }
    const agents = read(root, "AGENTS.md");
    expect(agents).toContain("<!-- greenline:managed begin policy -->");
    expect(agents).toContain("<!-- greenline:managed end policy -->");
  });

  it("preserves user files and prepends the policy block to AGENTS.md", () => {
    const root = makeRepo();
    writeFileSync(join(root, "notes.md"), "# user notes\n");
    writeFileSync(join(root, "AGENTS.md"), "# My project policy\n\nhand-written rules\n");
    const result = run(root, ["init", "--yes"]);
    expect(result.code).toBe(0);
    expect(read(root, "notes.md")).toBe("# user notes\n");
    const agents = read(root, "AGENTS.md");
    expect(agents.startsWith("<!-- greenline:managed begin policy -->")).toBe(true);
    expect(agents.endsWith("# My project policy\n\nhand-written rules\n")).toBe(true);
  });

  it("G3 refuses an unspecified second init while preserving the installed tree", () => {
    const root = makeRepo();
    expect(run(root, ["init", "--yes"]).code).toBe(0);
    const before = generatedTree(root);
    const manifestBefore = read(root, ".greenline.json");
    const second = run(root, ["init", "--yes"]);
    expect(second.code).toBe(1);
    expect(second.err).toContain("GL0124");
    expect(read(root, ".greenline.json")).toBe(manifestBefore);
    expect(generatedTree(root)).toEqual(before);
  });

  it("fails closed when AGENTS.override.md exists", () => {
    const root = makeRepo();
    writeFileSync(join(root, "AGENTS.override.md"), "shadow\n");
    const result = run(root, ["init", "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out).diagnostics[0].code).toBe("GL0106");
    expect(existsSync(join(root, ".greenline"))).toBe(false);
  });
});

describe("init targets (ADR 0029)", () => {
  it("asks which harness trees to install when no flag chose, and writes only the chosen tree", () => {
    const root = makeRepo();
    const terminal = answering("claude-code");
    const result = run(root, ["init"], terminal.prompt);
    expect(result.code).toBe(0);
    expect(terminal.asked).toHaveLength(1);
    expect(JSON.parse(read(root, ".greenline.json")).targets).toEqual(["claude-code"]);
    expect(existsSync(join(root, ".claude/skills/grilling/SKILL.md"))).toBe(true);
    expect(existsSync(join(root, ".agents"))).toBe(false);
    expect(existsSync(join(root, "agents/openai.yaml"))).toBe(false);
  });

  it("fails closed with GL0116 and writes nothing when no one can answer and no flag chose", () => {
    const root = makeRepo();
    const result = run(root, ["init", "--json"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain("GL0116");
    expect(result.out).toContain("--targets");
    expect(existsSync(join(root, ".greenline"))).toBe(false);
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
  });

  it("never asks when the targets flag is explicit, or --yes accepts its default", () => {
    const flagged = makeRepo();
    const terminal = answering("both");
    expect(run(flagged, ["init", "--targets", "codex"], terminal.prompt).code).toBe(0);
    expect(terminal.asked).toHaveLength(0);
    expect(JSON.parse(read(flagged, ".greenline.json")).targets).toEqual(["codex"]);
    const accepted = makeRepo();
    expect(run(accepted, ["init", "--yes"], terminal.prompt).code).toBe(0);
    expect(terminal.asked).toHaveLength(0);
    expect(JSON.parse(read(accepted, ".greenline.json")).targets).toEqual(["codex", "claude-code"]);
  });

  it("names greenline sync instead of re-asking on an initialized workspace", () => {
    const root = makeRepo();
    expect(run(root, ["init", "--yes"]).code).toBe(0);
    const again = run(root, ["init", "--json"]);
    expect(again.code).toBe(1);
    expect(again.out).toContain("run 'greenline sync' to reconcile installed files");
    expect(again.out).not.toContain("--guidance");
  });
});

describe("sync", () => {
  it("reports zero diffs on a second run", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    const before = generatedTree(root);
    const result = run(root, ["sync", "--json"]);
    expect(result.code).toBe(0);
    const envelope = JSON.parse(result.out);
    expect(envelope.ok).toBe(true);
    expect(
      envelope.effects.filter((effect: { kind: string }) => effect.kind !== "unchanged"),
    ).toEqual([]);
    expect(generatedTree(root)).toEqual(before);
  });

  it("recovers a missing lock: warns once, regenerates, and converges", () => {
    const root = makeRepo();
    expect(run(root, ["init", "--yes"]).code).toBe(0);
    // The artifacts hold no lock under the digest .greenline.json names.
    writeFileSync(
      join(root, ".greenline.json"),
      read(root, ".greenline.json").replace(
        /"lock": "[0-9a-f]{64}"/,
        `"lock": "${"0".repeat(64)}"`,
      ),
    );

    const recovered = run(root, ["sync", "--json"]);
    expect(recovered.code).toBe(0);
    const envelope = JSON.parse(recovered.out);
    expect(envelope.ok).toBe(true);
    const lockWarnings = envelope.diagnostics.filter(
      (item: { readonly code: string; readonly severity: string }) =>
        item.code === "GL0103" && item.severity === "warning",
    );
    expect(lockWarnings.length).toBe(1);
    expect(lockWarnings[0].message).toContain("rebuilt");
    expect(storedLockText(root)).toBe(expectedLock);

    const again = run(root, ["sync", "--json"]);
    expect(again.code).toBe(0);
    const second = JSON.parse(again.out);
    expect(second.diagnostics).toEqual([]);
    expect(
      second.effects.filter((effect: { kind: string }) => effect.kind !== "unchanged"),
    ).toEqual([]);
  });

  it("names a held lock of schema 4 by its version, rebuilds it as a missing one, and converges", () => {
    const root = makeRepo();
    expect(run(root, ["init", "--yes"]).code).toBe(0);
    const current = JSON.parse(storedLockText(root));
    pointAtLock(root, JSON.stringify({ ...current, schemaVersion: 4 }, null, 2) + "\n");
    expect(run(root, ["status", "--json"]).code).toBe(1);

    const rebuilt = run(root, ["sync", "--json"]);
    expect(rebuilt.code).toBe(0);
    const envelope = JSON.parse(rebuilt.out);
    const lockInvalid = envelope.diagnostics.filter(
      (item: { readonly code: string }) => item.code === "GL0104",
    );
    expect(lockInvalid.length).toBe(1);
    expect(lockInvalid[0].severity).toBe("warning");
    expect(lockInvalid[0].message).toContain("unsupported lock schema version '4' (expected 5)");
    expect(lockInvalid[0].message).toContain("rebuilt");
    expect(storedLockText(root)).toBe(expectedLock);
    expect(run(root, ["sync"]).code).toBe(0);
  });

  it("preserves user changes outside the managed block", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeFileSync(join(root, "AGENTS.md"), read(root, "AGENTS.md") + "\n# my note\n");
    const result = run(root, ["sync"]);
    expect(result.code).toBe(0);
    expect(read(root, "AGENTS.md")).toContain("# my note\n");
  });

  it("blocks on a user-modified block with GL0107 and never mutates", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    const tampered = read(root, "AGENTS.md").replace("Step skills", "HACKED skills");
    writeFileSync(join(root, "AGENTS.md"), tampered);
    const treeBefore = generatedTree(root);
    const result = run(root, ["sync", "--json"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.out);
    expect(envelope.diagnostics.some((d: { code: string }) => d.code === "GL0107")).toBe(true);
    expect(generatedTree(root)).toEqual(treeBefore);
  });

  it("applies --force-managed <path> to a conflict, keeping user bytes", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeFileSync(
      join(root, "AGENTS.md"),
      read(root, "AGENTS.md").replace("Step skills", "HACKED skills"),
    );
    const result = run(root, ["sync", "--force-managed", "AGENTS.md"]);
    expect(result.code).toBe(0);
    expect(read(root, "AGENTS.md")).toContain("Step skills");
  });

  it("fails closed on a malformed block (GL0108, broken markers)", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeFileSync(join(root, "AGENTS.md"), "<!-- greenline:managed begin policy -->\nnever ends\n");
    const result = run(root, ["sync", "--json"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.out);
    expect(envelope.diagnostics.some((d: { code: string }) => d.code === "GL0108")).toBe(true);
  });

  it("tells the user to repair broken markers instead of pointing at --force-managed", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeFileSync(join(root, "AGENTS.md"), "<!-- greenline:managed begin policy -->\nnever ends\n");
    const result = run(root, ["sync", "--json"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.out);
    const summary = envelope.diagnostics.find((d: { code: string }) => d.code === "GL0107");
    expect(summary?.message).toContain("cannot be forced");
    expect(summary?.message).toContain("repair the markers or delete the file");
  });

  it("refuses when init gets a --force-managed path the plan does not cover", () => {
    const root = makeRepo();
    const result = run(root, ["init", "--yes", "--json", "--force-managed", "bogus.md"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.out);
    expect(
      envelope.diagnostics.some(
        (d: { code: string; path?: string }) => d.code === "GL0113" && d.path === "bogus.md",
      ),
    ).toBe(true);
  });

  it("J-281 init's plain refusal of a single occupant names --force-managed-all beside --force-managed <path>", () => {
    const root = makeRepo();
    mkdirSync(join(root, ".agents", "skills", "grilling"), { recursive: true });
    writeFileSync(join(root, ".agents", "skills", "grilling", "SKILL.md"), "user skill\n");
    const envelope = JSON.parse(run(root, ["init", "--yes", "--json"]).out);
    const summary = envelope.diagnostics.find((d: { code: string }) => d.code === "GL0107");
    expect(summary?.message).toContain("--force-managed-all");
    expect(summary?.message).toContain("--force-managed <path>");
  });

  it("refuses to overwrite an unrelated user-owned skill path", () => {
    const root = makeRepo();
    const userSkill = join(root, ".agents", "skills", "grilling", "SKILL.md");
    mkdirSync(join(root, ".agents", "skills", "grilling"), { recursive: true });
    writeFileSync(userSkill, "user skill\n");
    const init = run(root, ["init", "--yes"]);
    expect(init.code).toBe(1);
    expect(init.err).toContain("GL0107");
    expect(read(root, ".agents/skills/grilling/SKILL.md")).toBe("user skill\n");
  });

  it("honors --dry-run: previews the plan without writing", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeFileSync(
      join(root, "AGENTS.md"),
      read(root, "AGENTS.md").replace("Step skills", "HACKED skills"),
    );
    const result = run(root, ["sync", "--dry-run", "--json"]);
    expect(result.code).toBe(0);
    const envelope = JSON.parse(result.out);
    expect(envelope.effects.some((effect: { kind: string }) => effect.kind === "conflict")).toBe(
      true,
    );
    expect(read(root, "AGENTS.md")).toContain("HACKED skills");
  });

  it("requires an initialized workspace (GL0101)", () => {
    const root = makeRepo();
    const result = run(root, ["sync"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("GL0101");
  });

  it("requires a valid manifest (GL0102)", () => {
    const root = makeRepo();
    mkdirSync(join(root, ".greenline"), { recursive: true });
    writeFileSync(join(root, ".greenline.json"), "not json");
    const result = run(root, ["sync"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("GL0102");
  });
});

/**
 * J-281: the upgrade from the last release. A stand-in for a workspace an
 * earlier release made, its old folder removed: the shared files hold that
 * release's block and entries beside the owner's own text, and a skill file
 * holds that release's bytes. Nothing here is the earlier release's; init
 * reads none of it as such.
 */
describe("J-281 the upgrade from the last release", () => {
  const OLD_BLOCK =
    "<!-- greenline:managed begin policy -->\nthe last release's block\n<!-- greenline:managed end policy -->\n";
  const OWNER_HEAD = "# The owner's notes\n\nKeep this paragraph.\n\n";
  const OWNER_TAIL = "\nThe owner's closing line.\n";
  const OWNER_HOOK = { type: "command", command: "./scripts/owner-hook.sh" };
  const SHARED = ["AGENTS.md", "CLAUDE.md", ".claude/settings.json", ".codex/hooks.json"];
  const SKILL = ".agents/skills/grilling/SKILL.md";

  function adapterText(harness: string): string {
    return (
      JSON.stringify(
        {
          permissions: { allow: ["Bash(ls)"] },
          hooks: {
            Stop: [
              { hooks: [{ type: "command", command: `greenline event --harness ${harness}` }] },
              { hooks: [OWNER_HOOK] },
            ],
          },
        },
        null,
        2,
      ) + "\n"
    );
  }

  function lastRelease(): string {
    const root = makeRepo();
    for (const path of ["AGENTS.md", "CLAUDE.md"])
      writeFileSync(join(root, path), OWNER_HEAD + OLD_BLOCK + OWNER_TAIL);
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, ".codex"), { recursive: true });
    writeFileSync(join(root, ".claude/settings.json"), adapterText("claude-code"));
    writeFileSync(join(root, ".codex/hooks.json"), adapterText("codex"));
    mkdirSync(join(root, ".agents/skills/grilling"), { recursive: true });
    writeFileSync(join(root, SKILL), "the last release's grilling\n");
    return root;
  }

  function conflictPaths(envelope: { diagnostics: readonly { code: string; path?: string }[] }) {
    return envelope.diagnostics
      .filter((d) => d.code === "GL0111")
      .map((d) => d.path)
      .sort();
  }

  it("refuses a plain init with GL0107 naming --force-managed-all and what it keeps, and writes nothing", () => {
    const root = lastRelease();
    const before = Object.fromEntries([...SHARED, SKILL].map((path) => [path, read(root, path)]));
    const result = run(root, ["init", "--yes", "--json"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.out);
    expect(conflictPaths(envelope)).toEqual([...SHARED, SKILL].sort());
    const summary = envelope.diagnostics.find((d: { code: string }) => d.code === "GL0107");
    expect(summary?.message).toBe(
      "managed paths are occupied by files greenline did not write; re-run with --force-managed-all to take every one, or --force-managed <path> for one: a whole file is overwritten, and AGENTS.md, CLAUDE.md and a harness's settings keep your text outside greenline's block and entries",
    );
    for (const [path, text] of Object.entries(before)) expect(read(root, path)).toBe(text);
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
  });

  it("installs under --force-managed-all, keeping the owner's text outside the block and entries", () => {
    const root = lastRelease();
    const result = run(root, ["init", "--yes", "--json", "--force-managed-all"]);
    expect(result.code).toBe(0);
    expect(existsSync(join(root, ".greenline.json"))).toBe(true);
    expect(generatedTree(root)[SKILL]).toBe(renderSkillFile(skillAt(1)));
    for (const path of ["AGENTS.md", "CLAUDE.md"]) {
      const text = read(root, path);
      expect(text.startsWith(OWNER_HEAD)).toBe(true);
      expect(text.endsWith(OWNER_TAIL)).toBe(true);
      expect(text).not.toContain("the last release's block");
    }
    expect(splitManagedBlock(read(root, "AGENTS.md"), POLICY_BLOCK_KEY).block).toContain(
      "Step skills",
    );
    for (const [path, harness] of [
      [".claude/settings.json", "claude-code"],
      [".codex/hooks.json", "codex"],
    ] as const) {
      const settings = JSON.parse(read(root, path));
      expect(settings.permissions).toEqual({ allow: ["Bash(ls)"] });
      const stop = JSON.stringify(settings.hooks.Stop);
      expect(stop).toContain(OWNER_HOOK.command);
      expect(stop.match(new RegExp(`greenline event --harness ${harness}`, "g"))?.length).toBe(1);
      expect(stop).not.toContain(`"command":"greenline event --harness ${harness}"}`);
    }
    // The install it made is greenline's own: a sync after it plans no conflict.
    const sync = JSON.parse(run(root, ["sync", "--dry-run", "--json"]).out);
    expect(sync.effects.some((effect: { kind: string }) => effect.kind === "conflict")).toBe(false);
  });

  it("previews under a dry run, every occupant a conflict effect and nothing written", () => {
    const root = lastRelease();
    const result = run(root, ["init", "--yes", "--json", "--dry-run", "--force-managed-all"]);
    expect(result.code).toBe(0);
    const conflicts = JSON.parse(result.out)
      .effects.filter((effect: { kind: string }) => effect.kind === "conflict")
      .map((effect: { path: string }) => effect.path)
      .sort();
    expect(conflicts).toEqual([...SHARED, SKILL].sort());
    expect(read(root, SKILL)).toBe("the last release's grilling\n");
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
  });

  it("forces only what --force-managed names without it, and refuses a path no plan names as before", () => {
    const root = lastRelease();
    const one = run(root, ["init", "--yes", "--json", "--force-managed", SKILL]);
    expect(one.code).toBe(1);
    const envelope = JSON.parse(one.out);
    expect(conflictPaths(envelope)).toEqual([...SHARED].sort());
    expect(read(root, SKILL)).toBe("the last release's grilling\n");
    const unknown = run(root, [
      "init",
      "--yes",
      "--json",
      "--force-managed-all",
      "--force-managed",
      "bogus.md",
    ]);
    expect(unknown.code).toBe(1);
    expect(
      JSON.parse(unknown.out).diagnostics.some(
        (d: { code: string; path?: string }) => d.code === "GL0113" && d.path === "bogus.md",
      ),
    ).toBe(true);
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
  });

  it("cannot force broken block markers, and the refusal says so rather than naming --force-managed-all", () => {
    const root = lastRelease();
    writeFileSync(join(root, "CLAUDE.md"), "<!-- greenline:managed begin policy -->\nnever ends\n");
    const result = run(root, ["init", "--yes", "--json", "--force-managed-all"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.out);
    expect(
      envelope.diagnostics
        .filter((d: { code: string }) => d.code === "GL0108")
        .map((d: { path: string }) => d.path),
    ).toEqual(["CLAUDE.md"]);
    const summary = envelope.diagnostics.find((d: { code: string }) => d.code === "GL0107");
    expect(summary?.message).toContain("cannot be forced");
    expect(summary?.message).not.toContain("--force-managed-all");
    expect(read(root, SKILL)).toBe("the last release's grilling\n");
  });
});

describe("orphans", () => {
  const GRILLING_PATHS: readonly string[] = [
    ".agents/skills/grilling/SKILL.md",
    ".agents/skills/grilling/agents/openai.yaml",
    ".claude/skills/grilling/SKILL.md",
  ];

  function writeManifest(root: string, exclude: readonly string[], targets?: readonly string[]) {
    // The pair and the lock's digest stay, so the lock the artifacts hold still names the files.
    const { pair, lock, version } = JSON.parse(read(root, ".greenline.json"));
    writeFileSync(
      join(root, ".greenline.json"),
      JSON.stringify(
        {
          format: 1,
          pair,
          version,
          lock,
          targets: targets ?? ["codex", "claude-code"],
          skills: { exclude },
        },
        null,
        2,
      ) + "\n",
    );
  }

  function orphanPaths(envelope: { effects: readonly { kind: string; path: string }[] }) {
    return envelope.effects
      .filter((effect) => effect.kind === "orphan")
      .map((effect) => effect.path)
      .sort();
  }

  it("reports excluded-skill files as orphans, keeping them on disk and in the lock", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeManifest(root, ["grilling"]);
    const result = run(root, ["sync", "--json"]);
    expect(result.code).toBe(0);
    const envelope = JSON.parse(result.out);
    expect(orphanPaths(envelope)).toEqual([...GRILLING_PATHS].sort());
    for (const path of GRILLING_PATHS) {
      expect(existsSync(at(root, path))).toBe(true);
    }
    const lock = parseLock(storedLockText(root), "lock");
    expect(lock._tag).toBe("ok");
    if (lock._tag !== "ok") return;
    for (const path of GRILLING_PATHS) {
      expect(lock.value.files.has(path)).toBe(true);
    }
  });

  it("names the flag that removes an orphan in the human summary (QA run 047: the block promised it)", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeManifest(root, ["grilling"]);
    const result = run(root, ["sync"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("orphan");
    expect(result.out).toContain("--force-managed <path>");
  });

  it("keeps reporting the same orphans on a re-run until they are resolved", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeManifest(root, ["grilling"]);
    run(root, ["sync"]);
    const second = run(root, ["sync", "--json"]);
    expect(second.code).toBe(0);
    expect(orphanPaths(JSON.parse(second.out))).toEqual([...GRILLING_PATHS].sort());
  });

  it("status warns about orphans with GL0112 without failing the run", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeManifest(root, ["grilling"]);
    run(root, ["sync"]);
    const result = run(root, ["status", "--json"]);
    expect(result.code).toBe(0);
    const envelope = JSON.parse(result.out);
    expect(envelope.ok).toBe(true);
    const warnings = envelope.diagnostics.filter(
      (item: { code: string }) => item.code === "GL0112",
    );
    expect(warnings.map((item: { path: string }) => item.path).sort()).toEqual(
      [...GRILLING_PATHS].sort(),
    );
  });

  it("removes an orphan only when --force-managed names it, and drops it from the lock", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeManifest(root, ["grilling"]);
    run(root, ["sync"]);
    const forced = run(root, [
      "sync",
      ...GRILLING_PATHS.flatMap((path) => ["--force-managed", path]),
    ]);
    expect(forced.code).toBe(0);
    for (const path of GRILLING_PATHS) {
      expect(existsSync(at(root, path))).toBe(false);
    }
    const lock = parseLock(storedLockText(root), "lock");
    expect(lock._tag).toBe("ok");
    if (lock._tag !== "ok") return;
    for (const path of GRILLING_PATHS) {
      expect(lock.value.files.has(path)).toBe(false);
    }
    const clean = run(root, ["sync", "--json"]);
    expect(orphanPaths(JSON.parse(clean.out))).toEqual([]);
  });

  it("updates a re-included skill in place when the corpus moved while excluded", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeManifest(root, ["grilling"]);
    run(root, ["sync"]);
    writeManifest(root, []);
    const movedSkills: readonly SkillSource[] = fixtureSkills.map((skill) =>
      skill.name === "grilling"
        ? { ...skill, body: `${skill.body}The corpus moved while you looked away.\n` }
        : skill,
    );

    const rec = new RecordingWriter();
    const code = runCli(["sync", "--json"], rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installation: fixtureInstallation({ skills: movedSkills }),
    });
    expect(code).toBe(0);
    const envelope = JSON.parse(rec.out);
    expect(envelope.effects.some((effect: { kind: string }) => effect.kind === "conflict")).toBe(
      false,
    );
    const moved = movedSkills[1];
    if (moved === undefined) throw new Error("fixture skill missing");
    expect(read(root, ".agents/skills/grilling/SKILL.md")).toBe(renderSkillFile(moved));
  });

  it("strips only the managed block when a block orphan is force-removed", () => {
    // The renderer always emits both policy blocks, so a block-path orphan
    // only arises from version drift: an older lock owns a block path the
    // current projection no longer generates. Simulate that by hand.
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    const legacy = `<!-- greenline:managed begin policy -->\n> legacy policy\n<!-- greenline:managed end policy -->\n# my notes\n`;
    writeFileSync(join(root, "LEGACY.md"), legacy);
    const split = splitManagedBlock(legacy, POLICY_BLOCK_KEY);
    if (split.block === undefined) throw new Error("legacy block did not split");
    const existing = parseLock(storedLockText(root), "lock");
    if (existing._tag !== "ok") throw new Error("lock did not parse");
    const files = new Map(existing.value.files);
    files.set("LEGACY.md", sha256Hex(split.block));
    pointAtLock(root, serializeLock({ ...existing.value, files }));
    const plain = run(root, ["sync", "--json"]);
    expect(plain.code).toBe(0);
    expect(orphanPaths(JSON.parse(plain.out))).toEqual(["LEGACY.md"]);
    expect(read(root, "LEGACY.md")).toBe(legacy);
    const forced = run(root, ["sync", "--force-managed", "LEGACY.md"]);
    expect(forced.code).toBe(0);
    expect(read(root, "LEGACY.md")).toBe("# my notes\n");
  });
});

describe("S20 status diagnoses the installation", () => {
  it("passes a fresh initialized workspace", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    const result = run(root, ["status", "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({ ok: true, effects: [] });
  });

  it("S20 carries the situation, the changes, the House rulings and the connectors, and no artifact view or ledger", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    const result = run(root, ["status", "--json"]);
    expect(Object.keys(JSON.parse(result.out)).sort()).toEqual(
      [
        "changes",
        "command",
        "connectors",
        "diagnostics",
        "discussions",
        "effects",
        "hooks",
        "houseRulings",
        "ok",
        "idTail",
        "localFolder",
        "others",
        "pair",
        "recordsFolder",
        "schemaVersion",
        "situation",
        "twin",
        "twinHeld",
        "twinHolder",
      ].sort(),
    );
    const human = run(root, ["status"]);
    expect(human.out).toContain("connectors\n");
    expect(human.out).not.toContain("no recorded work");
  });

  it("S20 reads no file under the earlier artifact or account homes", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    mkdirSync(join(root, ".greenline/work/tickets"), { recursive: true });
    writeFileSync(join(root, ".greenline/work/tickets/TKT-001.md"), "not front matter\n");
    mkdirSync(recordsAt(root, "ledger/records"), { recursive: true });
    writeFileSync(recordsAt(root, "ledger/records/work-one.json"), "{");
    const result = run(root, ["status", "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out).diagnostics).toEqual([]);
  });

  it("reports a tampered block as a managed conflict (GL0111)", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    writeFileSync(
      join(root, "AGENTS.md"),
      read(root, "AGENTS.md").replace("Step skills", "HACKED skills"),
    );
    const result = run(root, ["status", "--json"]);
    expect(result.code).toBe(1);
    const envelope = JSON.parse(result.out);
    expect(envelope.diagnostics.some((d: { code: string }) => d.code === "GL0111")).toBe(true);
    expect(envelope.ok).toBe(false);
  });

  it("warns when the lock records a different CLI version (GL0110)", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    pointAtLock(
      root,
      storedLockText(root).replace(`"cliVersion": "${VERSION}"`, `"cliVersion": "0.0.9"`),
    );
    const result = run(root, ["status", "--json"]);
    expect(result.code).toBe(0);
    expect(
      JSON.parse(result.out).diagnostics.some((d: { code: string }) => d.code === "GL0110"),
    ).toBe(true);
  });
});

describe("lock contract", () => {
  it("writes a lock that parses back with the owned-region hashes", () => {
    const root = makeRepo();
    run(root, ["init", "--yes"]);
    const parsed = parseLock(storedLockText(root), "lock");
    expect(parsed._tag).toBe("ok");
    if (parsed._tag !== "ok") return;
    expect(parsed.value.cliVersion).toBe(VERSION);
    expect(parsed.value.sources).toEqual([]);
    expect(parsed.value.files.get("AGENTS.md")).toBe(
      sha256Hex(
        renderAgentsPolicyBlock({
          guide: fixtureInstallation().agentGuide,
          modes: fixtureInstallation().modes,
          installed: fixtureSkills,
          available: fixtureSkills,
          intents: [],
        }),
      ),
    );
  });
});

describe("init epilogue and the default roster", () => {
  it("prints the getting-started epilogue on fresh init, human mode only", () => {
    const root = makeRepo();
    const rec = new RecordingWriter();
    runCli(["init", "--yes"], rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installation: fixtureInstallation({ skills: fixtureSkills }),
    });
    expect(rec.out).toContain("Getting started:");
    expect(rec.out).toContain("set this repo up properly");
    const jsonRoot = makeRepo();
    const jsonRec = new RecordingWriter();
    runCli(["init", "--yes", "--json"], jsonRec.writer, VERSION, {
      cwd: jsonRoot,
      version: VERSION,
      installation: fixtureInstallation({ skills: fixtureSkills }),
    });
    expect(jsonRec.out).not.toContain("Getting started:");
  });

  it("installs the whole default roster on an empty repository", () => {
    const root = makeRepo();
    const rec = new RecordingWriter();
    const release = fixtureInstallation({
      skills: [
        ...fixtureSkills,
        {
          name: "ponytail-review",
          description: "Review minimalism.",
          kind: "start",
          activation: "explicit",
          body: "Review.",
        },
      ],
    });
    expect(
      runCli(["init", "--yes"], rec.writer, VERSION, {
        cwd: root,
        version: VERSION,
        installation: release,
      }),
    ).toBe(0);
    expect(existsSync(join(root, ".claude/skills/grilling/SKILL.md"))).toBe(true);
    expect(existsSync(join(root, ".claude/skills/ponytail-review/SKILL.md"))).toBe(true);
  });

  it("init --profile bogus is a usage error", () => {
    const root = makeRepo();
    const rec = new RecordingWriter();
    const code = runCli(["init", "--yes", "--profile", "bogus"], rec.writer, VERSION, {
      cwd: root,
      version: VERSION,
      installation: fixtureInstallation({ skills: fixtureSkills }),
    });
    expect(code).toBe(2);
    expect(rec.err).toContain("unknown option");
  });
});

describe("J-229 S1 sync and status name the installation left uncommitted", () => {
  const ID = "2026-11-10-find-by-year";
  const originalPath = process.env["PATH"] ?? "";
  let shim = "";

  beforeAll(() => {
    // The greenline a real git's hooks reach: the hook and event commands, run from source.
    shim = mkdtempSync(join(tmpdir(), "greenline-shim-"));
    writeShim(shim);
  });
  afterEach(() => {
    process.env["PATH"] = originalPath;
  });
  afterAll(() => {
    rmSync(shim, { recursive: true, force: true });
  });

  /** A real repository with one commit of the owner's code, before greenline. */
  function realRepository() {
    const root = mkdtempSync(join(tmpdir(), "greenline-upgrade-"));
    tempDirs.push(root);
    const git = (...args: string[]): Run => {
      const ran = spawnSync(
        "git",
        ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args],
        {
          cwd: root,
          encoding: "utf8",
          env: { ...process.env, GIT_EDITOR: "true" },
        },
      );
      return { code: ran.status ?? -1, out: ran.stdout, err: ran.stderr };
    };
    git("init", "--quiet", "-b", "main");
    writeFileSync(join(root, "README.md"), "the shelf\n");
    git("add", "--all");
    git("commit", "--quiet", "-m", "start");
    return { root, git };
  }

  const WARNING =
    /^ {2}commit the (\d+) installed files? that differ from HEAD while a change is open, the one open now or the next, best in its last code commit before the landing: (\d+) of the practice's own, \.greenline\.json, and (\d+) beside it, which git status lists; greenline never commits; while no change is open on the branch HEAD names, the harness hook holds the agent's commit, and in a strict clone pre-commit refuses every commit; warning GL0115 \(\.greenline\.json\)$/m;

  /** The record of a change open on main, the owner's yes on it. */
  const opened = [
    "---",
    "mode: quick",
    "choice: accepted",
    'yes: "Yes, go ahead."',
    'why: "The desk needs the books by year."',
    "floors: none",
    "state: open",
    'next: "build: write findByYear"',
    "ground: branch",
    'agent: "claude-code/claude-sonnet-5-5"',
    "---",
    "",
    "## frame",
    "",
    "The ask.",
    "",
  ].join("\n");

  it("right after init the status warns, a commit of the installation alone is refused, and once a change's commit carries it neither warns and the commit is the change's", () => {
    const { root, git } = realRepository();
    expect(run(root, ["init", "--yes"]).code).toBe(0);
    const reading = uncommittedInstallation(root);
    if (reading.kind !== "files") throw new Error(reading.reason);
    expect(reading.workspace).toContain(".greenline.json");
    expect(reading.workspace).not.toContain(".greenline/lock.json");
    expect(reading.outside).toContain("AGENTS.md");
    const warned = run(root, ["status"]);
    const [, total, under, outside] = WARNING.exec(warned.err) ?? [];
    expect(Number(total)).toBe(reading.workspace.length + reading.outside.length);
    expect([Number(under), Number(outside)]).toEqual([
      reading.workspace.length,
      reading.outside.length,
    ]);
    // With no change open, a strict clone's pre-commit refuses a commit of them alone, as every clone's did
    // before J-247 S2; in a default clone the harness hook holds the agent's.
    process.env["PATH"] = [shim, originalPath].join(":");
    git("config", "--local", "greenline.strict", "true");
    git("add", "--all");
    const alone = git("commit", "--quiet", "-m", "chore: the installation");
    expect(alone.code).not.toBe(0);
    expect(alone.err).toContain("no change is open on main");
    // The change's commit carries them with its work, and its trailer.
    mkdirSync(recordsAt(root, "ledger"), { recursive: true });
    writeFileSync(recordsAt(root, "ledger", `${ID}.md`), opened);
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "shelf.js"), "export const findByYear = () => [];\n");
    git("add", "--all");
    const carried = git("commit", "--quiet", "-m", "feat: find books by year");
    expect(carried.code, carried.err).toBe(0);
    expect(git("log", "-1", "--format=%(trailers:key=Greenline-Change,valueonly)").out.trim()).toBe(
      ID,
    );
    const after = run(root, ["status"]);
    expect(after.err).not.toContain("GL0115");
    expect(after.out).toContain(
      "history: every commit since the first change record belongs to a change",
    );
  });

  it("J-250 S1 a sync that changes installed files in a committed workspace warns, its dry run does not, the status warns, and the counts keep the settings file apart", () => {
    const { root, git } = realRepository();
    writeFileSync(join(root, ".gitignore"), ".claude/skills/THIRD_PARTY_NOTICES.md\n");
    expect(run(root, ["init", "--yes"]).code).toBe(0);
    git("add", "--all");
    git("commit", "--quiet", "-m", "the installation, by hand while no hook runs");
    expect(run(root, ["status"]).err).not.toContain("GL0115");
    const upgraded = {
      cwd: root,
      version: VERSION,
      installation: fixtureInstallation({
        skills: fixtureSkills,
        agentGuide: "# Guide\nUse repository evidence, as 0.2.0 says it.\n",
        workGuide: "# Work\nOne ticket records intent, as 0.2.0 says it.\n",
      }),
    };
    const sync = (...args: string[]): Run => {
      const rec = new RecordingWriter();
      const code = runCli(["sync", ...args], rec.writer, VERSION, upgraded);
      return { code, out: rec.out, err: rec.err };
    };
    const synced = sync();
    expect(synced.code).toBe(0);
    // A dry run writes nothing and warns of nothing, even while the sync's files stand uncommitted.
    const dry = sync("--dry-run");
    expect(dry.code).toBe(0);
    expect(dry.err).not.toContain("GL0115");
    const reading = uncommittedInstallation(root);
    if (reading.kind !== "files") throw new Error(reading.reason);
    // The settings file naming the new lock is the practice's own; the block and the work guides beside the skills stand beside it.
    expect(reading.workspace).toEqual([".greenline.json"]);
    expect(reading.outside).toEqual([
      ".agents/skills/WORK.md",
      ".claude/skills/WORK.md",
      "AGENTS.md",
    ]);
    expect(WARNING.exec(synced.err)?.slice(1)).toEqual(["4", "1", "3"]);
    expect(WARNING.exec(run(root, ["status"]).err)?.slice(1)).toEqual(["4", "1", "3"]);
  });

  it("names no file git ignores, the owner's ignore rule being their word on it", () => {
    const { root } = realRepository();
    writeFileSync(join(root, ".gitignore"), ".greenline/THIRD_PARTY_NOTICES.md\nagents/\n");
    expect(run(root, ["init", "--yes"]).code).toBe(0);
    expect(existsSync(join(root, ".claude/skills/THIRD_PARTY_NOTICES.md"))).toBe(true);
    const reading = uncommittedInstallation(root);
    if (reading.kind !== "files") throw new Error(reading.reason);
    expect(reading.workspace).not.toContain(".greenline/THIRD_PARTY_NOTICES.md");
    expect(reading.outside.filter((path) => path.startsWith("agents/"))).toEqual([]);
    expect(reading.outside).toContain("AGENTS.md");
  });
});
