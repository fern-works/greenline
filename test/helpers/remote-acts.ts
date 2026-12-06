/**
 * The acts the remote's tests share (J-254): a change's record with the
 * owner's yes or without it, a branch cut with its record saved, a command
 * run on a machine, a transport in the background and the status's text.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ok } from "../../src/commons/result.ts";
import { runStatus } from "../../src/shell/cli/status.ts";
import type { RemoteEnvironment } from "../../src/shell/cli/remote.ts";
import { workspaceSettings } from "../../src/shell/settings.ts";
import { runTransport, type TransportOutcome } from "../../src/shell/transport.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { follow, saveUnchecked, writeRecords } from "./records.ts";
import { git, on, type Machine } from "./remote.ts";
import { RecordingWriter } from "./writer.ts";

/**
 * A change's record, with the owner's yes quoted or without it.
 * @param id the change
 * @param yes whether the owner's yes is quoted
 * @returns the record's text
 */
export function changeRecord(id: string, yes: boolean): string {
  return [
    "---",
    "mode: quick",
    "state: open",
    `why: "the change ${id}"`,
    "choice: accepted",
    ...(yes ? ['yes: "Yes, go ahead"'] : []),
    "---",
    "",
    "## frame",
    "",
    `the prose of ${id}`,
    "",
  ].join("\n");
}

/**
 * Cut a branch and its twin, and save a change's record there.
 * @param machine the machine
 * @param branch the branch
 * @param id the change
 * @param text the record's text
 */
export function onBranch(machine: Machine, branch: string, id: string, text: string): void {
  git(machine.root, "switch", "--quiet", "-c", branch);
  writeFileSync(join(machine.root, `${branch.replace(/\W/g, "-")}.js`), "export {};\n");
  on(machine, () => {
    follow(machine.root);
    writeRecords(machine.root, `ledger/${id}.md`, text);
    saveUnchecked(machine.root);
  });
}

/**
 * Save a record on the machine's current twin.
 * @param machine the machine
 * @param path the path in the records folder
 * @param text the text
 */
export function saveOn(machine: Machine, path: string, text: string): void {
  on(machine, () => {
    writeRecords(machine.root, path, text);
    saveUnchecked(machine.root);
  });
}

/** A command's exit and its two streams. */
export interface RunOn {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** A command of the remote as a test runs it. */
type RemoteCli = (
  argv: readonly string[],
  writer: RecordingWriter["writer"],
  env: RemoteEnvironment,
) => number;

/**
 * Run one of the remote's commands on a machine.
 * @param machine the machine
 * @param cli the command
 * @param argv its arguments
 * @param extra what else its environment holds
 * @returns its exit and its streams
 */
export function runOn(
  machine: Machine,
  cli: RemoteCli,
  argv: readonly string[] = [],
  extra: Partial<RemoteEnvironment> = {},
): RunOn {
  const writer = new RecordingWriter();
  const code = on(machine, () =>
    cli(argv, writer.writer, {
      cwd: machine.root,
      installation: () => ok(fixtureInstallation()),
      ...extra,
    }),
  );
  return { code, out: writer.out, err: writer.err };
}

/**
 * A transport in the background on a machine, as a command starts it.
 * @param machine the machine
 * @returns what it did
 */
export function background(machine: Machine): TransportOutcome {
  return on(machine, () => {
    const manifest = workspaceSettings(machine.root);
    if (manifest === undefined) throw new Error("the settings do not read");
    return runTransport({ root: machine.root, manifest, explicit: false });
  });
}

/**
 * The status's text on a machine.
 * @param machine the machine
 * @returns the text
 */
export function statusOf(machine: Machine): string {
  return on(
    machine,
    () =>
      runStatus(
        {
          cwd: machine.root,
          version: "0.0.0-test",
          installation: fixtureInstallation(),
          environment: {},
        },
        { view: "list", all: false },
      ).text ?? "",
  );
}
