/**
 * The tests' helper for bindings (J-252, ruling 14): a change's commits are
 * found by their bindings and never by a typed `Greenline-Change` line, so a
 * test that makes a change's commit with no binder running binds it here,
 * by hand, through the product's own binder, as a person would with
 * `greenline bind`; and a test reads a change's binding lines as the
 * product's index answers them.
 */
import { execFileSync } from "node:child_process";
import { bindingTable } from "../../src/shell/bindings.ts";
import { bindByHand, bindLate, checkBindings } from "../../src/shell/binder.ts";
import { RECORD_TRAILER_KEY, type BindingLine } from "../../src/core/binding.ts";

/**
 * Bind a commit to a change by hand, failing the test where the binder refused.
 * @param root the workspace's root
 * @param change the change
 * @param commit the commit, HEAD where none is named
 * @returns the commit's id
 */
export function bindCommitTo(root: string, change: string, commit = "HEAD"): string {
  const bound = bindByHand(root, [{ commit, change }]);
  if (bound._tag === "err") throw bound.error;
  return bound.value[0]?.commit ?? "";
}

/**
 * Bind each commit of a history to the change its message names in a typed
 * change line, as git reads its trailers, for a recorded run whose commits
 * carry the line and no binding (ruling 14): one binding for all of them.
 * @param root the workspace's root
 * @param range the commits, every commit HEAD reaches where none is named
 * @returns the commits bound
 */
export function bindTypedHistory(root: string, range: readonly string[] = ["HEAD"]): number {
  const listed = execFileSync(
    "git",
    ["log", "--format=%H%x00%(trailers:key=Greenline-Change,valueonly,separator=%x1f)", ...range],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  const ties = listed.split("\n").flatMap((line) => {
    const [commit = "", values = ""] = line.split("\0");
    const change = values
      .split("\x1f")
      .map((value) => value.trim())
      .find((value) => value !== "");
    return /^[0-9a-f]{40,64}$/.test(commit) && change !== undefined ? [{ commit, change }] : [];
  });
  if (ties.length === 0) return 0;
  const bound = bindByHand(root, ties);
  if (bound._tag === "err") throw bound.error;
  return ties.length;
}

/**
 * Bind a commit to the change its message names in a typed change line, as
 * git reads its trailers, for a test that types the line in a repository
 * whose binder does not run (ruling 14): the line ties nothing, the binding
 * does. A commit whose message names none, or names it where git reads no
 * trailer, is left raw.
 * @param root the workspace's root
 * @param commit the commit, HEAD where none is named
 * @returns the change bound to, or undefined
 */
export function bindTyped(root: string, commit = "HEAD"): string | undefined {
  const named = execFileSync(
    "git",
    ["log", "-1", "--format=%(trailers:key=Greenline-Change,valueonly,separator=%x1f)", commit],
    { cwd: root, encoding: "utf8" },
  )
    .trim()
    .split("\x1f")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  const change = named[0];
  if (change === undefined) return undefined;
  bindCommitTo(root, change, commit);
  return change;
}

/**
 * Commit with git and bind the commit to a change, for a test whose repository
 * runs no binder: its typed change line counts for nothing, its binding does.
 * @param root the workspace's root
 * @param change the change
 * @param args the commit's arguments after `git commit`
 * @returns the commit's id
 */
export function commitBound(root: string, change: string, args: readonly string[]): string {
  execFileSync(
    "git",
    ["-c", "user.name=F", "-c", "user.email=f@example.com", "commit", "--quiet", ...args],
    { cwd: root, stdio: "ignore" },
  );
  return bindCommitTo(root, change);
}

/**
 * A change's binding lines as the index answers them, read fresh.
 * @param root the workspace's root
 * @param change the change
 * @returns the lines, in the order written
 */
export function bindingLines(root: string, change: string): readonly BindingLine[] {
  return bindingTable(root, true).lines.get(change) ?? [];
}

/**
 * The record commit a commit's message names, or undefined.
 * @param root the workspace's root
 * @param commit the commit
 * @returns the record commit
 */
export function recordTrailer(root: string, commit = "HEAD"): string | undefined {
  const value = execFileSync(
    "git",
    ["log", "-1", `--format=%(trailers:key=${RECORD_TRAILER_KEY},valueonly)`, commit],
    { cwd: root, encoding: "utf8" },
  ).trim();
  return value === "" ? undefined : value;
}

/**
 * A message with its record commit's id masked, so a test compares the rest
 * of it exactly.
 * @param message the message
 * @returns the message with `<record>` for the id
 */
export function maskRecord(message: string): string {
  return message.replace(
    new RegExp(`^(${RECORD_TRAILER_KEY}: )[0-9a-f]{40,64}$`, "gm"),
    "$1<record>",
  );
}

/** Bind late what the hooks left, as the next command does. */
export function nextCommand(root: string): void {
  bindLate(root);
}

/**
 * `greenline bindings --check`'s finding.
 * @param root the workspace's root
 * @returns the count and the faults
 */
export function checked(root: string): ReturnType<typeof checkBindings> {
  return checkBindings(root);
}
