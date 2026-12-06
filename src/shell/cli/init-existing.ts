import { lstatSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { z } from "zod";
import { STORE } from "../../core/store.ts";
import { workspaceSettings } from "../settings.ts";
import { findGitRoot, settingsPath } from "../store.ts";
import type { RunRequest } from "./args.ts";
import { fail, type CommandOutcome } from "./command-outcome.ts";
import { diagnostic, GL } from "./output.ts";

/**
 * `greenline init` on a workspace whose `.greenline.json` already stands:
 * the file must be an ordinary one inside the repository, and a repeated
 * init on a paired install is refused rather than pretending to initialize
 * again. An unpaired install goes on, since its first `init` creates its
 * pair (N-77, section 7, statement 6). Undefined when the command is not
 * init, is `init --team`, which turns a standing personal install into the
 * team's (J-251, ruling 14), there is no Git root, no settings file stands
 * yet, or it carries no pair.
 */
export function initializedWorkspace(request: RunRequest, cwd: string): CommandOutcome | undefined {
  if (request.command !== "init" || request.install === "team") return undefined;
  const root = findGitRoot(cwd);
  if (root === undefined) return undefined;
  const path = settingsPath(root);
  const invalid = (message: string): CommandOutcome =>
    fail([diagnostic(GL.workspaceInitialized, "error", message, STORE.settings)]);
  try {
    if (!lstatSync(path).isFile())
      return invalid(`${STORE.settings} must be an ordinary file inside the repository.`);
  } catch (error) {
    if (z.object({ code: z.literal("ENOENT") }).safeParse(error).success) return undefined;
    return invalid(`The installed ${STORE.settings} is unavailable.`);
  }
  try {
    if (!realpathSync(path).startsWith(realpathSync(root) + sep))
      return invalid(`${STORE.settings} must remain inside the repository without redirection.`);
  } catch {
    return invalid(`The installed ${STORE.settings} is unavailable.`);
  }
  const settings = workspaceSettings(root);
  if (settings !== undefined && settings.pair === undefined) return undefined;
  return invalid(
    "Workspace already initialized; run 'greenline sync' to reconcile installed files.",
  );
}
