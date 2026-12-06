import { join } from "node:path";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { parseArgs } from "../../src/shell/cli/args.ts";
import { runCli } from "../../src/shell/cli/runner.ts";
import { compileInstallation } from "../../src/shell/installation.ts";
import { parseChangeRecord } from "../../src/core/change.ts";
import { renderLedgerGuide } from "../../src/core/render.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";
import { recordsAt } from "../helpers/records.ts";

it("refuses a dry-run flag on status while preserving sync dry-run", () => {
  expect(parseArgs(["status", "--dry-run"], "test").kind).toBe("usage-error");
  const sync = parseArgs(["sync", "--dry-run"], "test");
  expect(sync.kind).toBe("run");
  if (sync.kind === "run") expect(sync.request.dryRun).toBe(true);
});

/** A skeleton's placeholders filled as an agent opening its change would fill them. */
function filled(skeleton: string): string {
  return (
    skeleton
      .replace('"<owner, accepted or standing>"', "accepted")
      .replace(/^yes: .*$/m, 'yes: "Yes, go ahead."')
      // An accepted choice states no proposal, so the line comes out as its placeholder says (J-284, ruling 2).
      .replace(/^proposed: .*\n/m, "")
      .replace(/^why: .*$/m, 'why: "the retry loses the deadline"')
      // The floors line is owed from the open, none answering it (J-226 S1).
      .replace(/^floors: .*$/m, "floors: none")
      // The close's lines stay out at open, as the skeleton says (J-176 S1).
      .replace(/^(?:skills|agents|rounds|starts|outcome): .*\n/gm, "")
      .replace('next: "<step>: <the action that resumes it>"', 'next: "frame: read the retry loop"')
      .replace(/^ground: .*$/m, "ground: branch")
      .replace(/^agent: .*$/m, "agent: claude-code/opus")
      // J-123 S2: the retry change touches no interface, so design holds its one line.
      .replace(/^interface: .*$/m, "interface: no")
      .replace(
        /^<[^\n]*> where interface is yes; none, no interface where it is no$/m,
        "none, no interface",
      )
      .replace(/<the start skill[^>]*>/, "diagnose reproduced the lost deadline.")
      .replace(/<one "### Round <n>" sub-heading[^>]*>/g, "### Round 1\n\n[report](report-1.md)")
      .replace(/<[^<>\n]+>/g, "Written.")
  );
}

it("S16b each skeleton the installed ledger guide prints, filled, is a record status reads without a finding", () => {
  const root = mkdtempSync(join(tmpdir(), "gl-skeletons-"));
  mkdirSync(join(root, ".git"));
  const release = compileInstallation(join(import.meta.dirname, "..", "..", "corpus"));
  if (release._tag === "err") throw release.error;
  const env = { cwd: root, version: "test", installation: release.value };
  try {
    expect(runCli(["init", "--yes"], new RecordingWriter().writer, "test", env)).toBe(0);
    const guide = readFileSync(join(root, ".claude/skills/LEDGER.md"), "utf8");
    const skeletons = [...guide.matchAll(/### ([a-z-]+)\n\n```markdown\n([\s\S]*?)\n```/g)];
    expect(skeletons.map((found) => found[1])).toEqual(
      release.value.modes.modes.map((mode) => mode.name),
    );
    for (const [, mode, skeleton] of skeletons)
      writeFileSync(recordsAt(root, `ledger/2026-10-08-${mode}.md`), filled(skeleton ?? ""));
    const writer = new RecordingWriter();
    runCli(["status", "--json"], writer.writer, "test", env);
    const changes = JSON.parse(writer.out).changes;
    expect(
      changes.current.map((view: { id: string; reading: string; step: string }) => [
        view.id,
        view.reading,
        view.step,
      ]),
    ).toEqual(
      skeletons
        .map(([, mode]) => [`2026-10-08-${mode}`, "judged", "frame"])
        .sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? "")),
    );
    expect(changes.findings).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("S16b the raise and the floors the installed ledger guide prints are fields a record parses with", () => {
  const release = compileInstallation(join(import.meta.dirname, "..", "..", "corpus"));
  if (release._tag === "err") throw release.error;
  const { modes, ledgerGuide } = release.value;
  const guide = renderLedgerGuide(ledgerGuide, modes);
  const raise = /```text\n(raises:\n {2}- \{[^\n]*\})\n```/.exec(guide)?.[1];
  if (raise === undefined) throw new Error("the raise example is missing");
  const floorsLine = /The `floors` field names each floor[^\n]*/.exec(guide)?.[0] ?? "";
  const floors = [...floorsLine.matchAll(/`([a-z-]+)` for /g)].map((found) => found[1]);
  expect(floors).toEqual(modes.floors.map((floor) => floor.name));
  const text = [
    "---",
    "mode: careful",
    "choice: standing",
    'why: "the retry loses the deadline"',
    "state: open",
    `floors: [${floors.join(", ")}]`,
    raise,
    "---",
    "",
  ].join("\n");
  const parsed = parseChangeRecord(modes, "2026-10-08-retry.md", text);
  expect(parsed._tag === "ok" ? parsed.value.raises : parsed).toEqual([
    { from: "quick", reason: "the change touches the session store" },
  ]);
});

it("S16b the tickets file printed in the installed work guide is a plan status reads without a finding", () => {
  const root = mkdtempSync(join(tmpdir(), "gl-tickets-"));
  mkdirSync(join(root, ".git"));
  const env = { cwd: root, version: "test", installation: fixtureInstallation() };
  try {
    expect(runCli(["init", "--yes"], new RecordingWriter().writer, "test", env)).toBe(0);
    const guide = readFileSync("corpus/runtime/work.md", "utf8");
    const tickets = /```text\n(---\nstatus: draft\n---\n\n# Tickets[\s\S]*?)\n```/.exec(guide)?.[1];
    if (tickets === undefined) throw new Error("the tickets example is missing");
    mkdirSync(recordsAt(root, "plans/2026-10-03-login"), { recursive: true });
    writeFileSync(recordsAt(root, "plans/2026-10-03-login/tickets.md"), `${tickets}\n`);
    const writer = new RecordingWriter();
    runCli(["status", "--json"], writer.writer, "test", env);
    const changes = JSON.parse(writer.out).changes;
    expect(changes.findings).toBe(0);
    expect(changes.plans).toEqual([
      {
        name: "2026-10-03-login",
        readable: true,
        tickets: "draft",
        progress: [
          { ticket: "T1", progress: "not started" },
          { ticket: "T2", progress: "not started" },
        ],
        frontier: [],
        opens: [],
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
