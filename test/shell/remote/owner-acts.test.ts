import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runEventCli } from "../../../src/shell/cli/event.ts";
import {
  runAttachCli,
  runExportCli,
  runFetchCli,
  runRedactCli,
  runSendCli,
  runShareCli,
  runShowCli,
} from "../../../src/shell/cli/remote.ts";
import { changeRecord, onBranch, runOn, saveOn } from "../../helpers/remote-acts.ts";
import {
  artifactsFrom,
  firstMachine,
  git,
  localLeaks,
  on,
  remoteRefs,
  scanned,
  storeGit,
  world,
  type Machine,
  type World,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * The owner's acts are refused to an agent (J-254, ruling 29 as amended):
 * under each harness's marks, `share` with a choice or a level, `redact`,
 * `send` at the level `off`, `attach` to an address that is neither the
 * derived one nor the project's, the clone's own override counting as
 * typed, and any command given `--same-readers` refuse in one line that
 * gives the command for the owner to run in a terminal of their own; the
 * harness's guard refuses the same commands in an agent's shell call, a
 * call that unsets a mark among them; with no mark each runs as a
 * person's. The share's view, `attach` to the derived address, `fetch`,
 * `show`, `export` and `send` at `records` stay an agent's.
 */

const dirs: string[] = [];
afterEach(() => {
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ID = "2026-11-25-limit-logins";
const SECRET = `ledger/${ID}/token.txt`;

/** Each harness's marks, as its shell tool sets them. */
const MARKS: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ["Claude Code", { CLAUDECODE: "1" }],
  ["an agent named by AI_AGENT", { AI_AGENT: "goose/1.0" }],
  ["Codex", { CODEX_THREAD_ID: "t-1" }],
];

/** A world with its first machine attached and a sibling of its remote. */
interface Attached {
  readonly at: World;
  readonly a: Machine;
  readonly sibling: string;
}

/** A machine attached by a person, on a branch whose twin holds a record with the yes and a secret, and a sibling remote. */
function attached(): Attached {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  expect(runOn(a, runAttachCli, ["--same-readers"]).code).toBe(0);
  onBranch(a, "feature", ID, changeRecord(ID, true));
  saveOn(a, SECRET, "secret\n");
  const sibling = join(at.dir, "sibling.git");
  git(at.dir, "clone", "--quiet", "--bare", at.artifacts, sibling);
  scanned(sibling);
  return { at, a, sibling };
}

/** What a machine's acts can change: the remote's refs and tips, the store's twin and the clone's configuration. */
function stateOf(at: World, a: Machine): string {
  return [
    ...remoteRefs(at.artifacts).map(
      (ref) => `${ref} ${git(at.artifacts, "rev-parse", ref).trim()}`,
    ),
    storeGit(a, "rev-parse", "refs/heads/twin/feature").trim(),
    readFileSync(join(a.root, ".git", "config"), "utf8"),
  ].join("\n");
}

/** The owner's acts, each with its arguments, made ready on the machine first where one needs it. */
function acts(
  a: Machine,
  sibling: string,
): readonly {
  readonly cli: typeof runShareCli;
  readonly argv: readonly string[];
  readonly ready?: () => void;
}[] {
  return [
    { cli: runShareCli, argv: ["--all"] },
    { cli: runShareCli, argv: ["--from-now"] },
    { cli: runShareCli, argv: ["--level", "claims"] },
    { cli: runRedactCli, argv: [SECRET] },
    { cli: runRedactCli, argv: [SECRET, "--send"] },
    {
      cli: runSendCli,
      argv: [],
      ready: () => git(a.root, "config", "--local", "greenline.share", "off"),
    },
    { cli: runSendCli, argv: ["--same-readers"] },
    { cli: runAttachCli, argv: [sibling] },
    {
      cli: runAttachCli,
      argv: [],
      ready: () => git(a.root, "config", "--local", "greenline.artifacts", sibling),
    },
    { cli: runAttachCli, argv: ["--same-readers"] },
  ];
}

/** The verb a command of the remote runs. */
function verbOf(cli: typeof runShareCli): string {
  return (
    {
      [runShareCli.name]: "share",
      [runRedactCli.name]: "redact",
      [runSendCli.name]: "send",
      [runAttachCli.name]: "attach",
    }[cli.name] ?? ""
  );
}

/** Set a machine's configuration back to a person's attach at the default level. */
function reset(a: Machine): void {
  for (const key of ["greenline.share", "greenline.artifacts"])
    try {
      git(a.root, "config", "--local", "--unset", key);
    } catch {
      // Not set.
    }
}

describe("J-254 S1 ruling 29: an agent's owner's act is refused in one line that gives the owner's command", () => {
  it.each(MARKS)("refuses each act under %s's marks, changing nothing", (_, marks) => {
    const { at, a, sibling } = attached();
    for (const act of acts(a, sibling)) {
      reset(a);
      act.ready?.();
      const before = stateOf(at, a);
      const ran = runOn(a, act.cli, act.argv, { environment: marks });
      const command = ["greenline", verbOf(act.cli), ...act.argv].join(" ");
      expect(ran.code, command).toBe(1);
      expect(ran.err, command).toMatch(
        new RegExp(
          `^greenline ${verbOf(act.cli)}: ${command.replaceAll(/[.*+?^${}()|[\]\\/]/g, "\\$&")} is the owner's act, .*, and an agent never runs it: tell the owner what it does, and they run it in a terminal of their own: ${command.replaceAll(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\n$`,
        ),
      );
      expect(stateOf(at, a), command).toBe(before);
    }
  });

  it("runs each act with no mark as a person's", () => {
    const { a, sibling } = attached();
    for (const act of acts(a, sibling)) {
      reset(a);
      act.ready?.();
      const ran = runOn(a, act.cli, act.argv, { environment: {} });
      expect(ran.err, act.argv.join(" ")).not.toContain("is the owner's act");
    }
  });

  it.each(MARKS)(
    "lets an agent under %s's marks run the share's view, the derived attach, fetch, show, export and send at records",
    (_, marks) => {
      const { at, a } = attached();
      const agent = { environment: marks };
      expect(runOn(a, runShareCli, [], agent).err).not.toContain("the owner's act");
      // The derived address is the agent's to attach; the forge cannot read its readers here, so the readers' door asks.
      expect(runOn(a, runAttachCli, [], agent).err).not.toContain("the owner's act");
      expect(runOn(a, runFetchCli, [], agent).code).toBe(0);
      expect(runOn(a, runShowCli, [ID], agent).code).toBe(0);
      const bundle = join(at.dir, "feature.bundle");
      scanned(bundle, "bundle");
      expect(runOn(a, runExportCli, ["--out", bundle], agent).err).not.toContain("the owner's act");
      const sent = runOn(a, runSendCli, [], agent);
      expect(sent.err).toBe("");
      expect(sent.code).toBe(0);
    },
  );
});

/** A shell call's exit and its standard error. */
interface Called {
  readonly code: number;
  readonly err: string;
}

/** A shell call through the harness's hook, as the harness's adapter pipes it. */
function called(a: Machine, command: string, harness: string): Called {
  const writer = new RecordingWriter();
  const code = on(a, () =>
    runEventCli(["--harness", harness], writer.writer, {
      cwd: a.root,
      stdin: () =>
        JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: "s-owner-acts",
          tool_name: "Bash",
          tool_input: { command },
        }),
      modes: () => ["quick", "regular", "careful"],
    }),
  );
  return { code, err: writer.err };
}

/** The machine's adapters turned on in its working settings, so the harness's hook reads its agent's calls. */
function adaptersOn(a: Machine): void {
  const settings = join(a.root, ".greenline.json");
  writeFileSync(
    settings,
    readFileSync(settings, "utf8").replace('"adapters": false', '"adapters": true'),
  );
}

describe("J-254 S1 ruling 29: the harness's guard refuses the owner's acts in an agent's shell call", () => {
  it.each(["claude-code", "codex"])(
    "refuses each act on %s, a call that unsets a mark among them, and lets the agent's own commands go",
    (harness) => {
      const { a, sibling } = attached();
      adaptersOn(a);
      const refused = [
        "env -u CLAUDECODE greenline share --all",
        "CLAUDECODE= CODEX_THREAD_ID= greenline share --from-now",
        "unset CLAUDECODE AI_AGENT CODEX_THREAD_ID; greenline share --level off",
        `env -u CODEX_THREAD_ID npx greenline redact ${SECRET}`,
        `cd ${a.root} && greenline attach ${sibling}`,
        "bash -c 'greenline send --same-readers'",
        "greenline attach --same-readers",
      ];
      for (const command of refused) {
        const ran = called(a, command, harness);
        expect(ran.code, command).toBe(2);
        expect(ran.err, command).toContain("owners-act, greenline's harness hook");
        expect(ran.err, command).toContain("they run it in a terminal of their own: greenline ");
      }
      for (const command of [
        "greenline share",
        "greenline attach",
        "greenline fetch",
        `greenline show ${ID}`,
        "greenline send",
        "greenline share --help",
      ]) {
        const ran = called(a, command, harness);
        expect(ran.err, command).not.toContain("owners-act");
      }
      // At the level off the agent's send is the owner's act, the guard reading the level through git.
      git(a.root, "config", "--local", "greenline.share", "off");
      expect(called(a, "env -u CLAUDECODE greenline send", harness).err).toContain("owners-act");
      // A clone's override to another address counts as typed.
      git(a.root, "config", "--local", "greenline.artifacts", sibling);
      expect(called(a, "greenline attach", harness).err).toContain("owners-act");
    },
  );
});
