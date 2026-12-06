import { findGitRoot, storePath } from "../store.ts";
import type { CliEnvironment } from "../cli/command-environment.ts";
import { EXIT_FAILURE, EXIT_OK, type CliWriter } from "../cli/output.ts";
import { removeAddressFile, writeAddressFile } from "./address-file.ts";
import { INSPECT_DEFAULT_PORT, startInspector, type InspectorHandle } from "./server.ts";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { exportInspector } from "./export.ts";
import { CLIENT_ASSET } from "./page.ts";
import { detachedCli } from "../process.ts";

/**
 * Keep the address file while the viewer serves (J-142 S1): written once it
 * listens, removed when the process stops on an interrupt, a terminate or a
 * hang-up, or exits any other way.
 * @param root the repository root
 * @param handle the serving viewer
 */
function announce(root: string, handle: InspectorHandle): void {
  writeAddressFile(root, handle.port);
  // The stop leaves the server, its builders and its watcher to the exit (J-158 S2): closing the
  // file watcher blocks this thread itself while the system's file-event service is slow, so no
  // timer beside that close could end it; the process is going away, so nothing is lost.
  const stop = (): void => {
    removeAddressFile(root);
    process.exit(EXIT_OK);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("SIGHUP", stop);
  process.once("exit", () => removeAddressFile(root));
}

/**
 * `greenline inspect --export <folder>` (J-256, ruling 9): this checkout's
 * twin as last saved, the records with their owner's yes, written as
 * read-only pages that open from the folder with no server. It sends
 * nothing and serves nothing.
 * @param folder the folder named
 * @param writer greenline's own streams
 * @param env where it runs
 * @param client the client app's text, the built asset beside the CLI where none is given
 * @returns 0 written, 1 refused
 */
export function exportPages(
  folder: string,
  writer: CliWriter,
  env: CliEnvironment,
  client: string | undefined = builtClient(),
): number {
  const root = findGitRoot(env.cwd);
  if (root === undefined) {
    writer.stderr.write("greenline inspect: not inside a Git repository\n");
    return EXIT_FAILURE;
  }
  if (!existsSync(storePath(root, "settings"))) {
    writer.stderr.write(
      "greenline inspect: not a greenline workspace; run 'greenline init' first\n",
    );
    return EXIT_FAILURE;
  }
  const outcome = exportInspector(root, env, folder, client);
  if (outcome.kind === "refused") {
    writer.stderr.write(`greenline inspect --export: ${outcome.reason}; nothing was written\n`);
    return EXIT_FAILURE;
  }
  writer.stdout.write(
    `greenline inspect --export: wrote ${join(outcome.folder, "index.html")}, ${String(outcome.documents)} documents of this checkout's twin as last saved, ${String(outcome.records)} records with their owner's yes${outcome.held === 0 ? "" : `, ${String(outcome.held)} held back without one`}; open it from the folder, nothing was sent\n`,
  );
  return EXIT_OK;
}

/** The client asset beside the CLI's bundle, undefined where this checkout has not built it. */
function builtClient(): string | undefined {
  try {
    return readFileSync(new URL(`./${CLIENT_ASSET}`, import.meta.url), "utf8");
  } catch {
    return undefined;
  }
}

/**
 * This same CLI started detached, where the process runs the CLI's own
 * entry, its bundle; none where another program runs the server.
 * @param root the repository root, where the CLI runs
 * @returns the starter, or undefined
 */
function cliStarter(root: string): ((args: readonly string[]) => void) | undefined {
  const entry = process.argv[1];
  return entry !== undefined && /^greenline(?:\.mjs)?$/.test(basename(entry))
    ? detachedCli(entry, root)
    : undefined;
}

/**
 * `greenline inspect` (ADR 0028): start the inspector and stay up until
 * the process ends. Fails closed outside a Git repository or a workspace
 * with no manifest; the URL prints once the server listens, and the
 * address file, `the store's local work/inspect.json`, stands while it serves.
 * With `--timing` each document read prints a line: its address, how long
 * it took, and whether the cache answered it or how long its build took.
 */
export function serveInspector(
  port: number | undefined,
  writer: CliWriter,
  env: CliEnvironment,
  timing = false,
): number {
  const root = findGitRoot(env.cwd);
  if (root === undefined) {
    writer.stderr.write("greenline inspect: not inside a Git repository\n");
    return EXIT_FAILURE;
  }
  if (!existsSync(storePath(root, "settings"))) {
    writer.stderr.write(
      "greenline inspect: not a greenline workspace; run 'greenline init' first\n",
    );
    return EXIT_FAILURE;
  }
  const chosen = port ?? INSPECT_DEFAULT_PORT;
  if (!Number.isInteger(chosen) || chosen < 0 || chosen > 65535) {
    writer.stderr.write(`greenline inspect: '${String(port)}' is not a port\n`);
    return EXIT_FAILURE;
  }
  // A save to the twin starts the send it owes as this same CLI, detached, as `greenline save` does (J-256, ruling 15).
  const start = cliStarter(root);
  // With --timing each document read prints its time and whether the cache answered it.
  const options = timing
    ? {
        builders: "threads" as const,
        watch: true,
        start,
        timing: (line: string): void => void writer.stdout.write(`greenline inspect: ${line}\n`),
      }
    : { builders: "threads" as const, watch: true, start };
  startInspector(root, env, chosen, undefined, options)
    .then((handle) => {
      announce(root, handle);
      writer.stdout.write(
        `greenline inspect: ${handle.url} (offline, localhost only; ctrl-c stops it)\n`,
      );
    })
    .catch((error: Error) => {
      writer.stderr.write(
        `greenline inspect: could not listen on port ${chosen}: ${error.message}\n`,
      );
      process.exitCode = EXIT_FAILURE;
    });
  return EXIT_OK;
}
