/**
 * Proof P5 of the decoupling plan, the greenline bridge: each case the
 * slice names, run end to end against the synthetic garden executable the
 * connector tests own (`fake-garden.mjs`, started through a launcher outside
 * the repository), through the real command line. Every case checks what
 * the plan's failure table asks of it: nothing delivered or bound that was
 * not validated, a receipt that keeps no body, and the owner's own text left
 * as it was. The last two cases are the search of the tree for a fallback
 * HTTP client and a hidden installation path.
 */
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { err } from "../../src/commons/result.ts";
import { AtomicWriteFailed, createNodeFileIo, type FileIo } from "../../src/shell/fs/io.ts";
import { call, gardenWorkspace, runs, stored, type GardenWorkspace } from "./garden-fixture.ts";
import type { PromptPort } from "../../src/shell/cli/prompt.ts";
import { GARDEN_POINTER, makeRepository, read, removeRepository, run } from "./workspace.ts";
import { isolatedEnvironment, SOURCE_ENTRY } from "../helpers/cli.ts";
import { recordsAt, at } from "../helpers/records.ts";

const ENDPOINT = "https://garden.example/";
const A = { id: "example-publication-a", publishedAt: "2026-01-01T00:00:00.000Z" };
/** The text the synthetic garden's read delivers as a unit body. */
const BODY = "Synthetic text: the unit a contract fixture reads.";
/** The owner's own lines, outside every managed region. */
const OWNER_TEXT = "\n## House rulings\n\n- The owner's own ruling stays.\n";

const workspaces: GardenWorkspace[] = [];
const roots: string[] = [];
afterEach(() => {
  for (const workspace of workspaces.splice(0)) workspace.remove();
  for (const root of roots.splice(0)) removeRepository(root);
});

/** A workspace with garden enabled against the synthetic executable, the owner's text added to AGENTS.md. */
function enabled(prefix: string): GardenWorkspace {
  const garden = gardenWorkspace(`p5-${prefix}`);
  workspaces.push(garden);
  writeFileSync(join(garden.root, "AGENTS.md"), read(garden.root, "AGENTS.md") + OWNER_TEXT);
  return garden;
}

/**
 * The request collections a workspace holds, each file's text, read when no
 * write is in flight: every entry, so a stray temporary file is read too.
 */
function receiptFiles(root: string): readonly string[] {
  const directory = recordsAt(root, "ledger/receipts");
  return existsSync(directory)
    ? readdirSync(directory).map((name) => readFileSync(join(directory, name), "utf8"))
    : [];
}

/** A file or directory that is not there, or no longer there. */
const vanished = z.object({ code: z.literal("ENOENT") });

/**
 * The sealed request collections a workspace holds while another process may
 * still be writing them, each file's text. The writer puts a collection at
 * `<id>.json` through a temporary `.<id>.json.<uuid>.tmp` renamed into place,
 * so only a collection's own name is read, never a dot-prefixed or temporary
 * one, and an entry gone between the listing and the read is not yet there.
 */
function sealedReceiptFiles(root: string): readonly string[] {
  const directory = recordsAt(root, "ledger/receipts");
  let names: readonly string[];
  try {
    names = readdirSync(directory);
  } catch (error) {
    if (vanished.safeParse(error).success) return [];
    throw error;
  }
  const texts: string[] = [];
  for (const name of names) {
    if (name.startsWith(".") || !name.endsWith(".json")) continue;
    try {
      texts.push(readFileSync(join(directory, name), "utf8"));
    } catch (error) {
      if (!vanished.safeParse(error).success) throw error;
    }
  }
  return texts;
}

/** The one request a workspace holds, read when no write is in flight: any other entry fails it. */
function only(garden: GardenWorkspace) {
  const directory = recordsAt(garden.root, "ledger/receipts");
  const names = existsSync(directory) ? readdirSync(directory) : [];
  const [name] = names;
  if (name === undefined || names.length !== 1) throw new Error("expected one request");
  return stored(garden, name.slice(0, -".json".length));
}

/** What every case owes after it: no receipt keeps a body, and the owner's text is where it was. */
function evidenceKept(garden: GardenWorkspace): void {
  for (const text of receiptFiles(garden.root)) {
    expect(text).not.toContain(BODY);
    expect(text).not.toContain('"content"');
  }
  expect(read(garden.root, "AGENTS.md").endsWith(OWNER_TEXT)).toBe(true);
}

/** A failed first call: its kind, nothing printed on stdout, nothing delivered, nothing bound. */
async function failsAs(
  garden: GardenWorkspace,
  args: readonly string[],
  mode: string,
  kind: string,
): Promise<string> {
  const result = await call(garden, [...args], { mode });
  expect(result.code).toBe(1);
  expect(result.out).toBe("");
  expect(result.reply.error?.kind).toBe(kind);
  expect(result.reply.result).toBeUndefined();
  const request = only(garden);
  expect(request.binding).toEqual({ state: "unresolved", origin: ENDPOINT });
  expect(request.receipts[0]).toMatchObject({
    outcome: "failed",
    units: [],
    count: null,
    error: { kind },
  });
  evidenceKept(garden);
  return result.reply.error?.input ?? "";
}

describe("P5: the greenline bridge against the synthetic garden executable", () => {
  it("disabled: a fresh install asks nothing about garden at a terminal and installs nothing for it, and status reports it disabled", () => {
    const root = makeRepository("p5-disabled");
    roots.push(root);
    const asked: string[] = [];
    const terminal: PromptPort = {
      choose: (question) => {
        asked.push(question);
        return "both";
      },
      input: (question) => {
        asked.push(question);
        return undefined;
      },
    };
    expect(run(root, ["init"], { prompt: terminal }).code).toBe(0);
    // Init's one question is the harness choice; none names garden or a connector.
    expect(asked).toHaveLength(1);
    expect(asked.join(" ")).not.toMatch(/garden|connector/i);
    expect(existsSync(join(root, ".agents/skills/use-garden"))).toBe(false);
    expect(read(root, "AGENTS.md")).not.toMatch(/garden/i);
    const manifest = JSON.parse(read(root, ".greenline.json"));
    expect(manifest.connectors).toBeUndefined();
    const reply = JSON.parse(run(root, ["status", "--json"], { environment: {} }).out);
    expect(reply.connectors.map((c: { state: string }) => c.state)).toEqual(["disabled"]);
    expect(reply.diagnostics.filter((d: { code: string }) => d.code === "GL0125")).toEqual([]);
    expect(receiptFiles(root)).toEqual([]);
  });

  it("disabled: a call while garden is disabled is refused before any process starts", async () => {
    const garden = enabled("disabled-call");
    expect(run(garden.root, ["connectors", "disable", "garden"]).code).toBe(0);
    const refused = await call(garden, ["snapshot"]);
    expect(refused.code).not.toBe(0);
    expect(refused.reply.error?.input ?? refused.err).toMatch(/not enabled|enable garden/);
    expect(runs(garden)).toEqual([]);
    expect(receiptFiles(garden.root)).toEqual([]);
    evidenceKept(garden);
  });

  it("enabled: enabling installs use-garden and its pointer, a read delivers its body to the caller alone, and its receipt keeps identities and hashes", async () => {
    const garden = enabled("enabled");
    expect(existsSync(join(garden.root, ".agents/skills/use-garden/SKILL.md"))).toBe(true);
    expect(existsSync(join(garden.root, ".claude/skills/use-garden/SKILL.md"))).toBe(true);
    expect(read(garden.root, "AGENTS.md")).toContain(GARDEN_POINTER);
    const result = await call(garden, ["read", "--id", "example-rule"], {
      key: "synthetic-key",
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain(BODY);
    const request = only(garden);
    expect(request.source).toBe("garden");
    expect(request.binding).toEqual({ state: "publication", origin: ENDPOINT, snapshot: A });
    expect(request.receipts[0]).toMatchObject({
      operation: "read",
      outcome: "received",
      units: [
        {
          id: "example-rule",
          coverage: "full",
          revision: "aeac74735d30cbaf048380f01d0166412d106a2c367a6262a50f3fd5ec29c4b2",
          contentHash: "ebfa459986c396971ad885f7964ac08410d12d6fada2a9472f6b2cfc46fb5927",
        },
      ],
    });
    evidenceKept(garden);
    const status = JSON.parse(
      run(garden.root, ["status", "--json"], {
        environment: { GARDEN_API_KEY: "synthetic-key" },
      }).out,
    );
    expect(status.connectors).toEqual([
      expect.objectContaining({ id: "garden", state: "enabled", executable: garden.launcher }),
    ]);
    expect(status.diagnostics.filter((d: { code: string }) => d.code === "GL0125")).toEqual([]);
  });

  it("a missing client: an absent executable is recorded as missing-executable, nothing is installed, and status warns without starting anything", async () => {
    const garden = enabled("missing");
    const absent = join(garden.bin, "no-such-garden");
    expect(
      run(garden.root, [
        "connectors",
        "enable",
        "garden",
        "--url",
        ENDPOINT,
        "--executable",
        absent,
      ]).code,
    ).toBe(0);
    expect(await failsAs(garden, ["snapshot"], "fixture", "missing-executable")).toContain(
      "greenline does not install garden",
    );
    expect(existsSync(absent)).toBe(false);
    const status = JSON.parse(run(garden.root, ["status", "--json"], { environment: {} }).out);
    expect(
      status.diagnostics
        .filter((d: { code: string }) => d.code === "GL0125")
        .map((d: { message: string }) => d.message),
    ).toEqual([
      expect.stringContaining("does not exist or cannot run"),
      expect.stringContaining("GARDEN_API_KEY is not set"),
    ]);
    expect(runs(garden)).toEqual([]);
  });

  it("S20 a question's consultation has no owner: a read and, with the client gone, its missing-executable failure are recorded under none, and status refuses nothing", async () => {
    const garden = enabled("answer");
    const owner = { kind: "none" };
    const delivered = await call(garden, ["read", "--id", "example-rule"], {
      key: "synthetic-key",
    });
    expect(delivered.code).toBe(0);
    expect(delivered.out).toContain(BODY);
    const bound = stored(garden, delivered.reply.request ?? "");
    expect(bound.owner).toEqual(owner);
    expect(bound.binding).toEqual({ state: "publication", origin: ENDPOINT, snapshot: A });
    expect(bound.receipts[0]).toMatchObject({ operation: "read", outcome: "received" });
    // The client gone: the attempt still records its typed failure, owned by no one.
    const absent = join(garden.bin, "no-such-garden");
    expect(
      run(garden.root, [
        "connectors",
        "enable",
        "garden",
        "--url",
        ENDPOINT,
        "--executable",
        absent,
      ]).code,
    ).toBe(0);
    const missing = await call(garden, ["snapshot"]);
    expect(missing.code).toBe(1);
    expect(missing.reply.error?.kind).toBe("missing-executable");
    const failed = stored(garden, missing.reply.request ?? "");
    expect(failed.owner).toEqual(owner);
    expect(failed.receipts[0]).toMatchObject({
      outcome: "failed",
      units: [],
      error: { kind: "missing-executable" },
    });
    evidenceKept(garden);
    const status = JSON.parse(run(garden.root, ["status", "--json"], { environment: {} }).out);
    expect(status.diagnostics.filter((d: { severity: string }) => d.severity === "error")).toEqual(
      [],
    );
  });

  it("an old client: an older garden that refuses the command line is recorded as its refusal, never a success", async () => {
    const garden = enabled("old-client");
    await failsAs(garden, ["snapshot"], "old-client", "invalid-request");
  });

  it("denied access: garden's unauthorized refusal is recorded as such with nothing delivered, and local work still stands", async () => {
    const garden = enabled("denied");
    await failsAs(garden, ["read", "--id", "example-rule"], "refusal:unauthorized", "unauthorized");
    expect(run(garden.root, ["status", "--json"], { environment: {} }).code).toBe(0);
  });

  it("an unavailable service: garden's unavailable refusal, and a call past its one deadline, are recorded as such", async () => {
    const unavailable = enabled("unavailable");
    await failsAs(unavailable, ["snapshot"], "refusal:unavailable", "unavailable");
    const late = enabled("deadline");
    expect(await failsAs(late, ["snapshot", "--timeout-ms", "50"], "hang", "deadline")).toBe(
      "garden did not answer within 50 ms",
    );
  });

  it("policy drift: a request is refused after the repository's policy changed, and a change during a call fails that call", async () => {
    const garden = enabled("policy");
    const opened = await call(garden, ["snapshot"]);
    const handle = opened.reply.request ?? "";
    writeFileSync(recordsAt(garden.root, "DECISIONS.md"), "# Decisions\n\nA new ruling.\n");
    const refused = await call(garden, ["vocabulary", "--request", handle]);
    expect(refused.code).toBe(1);
    expect(refused.reply.error?.input).toContain("policy changed since this request began");
    expect(runs(garden)).toHaveLength(1);
    const during = enabled("policy-during");
    const changed = await call(during, ["snapshot"], {
      started: () =>
        writeFileSync(recordsAt(during.root, "DECISIONS.md"), "# Decisions\n\nChanged.\n"),
    });
    expect(changed.reply.error).toEqual({
      kind: "configuration",
      input: "the repository's policy changed during the call",
    });
    expect(only(during).binding).toEqual({ state: "unresolved", origin: ENDPOINT });
    evidenceKept(garden);
    evidenceKept(during);
  });

  it("snapshot drift: garden answering a later call from another publication fails it, and the request's binding holds", async () => {
    const garden = enabled("drift");
    const opened = await call(garden, ["snapshot"]);
    const handle = opened.reply.request ?? "";
    const drifted = await call(garden, ["read", "--request", handle, "--id", "example-rule"], {
      mode: "drift",
    });
    expect(drifted.code).toBe(1);
    expect(drifted.out).toBe("");
    expect(drifted.reply.error).toEqual({
      kind: "protocol",
      input: "publication: the reply reads another publication",
    });
    const request = stored(garden, handle);
    expect(request.binding).toEqual({ state: "publication", origin: ENDPOINT, snapshot: A });
    expect(request.receipts[1]).toMatchObject({ outcome: "failed", units: [] });
    evidenceKept(garden);
  });

  it("partial output: half a reply is a protocol failure, with nothing delivered or bound", async () => {
    const garden = enabled("partial");
    await failsAs(garden, ["read", "--id", "example-rule"], "partial", "protocol");
  });

  it("partial delivery: a well-formed read that delivers fewer units than it asked for is refused, with nothing delivered or bound", async () => {
    const garden = enabled("partial-delivery");
    const args = ["read", "--id", "example-rule", "--id", "example-prerequisite"];
    // The same two-unit read succeeds in full, so the refusal is the missing unit's alone.
    const whole = enabled("whole-delivery");
    expect((await call(whole, [...args])).code).toBe(0);
    evidenceKept(whole);
    expect(await failsAs(garden, args, "partial-delivery", "protocol")).toBe(
      "call: the read did not deliver a unit it was asked for",
    );
  });

  it("a cancelled process: a call cancelled while garden runs is recorded as cancelled from the bridge's own observation", async () => {
    const garden = enabled("cancelled");
    let during: unknown;
    const result = await call(garden, ["snapshot"], {
      mode: "hang",
      started: () => {
        during = only(garden).receipts[0]?.outcome;
      },
      cancel: new AbortController(),
    });
    expect(during).toBe("pending");
    expect(result.code).toBe(1);
    expect(result.reply.error).toEqual({
      kind: "cancelled",
      input: "the call was cancelled before garden answered",
    });
    expect(only(garden).receipts[0]).toMatchObject({
      outcome: "failed",
      units: [],
      error: { kind: "cancelled" },
    });
    evidenceKept(garden);
  });

  it("a cancelled process through the real command line: an interrupt to greenline while garden runs is recorded as cancelled", async () => {
    const garden = enabled("cancelled-cli");
    const entry = SOURCE_ENTRY;
    // The source entry under Node's type stripping; the bundle's version constant is defined first.
    const version = 'data:text/javascript,globalThis.__GREEN_LINE_VERSION__="0.0.0-test"';
    const child = spawn(
      process.execPath,
      ["--import", version, entry, "connectors", "call", "garden", "snapshot"],
      {
        cwd: garden.root,
        env: isolatedEnvironment({ PATH: process.env["PATH"] ?? "", GARDEN_FAKE_MODE: "hang" }),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    // Wait until the pending receipt is sealed on disk: the interrupt handler is set before it is
    // written, and whether garden has started or not, an interrupt from here on cancels the call.
    // greenline is still writing while this polls, so the poll reads only sealed collections.
    const pending = (): boolean =>
      sealedReceiptFiles(garden.root).some((text) => text.includes('"outcome": "pending"'));
    for (let tries = 0; tries < 800 && !pending(); tries += 1)
      await new Promise((resolve) => setTimeout(resolve, 25));
    expect(pending()).toBe(true);
    child.kill("SIGINT");
    const [code] = await once(child, "exit");
    expect(code).toBe(1);
    expect(JSON.parse(stderr.trim().split("\n").at(-1) ?? "").error).toEqual({
      kind: "cancelled",
      input: "the call was cancelled before garden answered",
    });
    expect(only(garden).receipts[0]).toMatchObject({
      outcome: "failed",
      units: [],
      error: { kind: "cancelled" },
    });
    evidenceKept(garden);
  }, 30_000);

  it("a local evidence-write failure: a receipt that cannot be sealed is an evidence failure, prints no result, and leaves the pending intent as it was", async () => {
    const garden = enabled("evidence");
    const real = createNodeFileIo();
    let receiptWrites = 0;
    const failing: FileIo = {
      ...real,
      write: (path, content) => {
        if (path.includes("/ledger/receipts/")) receiptWrites += 1;
        // The third receipt write is the seal: create, then pending, then settle.
        return receiptWrites === 3
          ? err(new AtomicWriteFailed(path, "write", "disk full"))
          : real.write(path, content);
      },
    };
    const before = read(garden.root, "AGENTS.md");
    const result = await call(garden, ["read", "--id", "example-rule"], {
      io: failing,
    });
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.reply.error?.kind).toBe("evidence");
    expect(result.err).not.toContain(BODY);
    expect(only(garden).receipts.map((entry) => entry.outcome)).toEqual(["pending"]);
    expect(read(garden.root, "AGENTS.md")).toBe(before);
    evidenceKept(garden);
  });

  it("malicious arguments: shell text and a flag-shaped value reach garden as one literal argument each, and nothing runs them", async () => {
    const garden = enabled("literal");
    // garden runs from the filesystem root, so a shell would write the marker by its absolute path.
    const marker = join(garden.root, "pwned");
    const anchor = `$(touch ${marker}); --url=https://evil.example/`;
    const result = await call(garden, ["resolve", "--anchor", anchor]);
    expect(result.code).toBe(0);
    const [logged] = runs(garden);
    expect(logged?.argv).toContain(`--anchor=${anchor}`);
    expect((logged?.argv ?? []).filter((arg) => arg.startsWith("--url="))).toEqual([
      `--url=${ENDPOINT}`,
    ]);
    expect(existsSync(marker)).toBe(false);
    evidenceKept(garden);
  });

  it.each([
    ["malicious output, text that is no reply", "garbage", "protocol"],
    ["malicious output, two replies", "two-documents", "protocol"],
    ["malicious output, past the stdout cap", "overflow", "output-cap"],
    ["a schema mismatch, another format version", "format", "protocol"],
    ["a schema mismatch, a field the contract does not hold", "schema", "protocol"],
    ["a process crash", "crash", "process"],
    ["a process ended by a signal", "signal", "process"],
    ["a false zero exit, a refusal with exit 0", "false-zero", "protocol"],
  ])("%s (%s) fails as %s with nothing delivered or bound", async (_case, mode, kind) => {
    const garden = enabled(mode);
    const input = await failsAs(garden, ["snapshot"], mode, kind);
    if (mode === "signal") expect(input).toContain("SIGTERM");
    if (mode === "crash") expect(input).toContain("exited 1");
  });

  it("disabling keeps every receipt and the owner's text, and removes only use-garden and its pointer", async () => {
    const garden = enabled("disable");
    expect((await call(garden, ["read", "--id", "example-rule"])).code).toBe(0);
    const receipts = receiptFiles(garden.root);
    expect(receipts).toHaveLength(1);
    expect(run(garden.root, ["connectors", "disable", "garden"]).code).toBe(0);
    expect(receiptFiles(garden.root)).toEqual(receipts);
    expect(existsSync(join(garden.root, ".agents/skills/use-garden"))).toBe(false);
    expect(existsSync(join(garden.root, ".claude/skills/use-garden"))).toBe(false);
    expect(read(garden.root, "AGENTS.md")).not.toMatch(/use-garden/);
    expect(read(garden.root, "AGENTS.md")).not.toContain(GARDEN_POINTER);
    evidenceKept(garden);
  });
});

/**
 * Every source file of the product, with its text. `src/corpus/` is left
 * out: it is the workshop's recipe code, which never runs in a workspace,
 * since the dependency rule `product-never-imports-corpus` keeps the
 * product from importing it; its fetch, `refresh`'s one read that leaves
 * the machine, is the corpus's alone.
 */
function sources(): readonly (readonly [string, string])[] {
  const root = join(import.meta.dirname, "../../src");
  const found: [string, string][] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = directory === "" ? entry.name : `${directory}/${entry.name}`;
      if (entry.isDirectory() && path === "corpus") continue;
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|mts|mjs|js)$/.test(entry.name))
        found.push([`src/${path}`, withoutPluginModules(readFileSync(at(root, path), "utf8"))]);
    }
  };
  walk("");
  return found;
}

/**
 * A source with the harness adapters' plugin modules left out: text the
 * product writes into a workspace for OpenCode, Amp and Pi to load, which
 * greenline itself never imports or runs (`src/core/adapters.ts`).
 */
function withoutPluginModules(text: string): string {
  return text.replace(/const (?:OPENCODE_PLUGIN|AMP_PLUGIN|PI_EXTENSION) = `[^`]*`;/g, "");
}

/** The module specifiers a source imports, statically or dynamically. */
function importsOf(text: string): readonly string[] {
  return [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)].map(
    (match) => match[1] ?? "",
  );
}

describe("the search of the tree", () => {
  it("no fallback direct HTTP client: the only network module is the inspector's local server, and the only fetch is its page's own", () => {
    const all = sources();
    expect(all.length).toBeGreaterThan(50);
    const network = z.enum([
      "node:http",
      "node:https",
      "node:http2",
      "node:net",
      "node:tls",
      "node:dns",
      "node:dgram",
      "http",
      "https",
      "http2",
      "net",
      "tls",
      "dns",
      "dgram",
      "undici",
      "node-fetch",
      "axios",
      "ws",
    ]);
    const networkImports = all.flatMap(([path, text]) =>
      importsOf(text)
        .filter((specifier) => network.safeParse(specifier).success)
        .map((specifier) => `${path}: ${specifier}`),
    );
    expect(networkImports).toEqual(["src/shell/inspect/server.ts: node:http"]);
    // The inspector serves on 127.0.0.1 and never requests anything.
    const server = all.find(([path]) => path === "src/shell/inspect/server.ts")?.[1] ?? "";
    expect(server).toContain("createServer");
    expect(server).not.toMatch(/\b(?:request|get)\s*\(\s*["'`]https?:/);
    // Any mention of fetch, aliased or not, and every way to reach a module without a static import.
    const fetching = all
      .filter(([, text]) => /\bfetch\b|XMLHttpRequest|WebSocket|EventSource/.test(text))
      .map(([path]) => path);
    expect(
      all
        .filter(([, text]) =>
          /getBuiltinModule|createRequire|\brequire\s*\(|\bimport\s*\(/.test(text),
        )
        .map(([path]) => path),
    ).toEqual([]);
    // The inspector's client app runs in the owner's browser and asks its own local server for /api/*;
    // the render engine speaks to the local browser it launched, on its DevTools port at 127.0.0.1 (J-123 S5).
    // greenline view asks the viewer the address file names whether it answers, an address the file's schema holds to 127.0.0.1 (J-142 S1).
    // J-176 S1 lifted the web fetch's refusal at frame (J-151 S2), so no reader of one names the word.
    // The guard reads an agent's `git fetch` from its words and fetches nothing (J-247 S2).
    // The remote's modules name git's own fetch of the artifacts remote, a git argument and its words, never a call (J-254);
    // other people's modules name the fetch their reader follows and the takeover makes first (J-255).
    const gitFetch = [
      "src/core/others.ts",
      "src/core/remote.ts",
      "src/core/store.ts",
      // The CLI's one list of commands names the remote's `fetch` command with its line, a name, never a call (J-268).
      "src/shell/cli/args.ts",
      "src/shell/cli/entry.ts",
      "src/shell/cli/people.ts",
      "src/shell/cli/remote.ts",
      "src/shell/incoming.ts",
      "src/shell/others.ts",
      "src/shell/takeover.ts",
      "src/shell/redact.ts",
      "src/shell/redactions.ts",
      "src/shell/remote.ts",
      "src/shell/store.ts",
      "src/shell/transport.ts",
      "src/shell/twins.ts",
      "src/shell/unmerged.ts",
      // The viewer's picture of other people names the store's last fetch, a word of its age, never a call (J-256, ruling 14).
      "src/core/inspector/documents.ts",
      "src/shell/inspect/app/bar.ts",
      "src/shell/inspect/app/origin.ts",
      "src/shell/inspect/app/people.ts",
      "src/shell/inspect/people.ts",
      "src/shell/inspect/readers.ts",
    ];
    expect(fetching).toEqual(
      [
        "src/core/guardrails.ts",
        "src/shell/browser.ts",
        "src/shell/guard.ts",
        "src/shell/inspect/app/client.ts",
        "src/shell/inspect/view.ts",
        ...gitFetch,
      ].sort(),
    );
    for (const [path, text] of all.filter(([path]) => gitFetch.includes(path)))
      expect(text, path).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/);
    const view = all.find(([path]) => path === "src/shell/inspect/view.ts")?.[1] ?? "";
    expect(view.match(/https?:\/\/[^\s"'`]+/g) ?? []).toEqual([]);
    expect(view).toContain("readServing(root)");
    const address = all.find(([path]) => path === "src/core/inspect-address.ts")?.[1] ?? "";
    expect(address).toContain(String.raw`const BASE = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/$/;`);
    const browser = all.find(([path]) => path === "src/shell/browser.ts")?.[1] ?? "";
    expect([...new Set(browser.match(/https?:\/\/[^\s"'`$]+/g) ?? [])]).toEqual([
      "http://127.0.0.1:",
    ]);
    expect(browser).toContain('"--remote-debugging-address=127.0.0.1"');
    const client = all.find(([path]) => path === "src/shell/inspect/app/client.ts")?.[1] ?? "";
    expect(client.match(/https?:\/\/[^\s"'`]+/g) ?? []).toEqual([]);
  });

  it("no hidden installation path: the only processes the product starts are git, ps, the connector's own planned invocation, the command a check is given, its own inspector and the forge's own tool", () => {
    const all = sources();
    // The module reached by any specifier, and imported only by name, never whole or by default.
    expect(
      all.filter(([, text]) => importsOf(text).includes("child_process")).map(([path]) => path),
    ).toEqual([]);
    expect(
      all
        .filter(([, text]) =>
          /import\s+(?:\*\s+as\s+\w+|\w+)\s*(?:,\s*\{[^}]*\})?\s*from\s*["'](?:node:)?child_process["']/.test(
            text,
          ),
        )
        .map(([path]) => path),
    ).toEqual([]);
    // A re-export would hand the module on under another name; none stands.
    expect(
      all
        .filter(([, text]) => /export\s[^;]*from\s*["'](?:node:)?child_process["']/.test(text))
        .map(([path]) => path),
    ).toEqual([]);
    const spawning = all.filter(([, text]) => importsOf(text).includes("node:child_process"));
    // What each module takes from node:child_process, by name, with no alias to hide a call behind.
    const imported = spawning.flatMap(([path, text]) =>
      [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']node:child_process["']/g)].map(
        (match) => `${path}: ${(match[1] ?? "").replace(/\s+/g, " ").trim()}`,
      ),
    );
    expect(imported).toEqual([
      // The render engine's local browser, the executable its discovery found (J-123 S5).
      "src/shell/browser.ts: spawn, type ChildProcess",
      // greenline view starts this same CLI's inspector, detached, where none serves (J-142 S1).
      "src/shell/inspect/view.ts: spawn",
      // The forge's own tool at the first share, run to its end (J-254, ruling 27).
      "src/shell/process.ts: spawn, spawnSync, type StdioOptions",
      // The process table, `ps`, read for the processes a session started and the close stops (J-148 S1).
      "src/shell/processes.ts: execFileSync",
      // The store's one git handle (J-246): init's offer, `git init` on the owner's yes, the one git write (J-73 S4); the code tree; the inspector's documents, a change's commits and the settings' baseline (J-154 S2); and the inspector's cache, HEAD and the index's path read without blocking the server (J-154 S2).
      "src/shell/store.ts: execFile, execFileSync",
    ]);
    const commands = spawning.flatMap(([path, text]) =>
      [
        ...text.matchAll(
          /(?<![.\w$])(execFileSync|execFile|spawnSync|spawn|execSync|exec|fork)\s*\(\s*([^,)]*)/g,
        ),
      ].map((match) => `${path}: ${match[1]}(${(match[2] ?? "").trim()}`),
    );
    // Every call names its program literally, git and ps, or starts a file the one process module resolved, or this same CLI detached, the follower and the session end's snapshot (J-249, rulings 12 to 14).
    for (const line of commands)
      expect(line).toMatch(
        /: execFileSync\("(?:git|ps)"$|^src\/shell\/store\.ts: execFile\("git"$|^src\/shell\/process\.ts: (?:spawn|spawnSync)\((?:file|process\.execPath)$|^src\/shell\/browser\.ts: spawn\(executable$|^src\/shell\/inspect\/view\.ts: spawn\(process\.execPath$/,
      );
    // The one start greenline view makes: the running node on the CLI's own entry, inspect on a free local port.
    const viewer = all.find(([path]) => path === "src/shell/inspect/view.ts")?.[1] ?? "";
    expect(viewer).toContain('spawn(process.execPath, [entry, "inspect", "--port", "0"], {');
    // Two runners, two starts: the connector's planned invocation and a check's command; and the one detached start of this same CLI (J-249, rulings 12 to 14).
    expect(commands.filter((line) => line.includes("process.ts"))).toEqual([
      "src/shell/process.ts: spawn(file",
      "src/shell/process.ts: spawn(file",
      "src/shell/process.ts: spawn(process.execPath",
      "src/shell/process.ts: spawnSync(file",
    ]);
    // git started through code-tree's read-only runner rather than child_process directly: the history reader, the situation status prints (J-73 S4), and the hooks' reads and the hook command (J-93 S3).
    expect(
      all
        .filter(([path, text]) => path !== "src/shell/code-tree.ts" && /\breadGit\b/.test(text))
        .map(([path]) => path),
    ).toEqual([
      // The binder: the tree a commit will have, its patch, the branch's commits late binding reads and a commit bound by hand (J-252).
      "src/shell/binder.ts",
      // The index's answer: the code commits a reader maps to their bindings (J-252, ruling 14).
      "src/shell/bindings.ts",
      // The twin claim's files: the branch's changed files with the working tree's (J-254, ruling 18; J-255, ruling 14).
      "src/shell/claim-files.ts",
      "src/shell/cli/hook.ts",
      // init --team's list: the written files git tracks already, and the installed files git lists beside them (J-273, ruling 3).
      "src/shell/cli/init.ts",
      // The owner's word for a landing: the commit named and the default branch's hold of it (J-253, ruling 11).
      "src/shell/cli/land.ts",
      // The file token cap's files: the staged ones, else the working tree's changed and new ones (J-114 S4).
      "src/shell/file-tokens.ts",
      "src/shell/git-history.ts",
      // The guard's reading of an agent's git act: the names a rewrite and a merge resolve to, and a pull's configuration (J-247 S2).
      "src/shell/guard.ts",
      "src/shell/hooks.ts",
      // The files a change's commits touched, with their lines, for the inspector's change and desk (J-154 S3).
      "src/shell/inspect/changed-files.ts",
      // A closed change's last commit by its subject, for the desk (J-155 S1).
      "src/shell/inspect/desk-facts.ts",
      // One changed file's lines across a change's commits, for the change page (J-155 S2).
      "src/shell/inspect/diff.ts",
      // When a knowledge home was last written: its last commit's time, for the Knowledge overview (J-166 S1).
      "src/shell/inspect/knowledge.ts",
      // The interface check's files a change touched: the commits its bindings tie to it (J-123 S4, J-252).
      "src/shell/interface-check.ts",
      // The interface detection's listing of the repository's files (J-123 S1).
      "src/shell/interface.ts",
      // A done change's landing: its commits by their bindings, the base's hold of its branch and its merge commit (J-202 S1, J-252).
      "src/shell/landing.ts",
      // The landing found: the default branch's new commits with their messages, trees and parents (J-253, ruling 11).
      "src/shell/landings.ts",
      // The guardrails' spent lifts, kept in the git directory git names (J-173 S1).
      "src/shell/lifts.ts",
      // The pair's anchor: the code commit that first carried the signature, outside a shallow clone (J-248).
      "src/shell/pairing.ts",
      // The files a turn changed: the commits since its start, for the turn's picture fact (J-204 S1).
      "src/shell/pictures.ts",
      // The follow's cut: whether the default branch holds a new branch's HEAD, so its twin starts from main (J-289, ruling 2).
      "src/shell/records.ts",
      // A redaction's rebinding: the code commits whose record trailer named a rewritten record commit (J-254, ruling 27).
      "src/shell/redact.ts",
      // The artifacts remote's anchor checked against the code's history (J-254, ruling 12).
      "src/shell/remote.ts",
      "src/shell/situation.ts",
      // A stop's patch: the code's tracked edits against HEAD and its untracked files, which the stop's save keeps (J-249, ruling 4).
      "src/shell/stop-patch.ts",
      // The checkout's sharing level, read through git so an included file's holds (J-254, ruling 34).
      "src/shell/transport.ts",
      // The twins' follow: the code commits HEAD holds among those another twin's lines name (J-253, ruling 9).
      "src/shell/twins.ts",
      // The visual home's drift: the commits since a visual's commit that touched its files (J-110 S3), and the files a change touched, the working tree's read with no optional lock (J-176 S1).
      "src/shell/visuals.ts",
      // A change's worktree at the landing's cleanup: the worktrees listed and its status read (J-114 S3).
      "src/shell/worktree.ts",
    ]);
    // The connector runs only the file the manifest names, found on the absolute PATH entries; nothing is fetched, written to a PATH directory or installed.
    for (const [path, text] of all)
      expect([path, /\b(?:npm|npx|pnpm|yarn|curl|wget|brew)\b\s*["'`,]/.test(text)]).toEqual([
        path,
        false,
      ]);
  });
});
