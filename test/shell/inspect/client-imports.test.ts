import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * The client starts in a browser only where every module it reaches is
 * bundled: the build bundles Preact alone (tsdown.config.ts, `noExternal`),
 * so a value import that reaches any other package leaves a bare specifier
 * the browser cannot resolve, and no page draws (J-256 S1, the zod that
 * `personWords` carried in). A type-only import is erased and reaches
 * nothing.
 */

const MAIN = resolve("src/shell/inspect/app/main.ts");

/** The statements that load a module: `import … from`, `export … from` and a bare `import "…"`. */
const LOADS = /^(import|export)\s+(type\s+)?(?:[^;]*?\sfrom\s+)?"([^"]+)";/gmu;

/**
 * Every package a module reaches by value, through its relative imports.
 * @param entry the first module
 * @returns each package with the module that names it
 */
function packagesReached(entry: string): readonly string[] {
  const seen = new Set<string>();
  const packages: string[] = [];
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(LOADS)) {
      if (match[2] !== undefined) continue;
      const specifier = match[3] ?? "";
      if (specifier.startsWith(".")) queue.push(resolve(dirname(file), specifier));
      else packages.push(`${specifier} (from ${file.slice(resolve(".").length + 1)})`);
    }
  }
  return packages;
}

describe("the inspector's client", () => {
  it("reaches no package by value but Preact, which the build bundles", () => {
    const strays = packagesReached(MAIN).filter((entry) => !/^preact(\/[a-z]+)? /u.test(entry));
    expect(strays).toEqual([]);
  });
});
