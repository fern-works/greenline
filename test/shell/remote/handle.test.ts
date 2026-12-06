import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { pairCommit } from "../../../src/core/pair.ts";
import { runHandleCli, type PeopleEnvironment } from "../../../src/shell/cli/people.ts";
import { runAttachCli, runSendCli } from "../../../src/shell/cli/remote.ts";
import { pairOf } from "../../../src/shell/store.ts";
import { runOn, saveOn, statusOf } from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  firstMachine,
  git,
  localLeaks,
  on,
  otherMachine,
  storeGit,
  world,
  type Machine,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * The handle and who wrote what (J-255, rulings 10 and 20): the person's own
 * act, the login read from the forge's tool where a stand-in for it is
 * first on the path and the code's remote is a forge's, typed otherwise and
 * marked so, kept in the person's settings and claimed on the artifacts'
 * `main` as `people/<handle>.json`, a second person's claim of a held name
 * refused with who holds it; and every commit the writer makes carrying the
 * handle, git's name, the agent and the session, each left out where it is
 * not known, while the pair's first commit keeps its bytes. No test reaches
 * the forge's own tool: the suite's failing stand-in stands behind the
 * fixture.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fixture of the forge's tool that answers the login, and notes each call. */
function forgeLogin(machine: Machine, login: string) {
  const bin = join(machine.root, "..", `${machine.name}-forge-bin`);
  mkdirSync(bin, { recursive: true });
  const calls = join(bin, "calls.txt");
  writeFileSync(
    join(bin, "gh"),
    [
      "#!/bin/sh",
      `echo "$*" >> "${calls}"`,
      'if [ "$1" = api ] && [ "$2" = user ]; then',
      `  echo "${login}"`,
      "  exit 0",
      "fi",
      "exit 1",
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "gh"), 0o755);
  return { path: `${bin}:${process.env["PATH"] ?? ""}`, calls };
}

/** The person's `greenline handle` on a machine. */
function handle(machine: Machine, argv: readonly string[], extra: Partial<PeopleEnvironment> = {}) {
  const writer = new RecordingWriter();
  const code = on(machine, () =>
    runHandleCli(argv, writer.writer, { cwd: machine.root, environment: {}, ...extra }),
  );
  return { code, out: writer.out, err: writer.err };
}

/** The person's settings on a machine. */
function settingsOf(machine: Machine) {
  const settings = z.object({ handle: z.string().optional() });
  try {
    return settings.parse(JSON.parse(readFileSync(join(machine.home, "settings.json"), "utf8")));
  } catch {
    return settings.parse({});
  }
}

/** Two people on one remote, each with git's name of their own. */
function twoPeople() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  git(a.root, "config", "user.name", "Ann");
  git(b.root, "config", "user.name", "Bea");
  for (const machine of [a, b])
    expect(runOn(machine, runAttachCli, ["--same-readers"]).code).toBe(0);
  return { at, a, b };
}

describe("J-255 S1 a handle is the forge's login, or typed and marked so (ruling 10)", () => {
  it("reads the login from the forge's tool where the code's remote is a forge's", () => {
    const { at, a } = twoPeople();
    git(a.root, "remote", "set-url", "origin", "https://github.com/acme/shelf.git");
    const forge = forgeLogin(a, "ann-gh");
    const ran = handle(a, [], { environment: { PATH: forge.path } });
    expect(ran.err).toBe("");
    expect(ran.out).toBe(
      "handle: ann-gh, read from the forge's tool; kept in your settings, and claimed on the artifacts' main as people/ann-gh.json, which leaves with the next send\n",
    );
    expect(readFileSync(forge.calls, "utf8")).toBe("api user --jq .login\n");
    expect(settingsOf(a).handle).toBe("ann-gh");
    expect(JSON.parse(storeGit(a, "show", "main:people/ann-gh.json"))).toMatchObject({
      handle: "ann-gh",
      name: "Ann",
      learnt: "forge",
    });
    expect(runOn(a, runSendCli).code).toBe(0);
    expect(git(at.artifacts, "show", "main:people/ann-gh.json")).toContain('"learnt": "forge"');
    // A name typed that is not the login the forge read is refused.
    expect(handle(a, ["someone"], { environment: { PATH: forge.path } }).err).toContain(
      "the forge's tool reads the login ann-gh, and a handle is the forge's login",
    );
  });

  it("takes the name typed where no forge's tool reads one, and the claim says it was typed", () => {
    const { b } = twoPeople();
    expect(handle(b, []).err).toBe(
      "greenline handle: no forge's tool on the path read a login for this code's remote, so name the handle: greenline handle <name>\n",
    );
    expect(statusOf(b)).toContain(
      "handle: none claimed, so git's name, Bea, stands for you on the records",
    );
    const ran = handle(b, ["bea"]);
    expect(ran.code).toBe(0);
    expect(ran.out).toContain("handle: bea, typed, and the claim says so");
    expect(JSON.parse(storeGit(b, "show", "main:people/bea.json"))).toMatchObject({
      learnt: "typed",
      name: "Bea",
    });
    expect(statusOf(b)).not.toContain("handle: none claimed");
    expect(handle(b, ["no good"]).err).toBe(
      "greenline handle: no good is no forge's login: a handle is letters, digits and hyphens, starting with a letter or a digit, at most 39 of them\n",
    );
    expect(handle(b, ["-x"]).code).toBe(2);
  });

  it("refuses a held name to a person with no git name, even where its holder has none", () => {
    const { a, b } = twoPeople();
    const empty = join(a.root, "..", "empty-gitconfig");
    writeFileSync(empty, "");
    const before = process.env["GIT_CONFIG_GLOBAL"];
    process.env["GIT_CONFIG_GLOBAL"] = empty;
    try {
      for (const machine of [a, b]) git(machine.root, "config", "--unset", "user.name");
      expect(handle(a, ["sam"]).code).toBe(0);
      expect(runOn(a, runSendCli).code).toBe(0);
      expect(handle(b, ["sam"]).err).toMatch(
        /^greenline handle: the handle sam is held on the artifacts' main by unknown, claimed \S+; claim another name\n$/,
      );
    } finally {
      if (before === undefined) delete process.env["GIT_CONFIG_GLOBAL"];
      else process.env["GIT_CONFIG_GLOBAL"] = before;
    }
  });

  it("refuses a second person's claim of a held name with who holds it", () => {
    const { a, b } = twoPeople();
    expect(handle(a, ["sam"]).code).toBe(0);
    expect(runOn(a, runSendCli).code).toBe(0);
    const ran = handle(b, ["sam"]);
    expect(ran.code).toBe(1);
    expect(ran.err).toMatch(
      /^greenline handle: the handle sam is held on the artifacts' main by Ann, claimed \S+; claim another name\n$/,
    );
    expect(settingsOf(b).handle).toBeUndefined();
    // The holder's own claim again, from the same person, keeps it.
    expect(handle(a, ["sam"]).out).toContain(
      "the artifacts' main holds people/sam.json for you already",
    );
  });
});

describe("J-255 S1 every artifacts commit says who wrote it (ruling 20)", () => {
  /** Run with the harness's marks set or taken out of the process's environment. */
  function marked<T>(marks: Readonly<Record<string, string | undefined>>, run: () => T): T {
    const keys = [
      "CLAUDECODE",
      "AI_AGENT",
      "CODEX_THREAD_ID",
      "CLAUDE_CODE_SESSION_ID",
      ...Object.keys(marks),
    ];
    const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    for (const key of keys) delete process.env[key];
    for (const [key, value] of Object.entries(marks))
      if (value !== undefined) process.env[key] = value;
    try {
      return run();
    } finally {
      for (const [key, value] of Object.entries(before))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
  }

  it("carries the handle, git's name, the agent and the session, each left out where it is not known", () => {
    const { a } = twoPeople();
    marked({}, () => saveOn(a, "plans/one.md", "# one\n"));
    expect(storeGit(a, "log", "-1", "--format=%(trailers)", "main")).toBe(
      "Greenline-Name: Ann\n\n",
    );
    expect(handle(a, ["ann"]).code).toBe(0);
    marked({ CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s-42" }, () =>
      saveOn(a, "plans/two.md", "# two\n"),
    );
    expect(storeGit(a, "log", "-1", "--format=%(trailers)", "main")).toBe(
      "Greenline-Handle: ann\nGreenline-Name: Ann\nGreenline-Agent: claude-code\nGreenline-Session: s-42\n\n",
    );
    marked({ CODEX_THREAD_ID: "t-7" }, () => saveOn(a, "plans/three.md", "# three\n"));
    expect(storeGit(a, "log", "-1", "--format=%(trailers)", "main")).toContain(
      "Greenline-Agent: codex\nGreenline-Session: t-7\n",
    );
    // The author stays the writer's fixed one.
    expect(storeGit(a, "log", "-1", "--format=%an <%ae>", "main").trim()).toBe(
      "greenline <writer@greenline.invalid>",
    );
  });

  it("keeps the pair's first commit byte for byte", () => {
    const { a } = twoPeople();
    const pair = on(a, () => pairOf(a.root));
    if (pair === undefined) throw new Error("the machine is unpaired");
    expect(storeGit(a, "cat-file", "commit", pair.signature)).toBe(pairCommit(pair.id));
    expect(storeGit(a, "cat-file", "commit", pair.signature)).not.toContain("Greenline-");
  });
});
