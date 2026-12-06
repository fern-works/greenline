import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The gate stops at a failed static row (J-260 S2, ruling 9;
 * docs/CODE-STANDARDS.md, "The order of the rows"): the gate runs its static
 * rows first and, where one failed, runs neither the rows that need the build
 * nor the ones that run the suite, names each row it did not run, and its
 * last line says so. `--keep-going` keeps the whole run, `--static` runs the
 * static rows alone, and the public tree's gate keeps the whole run.
 *
 * The gate script runs in a tree that holds it and the modules it imports,
 * with no toolchain installed, so a toolchain row that runs skips on that and
 * one the gate held names why. The `agents-md-budget` row is the static row
 * that fails: the tree holds no AGENTS.md unless the test writes one. The
 * tree takes only kept files, so the test runs in the public gate too.
 */

const GREENLINE = fileURLToPath(new URL("../..", import.meta.url));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const gateTree = (withAgents: boolean) => {
  const root = mkdtempSync(join(tmpdir(), "greenline-gate-stop-"));
  roots.push(root);
  for (const path of [
    "scripts/check.mjs",
    "scripts/lib/commit-subject.mjs",
    "scripts/lib/gate-outcome.mjs",
    "scripts/lib/name-boundary.mjs",
  ]) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    copyFileSync(join(GREENLINE, path), join(root, path));
  }
  if (withAgents) writeFileSync(join(root, "AGENTS.md"), "# A short door\n");
  return root;
};
const run = (args: string[], options: { rows?: string; agents: boolean }) =>
  spawnSync(process.execPath, ["scripts/check.mjs", ...args], {
    cwd: gateTree(options.agents),
    encoding: "utf8",
    env: { ...process.env, CHECK_ROWS: options.rows ?? "" },
  });
const summary = (stdout: string, row: string) =>
  stdout.split("\n").find((line) => line.startsWith(`${row} `)) ?? "";
const lastLine = (stdout: string) => stdout.trimEnd().split("\n").at(-1) ?? "";
const started = (stdout: string, row: string) => stdout.split("\n").indexOf(`… ${row}`);
const TOOLCHAIN_ABSENT = /SKIP\s+— toolchain not installed/;

describe("the gate stops at a failed static row", () => {
  it("runs no later row after a failed static row, names each and says so on its last line", () => {
    const gate = run([], { rows: "agents-md-budget,tsdown-build,vitest", agents: false });
    expect(gate.status).toBe(1);
    expect(summary(gate.stdout, "agents-md-budget")).toMatch(/^agents-md-budget\s+FAIL/);
    expect(started(gate.stdout, "tsdown-build")).toBe(-1);
    expect(started(gate.stdout, "vitest")).toBe(-1);
    for (const row of ["tsdown-build", "vitest"])
      expect(summary(gate.stdout, row)).toMatch(
        /SKIP\s+— not run: the gate stopped after the failed static row agents-md-budget; --keep-going runs every row$/,
      );
    const last = lastLine(gate.stdout);
    expect(last).toMatch(/^CHECK: 1 row\(s\) FAILED: agents-md-budget — /);
    expect(last).toMatch(
      /; the gate stopped there and did not run 2 row\(s\): tsdown-build, vitest \(--keep-going runs every row\)$/,
    );
  });

  it("runs the static rows before the later ones, whatever their order in the file", () => {
    // typecheck is registered after tsdown-build and is static.
    const gate = run([], { rows: "tsdown-build,typecheck", agents: true });
    expect(gate.status).toBe(0);
    expect(started(gate.stdout, "typecheck")).toBeGreaterThan(-1);
    expect(started(gate.stdout, "typecheck")).toBeLessThan(started(gate.stdout, "tsdown-build"));
  });

  it("runs the later rows as before when every static row passed", () => {
    const gate = run([], { rows: "agents-md-budget,tsdown-build,vitest", agents: true });
    expect(gate.status).toBe(0);
    expect(summary(gate.stdout, "tsdown-build")).toMatch(TOOLCHAIN_ABSENT);
    expect(summary(gate.stdout, "vitest")).toMatch(TOOLCHAIN_ABSENT);
    expect(lastLine(gate.stdout)).toBe("CHECK: green (skips listed are unproven, not passed)");
  });

  it("keeps the narrowing: a row CHECK_ROWS leaves out is its skip, not a row the stop held", () => {
    const gate = run([], { rows: "agents-md-budget", agents: false });
    expect(gate.status).toBe(1);
    expect(summary(gate.stdout, "vitest")).toMatch(
      /SKIP\s+— narrowed by CHECK_ROWS \(focused proof\)$/,
    );
    expect(lastLine(gate.stdout)).not.toContain("did not run");
  });
});

describe("the whole run and the static rows alone", () => {
  it("--keep-going runs every row whatever failed", () => {
    const gate = run(["--keep-going"], { rows: "agents-md-budget,tsdown-build", agents: false });
    expect(gate.status).toBe(1);
    expect(summary(gate.stdout, "tsdown-build")).toMatch(TOOLCHAIN_ABSENT);
    expect(lastLine(gate.stdout)).not.toContain("did not run");
  });

  it("--static runs the static rows alone and exits green by them", () => {
    const gate = run(["--static"], { rows: "agents-md-budget,tsdown-build,vitest", agents: true });
    expect(gate.status).toBe(0);
    expect(started(gate.stdout, "agents-md-budget")).toBeGreaterThan(-1);
    expect(started(gate.stdout, "tsdown-build")).toBe(-1);
    for (const row of ["tsdown-build", "vitest"])
      expect(summary(gate.stdout, row)).toMatch(/SKIP\s+— not run: left out by --static$/);
    // A green of the static rows alone does not read as the gate's green.
    expect(lastLine(gate.stdout)).toBe(
      "CHECK: the static rows green under --static; 2 row(s) not run: tsdown-build, vitest (skips listed are unproven, not passed)",
    );
  });

  it("--static never ends on the gate's green line, even where CHECK_ROWS leaves no later row", () => {
    const gate = run(["--static"], { rows: "agents-md-budget", agents: true });
    expect(gate.status).toBe(0);
    expect(lastLine(gate.stdout)).toBe(
      "CHECK: the static rows green under --static (skips listed are unproven, not passed)",
    );
  });

  it("--static exits red by a failed static row", () => {
    const gate = run(["--static"], { rows: "agents-md-budget,vitest", agents: false });
    expect(gate.status).toBe(1);
    expect(summary(gate.stdout, "vitest")).toMatch(/SKIP\s+— not run: left out by --static$/);
    expect(lastLine(gate.stdout)).toMatch(
      /^CHECK: 1 row\(s\) FAILED: agents-md-budget — .*; 1 row\(s\) not run under --static: vitest$/,
    );
  });

  it("--static leaves out every row that needs the build or runs the suite, in either tier", () => {
    const gate = run(["--static", "--full"], { agents: true });
    for (const row of [
      "lifecycle-sequences",
      "tsdown-build",
      "vitest",
      "consumer-package",
      "inspect-render",
      "cli-smoke",
      "public-gate",
    ])
      expect(summary(gate.stdout, row)).toMatch(/SKIP\s+— not run: left out by --static$/);
    // The static rows of the full tier still run, and the storage row closes every run.
    expect(started(gate.stdout, "jscpd")).toBeGreaterThan(-1);
    expect(started(gate.stdout, "workshop-storage")).toBeGreaterThan(-1);
  });

  it("the public tree's gate keeps the whole run", () => {
    // corpus-em-dashes is a public static row; its script is absent from this tree.
    const gate = run(["--public"], { rows: "corpus-em-dashes,tsdown-build", agents: false });
    expect(gate.status).toBe(1);
    expect(summary(gate.stdout, "corpus-em-dashes")).toMatch(/^corpus-em-dashes\s+FAIL/);
    expect(summary(gate.stdout, "tsdown-build")).toMatch(TOOLCHAIN_ABSENT);
    expect(lastLine(gate.stdout)).not.toContain("did not run");
  });
});
