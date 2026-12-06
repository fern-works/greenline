#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { runBriefCli } from "./brief.ts";
import { runOpenCli } from "./open.ts";
import { runPictureCli } from "./picture.ts";
import { runResearchCli } from "./research.ts";
import { runCheckCli } from "./check.ts";
import { runDealCli } from "./deal.ts";
import { runMarkCli } from "./mark.ts";
import { detachedStarter, runViewCli } from "../inspect/view.ts";
import { runEventCli } from "./event.ts";
import { runHookCli } from "./hook.ts";
import { runConnectorsCallCli } from "./connectors-call.ts";
import { runFollowCli, runSaveCli } from "./save.ts";
import { runBindCli, runBindingsCli } from "./bindings.ts";
import { runLandCli } from "./land.ts";
import { runSettleCli } from "./settle.ts";
import {
  runAttachCli,
  runExportCli,
  runFetchCli,
  runRedactCli,
  runSendCli,
  runShareCli,
  runShowCli,
} from "./remote.ts";
import { transportAfter } from "../transport.ts";
import { runHandleCli, runTakeoverCli } from "./people.ts";
import { detachedCli } from "../process.ts";
import { runCli } from "./runner.ts";
import { ownsHelp, parseArgs, ownParserCommand, type OwnParserCommand } from "./args.ts";
import type { CliEnvironment } from "./command-environment.ts";
import { CLI_VERSION } from "../version.ts";
import { loadInstallation, loadModes } from "../installation.ts";
import { createTtyPrompt } from "./prompt.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import type { Installation } from "../../core/installation.ts";
import type { ModesDefinition } from "../../core/modes.ts";
import { readsAsZsh } from "../../core/skill-loads.ts";
import { usePracticePayload } from "../code-tree.ts";

const writer = { stdout: process.stdout, stderr: process.stderr };
const bundleDirectory = fileURLToPath(new URL("../corpus/", import.meta.url));

function writeStream(stream: NodeJS.WriteStream, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error): void => reject(error);
    stream.once("error", failed);
    stream.write(text, (error) => {
      if (error) reject(error);
      else {
        stream.removeListener("error", failed);
        resolve();
      }
    });
  });
}

async function main(): Promise<number> {
  const input = process.argv.slice(2);
  // The practice's files the code's tree leaves out are rendered from this version's payload, read only where a tree is asked for (J-250, ruling 20).
  usePracticePayload(() => {
    const installation = loadInstallation(bundleDirectory);
    return installation._tag === "ok" ? installation.value : undefined;
  });
  // A command with its own parser takes the advertised top-level help form as its own --help (J-268, ruling 2).
  const helped = input[0] === "help" ? input[1] : undefined;
  const argv = ownsHelp(helped)
    ? [helped, "--help"]
    : input[0] === "help" && input[1] === "connectors" && input[2] === "call"
      ? ["connectors", "call", ...input.slice(3), "--help"]
      : input;
  const cwd = process.cwd();
  // The hooks run on every commit and every tool call, so they load the installation
  // only for the modes' order, which a standing choice under another mode than the
  // one proceed names needs, and for the modes definition at a turn's start with a
  // change open; stdin is read only by the hooks and events that take one.
  const stdin = (): string => {
    try {
      return readFileSync(0, "utf8");
    } catch {
      return "";
    }
  };
  const modes = (): readonly string[] | undefined => {
    const installation = loadInstallation(bundleDirectory);
    return installation._tag === "ok"
      ? installation.value.modes.modes.map((mode) => mode.name)
      : undefined;
  };
  // The modes definition, for the mirror's progress line, read only when a turn's start finds an open change.
  const line = (): ModesDefinition | undefined => {
    const installation = loadInstallation(bundleDirectory);
    return installation._tag === "ok" ? installation.value.modes : undefined;
  };
  // The installation whole, for the situation and the skills a change owes (J-176 S1), read only where one is asked for.
  const installed = (): Installation | undefined => {
    const installation = loadInstallation(bundleDirectory);
    return installation._tag === "ok" ? installation.value : undefined;
  };
  // A hook starts the follower, the folder's build and a session's snapshot detached and never waits (J-249).
  const start = detachedCli(fileURLToPath(import.meta.url), cwd);
  const records = {
    cwd,
    installation: () => loadInstallation(bundleDirectory),
    line: () => loadModes(bundleDirectory),
    start,
  };
  // A command that may commit in the artifacts starts the transport it owes, detached, after its work (J-254, ruling 17).
  const thenTransport = (code: number): number => {
    transportAfter(cwd, start);
    return code;
  };
  // Every command the list hands to its own parser, by its name: a command listed and not
  // handled here, or handled here and not listed, does not compile (J-268, ruling 2).
  const handlers = {
    check: async (args) => {
      // The command shares the terminal, so a Ctrl-C reaches it directly; greenline
      // stays alive to complete the facts, and a Ctrl-C before the command starts
      // stops the run. A SIGTERM sent to greenline alone, as a supervisor sends
      // it, is passed on to the command.
      const interruption = new AbortController();
      const interrupted = new AbortController();
      const onInterrupt = (): void => interrupted.abort();
      const onTerminate = (): void => interruption.abort();
      process.on("SIGINT", onInterrupt);
      process.on("SIGTERM", onTerminate);
      try {
        return await runCheckCli(args, writer, {
          cwd,
          installation: () => loadInstallation(bundleDirectory),
          environment: process.env,
          stdio: "inherit",
          terminate: interruption.signal,
          interrupted: interrupted.signal,
        });
      } finally {
        process.off("SIGINT", onInterrupt);
        process.off("SIGTERM", onTerminate);
      }
    },
    deal: (args) => runDealCli(args, writer, cwd),
    mark: (args) => runMarkCli(args, writer, cwd),
    open: (args) =>
      thenTransport(
        runOpenCli(args, writer, { cwd, installation: () => loadInstallation(bundleDirectory) }),
      ),
    picture: (args) => runPictureCli(args, writer, { cwd }),
    research: (args) => runResearchCli(args, writer, cwd),
    // The viewer's address of one artifact, starting this same CLI's inspector detached where none serves (J-142 S1).
    view: (args) =>
      runViewCli(args, writer, { cwd, start: detachedStarter(fileURLToPath(import.meta.url)) }),
    brief: (args) =>
      runBriefCli(args, writer, { cwd, installation: () => loadInstallation(bundleDirectory) }),
    save: (args) => runSaveCli(args, writer, records),
    bindings: (args) => runBindingsCli(args, writer, cwd),
    bind: (args) => runBindCli(args, writer, cwd),
    land: (args) =>
      thenTransport(
        runLandCli(args, writer, { cwd, installation: () => loadInstallation(bundleDirectory) }),
      ),
    // A settle's merge is sent like any other commit of the artifacts (J-265, ruling 2).
    settle: (args) =>
      thenTransport(
        runSettleCli(args, writer, { cwd, installation: () => loadInstallation(bundleDirectory) }),
      ),
    attach: (args) => runAttachCli(args, writer, { cwd, environment: process.env }),
    send: (args) => runSendCli(args, writer, { cwd, modes, environment: process.env }),
    share: (args) => runShareCli(args, writer, { cwd, modes, environment: process.env }),
    fetch: (args) =>
      runFetchCli(args, writer, { cwd, installation: () => loadInstallation(bundleDirectory) }),
    show: (args) => runShowCli(args, writer, { cwd }),
    export: (args) => runExportCli(args, writer, { cwd, modes }),
    redact: (args) => runRedactCli(args, writer, { cwd, modes, environment: process.env }),
    // The person's own acts among other people, each followed by the transport it owes (J-255, rulings 9, 10 and 18).
    takeover: (args) =>
      thenTransport(runTakeoverCli(args, writer, { cwd, environment: process.env })),
    handle: (args) => thenTransport(runHandleCli(args, writer, { cwd, environment: process.env })),
    event: (args) =>
      runEventCli(args, writer, {
        cwd,
        stdin,
        modes,
        line,
        installation: installed,
        // The shell the harness runs its lines in, as the hook's environment names it (J-207 S1).
        zsh: readsAsZsh(process.env["SHELL"], process.platform),
        start,
      }),
    hook: (args) =>
      runHookCli(args, writer, {
        cwd,
        stdin,
        modes,
        line,
        installation: installed,
        environment: process.env,
        start,
      }),
    follow: (args) => runFollowCli(records, args),
  } satisfies {
    readonly [K in OwnParserCommand]: (args: readonly string[]) => number | Promise<number>;
  };
  const own = ownParserCommand(argv[0]);
  if (own !== undefined) return handlers[own](argv.slice(1));
  if (argv[0] === "connectors" && argv[1] === "call") {
    // An interrupt cancels the running call, which is recorded as cancelled from this observation.
    const cancellation = new AbortController();
    const cancel = (): void => cancellation.abort();
    process.once("SIGINT", cancel);
    process.once("SIGTERM", cancel);
    try {
      return await runConnectorsCallCli(
        argv.slice(2),
        {
          stdout: { write: (text) => writeStream(process.stdout, text) },
          stderr: { write: (text) => writeStream(process.stderr, text) },
        },
        {
          cwd,
          environment: process.env,
          signal: cancellation.signal,
          // Read only for --change, whose record is parsed against the modes.
          installation: () => loadInstallation(bundleDirectory),
        },
      );
    } finally {
      process.off("SIGINT", cancel);
      process.off("SIGTERM", cancel);
    }
  }
  const unavailable = (installationError: ContractParseFailed): number =>
    runCli(argv, writer, CLI_VERSION, {
      cwd,
      version: CLI_VERSION,
      environment: process.env,
      installationError,
    });
  const invocation = parseArgs(argv, CLI_VERSION);
  if (invocation.kind === "help" || invocation.kind === "version") {
    writer.stdout.write(invocation.text);
    return 0;
  }
  if (invocation.kind === "usage-error") {
    writer.stderr.write(`greenline: ${invocation.message}\n`);
    return 2;
  }
  const installation = loadInstallation(bundleDirectory);
  if (installation._tag === "err") return unavailable(installation.error);
  const environment: CliEnvironment = {
    cwd,
    version: CLI_VERSION,
    installation: installation.value,
    environment: process.env,
  };
  const prompt = createTtyPrompt(process.stdin, process.stdout);
  const code = runCli(
    argv,
    writer,
    CLI_VERSION,
    prompt === undefined ? environment : { ...environment, prompt },
  );
  // The status's follow may land and merge in the artifacts; what it owes leaves after it (J-254, ruling 17).
  if (invocation.kind === "run" && argv[0] === "status") transportAfter(cwd, start);
  return code;
}

// The bundle is also the inspector's builder threads' one file (src/shell/inspect/builder.ts); the CLI runs on the main thread alone.
if (isMainThread) process.exitCode = await main();
