/**
 * The transport's commands a test starts as processes of their own (J-254,
 * the twin claim's race), run from source as the shipped entry dispatches
 * them: several clones, each with its own greenline home, send at the same
 * moment.
 */
import { runSendCli } from "../../src/shell/cli/remote.ts";

const [command, ...rest] = process.argv.slice(2);
const writer = { stdout: process.stdout, stderr: process.stderr };
process.exitCode = command === "send" ? runSendCli(rest, writer, { cwd: process.cwd() }) : 2;
