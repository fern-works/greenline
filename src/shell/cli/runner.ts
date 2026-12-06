import { parseArgs, type CliInvocation, type WorkspaceRequest } from "./args.ts";
import { installationUnavailable, runCommand, runUnavailableInstallation } from "./commands.ts";
import { usePracticePayload } from "../code-tree.ts";
import type { CliEnvironment } from "./command-environment.ts";
import { fail, type CommandOutcome } from "./command-outcome.ts";
import { runConnectorsChange, runConnectorsReport } from "./connectors.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import { exportPages, serveInspector } from "../inspect/serve.ts";
import {
  EXIT_FAILURE,
  EXIT_OK,
  EXIT_USAGE,
  writeEnvelope,
  writeHumanResult,
  type CliWriter,
  type Envelope,
} from "./output.ts";

/** The versioned envelope of one outcome, carrying each factual field the outcome set. */
function envelopeOf(command: string, outcome: CommandOutcome): Envelope {
  const base: Envelope = {
    schemaVersion: 1,
    command,
    ok: outcome.ok,
    effects: outcome.effects,
    diagnostics: outcome.diagnostics,
  };
  const ruled: Envelope =
    outcome.houseRulings === undefined ? base : { ...base, houseRulings: outcome.houseRulings };
  const changed: Envelope =
    outcome.changes === undefined ? ruled : { ...ruled, changes: outcome.changes };
  const connected: Envelope =
    outcome.connectors === undefined ? changed : { ...changed, connectors: outcome.connectors };
  const situated: Envelope =
    outcome.situation === undefined ? connected : { ...connected, situation: outcome.situation };
  const tidied: Envelope =
    outcome.tidy === undefined ? situated : { ...situated, tidy: outcome.tidy };
  const hooked: Envelope =
    outcome.hooks === undefined ? tidied : { ...tidied, hooks: outcome.hooks };
  const discussed: Envelope =
    outcome.discussions === undefined ? hooked : { ...hooked, discussions: outcome.discussions };
  const facted: Envelope =
    outcome.facts === undefined ? discussed : { ...discussed, facts: outcome.facts };
  const stored: Envelope =
    outcome.store === undefined ? facted : { ...facted, store: outcome.store };
  const paired: Envelope = outcome.pair === undefined ? stored : { ...stored, pair: outcome.pair };
  const recorded: Envelope =
    outcome.recordsFolder === undefined
      ? paired
      : { ...paired, recordsFolder: outcome.recordsFolder };
  const located: Envelope =
    outcome.localFolder === undefined
      ? recorded
      : { ...recorded, localFolder: outcome.localFolder };
  const tailed: Envelope =
    outcome.idTail === undefined ? located : { ...located, idTail: outcome.idTail };
  const personal: Envelope =
    outcome.personal === undefined ? tailed : { ...tailed, personal: outcome.personal };
  const twinned: Envelope =
    outcome.twin === undefined
      ? personal
      : {
          ...personal,
          twin: outcome.twin,
          twinHolder: outcome.twinHolder ?? null,
          twinHeld: outcome.twinHeld ?? null,
        };
  return outcome.others === undefined ? twinned : { ...twinned, others: outcome.others };
}

/** Render one outcome as the request asked and return its exit code. */
function report(
  writer: CliWriter,
  json: boolean,
  command: string,
  outcome: CommandOutcome,
): number {
  const envelope = envelopeOf(command, outcome);
  if (json) writeEnvelope(writer, envelope);
  else writeHumanResult(writer, envelope, outcome.text);
  return envelope.ok ? EXIT_OK : EXIT_FAILURE;
}

/**
 * The CLI's control flow: parse argv, dispatch, render output, return
 * the exit code. Pure of real streams so tests drive it through a
 * recording writer fed by an explicit environment.
 */
export function runCli(
  argv: readonly string[],
  writer: CliWriter,
  version: string,
  env:
    | CliEnvironment
    | (Omit<CliEnvironment, "installation"> & { readonly installationError: ContractParseFailed }),
): number {
  // The practice's files a tree leaves out are rendered from this command's payload (J-250, ruling 20).
  if ("installation" in env) usePracticePayload(() => env.installation);
  const invocation: CliInvocation = parseArgs(argv, version);
  switch (invocation.kind) {
    case "help":
      writer.stdout.write(invocation.text);
      return EXIT_OK;
    case "version":
      writer.stdout.write(invocation.text);
      return EXIT_OK;
    case "usage-error":
      writer.stderr.write(`greenline: ${invocation.message}\n`);
      writer.stderr.write("run 'greenline --help' for usage\n");
      return EXIT_USAGE;
    case "connectors": {
      const request = invocation.request;
      const command = `connectors ${request.operation}`;
      // List and status need only the manifest and the registry; a change needs the installation.
      if (request.operation === "list" || request.operation === "status")
        return report(writer, request.json, command, runConnectorsReport(request, env));
      const outcome =
        "installationError" in env
          ? fail([installationUnavailable(env.installationError)])
          : runConnectorsChange(request, env);
      return report(writer, request.json, command, outcome);
    }
    case "run": {
      if ("installationError" in env) {
        const outcome = runUnavailableInstallation(invocation.request, env, env.installationError);
        const { text, ...result } = outcome;
        const envelope: Envelope = {
          schemaVersion: 1,
          command: invocation.request.command,
          ...result,
        };
        if (invocation.request.json) writeEnvelope(writer, envelope);
        else writeHumanResult(writer, envelope, text);
        return EXIT_FAILURE;
      }
      if (invocation.request.command === "inspect") {
        // The static export writes pages and serves nothing (J-256, ruling 9).
        if (invocation.request.export !== undefined)
          return exportPages(invocation.request.export, writer, env);
        return serveInspector(
          invocation.request.port,
          writer,
          env,
          invocation.request.timing === true,
        );
      }
      const request: WorkspaceRequest = {
        ...invocation.request,
        command: invocation.request.command,
      };
      return report(writer, invocation.request.json, request.command, runCommand(request, env));
    }
  }
}
