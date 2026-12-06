/**
 * The install on the greenline home (J-248, rulings 4, 5, 6, 10, 11 and 12;
 * N-77, sections 3, 7 and 8), on real repositories and a home of the test's
 * own: `init` writes `.greenline.json` with the pair, the version and the
 * lock's digest and no manifest, lock or hook script, makes the store with
 * the first commit the pair's id builds, commits the lock, the pairing file
 * and the format number on the artifacts' `main`, and registers the hooks;
 * the next command records the owner's commit of it as the anchor; a second
 * folder that holds only the code builds the same first commit; `init`
 * refuses a subfolder and pairs an unpaired install; a pair that does not
 * verify is a fact in the status and declines greenline's write.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/commons/hash.ts";
import { pairSignature } from "../../src/core/pair.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { storedLock, workspaceSettings } from "../../src/shell/settings.ts";
import { workingTreeChanges, workingTreeId } from "../../src/shell/code-tree.ts";
import { documentAt } from "../../src/shell/inspect/answers.ts";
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

/** A home of this test's own, set for every command it runs. */
function home(): string {
  const path = scratch("greenline-home-");
  process.env["GREENLINE_HOME"] = path;
  return path;
}

const git = (root: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=O", "-c", "user.email=o@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** A repository holding the owner's code in one commit. */
function repository(): string {
  const root = scratch("greenline-pair-code-");
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "# shelf\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "the code");
  return root;
}

interface Envelope {
  readonly ok: boolean;
  readonly store?: string;
  readonly pair?: string;
  readonly effects: readonly { readonly kind: string; readonly path: string }[];
  readonly diagnostics: readonly {
    readonly code: string;
    readonly message: string;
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

interface Settings {
  readonly format: number;
  readonly pair?: { readonly id: string; readonly signature: string };
  readonly version?: string;
  readonly lock?: string;
}

// SAFETY: init wrote the file under the settings' own parser; the fields read are asserted.
const settings = (root: string): Settings =>
  JSON.parse(readFileSync(join(root, ".greenline.json"), "utf8")) as Settings;

const artifacts = (store: string, ...args: string[]): string =>
  execFileSync("git", [`--git-dir=${join(store, "repo.git")}`, ...args], { encoding: "utf8" });

describe("J-248 the team install on the home", () => {
  it("writes .greenline.json with the pair, the version and the lock's digest, and no manifest, lock or hook script", () => {
    const where = home();
    const root = repository();
    const ran = run(root, ["init", "--yes"]);
    expect(ran.code, JSON.stringify(ran.json.diagnostics)).toBe(0);
    const written = settings(root);
    expect(written.format).toBe(1);
    expect(written.version).toBe(VERSION);
    expect(written.pair?.id).toMatch(/^[0-9a-f]{32}$/);
    expect(written.pair?.signature).toBe(pairSignature(written.pair?.id ?? ""));
    expect(written.lock).toMatch(/^[0-9a-f]{64}$/);
    // No greenline folder stands in the project, a manifest, a lock and a hook script among what it would hold (J-250, ruling 21).
    expect(existsSync(join(root, ".greenline"))).toBe(false);
    expect(ran.json.effects.map((effect) => effect.path)).toContain(".greenline.json");
    expect(ran.json.store?.startsWith(join(where, "stores", "greenline-pair-code-"))).toBe(true);
  });

  it("J-291 says the next change commits the install while it is open, naming each place it wrote, as GL0115 says (J-303, ruling 4)", () => {
    home();
    const root = repository();
    const ran = runOn(root, ["init", "--yes"], undefined, false);
    expect(ran.code, ran.out + ran.err).toBe(0);
    const [line] = ran.out.split("\n").filter((each) => each.startsWith("The next change commits"));
    expect(line).toBe(
      "The next change commits the install while it is open, best in its last code commit before the landing, as its close says: .greenline.json, .agents/, .claude/, .codex/hooks.json, .dsh/hooks/greenline.json, AGENTS.md, CLAUDE.md, agents/openai.yaml; greenline commits nothing; while no change is open on the branch HEAD names, the harness hook holds the agent's commit, and in a strict clone pre-commit refuses every commit; the next greenline command after that commit records it as the pair's anchor.",
    );
    expect(ran.out).not.toContain("Commit the install");
  });

  it("makes the store with the first commit the id builds, then commits the lock under its digest, the pairing file and the format on main", () => {
    home();
    const root = repository();
    const store = run(root, ["init", "--yes"]).json.store ?? "";
    const { pair, lock } = settings(root);
    const commits = artifacts(store, "rev-list", "--reverse", "refs/heads/main").split("\n");
    expect(commits[0]).toBe(pair?.signature);
    expect(artifacts(store, "ls-tree", "-r", "--name-only", "refs/heads/main").split("\n")).toEqual(
      ["format", `locks/${lock ?? ""}.json`, "pairing.json", ""],
    );
    const body = artifacts(store, "cat-file", "blob", `refs/heads/main:locks/${lock ?? ""}.json`);
    expect(sha256Hex(body)).toBe(lock);
    expect(
      JSON.parse(artifacts(store, "cat-file", "blob", "refs/heads/main:pairing.json")),
    ).toEqual({ format: 1, id: pair?.id, signature: pair?.signature, anchor: null });
    expect(artifacts(store, "cat-file", "blob", "refs/heads/main:format")).toBe("1\n");
  });

  it("registers the git hooks to call the binary, so the clone's configuration names no script", () => {
    home();
    const root = repository();
    run(root, ["init", "--yes"]);
    expect(
      git(root, "config", "--local", "--get", "hook.greenline-pre-commit.command").trim(),
    ).toBe("command -v greenline >/dev/null 2>&1 || exit 0; exec greenline hook pre-commit");
  });

  it("records the owner's commit of the install as the anchor at the next command, and the status says so", () => {
    home();
    const root = repository();
    const store = run(root, ["init", "--yes"]).json.store ?? "";
    expect(run(root, ["status"]).json.pair).toBe("unanchored");
    git(root, "add", ".");
    git(root, "commit", "--quiet", "-m", "install greenline");
    const install = git(root, "rev-parse", "HEAD").trim();
    // Anchored, and a code with no remote of its own works unshared (J-254, ruling 12).
    expect(run(root, ["status"]).json.pair).toBe("unshared");
    expect(
      JSON.parse(artifacts(store, "cat-file", "blob", "refs/heads/main:pairing.json")).anchor,
    ).toBe(install);
    // A later commit moves no anchor.
    writeFileSync(join(root, "b.txt"), "b\n");
    git(root, "add", "b.txt");
    git(root, "commit", "--quiet", "--no-verify", "-m", "more code");
    run(root, ["status"]);
    expect(
      JSON.parse(artifacts(store, "cat-file", "blob", "refs/heads/main:pairing.json")).anchor,
    ).toBe(install);
  });

  it("builds the same first commit in a second folder that holds only the code, on another home", () => {
    home();
    const root = repository();
    const first = run(root, ["init", "--yes"]).json.store ?? "";
    git(root, "add", ".");
    git(root, "commit", "--quiet", "-m", "install greenline");
    home();
    const clone = scratch("greenline-pair-clone-");
    rmSync(clone, { recursive: true });
    git(root, "clone", "--quiet", root, clone);
    const synced = run(clone, ["sync"]);
    expect(synced.code, JSON.stringify(synced.json.diagnostics)).toBe(0);
    const second = synced.json.store ?? "";
    expect(second).not.toBe(first);
    const signature = settings(root).pair?.signature ?? "";
    for (const store of [first, second])
      expect(artifacts(store, "rev-list", "--max-parents=0", "refs/heads/main").trim()).toBe(
        signature,
      );
    expect(artifacts(second, "cat-file", "commit", signature)).toBe(
      artifacts(first, "cat-file", "commit", signature),
    );
  });

  it("refuses an init in a subfolder, since the pairing is one per git repository", () => {
    home();
    const root = repository();
    mkdirSync(join(root, "packages", "web"), { recursive: true });
    const refused = run(join(root, "packages", "web"), ["init", "--yes"]);
    expect(refused.code).toBe(1);
    expect(refused.json.diagnostics.map((item) => item.code)).toEqual(["GL0105"]);
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
  });

  it("refuses a second init on a paired install and gives an unpaired one its pair, its settings kept", () => {
    home();
    const root = repository();
    run(root, ["init", "--targets", "claude-code"]);
    expect(run(root, ["init", "--yes"]).json.diagnostics.map((item) => item.code)).toEqual([
      "GL0124",
    ]);
    expect(run(root, ["unpair"]).code).toBe(0);
    expect(settings(root).pair).toBeUndefined();
    const paired = run(root, ["init"]);
    expect(paired.code, JSON.stringify(paired.json.diagnostics)).toBe(0);
    expect(settings(root).pair?.signature).toMatch(/^[0-9a-f]{40}$/);
    expect(JSON.parse(readFileSync(join(root, ".greenline.json"), "utf8")).targets).toEqual([
      "claude-code",
    ]);
  });

  it("names a pair that does not verify in the status and declines its own write, refusing no git act", () => {
    home();
    const root = repository();
    run(root, ["init", "--yes"]);
    const text = readFileSync(join(root, ".greenline.json"), "utf8");
    const forged = text.replace(/"signature": "[0-9a-f]{40}"/, `"signature": "${"f".repeat(40)}"`);
    writeFileSync(join(root, ".greenline.json"), forged);
    const status = run(root, ["status"]);
    expect(status.json.pair).toBe("mismatch");
    expect(status.json.diagnostics.map((item) => item.code)).toContain("GL0102");
    const sync = run(root, ["sync"]);
    expect(sync.code).toBe(1);
    expect(sync.json.diagnostics.map((item) => item.code)).toEqual(["GL0102"]);
    expect(readFileSync(join(root, ".greenline.json"), "utf8")).toBe(forged);
    git(root, "add", ".");
    git(root, "commit", "--quiet", "-m", "a commit goes on");
  });

  it("refuses an init whose greenline home stands inside the repository, and makes no store there", () => {
    const root = repository();
    process.env["GREENLINE_HOME"] = join(root, "home");
    const refused = run(root, ["init", "--yes"]);
    expect(refused.code).toBe(1);
    expect(refused.json.diagnostics[0]?.message).toContain("stands inside the repository");
    expect(existsSync(join(root, "home"))).toBe(false);
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
  });

  it("holds a workspace under the default choices where the person's settings do not read, and the status names the file", () => {
    const where = home();
    const root = repository();
    run(root, ["init", "--yes"]);
    writeFileSync(join(where, "settings.json"), "not json\n");
    expect(workspaceSettings(root)?.proceed).toBe("none");
    const status = run(root, ["status"]);
    expect(status.json.diagnostics.map((item) => item.code)).toContain("GL0102");
  });

  it("refuses a greenline home inside the repository, the confinement check turned around", () => {
    const root = repository();
    run(root, ["init", "--yes"]);
    process.env["GREENLINE_HOME"] = join(root, "home");
    const refused = run(root, ["sync"]);
    expect(refused.code).toBe(1);
    expect(refused.json.diagnostics[0]?.message).toContain("stands inside the repository");
    expect(existsSync(join(root, "home"))).toBe(false);
  });
});

describe("J-250 S1 a fresh install leaves no greenline folder in the project", () => {
  it.each([["claude-code"], ["codex"], ["claude-code", "codex"]])(
    "init for %s writes no greenline folder, the guides beside the skills, and remove leaves none either",
    (...targets: string[]) => {
      home();
      const root = repository();
      const ran = run(root, ["init", "--yes", "--targets", targets.join(",")]);
      expect(ran.code, JSON.stringify(ran.json.diagnostics)).toBe(0);
      expect(existsSync(join(root, ".greenline"))).toBe(false);
      const folders = { "claude-code": ".claude/skills", codex: ".agents/skills" } as const;
      for (const target of targets) {
        const folder = folders[target === "codex" ? "codex" : "claude-code"];
        for (const guide of ["WORK.md", "LEDGER.md", "THIRD_PARTY_NOTICES.md"])
          expect(existsSync(join(root, folder, guide)), `${folder}/${guide}`).toBe(true);
      }
      expect(existsSync(join(root, ".dsh", "hooks", "greenline.json"))).toBe(true);
      expect(run(root, ["status"]).json.diagnostics.map((item) => item.code)).not.toContain(
        "GL0101",
      );
      expect(existsSync(join(root, ".greenline"))).toBe(false);
      expect(run(root, ["remove"]).code).toBe(0);
      expect(existsSync(join(root, ".greenline"))).toBe(false);
      expect(existsSync(join(root, ".greenline.json"))).toBe(false);
      expect(existsSync(join(root, ".dsh"))).toBe(false);
    },
  );
});

/** One CLI run's exit code and its two streams. */
interface Printed {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** One CLI run's exit code, its envelope or its text, under a payload of the test's own. */
function runOn(
  cwd: string,
  args: readonly string[],
  installation = fixtureInstallation({ skills: fixtureSkills }),
  json = true,
): Printed {
  const writer = new RecordingWriter();
  const code = runCli(json ? [...args, "--json"] : [...args], writer.writer, VERSION, {
    cwd,
    version: VERSION,
    installation,
  });
  return { code, out: writer.out, err: writer.err };
}

/** The envelope of a personal install's run, its report among the fields. */
interface PersonalEnvelope extends Envelope {
  readonly personal?: {
    readonly leftOut: readonly { readonly harness: string; readonly tracked: string }[];
  };
  readonly pair?: string;
}

// SAFETY: --json prints the envelope the output contract owns; the fields read are asserted below.
const envelope = (out: string): PersonalEnvelope => JSON.parse(out) as PersonalEnvelope;

/** The repository's tracked files with their blobs, and its status with every untracked file named. */
interface TrackedState {
  readonly index: string;
  readonly status: string;
}

function trackedState(root: string): TrackedState {
  return {
    index: git(root, "ls-files", "--stage"),
    status: git(root, "status", "--porcelain=v1", "--untracked-files=all"),
  };
}

/** A repository whose team tracks the given files besides its code, each committed. */
function teamRepository(files: Readonly<Record<string, string>>): string {
  const root = repository();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  if (Object.keys(files).length > 0) {
    git(root, "add", ".");
    git(root, "commit", "--quiet", "-m", "the team's files");
  }
  return root;
}

/** greenline's lines in the clone's exclude file, each path it names. */
function excludedLines(root: string): readonly string[] {
  const text = readFileSync(join(root, ".git", "info", "exclude"), "utf8");
  const start = text.indexOf("# greenline: the personal install's files");
  if (start === -1) return [];
  const end = text.indexOf("# greenline: end of the personal install's files", start);
  return text
    .slice(start, end)
    .split("\n")
    .filter((line) => line.startsWith("/"))
    .map((line) => line.slice(1));
}

/** The paths the stored lock lists, `.greenline.json` with them: what the install wrote. */
function writtenFiles(root: string): readonly string[] {
  return [".greenline.json", ...(storedLock(root)?.files.keys() ?? [])].sort();
}

describe("J-251 the personal install", () => {
  const cases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
    ["no tracked instruction file", {}],
    ["a tracked AGENTS.md", { "AGENTS.md": "# The team's agents\n" }],
    ["a tracked CLAUDE.md", { "CLAUDE.md": "# The team's Claude\n" }],
    [
      "a tracked settings file of a harness",
      { ".claude/settings.json": '{\n  "permissions": { "allow": ["Bash(ls)"] }\n}\n' },
    ],
  ];

  it.each(cases)(
    "init --personal on a repository with %s changes no tracked byte, git status stays clean and every file is named in the exclude file",
    (_case, files) => {
      home();
      const root = teamRepository(files);
      const before = trackedState(root);
      const ran = runOn(root, ["init", "--personal", "--yes"]);
      expect(ran.code, ran.out).toBe(0);
      expect(trackedState(root)).toEqual(before);
      expect(git(root, "diff", "HEAD")).toBe("");
      // The block in the rules file, the hooks in the local settings file, never the team's.
      expect(readFileSync(join(root, ".claude", "rules", "greenline.md"), "utf8")).toContain(
        "> Owned region, generated by the greenline CLI. Do not edit.",
      );
      expect(
        JSON.parse(readFileSync(join(root, ".claude", "settings.local.json"), "utf8")).hooks
          .SessionStart,
      ).toBeDefined();
      expect(existsSync(join(root, "CLAUDE.local.md"))).toBe(false);
      for (const [path, text] of Object.entries(files))
        expect(readFileSync(join(root, path), "utf8")).toBe(text);
      expect(excludedLines(root)).toEqual(writtenFiles(root));
      expect(git(root, "config", "--local", "--get", "greenline.personal").trim()).toBe("true");
      // sync and remove change no tracked byte either, on the same repository.
      const synced = runOn(root, ["sync"]);
      expect(synced.code, synced.out).toBe(0);
      expect(trackedState(root)).toEqual(before);
      const removed = runOn(root, ["remove"]);
      expect(removed.code, removed.out).toBe(0);
      expect(trackedState(root)).toEqual(before);
      for (const [path, text] of Object.entries(files))
        expect(readFileSync(join(root, path), "utf8")).toBe(text);
    },
  );

  it("a .greenline.json the team came to track is never rewritten by sync nor deleted by remove", () => {
    home();
    const root = teamRepository({});
    runOn(root, ["init", "--personal", "--yes"]);
    // What a pull of the team's install does: the excluded file becomes tracked while the mark stays.
    git(root, "add", "--force", ".greenline.json");
    git(root, "commit", "--quiet", "--no-verify", "-m", "the team's install");
    const text = readFileSync(join(root, ".greenline.json"), "utf8");
    const extra = { ...fixtureSkills[0]!, name: "release-notes", slot: "close" };
    const synced = envelope(
      runOn(root, ["sync"], fixtureInstallation({ skills: [...fixtureSkills, extra] })).out,
    );
    expect(synced.ok).toBe(false);
    expect(synced.diagnostics.map((item) => [item.code, item.path ?? ""])).toEqual([
      ["GL0107", ""],
      ["GL0111", ".greenline.json"],
    ]);
    expect(readFileSync(join(root, ".greenline.json"), "utf8")).toBe(text);
    const removed = envelope(runOn(root, ["remove"]).out);
    expect(removed.ok).toBe(true);
    expect(removed.diagnostics).toContainEqual(
      expect.objectContaining({ code: "GL0112", path: ".greenline.json" }),
    );
    expect(readFileSync(join(root, ".greenline.json"), "utf8")).toBe(text);
  });

  it("raises no override refusal where Codex is left out, since no block of greenline's is in AGENTS.md", () => {
    home();
    const root = teamRepository({ "AGENTS.md": "# The team's agents\n" });
    runOn(root, ["init", "--personal", "--yes"]);
    writeFileSync(join(root, "AGENTS.override.md"), "# mine\n");
    const status = envelope(runOn(root, ["status"]).out);
    expect(status.diagnostics.map((item) => item.code)).not.toContain("GL0106");
  });

  it("the inspector lists the files a personal install wrote, never the team's own AGENTS.md or CLAUDE.md", () => {
    home();
    const root = teamRepository({
      "AGENTS.md": "# The team's agents\n",
      "CLAUDE.md": "# The team's Claude\n",
    });
    runOn(root, ["init", "--personal", "--yes"]);
    const env = {
      cwd: root,
      version: VERSION,
      installation: fixtureInstallation({ skills: fixtureSkills }),
    };
    const settingsPage = documentAt(root, env, "/api/settings");
    expect(settingsPage.status).toBe(200);
    const body = settingsPage.body;
    if (!("kind" in body) || body.kind !== "settings") throw new Error(JSON.stringify(body));
    const listed = body.files.flatMap((group) =>
      group.files.map((file) =>
        group.folder === "." ? file.name : `${group.folder}/${file.name}`,
      ),
    );
    expect(listed).toContain(".claude/rules/greenline.md");
    expect(listed).not.toContain("AGENTS.md");
    expect(listed).not.toContain("CLAUDE.md");
    expect(documentAt(root, env, "/api/practice/files/AGENTS.md").status).toBe(404);
    expect(documentAt(root, env, "/api/practice/files/.claude/rules/greenline.md").status).toBe(
      200,
    );
  });

  it("the status names the install personal in its envelope whatever the pair's state", () => {
    home();
    const root = teamRepository({});
    runOn(root, ["init", "--personal", "--targets", "claude-code"]);
    runOn(root, ["unpair"]);
    const status = envelope(runOn(root, ["status"]).out);
    expect(status.personal).toEqual({ leftOut: [] });
  });

  it("leaves Codex out where the team tracks AGENTS.md, names the file, and writes none of Codex's files", () => {
    home();
    const root = teamRepository({ "AGENTS.md": "# The team's agents\n" });
    const ran = envelope(runOn(root, ["init", "--personal", "--yes"]).out);
    expect(ran.ok).toBe(true);
    expect(ran.personal?.leftOut).toEqual([{ harness: "codex", tracked: "AGENTS.md" }]);
    expect(existsSync(join(root, ".agents"))).toBe(false);
    expect(existsSync(join(root, ".codex"))).toBe(false);
    expect(existsSync(join(root, "agents", "openai.yaml"))).toBe(false);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe("# The team's agents\n");
    home();
    const other = teamRepository({ "AGENTS.md": "# The team's agents\n" });
    const text = runOn(other, ["init", "--personal", "--yes"], undefined, false).out;
    expect(text).toContain(
      "left out: codex, since the repository tracks AGENTS.md, which its install would write",
    );
    expect(text).toContain("This install is personal");
    expect(text).not.toContain("Commit the install");
    // The roster's place names the harnesses the install wrote for, and no other.
    expect(text).toContain(
      "The installed roster and working laws are in .claude/rules/greenline.md for Claude Code.\n",
    );
    expect(text).not.toContain("for Codex");
    home();
    const both = runOn(teamRepository({}), ["init", "--personal", "--yes"], undefined, false).out;
    expect(both).toContain(
      "The installed roster and working laws are in .claude/rules/greenline.md for Claude Code and the AGENTS.md managed block for Codex.\n",
    );
  });

  it("leaves out every harness whose install would write a tracked file: Codex's hooks, a present harness's own", () => {
    home();
    const root = teamRepository({
      ".codex/hooks.json": '{\n  "hooks": {}\n}\n',
      ".cursor/hooks.json": '{\n  "version": 1,\n  "hooks": {}\n}\n',
    });
    const before = trackedState(root);
    const ran = envelope(runOn(root, ["init", "--personal", "--yes"]).out);
    expect(ran.ok).toBe(true);
    expect(ran.personal?.leftOut).toEqual([
      { harness: "codex", tracked: ".codex/hooks.json" },
      { harness: "cursor", tracked: ".cursor/hooks.json" },
    ]);
    expect(trackedState(root)).toEqual(before);
    expect(existsSync(join(root, ".claude", "rules", "greenline.md"))).toBe(true);
  });

  it("refuses where every target is left out, and writes nothing", () => {
    home();
    const root = teamRepository({ "AGENTS.md": "# The team's agents\n" });
    const before = trackedState(root);
    const ran = envelope(runOn(root, ["init", "--personal", "--targets", "codex"]).out);
    expect(ran.ok).toBe(false);
    expect(ran.diagnostics.map((item) => item.code)).toEqual(["GL0107"]);
    expect(ran.diagnostics[0]?.message).toContain("the repository tracks AGENTS.md");
    expect(trackedState(root)).toEqual(before);
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
  });

  it("refuses where the team tracks .greenline.json, a template's unpaired settings among them", () => {
    home();
    const team = repository();
    run(team, ["init", "--yes"]);
    run(team, ["unpair"]);
    const root = teamRepository({
      ".greenline.json": readFileSync(join(team, ".greenline.json"), "utf8"),
    });
    const ran = envelope(runOn(root, ["init", "--personal", "--yes"]).out);
    expect(ran.ok).toBe(false);
    expect(ran.diagnostics.map((item) => item.code)).toEqual(["GL0124"]);
  });

  it("sync after a roster change keeps git status clean and the exclude lines true", () => {
    home();
    const root = teamRepository({ "AGENTS.md": "# The team's agents\n" });
    runOn(root, ["init", "--personal", "--yes"]);
    const before = trackedState(root);
    const extra = { ...fixtureSkills[0]!, name: "release-notes", slot: "close" };
    const grown = fixtureInstallation({ skills: [...fixtureSkills, extra] });
    const synced = runOn(root, ["sync"], grown);
    expect(synced.code, synced.out).toBe(0);
    expect(existsSync(join(root, ".claude", "skills", "release-notes", "SKILL.md"))).toBe(true);
    expect(trackedState(root)).toEqual(before);
    expect(excludedLines(root)).toEqual(writtenFiles(root));
    expect(excludedLines(root)).toContain(".claude/skills/release-notes/SKILL.md");
    expect(envelope(synced.out).personal?.leftOut).toEqual([
      { harness: "codex", tracked: "AGENTS.md" },
    ]);
  });

  it("remove leaves no line of greenline's in the exclude file, no file of its own and no mark, the owner's lines kept", () => {
    home();
    const root = teamRepository({ ".claude/settings.json": '{\n  "env": {}\n}\n' });
    writeFileSync(join(root, ".git", "info", "exclude"), "# the owner's own\n*.log\n");
    const before = trackedState(root);
    runOn(root, ["init", "--personal", "--yes"]);
    const removed = runOn(root, ["remove"]);
    expect(removed.code, removed.out).toBe(0);
    expect(trackedState(root)).toEqual(before);
    expect(readFileSync(join(root, ".git", "info", "exclude"), "utf8")).toBe(
      "# the owner's own\n*.log\n",
    );
    expect(existsSync(join(root, ".claude", "rules"))).toBe(false);
    expect(existsSync(join(root, ".claude", "settings.local.json"))).toBe(false);
    expect(existsSync(join(root, ".greenline.json"))).toBe(false);
    expect(() => git(root, "config", "--local", "--get", "greenline.personal")).toThrow();
  });

  it("on the real install, an edit of the team's tracked AGENTS.md changes the code's tree and shows in a change's files", () => {
    home();
    const root = teamRepository({ "AGENTS.md": "# The team's agents\n" });
    runOn(root, ["init", "--personal", "--yes"]);
    const before = workingTreeId(root);
    expect(before.kind).toBe("tree");
    expect(workingTreeChanges(root, "HEAD")).toEqual({ kind: "files", files: [] });
    writeFileSync(join(root, "AGENTS.md"), "# The team's agents, edited\n");
    expect(workingTreeId(root)).not.toEqual(before);
    expect(workingTreeChanges(root, "HEAD")).toEqual({ kind: "files", files: ["AGENTS.md"] });
  });

  it("the status names the install personal, says worktree no, offers the branch alone and never asks for the install's commit", () => {
    home();
    const root = teamRepository({ "AGENTS.md": "# The team's agents\n" });
    git(root, "remote", "add", "origin", "https://example.com/team/shelf.git");
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    runOn(root, ["init", "--personal", "--targets", "claude-code"]);
    const status = envelope(runOn(root, ["status"]).out);
    expect(status.pair).toBe("unanchored");
    expect(status.personal).toEqual({ leftOut: [] });
    expect(status.diagnostics.map((item) => item.code)).not.toContain("GL0115");
    const text = runOn(root, ["status"], undefined, false).out;
    expect(text).toContain("install: personal;");
    expect(text).toMatch(/surface: claude-code, [^\n]*; worktree no;/);
    expect(text).toContain(
      "the proposal offers a branch of its own, greenline/<id>, and no worktree",
    );
    expect(text).not.toContain("after the owner commits the install");
    expect(text).not.toContain("commit the ");
  });

  it("init --team keeps the pair's signature and the store, writes the team's layout, removes the personal places and the mark, and commits nothing", () => {
    home();
    const root = teamRepository({
      "AGENTS.md": "# The team's agents\n",
      ".claude/settings.json": '{\n  "env": {}\n}\n',
    });
    const personal = envelope(runOn(root, ["init", "--personal", "--yes"]).out);
    const { pair } = settings(root);
    const head = git(root, "rev-parse", "HEAD");
    const team = runOn(root, ["init", "--team"]);
    expect(team.code, team.out).toBe(0);
    expect(envelope(team.out).store).toBe(personal.store);
    expect(settings(root).pair).toEqual(pair);
    expect(git(root, "rev-parse", "HEAD")).toBe(head);
    // The team's layout: the block in AGENTS.md and CLAUDE.md, the hooks in the tracked settings, Codex installed.
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toContain("# The team's agents\n");
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toContain(
      "<!-- greenline:managed begin policy -->",
    );
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toContain("@AGENTS.md");
    const shared = JSON.parse(readFileSync(join(root, ".claude", "settings.json"), "utf8"));
    expect(shared.env).toEqual({});
    expect(shared.hooks.SessionStart).toBeDefined();
    expect(existsSync(join(root, ".agents", "skills", "grilling", "SKILL.md"))).toBe(true);
    // The personal places gone.
    expect(existsSync(join(root, ".claude", "rules", "greenline.md"))).toBe(false);
    expect(existsSync(join(root, ".claude", "settings.local.json"))).toBe(false);
    expect(excludedLines(root)).toEqual([]);
    expect(() => git(root, "config", "--local", "--get", "greenline.personal")).toThrow();
    // Each file to commit is in git status, .greenline.json among them.
    const status = git(root, "status", "--porcelain=v1", "--untracked-files=all");
    expect(status).toContain("?? .greenline.json");
    expect(status).toContain(" M AGENTS.md");
    const text = runOn(root, ["status"], undefined, false).out;
    expect(text).not.toContain("install: personal");
    // The owner's commit anchors the same pair.
    git(root, "add", ".");
    git(root, "commit", "--quiet", "--no-verify", "-m", "install greenline for the team");
    // Anchored, and a code with no remote of its own works unshared (J-254, ruling 12).
    expect(envelope(runOn(root, ["status"]).out).pair).toBe("unshared");
  });

  it("J-273 S1 init --team names every installed file git then lists, the ones it left as they were by folder, and says update for a tracked file it changed", () => {
    home();
    const root = teamRepository({
      "AGENTS.md": "# The team's agents\n",
      ".claude/settings.json": '{\n  "env": {}\n}\n',
    });
    runOn(root, ["init", "--personal", "--yes"]);
    const team = runOn(root, ["init", "--team"], undefined, false);
    expect(team.code, team.out + team.err).toBe(0);
    // The change that is open, or the next one, commits the files, as GL0115 says (J-291, ruling 2).
    expect(team.out).toContain(
      "The install is the team's now, with the same pair. The change that is open, or the next one, commits these files while it is open, .greenline.json with them, best in its last code commit before the landing, as its close says: greenline commits nothing; while no change is open on the branch HEAD names, the harness hook holds the agent's commit, and in a strict clone pre-commit refuses every commit; the next greenline command after that commit records it as the pair's anchor:\n",
    );
    expect(team.out).not.toContain("in one pull request");
    const [commit] = team.out.split("The personal install's own places are taken out");
    const lines = (commit ?? "").split("\n");
    // AGENTS.md was the team's and is tracked: greenline's region is new in it, and the file is an update.
    expect(lines).toContain("  update AGENTS.md");
    expect(lines).toContain("  update .claude/settings.json");
    expect(lines).not.toContain("  create AGENTS.md");
    const named = lines.flatMap((line) => {
      const match = /^ {2}(?:create|update|conflict|orphan|remove) (\S+)$/.exec(line);
      return match?.[1] === undefined ? [] : [match[1]];
    });
    const folders = lines.flatMap((line) => {
      const match = /^ {2}(\S+\/), (\d+) files?$/.exec(line);
      return match?.[1] === undefined ? [] : [{ folder: match[1], count: Number(match[2]) }];
    });
    expect(folders.map((entry) => entry.folder)).toContain(".claude/skills/");
    expect(commit).toMatch(/With them, the \d+ installed files greenline left as they were/);
    // Every file git lists is on the list: by its own line, or counted under its folder.
    const listed = git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all")
      .split("\0")
      .filter((entry) => entry.length > 3)
      .map((entry) => entry.slice(3));
    expect(listed.length).toBeGreaterThan(named.length);
    for (const path of listed)
      expect(
        named.includes(path) || folders.some((entry) => path.startsWith(entry.folder)),
        path,
      ).toBe(true);
    const counted = folders.reduce((sum, entry) => sum + entry.count, 0);
    expect(named.length + counted).toBe(listed.length);
    // The count agrees with the uncommitted installation's warning.
    const warned = envelope(runOn(root, ["status"]).out).diagnostics.find(
      (item) => item.code === "GL0115",
    );
    expect(warned?.message).toContain(`commit the ${listed.length} installed files`);
  });

  it("init --team asks for sync where the artifacts hold no lock, then retires the personal places and lists them apart from the files to commit", () => {
    home();
    const root = teamRepository({ ".claude/settings.json": '{\n  "env": {}\n}\n' });
    runOn(root, ["init", "--personal", "--yes"]);
    // A greenline home with no store: the lock cannot be read, so init --team asks for sync first.
    home();
    const refused = envelope(runOn(root, ["init", "--team"]).out);
    expect(refused.diagnostics.map((item) => item.code)).toEqual(["GL0103"]);
    expect(existsSync(join(root, ".claude", "rules", "greenline.md"))).toBe(true);
    expect(runOn(root, ["sync"]).code).toBe(0);
    const team = runOn(root, ["init", "--team"], undefined, false);
    expect(team.code, team.out + team.err).toBe(0);
    expect(existsSync(join(root, ".claude", "rules", "greenline.md"))).toBe(false);
    expect(existsSync(join(root, ".claude", "settings.local.json"))).toBe(false);
    const [commit, personal] = team.out.split("The personal install's own places are taken out");
    expect(commit).toContain("  update .greenline.json");
    expect(commit).not.toContain(".claude/rules/greenline.md");
    expect(commit).not.toContain(".claude/settings.local.json");
    expect(personal).toContain(".claude/rules/greenline.md");
    expect(git(root, "status", "--porcelain=v1", "--untracked-files=all")).not.toContain(
      ".claude/rules/",
    );
  });

  it("init --team refuses a team's install and a folder with none", () => {
    home();
    const bare = repository();
    expect(
      envelope(runOn(bare, ["init", "--team"]).out).diagnostics.map((item) => item.code),
    ).toEqual(["GL0101"]);
    run(bare, ["init", "--yes"]);
    expect(
      envelope(runOn(bare, ["init", "--team"]).out).diagnostics.map((item) => item.code),
    ).toEqual(["GL0124"]);
  });
});
