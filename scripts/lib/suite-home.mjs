// The suite's own greenline home (J-248, rulings 2 and 16; N-77, section
// 22, P14): no test and no CLI a test starts writes to the person's own
// `~/.greenline/`. Two things hold it, and this reading holds both: the
// suite's configuration names the global setup that sets `GREENLINE_HOME`
// to a scratch folder, unconditionally, so the public tree runs it as the
// private one does; and one helper, `test/helpers/cli.ts`, which gives each
// test file that imports it a home of its own, is the only
// test module that names a CLI's entry, the built bundle or the hook and
// event entry or the CLI's source entry, so every CLI a test starts takes its environment, the home
// with it, from that helper. A command line a test reads as text, which
// names the bundle beside its arguments, starts nothing and is not read.

/** The helper every CLI a test starts goes through, and the two setups the configuration names. */
const HELPER = "test/helpers/cli.ts";
/** This row's own test, which plants the names it refuses. */
const OWN_TEST = "test/scripts/suite-home.test.ts";
const SETUPS = ["test/helpers/suite-home-setup.ts"];

/**
 * A quoted path, with no space in it, that names the bundle, the hook and
 * event entry, or the CLI's source entry reached from a test's own folder.
 */
const ENTRY =
  /(["'`])([^"'`\s]*(?:hooks-entry|greenline\.mjs|\.\.\/[^"'`\s]*shell\/cli\/entry\.ts)[^"'`\s]*)\1/g;

/**
 * Why the suite could write to a person's greenline home, or [] when it cannot:
 * a setup the configuration does not name, or a test module naming a CLI's
 * entry past the helper, by its file and line.
 * @param {{ config: string, tests: { file: string, text: string }[] }} suite the configuration's text and the test modules
 * @returns {string[]}
 */
export function suiteHomeProblems({ config, tests }) {
  const problems = [];
  for (const setup of SETUPS)
    if (!config.includes(`"${setup}"`))
      problems.push(
        `vitest.config.ts names no ${setup}; the suite's greenline home is set before any test runs`,
      );
  if (/existsSync\([^)]*suite-home/.test(config))
    problems.push("vitest.config.ts names the suite's home setup on a condition; name it always");
  for (const { file, text } of tests) {
    if (file === HELPER || file === OWN_TEST) continue;
    const lines = text.split("\n");
    for (const [index, line] of lines.entries())
      for (const match of line.matchAll(ENTRY))
        problems.push(
          `${file}:${index + 1}: names ${match[2]} past ${HELPER}; start the CLI through the helper, which gives it a greenline home`,
        );
  }
  return problems;
}
