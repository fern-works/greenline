import { describe, expect, it } from "vitest";
import { parseArgs } from "../../src/shell/cli/args.ts";

describe("parseArgs", () => {
  it("parses --version", () => {
    const invocation = parseArgs(["--version"], "9.9.9");
    expect(invocation.kind).toBe("version");
    if (invocation.kind !== "version") return;
    expect(invocation.text).toContain("9.9.9");
  });

  it("parses --help", () => {
    const invocation = parseArgs(["--help"], "1.2.3");
    expect(invocation.kind).toBe("help");
    if (invocation.kind !== "help") return;
    expect(invocation.text).toContain("Usage");
    expect(invocation.text).toContain("init");
    expect(invocation.text).toContain("sync");
    expect(invocation.text).toContain("status");
  });

  it("rejects unknown commands as usage errors", () => {
    const invocation = parseArgs(["bogus"], "1.2.3");
    expect(invocation.kind).toBe("usage-error");
  });

  it("treats missing commands as usage errors", () => {
    expect(parseArgs([], "1.2.3").kind).toBe("usage-error");
  });

  it("parses init flags into a typed request", () => {
    const invocation = parseArgs(
      ["init", "--yes", "--json", "--targets", "codex,claude-code"],
      "1.2.3",
    );
    expect(invocation.kind).toBe("run");
    if (invocation.kind !== "run") return;
    expect(invocation.request.command).toBe("init");
    expect(invocation.request.yes).toBe(true);
    expect(invocation.request.json).toBe(true);
    expect(invocation.request.dryRun).toBe(false);
    expect(invocation.request.targets).toEqual(["codex", "claude-code"]);
    expect(invocation.request.forceManaged).toEqual([]);
  });

  it("rejects unknown targets", () => {
    const invocation = parseArgs(["init", "--targets", "cursor"], "1.2.3");
    expect(invocation.kind).toBe("usage-error");
    if (invocation.kind !== "usage-error") return;
    expect(invocation.message).toContain("cursor");
  });

  it("rejects unknown options", () => {
    expect(parseArgs(["init", "--nope"], "1.2.3").kind).toBe("usage-error");
  });

  it("parses sync dry-run", () => {
    const invocation = parseArgs(["sync", "--dry-run", "--json"], "1.2.3");
    expect(invocation.kind).toBe("run");
    if (invocation.kind !== "run") return;
    expect(invocation.request.command).toBe("sync");
    expect(invocation.request.dryRun).toBe(true);
    expect(invocation.request.json).toBe(true);
  });

  it.each(["doctor", "evidence"])(
    "S20 the removed %s command is an unknown command whose refusal names status",
    (name) => {
      const invocation = parseArgs([name, "--json"], "1.2.3");
      expect(invocation.kind).toBe("usage-error");
      if (invocation.kind !== "usage-error") return;
      expect(invocation.message).toContain(`unknown command '${name}'`);
      expect(invocation.message).toContain("status");
    },
  );

  it("S20 help for a removed command is the same unknown-command refusal naming status", () => {
    const invocation = parseArgs(["help", "doctor"], "1.2.3");
    expect(invocation.kind).toBe("usage-error");
    if (invocation.kind !== "usage-error") return;
    expect(invocation.message).toContain("unknown command 'doctor'");
    expect(invocation.message).toContain("status");
  });

  it("S20 an unknown connectors operation is refused by its own name", () => {
    const invocation = parseArgs(["connectors", "frob"], "1.2.3");
    expect(invocation.kind).toBe("usage-error");
    if (invocation.kind !== "usage-error") return;
    expect(invocation.message).toContain("'frob'");
    expect(invocation.message).not.toContain("unknown command 'connectors'");
  });

  it("J-73 S4, J-89 S1, J-93 S3, J-142 S1, J-176 S1, J-248 S1 and J-268 S1 the root help lists every command the CLI answers, the ones 0.3.0 adds and follow among them, and neither removed command", () => {
    const invocation = parseArgs(["--help"], "1.2.3");
    if (invocation.kind !== "help") throw new Error("help expected");
    const commands = [...invocation.text.matchAll(/^  ([a-z]+)\b/gm)].map((match) => match[1]);
    expect(commands).toEqual([
      "init",
      "sync",
      "status",
      "tidy",
      // J-248 S1: the removal and the unpairing.
      "remove",
      "unpair",
      "inspect",
      "connectors",
      "check",
      // J-123 S6: the interface catalog's deal.
      "deal",
      // J-124 S2: the marks on captures.
      "mark",
      // J-176 S1: the record's skeleton, the visual home's one door and a research report's.
      "open",
      "picture",
      "research",
      // J-142 S1: an artifact's address in the viewer.
      "view",
      "brief",
      // J-268 S1: the records' commands, the remote's and the person's own acts, which the entry answers before the parser.
      "save",
      "bindings",
      "bind",
      "land",
      "settle",
      "attach",
      "send",
      "share",
      "fetch",
      "show",
      "export",
      "redact",
      "takeover",
      "handle",
      // The commands greenline starts itself.
      "event",
      "hook",
      "follow",
      "help",
    ]);
  });

  it("J-291 the root help names the records' commands and the person's own acts in its first lines, before the commands list", () => {
    const invocation = parseArgs(["--help"], "1.2.3");
    if (invocation.kind !== "help") throw new Error("help expected");
    // A read cut short, as a head of eight lines, still sees every one (J-291, ruling 4).
    const head = invocation.text.split("\n").slice(0, 8).join("\n").replace(/\s+/g, " ");
    for (const command of ["save", "send", "share", "fetch", "attach", "handle", "takeover"])
      expect(head).toContain(`greenline ${command}`);
    expect(head).toMatch(/'greenline handle' and 'greenline takeover' are the person's own acts/);
    expect(head).not.toContain("Commands:");
  });

  it("J-89 S2 the root help gives check's short form for the open change", () => {
    const invocation = parseArgs(["--help"], "1.2.3");
    if (invocation.kind !== "help") throw new Error("help expected");
    expect(invocation.text.replace(/\s+/g, " ")).toContain(
      "check -- <command> for the open change at its step",
    );
  });

  it("J-82 S1 init's --yes help runs git init only on the owner's yes", () => {
    const invocation = parseArgs(["init", "--help"], "1.2.3");
    if (invocation.kind !== "help") throw new Error("help expected");
    const help = invocation.text.replace(/\s+/g, " ");
    expect(help).toContain(
      "--yes on the owner's yes, run 'git init' outside a repository and install both harness trees",
    );
    expect(help).not.toContain("accept defaults");
  });

  it("J-250 S1 tidy takes the start of a change's id, and never a path", () => {
    expect(parseArgs(["tidy", "--change", "2026-11-06-ret"], "1.2.3").kind).toBe("run");
    expect(parseArgs(["tidy", "--change", "2026-11-06"], "1.2.3").kind).toBe("run");
    expect(parseArgs(["tidy", "--change", "../.."], "1.2.3").kind).toBe("usage-error");
  });

  it("J-84 S2 tidy's help says it runs at every change's close, whatever its mode", () => {
    const invocation = parseArgs(["tidy", "--help"], "1.2.3");
    if (invocation.kind !== "help") throw new Error("help expected");
    expect(invocation.text.replace(/\s+/g, " ")).toContain(
      "Remove the working files of done and dropped changes from the store's local folder; run it at every change's close, whatever its mode",
    );
  });
});

describe("J-251 init's install flags", () => {
  it("parses --personal and --team into the request's install", () => {
    const personal = parseArgs(["init", "--personal", "--yes"], "1.2.3");
    expect(personal.kind === "run" && personal.request.install).toBe("personal");
    const team = parseArgs(["init", "--team"], "1.2.3");
    expect(team.kind === "run" && team.request.install).toBe("team");
    const plain = parseArgs(["init", "--yes"], "1.2.3");
    expect(plain.kind === "run" && plain.request.install).toBeUndefined();
  });

  it("refuses both flags at once, and --team with --targets", () => {
    expect(parseArgs(["init", "--personal", "--team"], "1.2.3")).toEqual({
      kind: "usage-error",
      message: "init takes --personal or --team, not both",
    });
    expect(parseArgs(["init", "--team", "--targets", "codex"], "1.2.3")).toEqual({
      kind: "usage-error",
      message: "init --team keeps the targets .greenline.json names; give --team alone",
    });
  });
});

describe("J-281 init's --force-managed-all", () => {
  it("parses --force-managed-all on init into the request, beside --force-managed's paths", () => {
    const all = parseArgs(["init", "--yes", "--force-managed-all"], "1.2.3");
    expect(all.kind === "run" && all.request.forceManagedAll).toBe(true);
    expect(all.kind === "run" && all.request.forceManaged).toEqual([]);
    const plain = parseArgs(["init", "--yes", "--force-managed", "AGENTS.md"], "1.2.3");
    expect(plain.kind === "run" && plain.request.forceManagedAll).toBeUndefined();
    expect(plain.kind === "run" && plain.request.forceManaged).toEqual(["AGENTS.md"]);
  });

  it("takes it on init alone: sync refuses it, and init --team refuses it", () => {
    expect(parseArgs(["sync", "--force-managed-all"], "1.2.3").kind).toBe("usage-error");
    expect(parseArgs(["init", "--team", "--force-managed-all"], "1.2.3")).toEqual({
      kind: "usage-error",
      message:
        "init --team takes each path it may overwrite by --force-managed <path>; --force-managed-all is init's for a fresh install",
    });
  });
});
