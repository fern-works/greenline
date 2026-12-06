import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "../../commons/result.ts";
import {
  AXES,
  BRIEF_STEPS,
  composeBrief,
  isBriefStep,
  skillPageOf,
  type Axis,
  type BriefRequest,
  type BriefStep,
} from "../../core/brief.ts";
import type { ContractParseFailed } from "../../core/contract.ts";
import type { Installation } from "../../core/installation.ts";
import { parseTicketsFile, type TicketsFile } from "../../core/plan-documents.ts";
import { listChangeRecords, resolveChange, scratchFolder } from "../changes.ts";
import { findGitRoot, localPath, recordsPath, recordsRoot } from "../store.ts";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, type CliWriter } from "./output.ts";
import { RECORDS } from "../../core/store.ts";

/**
 * `greenline brief --change <id> --step <step> --round <n>`
 * (`workshop/components/cli-contracts.md`, "The brief command",
 * `docs/SPEC.md` section 4): write the brief a fresh agent of any step that
 * starts one, design, anticipate, review or verify (J-192 S1), is started
 * with, from the change record, its acceptance
 * and the step's template, into the change's working folder as
 * `brief-<step>-<n>.md` (J-250, ruling 13), its first line the command's mark, and print its
 * path, the one thing the builder hands the agent. The brief names the
 * agent's scratch folder by its absolute path, which the command makes. It
 * never writes over a brief that stands; a refusal writes nothing and exits
 * with the usage code.
 */

/** What the verb needs beyond its arguments. */
export interface BriefEnvironment {
  readonly cwd: string;
  /** The installation, read only once the arguments are valid, so help needs none. */
  readonly installation: () => Result<Installation, ContractParseFailed>;
  /** The brief's nonce, which a test may fix; eight hex characters by default (J-176 S1). */
  readonly nonce?: () => string;
}

const USAGE = [
  "Usage: greenline brief --change <id> --step design|anticipate|review|verify --round <n> [--axis standards|spec] [--intent <paragraph>] [--artifact <text> --contract <text>] [--extras <paragraph>]",
  "",
  "Write the brief a fresh agent of any step that starts one is started with,",
  "from the change record: its front matter, its acceptance (the plan section,",
  "a ticket's acceptance or the frame section), the change's id, the agent's",
  "report path, the nonce its report cites on its first line and the skill",
  "page it reads whole, then the step's extras. The file is the change's",
  "working file brief-<step>-<n>.md in the store's local folder, work/<id>/,",
  "which no save commits, its first line the command's mark, and its whole",
  "path is printed: start the agent with that path and nothing",
  "else. The builder never writes, opens, copies, diffs or derives a brief",
  "file, and status reports one the command did not write. A brief that stands",
  "is never written over.",
  "",
  "Options:",
  "  --change <id>         the open change the agent serves",
  "  --step <step>         design, anticipate, review or verify",
  "  --round <n>           the agent's number at the independent depth, the",
  "                        round's at the looped depth",
  "  --axis <axis>         review's one axis where two agents review one after",
  "                        another: standards for the first, spec for the second",
  "  --intent <paragraph>  review's extra, the builder's paragraph of intent;",
  "                        required for review, refused for every other step",
  "  --artifact <text>     anticipate's extra, the artifact the claims rest on;",
  "                        required for anticipate with --contract",
  "  --contract <text>     anticipate's extra, the artifact's contract; never",
  "                        the claim",
  "  --extras <paragraph>  design's extras, the ask's answers and the lock",
  "  -h, --help            show this help",
  "",
].join("\n");

/** A parsed invocation, or the reason it is refused. */
type Parsed =
  | { readonly kind: "help" }
  | { readonly kind: "write"; readonly request: BriefRequest }
  | { readonly kind: "refused"; readonly message: string };

const VALUED: readonly string[] = [
  "--change",
  "--step",
  "--round",
  "--axis",
  "--intent",
  "--artifact",
  "--contract",
  "--extras",
];

/** The steps the command briefs, named as a sentence names them. */
function stepsNamed(): string {
  return `${BRIEF_STEPS.slice(0, -1).join(", ")} and ${BRIEF_STEPS.at(-1) ?? ""}`;
}

function isAxis(value: string): value is Axis {
  return AXES.some((axis) => axis === value);
}

function parseBriefArgs(argv: readonly string[]): Parsed {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index] ?? "";
    if (option === "--help" || option === "-h") return { kind: "help" };
    const value = argv[index + 1];
    if (!VALUED.includes(option))
      return { kind: "refused", message: `unknown argument '${option}'` };
    if (value === undefined || value === "")
      return { kind: "refused", message: `${option} needs a value` };
    if (values.has(option))
      return { kind: "refused", message: `${option} is given twice; give it once` };
    values.set(option, value);
    index += 1;
  }
  const change = values.get("--change");
  const step = values.get("--step");
  const round = values.get("--round");
  const axis = values.get("--axis");
  if (change === undefined || step === undefined || round === undefined)
    return { kind: "refused", message: "--change, --step and --round are required" };
  if (!isBriefStep(step))
    return {
      kind: "refused",
      message: `the command writes the brief of each step that starts a fresh agent, ${stepsNamed()}, not '${step}'`,
    };
  if (!/^[1-9]\d*$/.test(round))
    return { kind: "refused", message: `--round is a whole number from 1, not '${round}'` };
  if (axis !== undefined && !isAxis(axis))
    return { kind: "refused", message: `--axis is ${AXES.join(" or ")}, not '${axis}'` };
  return {
    kind: "write",
    request: {
      change,
      step,
      round: Number(round),
      axis,
      intent: values.get("--intent"),
      artifact: values.get("--artifact"),
      contract: values.get("--contract"),
      extras: values.get("--extras"),
    },
  };
}

/** The tickets file of the record's plan, when the record names a ticket and the file parses. */
function ticketsOf(
  root: string,
  installation: Installation,
  plan: string | undefined,
): TicketsFile | undefined {
  if (plan === undefined) return undefined;
  const path = recordsPath(root, "plans", plan, "tickets.md");
  try {
    const parsed = parseTicketsFile(installation.modes, "tickets.md", readFileSync(path, "utf8"));
    return parsed._tag === "ok" ? parsed.value : undefined;
  } catch {
    return undefined;
  }
}

/** The installed paths of a skill's page, in each harness tree that holds it. */
function installedPages(root: string, page: string): readonly string[] {
  return [".claude/skills", ".agents/skills"]
    .map((tree) => `${tree}/${page}`)
    .filter((path) => existsSync(join(root, path)));
}

/** The installed paths of the page the step's agent reads whole. */
function skillPages(root: string, step: BriefStep): readonly string[] {
  return installedPages(root, skillPageOf(step));
}

/** The installed paths of design's page for the step on an interface change (J-133 S1): its critique page for review, its capture page for verify. */
function designPages(root: string, step: BriefStep): readonly string[] {
  if (step !== "review" && step !== "verify") return [];
  return installedPages(
    root,
    step === "review" ? "design/references/critique.md" : "design/references/capture.md",
  );
}

/**
 * Run `greenline brief`.
 * @param argv the arguments after `brief`
 * @param writer greenline's own streams: the path on stdout, the rest on stderr
 * @param env where it runs and what it reads
 * @returns 0 when the brief is written, 2 for a refusal, 1 when greenline itself failed
 */
export function runBriefCli(
  argv: readonly string[],
  writer: CliWriter,
  env: BriefEnvironment,
): number {
  const refuse = (message: string): number => {
    writer.stderr.write(`greenline brief: ${message}\n`);
    return EXIT_USAGE;
  };
  const failed = (message: string): number => {
    writer.stderr.write(`greenline brief: ${message}\n`);
    return EXIT_FAILURE;
  };
  const parsed = parseBriefArgs(argv);
  if (parsed.kind === "help") {
    writer.stdout.write(USAGE);
    return EXIT_OK;
  }
  if (parsed.kind === "refused") return refuse(parsed.message);
  const root = findGitRoot(env.cwd);
  if (root === undefined) return refuse("brief runs inside a Git repository");
  // A unique prefix of a change's id names it (J-250, ruling 18).
  const typed = resolveChange(root, parsed.request.change);
  if (typed.kind === "refused") return refuse(typed.message);
  const request = { ...parsed.request, change: typed.id };
  const installation = env.installation();
  if (installation._tag === "err")
    return failed(
      `the installation is unavailable, so the modes cannot be read (GL0140): ${installation.error.issues
        .map((issue) => issue.message)
        .join("; ")}`,
    );
  const listed = listChangeRecords(root, installation.value.modes);
  if (listed._tag === "err") return failed(listed.error.issues[0]?.message ?? "unreadable ledger");
  const entry = listed.value.find((candidate) => candidate.id === request.change);
  if (entry === undefined)
    return refuse(`no change record '${request.change}' in ${RECORDS.ledger}/`);
  if (entry.record._tag === "err" || entry.text === undefined)
    return refuse(
      `the change record '${entry.id}' does not parse: ${
        entry.record._tag === "err"
          ? entry.record.error.issues
              .map((issue) =>
                issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`,
              )
              .join("; ")
          : "unreadable"
      }`,
    );
  const record = entry.record.value;
  const scratch = scratchFolder(root, entry.id, request.step, request.round);
  const brief = composeBrief(request, {
    definition: installation.value.modes,
    record,
    recordText: entry.text,
    tickets: ticketsOf(
      root,
      installation.value,
      record.belongs?.ticket === undefined ? undefined : record.belongs.plan,
    ),
    skillPages: skillPages(root, request.step),
    designPages: designPages(root, request.step),
    records: recordsRoot(root),
    work: localPath(root, "work", entry.id),
    scratch,
    nonce: env.nonce?.() ?? randomBytes(4).toString("hex"),
  });
  if (brief._tag === "refused") return refuse(brief.message);
  // The brief is a local file of the change's working folder, which no save commits (J-250, ruling 13).
  const path = localPath(root, "work", entry.id, brief.file);
  if (existsSync(path))
    return refuse(
      `${path} already stands, and a brief is never written over: start the agent with its path, a restarted agent included, since each number has one brief`,
    );
  try {
    mkdirSync(localPath(root, "work", entry.id), { recursive: true });
    // `wx`: the write fails rather than replace a brief that appeared since the check.
    writeFileSync(path, brief.text, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    return failed(`${path} could not be written: ${String(error)}`);
  }
  // The scratch folder the brief names stands before the agent starts.
  try {
    mkdirSync(scratch, { recursive: true });
  } catch (error) {
    return failed(
      `wrote ${path}, but the scratch folder it names, ${scratch}, could not be made: ${String(error)}`,
    );
  }
  // The brief stands in the store's local folder, outside the project, so its whole path is printed.
  writer.stdout.write(`${path}\n`);
  writer.stderr.write(
    `greenline brief: wrote ${path}; start the agent with this path and nothing else\n`,
  );
  return EXIT_OK;
}
