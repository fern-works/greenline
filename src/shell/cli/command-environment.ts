import type { Installation } from "../../core/installation.ts";
import type { PromptPort } from "./prompt.ts";
import type { FileIo } from "../fs/io.ts";
/** Explicit local installation and repository context; no guidance library. */
export interface CliEnvironment {
  readonly cwd: string;
  readonly version: string;
  readonly installation: Installation;
  readonly prompt?: PromptPort;
  /**
   * The process environment, read by status for a connector's
   * `PATH` and the presence of its key variable, never a value; absent, as
   * in a test that gives none, it is an empty environment.
   */
  readonly environment?: NodeJS.ProcessEnv;
  /**
   * Called after each of the install's writes in turn (J-248, the claim of
   * durable recovery): the seam a test stops an install at, by throwing, to
   * show the next `init` or `sync` repairs what the stop left. Absent, as
   * when the CLI runs, the install goes on.
   */
  readonly afterInstallWrite?: (write: InstallWrite) => void;
}
/** The install's writes, in their order: the project's files, the store's first commit, the lock with the pairing file, the registration. */
export type InstallWrite = "files" | "store" | "lock" | "registration";
/** Repository diagnostics can describe missing installation assets without substituting one. */
export type RepositoryEnvironment = Omit<CliEnvironment, "installation"> & {
  readonly installation?: Installation;
};
/** Optional repository bytes; callers own missing-state behavior. */
export function envRead(io: FileIo, path: string): string | undefined {
  const read = io.read(path);
  return read._tag === "ok" ? read.value : undefined;
}
