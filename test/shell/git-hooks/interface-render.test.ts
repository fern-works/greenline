/**
 * An interface change held to the interface check under the opt-in (J-123 S4), and its done
 * waiting for each touched page's render (J-133 S1).
 */
import { utimesSync } from "node:fs";
import { at } from "../../helpers/records.ts";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { factsFileName } from "../../../src/core/facts.ts";
import type { InterfaceCheckFact } from "../../../src/core/interface-check.ts";
import { HOOKS_ON } from "../../../src/core/manifest.ts";
import {
  useShims,
  checkout,
  saveRecords,
  BRANCH,
  fixture,
  type Fixture,
  ID,
  manifest,
  OPEN,
  type Ran,
  record,
  usePath,
  writeFact,
  withSection,
} from "./shared.ts";
import { withPersonalChoices } from "../../helpers/settings.ts";

useShims();

describe("J-123 S4 an interface change is held to the interface check under the opt-in", () => {
  /** The manifest with an interface block, its check opt-in as given. */
  const withInterface = (check: boolean): string => {
    const base: unknown = JSON.parse(manifest());
    return `${JSON.stringify(
      {
        // SAFETY: manifest() writes a JSON object, read back here to add the block.
        ...(base as object),
        interface: {
          roots: ["src"],
          extensions: ["tsx"],
          platform: "web",
          frameworks: ["react"],
          evidence: [],
          confirmed: true,
          check,
        },
      },
      null,
      2,
    )}\n`;
  };

  const close = (space: Fixture, stated: string): Ran => {
    space.write(
      `ledger/${ID}.md`,
      record([
        "choice: accepted",
        "state: done",
        'outcome: "The change landed."',
        `interface: ${stated}`,
      ]),
    );
    return saveRecords(space);
  };

  const opening = (check: boolean): Fixture => {
    const space = fixture({ manifest: withInterface(check) });
    checkout(space, "-b", BRANCH);
    space.write(`ledger/${ID}.md`, OPEN);
    expect(saveRecords(space).code).toBe(0);
    return space;
  };

  it("holds done on a planted floor's red run of the interface check, and lets a green run through", () => {
    usePath();
    const space = opening(true);
    const absent = close(space, '"yes, app"');
    expect(absent.code).not.toBe(0);
    expect(absent.err).toContain(
      "greenline check recorded no run of the declared check 'interface' (greenline check interface)",
    );
    const args = ["greenline", "check", "interface"];
    const red = writeFact(space, args, 1, "10");
    const failing = close(space, '"yes, app"');
    expect(failing.code).not.toBe(0);
    expect(failing.err).toContain(`exited 1 (ledger/${ID}/checks/${red})`);
    writeFact(space, args, 0, "11");
    const closed = close(space, '"yes, app"');
    expect(closed.code, closed.err).toBe(0);
  });

  it("holds nothing more where the opt-in is off or the record says no", () => {
    usePath();
    expect(close(opening(false), '"yes, app"').code).toBe(0);
    expect(close(opening(true), "no").code).toBe(0);
  });
});

describe("J-133 S1 an interface change's done waits for each touched page's render", () => {
  const interfaceManifest = (check: boolean): string =>
    `${withPersonalChoices({
      format: 1,
      targets: ["claude-code"],
      proceed: "none",
      checks: [],
      hooks: HOOKS_ON,
      interface: {
        roots: ["src/app", "src/components"],
        extensions: ["tsx", "css"],
        platform: "web",
        frameworks: ["react"],
        evidence: [],
        confirmed: true,
        check,
      },
    })}\n`;

  /** An interface change on its branch whose commits touched a page and a shared component, an hour ago. */
  const built = (check = true): Fixture => {
    const space = fixture({ manifest: interfaceManifest(check) });
    checkout(space, "-b", BRANCH);
    space.write(
      `ledger/${ID}.md`,
      record(["choice: accepted", "state: open", 'interface: "yes, app"']),
    );
    expect(saveRecords(space).code).toBe(0);
    const hourAgo = new Date(Date.now() - 3_600_000);
    for (const [path, text] of [
      ["src/app/members/page.tsx", "export default function Page() { return null; }\n"],
      ["src/components/table.tsx", "export function Table() { return null; }\n"],
    ] as const) {
      space.write(path, text);
      utimesSync(at(space.root, path), hourAgo, hourAgo);
    }
    space.git("add", ".");
    const work = space.git("commit", "--quiet", "-m", "build the members page");
    expect(work.code, work.err).toBe(0);
    // The declared check's green run, which alone let done through before.
    writeFact(space, ["greenline", "check", "interface"], 0, "10");
    return space;
  };

  /** An interface fact as the check writes it, made the minutes given before now, the render's fields as given. */
  const interfaceFact = (
    space: Fixture,
    minutesAgo: number,
    render: Partial<Pick<InterfaceCheckFact, "address" | "widths" | "browser" | "limit">>,
  ): void => {
    const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    space.write(
      `ledger/${ID}/interface/${factsFileName(at, "abc123")}`,
      `${JSON.stringify(
        {
          generatedBy: "greenline check interface",
          at,
          commit: null,
          paths: ["src/app/members/page.tsx", "src/components/table.tsx"],
          counts: { floor: 0, reflex: 0, waived: 0, finish: 0 },
          findings: [],
          unmeasured: [],
          widths: [],
          pages: ["/members"],
          ...render,
        },
        null,
        2,
      )}\n`,
    );
  };

  const close = (space: Fixture, stated = '"yes, app"', interfaceSection = ""): Ran => {
    space.write(
      `ledger/${ID}.md`,
      // The record links the interface check's runs, as a done record does (J-173 S1).
      `${withSection(
        record([
          "choice: accepted",
          "state: done",
          'outcome: "The change landed."',
          `interface: ${stated}`,
        ]),
        "verify",
        `[interface check](${ID}/interface/)`,
      )}${interfaceSection}`,
    );
    return saveRecords(space);
  };

  const CAPTURED = [1440, 768, 390, 320];

  it("refuses done after the static run alone, naming the page, the shared file and the capture command", () => {
    usePath();
    const space = built();
    interfaceFact(space, 30, {});
    const refused = close(space);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      "no capture and no named browser limit since the files last changed for /members, and a page rendering src/components/table.tsx",
    );
    expect(refused.err).toContain(
      "run greenline check interface --url <address> --path <page> for each page",
    );
    expect(refused.err).toContain("names the limit in its fact's browser field");
    // A render of another page settles the shared file and not the page.
    interfaceFact(space, 20, { address: "/settings", widths: CAPTURED });
    const other = close(space);
    expect(other.code).not.toBe(0);
    expect(other.err).toContain("since the files last changed for /members;");
    interfaceFact(space, 10, { address: "/members/", widths: CAPTURED });
    const closed = close(space);
    expect(closed.code, closed.err).toBe(0);
  });

  it("J-191 S1 holds done on the browser limit the engine named until the record names it in the agent's words, then lets it through", () => {
    usePath();
    const space = built();
    const at = new Date(Date.now() - 10 * 60_000).toISOString();
    interfaceFact(space, 10, {
      address: "/members",
      browser: "the browser could not read http://127.0.0.1:3000/members: Page.navigate timed out",
      limit: {
        cause: "timeout",
        origin: "http://127.0.0.1:3000",
        address: "/members",
        at,
        detail: "Page.navigate timed out",
      },
    });
    const held = close(space);
    expect(held.code).not.toBe(0);
    expect(held.err).toContain(
      "the capture of /members met its limit, the page did not load in time at http://127.0.0.1:3000/members (Page.navigate timed out): name it in the record's ## Interface section as `- limit /members: <what was not captured, in your words>`",
    );
    const closed = close(
      space,
      '"yes, app"',
      "\n## Interface\n\n- limit /members: the members page was not captured; the capture browser timed out, and the page was read in the owner's browser instead\n",
    );
    expect(closed.code, closed.err).toBe(0);
  });

  it("J-191 S1 still holds done where neither a capture nor a limit stands, whatever the record says", () => {
    usePath();
    const space = built();
    interfaceFact(space, 10, {});
    const held = close(space, '"yes, app"', "\n## Interface\n\n- limit /members: not captured\n");
    expect(held.code).not.toBe(0);
    expect(held.err).toContain(
      "no capture and no named browser limit since the files last changed for /members",
    );
  });

  it("never lets a capture made before the page's files last changed through", () => {
    usePath();
    const space = built();
    // Made two hours ago, before the build an hour ago: a redesign's before, say.
    interfaceFact(space, 120, { address: "/members", widths: CAPTURED });
    const refused = close(space);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      "since the files last changed for /members, and a page rendering",
    );
  });

  it("holds nothing more on a change whose record says no, or where the opt-in is off", () => {
    usePath();
    // The record links the check's runs, so its folder holds one, or status names the link missing (GL0405), which the save refuses done on (J-271, ruling 2).
    const ran = (space: Fixture): Fixture => {
      interfaceFact(space, 30, {});
      return space;
    };
    const no = close(ran(built()), "no");
    expect(no.code, no.err).toBe(0);
    const off = close(ran(built(false)));
    expect(off.code, off.err).toBe(0);
  });

  it("J-143 S3 holds done on a class no browser renders until a run names the browser limit for its screen", () => {
    usePath();
    const space = fixture({
      manifest: interfaceManifest(true).replace('"platform": "web"', '"platform": "cross"'),
    });
    checkout(space, "-b", BRANCH);
    space.write(
      `ledger/${ID}.md`,
      record(["choice: accepted", "state: open", 'interface: "yes, app"']),
    );
    expect(saveRecords(space).code).toBe(0);
    const hourAgo = new Date(Date.now() - 3_600_000);
    space.write("src/components/table.tsx", "export function Table() { return null; }\n");
    utimesSync(join(space.root, "src/components/table.tsx"), hourAgo, hourAgo);
    space.git("add", ".");
    expect(space.git("commit", "--quiet", "-m", "build the members table").code).toBe(0);
    writeFact(space, ["greenline", "check", "interface"], 0, "10");
    interfaceFact(space, 30, {});
    const refused = close(space);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("a page rendering src/components/table.tsx");
    expect(refused.err).toContain("greenline check interface --path <screen> for each screen");
    interfaceFact(space, 10, {
      address: "/members",
      browser: "the platform is cross, and no browser renders the screen /members",
      limit: {
        cause: "platform",
        origin: null,
        address: "/members",
        at: new Date(Date.now() - 10 * 60_000).toISOString(),
        detail: "the platform is cross, and no browser renders the screen /members",
      },
    });
    const closed = close(space);
    expect(closed.code, closed.err).toBe(0);
  });
});
