/**
 * The `greenline save` and `greenline follow` a test starts as processes of
 * their own (J-249, the writer's claim), run from source as the shipped
 * entry dispatches them, the installation read from the product's corpus.
 * A test stops the writer at a named point of its work, or a release after
 * one of its steps (J-262, ruling 10), by naming the point in
 * GREENLINE_WRITER_STOP_AT, where the process kills itself.
 */
import { join } from "node:path";
import { loadInstallation } from "../../src/shell/installation.ts";
import { runFollowCli, runSaveCli } from "../../src/shell/cli/save.ts";
import type { FollowPoint } from "../../src/shell/records.ts";
import type { WriterPoint } from "../../src/shell/writer.ts";

const [command, ...rest] = process.argv.slice(2);
const writer = { stdout: process.stdout, stderr: process.stderr };
const stopAt = process.env["GREENLINE_WRITER_STOP_AT"];
const plain = {
  cwd: process.cwd(),
  installation: () => loadInstallation(join(import.meta.dirname, "../../corpus")),
};
const env =
  stopAt === undefined || stopAt === ""
    ? plain
    : {
        ...plain,
        stopAt: (point: WriterPoint | FollowPoint) => {
          if (point === stopAt) process.kill(process.pid, "SIGKILL");
        },
      };
process.exitCode = command === "save" ? runSaveCli(rest, writer, env) : runFollowCli(env);
