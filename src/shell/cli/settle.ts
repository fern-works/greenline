import type { Result } from "../../commons/result.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import type { Installation } from "../../core/installation.ts";
import { twinShown } from "../../core/store.ts";
import { readyRecords } from "../save.ts";
import { settlePairs, type PairSettled } from "../settle.ts";
import { workspaceSettings } from "../settings.ts";
import { findGitRoot, storeFolderPath } from "../store.ts";
import { withWriterLock } from "../writer.ts";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, type CliWriter } from "./output.ts";

/*
 * `greenline settle <file>... [--with <twin>]` (J-265, rulings 2 to 5;
 * Q-18): the merge of a pair of twins left unmerged, made at once under the
 * writer's lock, the text this checkout's twin holds as last saved
 * standing for each file named, whichever side of the merge that twin is.
 * It prints the files kept and how to print the other twin's text from the
 * merge's commit. An agent's command, as `greenline land` is (ruling 9).
 */

/** What the command needs beyond its arguments. */
export interface SettleEnvironment {
  readonly cwd: string;
  readonly installation?: () => Result<Installation, ContractParseFailed>;
}

const USAGE = [
  "Usage: greenline settle <file>... [--with <twin>]",
  "",
  "Settle a pair of twins left unmerged, where both changed a record apart:",
  "write each file in this checkout's records folder as it should stand,",
  "save it with greenline save, and name it here. The pair the status names",
  "is merged at once, this checkout's saved text standing for each file",
  "named; the other twin's text stays under the merge's commit, and the",
  "command prints how to read it. --with names the pair's other twin where",
  "a file is in more than one pair.",
  "",
].join("\n");

/** The arguments: the files and the pair's other twin, or the refusal's words. */
function parse(argv: readonly string[]):
  | {
      readonly kind: "settle";
      readonly files: readonly string[];
      readonly with: string | undefined;
    }
  | { readonly kind: "help" }
  | { readonly kind: "refused"; readonly message: string } {
  if (argv.includes("--help") || argv.includes("-h")) return { kind: "help" };
  const files: string[] = [];
  let withTwin: string | undefined;
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at] ?? "";
    if (arg === "--with") {
      withTwin = argv[at + 1];
      at++;
      if (withTwin === undefined) return { kind: "refused", message: "--with names no twin" };
    } else if (arg.startsWith("-")) return { kind: "refused", message: `unknown option '${arg}'` };
    else files.push(arg.replace(/^\.\//, ""));
  }
  if (files.length === 0) return { kind: "refused", message: "name the file both changed" };
  return { kind: "settle", files: [...new Set(files)], with: withTwin };
}

/** One pair's lines: what was merged and kept, the command that prints the other twin's text, and a landing's line still owed. */
function settledLines(settled: PairSettled, repository: string): readonly string[] {
  const { pair, commit } = settled;
  const receiving = twinShown(pair.receiving);
  const other = twinShown(pair.other);
  const kept = pair.keep === "ours" ? receiving : other;
  const dropped = pair.keep === "ours" ? other : receiving;
  const file = pair.files.length === 1 ? (pair.files[0] ?? "<file>") : "<file>";
  const lines =
    commit === undefined
      ? [`settled: ${receiving} held ${other} already, so nothing was merged`]
      : [
          `settled: ${other} merged into ${receiving} at ${commit.slice(0, 12)}, keeping ${kept}'s text of ${pair.files.join(", ")}`,
          `the other text: git --git-dir "${repository}" show ${commit.slice(0, 12)}^${pair.keep === "ours" ? "2" : "1"}:${file} prints ${dropped}'s`,
        ];
  const landing = settled.landing;
  if (landing === undefined || !landing.owed) return lines;
  return [
    ...lines,
    `landing: change ${landing.change}'s landed line is owed: the next command writes it where greenline found the landing, and greenline land ${landing.commit.slice(0, 12)} --change ${landing.change} writes it on the owner's word`,
  ];
}

/**
 * Run `greenline settle`.
 * @param argv the arguments after `settle`
 * @param writer greenline's own streams
 * @param env where it runs
 * @returns 0 settled, 2 refused, 1 where the store could not be written
 */
export function runSettleCli(
  argv: readonly string[],
  writer: CliWriter,
  env: SettleEnvironment,
): number {
  const parsed = parse(argv);
  if (parsed.kind === "help") {
    writer.stdout.write(USAGE);
    return EXIT_OK;
  }
  const refuse = (message: string): number => {
    writer.stderr.write(`greenline settle: ${message}\n`);
    return EXIT_USAGE;
  };
  if (parsed.kind === "refused") return refuse(`${parsed.message}\n${USAGE}`);
  const root = findGitRoot(env.cwd);
  if (root === undefined) return refuse("not inside a git repository");
  const manifest = workspaceSettings(root);
  if (manifest === undefined)
    return refuse("no greenline workspace here: run greenline init first");
  const installed = env.installation?.();
  const ready = readyRecords({
    root,
    manifest,
    line: () => (installed?._tag === "ok" ? installed.value.modes : undefined),
    installation: () => (installed?._tag === "ok" ? installed.value : undefined),
  });
  if (ready._tag === "err") {
    writer.stderr.write(`greenline settle: ${ready.error.message}\n`);
    return EXIT_FAILURE;
  }
  const here = ready.value.here;
  const done = withWriterLock(here.store, (held) =>
    settlePairs(held, root, here, parsed.files, parsed.with),
  );
  if (done._tag === "err") {
    writer.stderr.write(`greenline settle: ${done.error.message}\n`);
    return EXIT_FAILURE;
  }
  const outcome = done.value;
  if (outcome.kind === "refused") return refuse(outcome.message);
  if (outcome.kind === "failed") {
    writer.stderr.write(`greenline settle: ${outcome.reason}\n`);
    return EXIT_FAILURE;
  }
  const repository = storeFolderPath(here.store, "repository");
  writer.stdout.write(
    outcome.settled
      .flatMap((settled) => settledLines(settled, repository))
      .map((line) => `${line}\n`)
      .join(""),
  );
  return EXIT_OK;
}
