import { defineConfig, type ViteUserConfig } from "vitest/config";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const privateSetup = resolve("test/scripts/qa-storage-setup.ts");
/**
 * The suite's own greenline home (J-248, ruling 2): the global setup names a
 * scratch home before any test runs, in the public tree as in the private
 * one, so no test and no CLI a test starts writes to the person's own home;
 * a test file that imports the one helper every CLI a test starts takes its
 * environment from, `test/helpers/cli.ts`, takes a home of its own below it.
 * The gate's `suite-home` row holds both.
 */
const SUITE_HOME = "test/helpers/suite-home-setup.ts";

/**
 * The slow tests (J-127 S2), each by name: the tests that build a
 * repository, a tarball or a tree, real git hooks and worktrees, the export
 * and the public tree, and the workshop's storage. They form the `slow`
 * project, which only a run with GREENLINE_SLOW_TESTS=1 holds: the full
 * check's vitest row and the public gate's set it, so a focused proof, or any
 * other run, runs the `fast` project alone (docs/CODE-STANDARDS.md, "Testing").
 * The git hooks' tests are one directory of files, each named here by its path
 * since the list is read as paths (J-239 S1).
 */
export const SLOW: string[] = [
  "test/shell/git-hooks/agent-line.test.ts",
  "test/shell/git-hooks/atlas.test.ts",
  "test/shell/git-hooks/commit-hooks.test.ts",
  "test/shell/git-hooks/hold-and-harness-hook.test.ts",
  "test/shell/git-hooks/interface-render.test.ts",
  "test/shell/git-hooks/landing-push.test.ts",
  "test/shell/git-hooks/landing-words.test.ts",
  "test/shell/git-hooks/local-merge.test.ts",
  "test/shell/git-hooks/owner-words.test.ts",
  "test/shell/git-hooks/paths-and-trailers.test.ts",
  "test/shell/git-hooks/plan-landing.test.ts",
  "test/shell/git-hooks/registration.test.ts",
  "test/shell/git-hooks/transactions-and-push.test.ts",
  "test/cli/event.test.ts",
  "test/cli/tidy.test.ts",
  "test/shell/code-tree.test.ts",
  "test/scripts/export-command.test.ts",
  "test/scripts/public-tree.test.ts",
  "test/scripts/site-inputs.test.ts",
  "test/scripts/qa-storage.test.ts",
  "test/scripts/fixtures.test.ts",
  "test/shell/inspect/linear-workspace.test.ts",
  "test/cli/save.test.ts",
  "test/shell/records-folder.test.ts",
  "test/shell/follow.test.ts",
];
const slow = process.env["GREENLINE_SLOW_TESTS"] === "1";

// Vendored anti-slop rules stay tested in our suite; their RuleTester
// assertions run at import and register no vitest suites, hence
// passWithNoTests.
const ALL = ["test/**/*.test.ts", "tools/oxlint/anti-slop/rules/*.test.ts"];
/** A test's timeout; the git hooks' shared module scales it (test/shell/git-hooks/shared.ts). */
export const TIMEOUT = 30_000;

const config: ViteUserConfig = defineConfig({
  test: {
    // The root's own include names every test file for the tools that read
    // the config (knip); the projects below are what a run holds. The
    // projects do not extend the root, so the root's setup runs once a run.
    include: ALL,
    exclude: ["**/node_modules/**"],
    // The private storage setup runs first, so the scratch home sits in its owned temp.
    globalSetup: [...(existsSync(privateSetup) ? [privateSetup] : []), SUITE_HOME],
    testTimeout: TIMEOUT,
    passWithNoTests: true,
    // Coverage thresholds are a ratchet: floors get set from measured values
    // once M1's first slices land, then only rise at reviewed checkpoints.
    coverage: { provider: "v8" },
    projects: [
      {
        test: {
          name: "fast",
          include: ALL,
          exclude: ["**/node_modules/**", ...SLOW],
          testTimeout: TIMEOUT,
        },
      },
      ...(slow
        ? [
            {
              test: {
                name: "slow",
                include: SLOW,
                exclude: ["**/node_modules/**"],
                testTimeout: TIMEOUT,
              },
            },
          ]
        : []),
    ],
  },
});

export default config;
