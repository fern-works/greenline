/**
 * The git hooks' registration on git 2.54 or later and on an older git, and the hooks failing
 * open on greenline's side (J-93 S3); since J-248 (ruling 12) each registration calls the binary
 * behind the PATH check, and an older git reaches one folder of scripts in the greenline home.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GIT_HOOK_NAMES, gitHookCommand, gitHookScript } from "../../../src/core/git-hooks.ts";
import { HOOKS_ON } from "../../../src/core/manifest.ts";
import { gitHooksState, registerGitHooks } from "../../../src/shell/hooks.ts";
import { suiteHome } from "../../helpers/cli.ts";
import {
  useShims,
  BRANCH,
  cleanup,
  commitFile,
  fixture,
  ID,
  manifest,
  noChange,
  OPEN,
  opened,
  type Ran,
  usePath,
} from "./shared.ts";
import { follow, save, recordsAt, local } from "../../helpers/records.ts";

useShims();

describe("J-93 S3 registration on git 2.54 or later: config-based hooks", () => {
  it("registers each hook in the local configuration, its command calling the binary behind the PATH check, and says so", () => {
    usePath();
    const space = fixture();
    for (const name of GIT_HOOK_NAMES) {
      expect(
        space.git("config", "--local", "--get", `hook.greenline-${name}.event`).out.trim(),
      ).toBe(name);
      const command = space
        .git("config", "--local", "--get", `hook.greenline-${name}.command`)
        .out.trim();
      expect(command).toBe(gitHookCommand(name));
      expect(command).toContain("command -v greenline >/dev/null 2>&1 || exit 0");
      expect(command).toContain(`greenline hook ${name}`);
    }
    expect(gitHooksState(space.root, HOOKS_ON)).toEqual({ state: "config" });
    expect(registerGitHooks(space.root, HOOKS_ON)).toEqual({ state: "config" });
  });

  it("lets go of a core.hooksPath greenline set before, so no hook runs twice", () => {
    usePath();
    const space = fixture({ register: false });
    space.git("config", "--local", "core.hooksPath", join(suiteHome(), "hooks"));
    expect(registerGitHooks(space.root, HOOKS_ON)).toEqual({ state: "config" });
    expect(space.git("config", "--local", "--get", "core.hooksPath").code).not.toBe(0);
  });

  it("runs the owner's own hook beside greenline's, the hookdir's last", () => {
    usePath();
    const space = opened();
    space.write(".git/hooks/pre-commit", "#!/bin/sh\necho owner-hook-ran >&2\n");
    chmodSync(join(space.root, ".git/hooks/pre-commit"), 0o755);
    const ran = commitFile(space, "b.txt", "with the owner's hook");
    expect(ran.code).toBe(0);
    expect(ran.err).toContain("owner-hook-ran");
  });

  it("runs the hooks in a worktree whose branch predates the install, since the registration names no file (J-148 S4)", () => {
    usePath();
    const space = fixture();
    const tree = mkdtempSync(join(tmpdir(), "greenline-worktree-"));
    cleanup.push(tree);
    rmSync(tree, { recursive: true });
    const added = space.git("worktree", "add", "--quiet", "-b", "feature", tree);
    expect(added.code, added.err).toBe(0);
    const inTree = (...args: string[]): Ran => {
      const ran = spawnSync(
        "git",
        ["-c", "user.name=F", "-c", "user.email=f@example.com", ...args],
        {
          cwd: tree,
          encoding: "utf8",
        },
      );
      return { code: ran.status ?? -1, err: ran.stderr, out: ran.stdout };
    };
    // The hooks fire in the worktree: with no change open on its branch, pre-commit refuses in greenline's words.
    writeFileSync(join(tree, "b.txt"), "b\n");
    inTree("add", "b.txt");
    const refused = inTree("commit", "--quiet", "-m", "in the worktree");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(`${noChange("feature")}, greenline's pre-commit hook`);
    // Once the change opens there, saved in the worktree's own records folder, the commit goes through with its trailer.
    follow(tree);
    writeFileSync(recordsAt(tree, `ledger/${ID}.md`), OPEN);
    expect(save(tree).code).toBe(0);
    const ran = inTree("commit", "--quiet", "-m", "build in the worktree");
    expect(ran.code, ran.err).toBe(0);
    expect(
      inTree("log", "-1", "--format=%(trailers:key=Greenline-Change,valueonly)").out.trim(),
    ).toBe(ID);
  });

  it("takes greenline's registration out when the manifest turns the git hooks off", () => {
    usePath();
    const space = fixture();
    expect(registerGitHooks(space.root, { git: false, adapters: true })).toEqual({ state: "off" });
    expect(space.git("config", "--local", "--get-regexp", "^hook\\.greenline-").out).toBe("");
    expect(gitHooksState(space.root, { git: false, adapters: true })).toEqual({ state: "off" });
  });
});

describe("J-93 S3 registration on an older git", () => {
  it("sets core.hooksPath to the greenline home's folder of scripts where no hook of the owner's stands, the scripts executable, and git runs them", () => {
    usePath({ oldGit: true });
    const space = fixture();
    const folder = join(suiteHome(), "hooks");
    expect(space.git("config", "--local", "--get", "core.hooksPath").out.trim()).toBe(folder);
    for (const name of GIT_HOOK_NAMES) {
      expect(readFileSync(join(folder, name), "utf8")).toBe(gitHookScript(name));
      expect(statSync(join(folder, name)).mode & 0o111).not.toBe(0);
    }
    expect(existsSync(join(space.root, ".greenline/hooks/pre-commit"))).toBe(false);
    expect(gitHooksState(space.root, HOOKS_ON)).toEqual({ state: "hooks-path" });
    space.git("checkout", "--quiet", "-b", BRANCH);
    const refused = commitFile(space, "b.txt", "before the yes");
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(`ledger/${ID}.md stands neither staged`);
  });

  it("installs nothing where the owner's hook stands, and names the line to add", () => {
    usePath({ oldGit: true });
    const space = fixture({ register: false });
    space.write(".git/hooks/pre-commit", "#!/bin/sh\nexit 0\n");
    const state = registerGitHooks(space.root, HOOKS_ON);
    expect(state).toMatchObject({
      state: "absent",
      reason: expect.stringContaining("the owner's pre-commit"),
      line: expect.stringContaining(`'greenline hook <hook> "$@"'`),
    });
    expect(space.git("config", "--local", "--get", "core.hooksPath").code).not.toBe(0);
    expect(gitHooksState(space.root, HOOKS_ON)).toMatchObject({ state: "absent" });
  });

  it("reads the owner's hooks from a linked worktree too, where git names the hook directory whole", () => {
    usePath({ oldGit: true });
    const space = fixture({ register: false });
    space.write(".git/hooks/pre-commit", "#!/bin/sh\nexit 0\n");
    const tree = mkdtempSync(join(tmpdir(), "greenline-worktree-"));
    cleanup.push(tree);
    rmSync(tree, { recursive: true });
    expect(space.git("worktree", "add", "--quiet", tree).code).toBe(0);
    expect(registerGitHooks(tree, HOOKS_ON)).toMatchObject({
      state: "absent",
      reason: expect.stringContaining("the owner's pre-commit"),
    });
    expect(space.git("config", "--local", "--get", "core.hooksPath").code).not.toBe(0);
  });

  it("installs nothing where a manager holds core.hooksPath", () => {
    usePath({ oldGit: true });
    const space = fixture({ register: false });
    space.git("config", "--local", "core.hooksPath", ".husky/_");
    expect(registerGitHooks(space.root, HOOKS_ON)).toMatchObject({
      state: "absent",
      reason: expect.stringContaining("'.husky/_'"),
    });
    expect(space.git("config", "--local", "--get", "core.hooksPath").out.trim()).toBe(".husky/_");
  });
});

describe("J-93 S3 the hooks fail open on greenline's side", () => {
  it("lets git go on when greenline is not on the PATH", () => {
    usePath({ greenline: false });
    const space = fixture();
    space.git("checkout", "--quiet", "-b", BRANCH);
    expect(commitFile(space, "b.txt", "no greenline here").code).toBe(0);
  });

  it("refuses nothing when the manifest turns the git hooks off, or no manifest stands", () => {
    usePath();
    const off = fixture({ manifest: manifest({ git: false, adapters: true }) });
    off.git("checkout", "--quiet", "-b", BRANCH);
    expect(commitFile(off, "b.txt", "hooks off").code).toBe(0);
    const none = fixture();
    rmSync(join(none.root, ".greenline.json"));
    none.git("checkout", "--quiet", "-b", BRANCH);
    expect(commitFile(none, "b.txt", "no workspace").code).toBe(0);
    expect(existsSync(local(none.root, "work"))).toBe(false);
  });
});
