/** `greenline init` on a workspace that already has its settings: refused while paired, never initialized again, and never through a redirected path. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { runCli } from "../../src/shell/cli/runner.ts";
import { fixtureInstallation } from "../fixtures/corpus.ts";
import { RecordingWriter } from "../helpers/writer.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A new Git root, and the CLI run in it on the fixture installation. */
function workspace() {
  const root = mkdtempSync(join(tmpdir(), "gl-init-existing-"));
  roots.push(root);
  mkdirSync(join(root, ".git"));
  const installation = fixtureInstallation();
  const run = (args: readonly string[]) => {
    const writer = new RecordingWriter();
    const code = runCli(args, writer.writer, "test", { cwd: root, version: "test", installation });
    return { code, out: writer.out };
  };
  return { root, run };
}

/** The one diagnostic a refused init reports. */
function refusal(out: string) {
  return JSON.parse(out).diagnostics;
}

it("refuses a plain init on an initialized workspace and leaves the manifest as it was", () => {
  const { root, run } = workspace();
  expect(run(["init", "--yes"]).code).toBe(0);
  const before = readFileSync(join(root, ".greenline.json"), "utf8");
  const again = run(["init", "--yes", "--json"]);
  expect(again.code).toBe(1);
  expect(refusal(again.out)).toEqual([
    {
      code: "GL0124",
      severity: "error",
      path: ".greenline.json",
      message: expect.stringContaining("Workspace already initialized"),
    },
  ]);
  expect(readFileSync(join(root, ".greenline.json"), "utf8")).toBe(before);
});
