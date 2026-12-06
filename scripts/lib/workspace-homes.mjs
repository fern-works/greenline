// The homes the product defined inside a workspace's `.greenline/` before
// 0.3.0, one regex for the docs-pointers row (scripts/lib/path-scan.mjs).
// Since J-250 no greenline folder stands in a project and the shipped text
// names no such path, which the shipped-paths, corpus-coherence and
// skills-handoff rows refuse. The guide names none since J-258 rewrote it,
// and the shipped-paths row holds it there with `oldFolderProblems` below;
// the workshop's pages that describe the recorded 0.2 runs still name these
// places, so the docs-pointers row keeps them in its list of homes.

/** Matches a `.greenline/...` path that names a home the product defines; test a token with `WORKSPACE_HOME.test(token)`. */
export const WORKSPACE_HOME =
  /^\.greenline\/(ledger\/|plans\/|visuals(?:\/|$)|tmp\/|hooks(?:\/|$)|manifest\.json$|lock\.json$|WORK\.md$|THIRD_PARTY_NOTICES\.md$|DECISIONS\.md$|policy-changes\.json$)/;

/**
 * The project's greenline folder of before 0.3.0, `.greenline/` or the bare
 * `.greenline`, named as a place: never the greenline home, `~/.greenline/`,
 * one under `$HOME`, `${HOME}` or `GREENLINE_HOME`, or a user's own home
 * written whole, `/Users/<name>/` or `/home/<name>/`, and never the
 * settings file `.greenline.json`. A path that ends in it, `./.greenline/`
 * or `shop/.greenline/`, names the project's folder too.
 */
const OLD_FOLDER =
  /(?<!(?:~|\$HOME|\$\{HOME\}|GREENLINE_HOME|\/Users\/[\w.-]+|\/home\/[\w.-]+)\/)(?<![\w.-])\.greenline(?![\w.-])/;

/** A passage that tells a person how to leave greenline 0.2 names the version. */
const LEAVING_0_2 = /(?<![\d.])0\.2(?!\d)/;

/** A line that opens a passage of its own: a list item or a table row. */
const ITEM = /^\s*(?:[-*+]|\d+\.)\s|^\s*\|/;

/**
 * The guide's door on the old folder (J-258, ruling 10): a page of the guide
 * names the project's greenline folder of before 0.3.0 only in a passage
 * that tells a person how to leave 0.2, which names that version. A passage
 * is a paragraph, a list item with its continuation lines, a table row or a
 * fenced block; a blank line, a list item and a table row each open a new
 * one, and a fence holds its blank lines until a line that holds only its
 * marker, at least as long, closes it.
 * @param {string} file the page's path, as printed in the problems
 * @param {string} text the page
 * @returns {string[]} one problem per passage that names the folder, at its first such line
 */
export function oldFolderProblems(file, text) {
  const problems = [];
  let passage = [];
  let fence;
  const close = () => {
    const hit = passage.find(({ line }) => OLD_FOLDER.test(line));
    if (hit !== undefined && !passage.some(({ line }) => LEAVING_0_2.test(line)))
      problems.push(
        `${file}:${String(hit.number)} names the project's old folder .greenline/ outside a passage on leaving greenline 0.2`,
      );
    passage = [];
  };
  text.split("\n").forEach((line, index) => {
    const at = { line, number: index + 1 };
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== undefined) {
      passage.push(at);
      const closes = /^\s*(`+|~+)\s*$/.exec(line)?.[1];
      if (closes !== undefined && closes[0] === fence[0] && closes.length >= fence.length) {
        fence = undefined;
        close();
      }
      return;
    }
    if (marker !== undefined) {
      close();
      fence = marker;
      passage.push(at);
      return;
    }
    if (line.trim() === "") return close();
    if (ITEM.test(line)) close();
    passage.push(at);
  });
  close();
  return problems;
}
