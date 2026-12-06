import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonValue } from "../../../src/core/contract.ts";
import { runCli } from "../../../src/shell/cli/runner.ts";
import { atlasDocumentAddress } from "../../../src/shell/inspect/app/addresses.ts";
import {
  addressesOf,
  exportInspector,
  scratchBranches,
  withoutHeldIds,
  withoutMachinePaths,
} from "../../../src/shell/inspect/export.ts";
import { exportPages } from "../../../src/shell/inspect/serve.ts";
import { folderTwinOf, recordsHere, refValueOf, storeRefsUnder } from "../../../src/shell/store.ts";
import { branchesOf, on } from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";
import {
  BEXLEY,
  DRAFT,
  LIMITS,
  MARKERS,
  peopleWorld,
  QUOTA,
  SEARCH,
  type PeopleWorld,
} from "./people-fixture.ts";

/**
 * The static export (J-256, ruling 9): `greenline inspect --export
 * <folder>` writes Ann's twin as last saved as read-only pages. A scan of
 * every file it wrote finds no record without its owner's yes, no unsaved
 * edit, nothing of the store's local folder, no personal setting, no path
 * of this machine and nothing of another person, by a marker planted in
 * each; the pages carry their documents and the client inline, open from
 * the folder with no server, and offer no save, sync, capture or pick, as
 * their policy admits no request and no form. A folder that holds a file
 * the export did not write is refused, and nothing is sent.
 */

const dirs: string[] = [];
let space: PeopleWorld;
let folder: string;
let files: ReadonlyMap<string, string>;
let artifactsBefore: ReadonlyMap<string, string>;
let artifacts: string;

/** A client app's stand-in, which the page carries inline. */
const CLIENT = 'document.getElementById("app").textContent = "the app";';

/** Every file under a folder, by its path, as text. */
function filesOf(root: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const walk = (at: string, prefix: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`);
      else found.set(`${prefix}${entry.name}`, readFileSync(path, "utf8"));
    }
  };
  walk(root, "");
  return found;
}

beforeAll(() => {
  space = peopleWorld(dirs);
  artifacts = join(space.dir, "code-greenline.git");
  artifactsBefore = branchesOf(artifacts);
  folder = join(mkdtempSync(join(tmpdir(), "greenline-export-test-")), "site");
  dirs.push(join(folder, ".."));
  const outcome = on(space.ann, () =>
    exportInspector(space.ann.root, space.env(space.ann), folder, CLIENT),
  );
  if (outcome.kind !== "written") throw new Error(outcome.reason);
  files = filesOf(folder);
}, 240_000);

afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The documents the page carries, by their address. */
function carried(): Readonly<Record<string, JsonValue>> {
  const page = files.get("index.html") ?? "";
  const block = /<script type="application\/json" id="greenline-export">([\s\S]*?)<\/script>/.exec(
    page,
  )?.[1];
  if (block === undefined) throw new Error("no documents in the page");
  return z.record(z.string(), z.json()).parse(JSON.parse(block));
}

describe("J-256 S1 the static export holds what a send would carry (ruling 9)", () => {
  it("writes the page and its note, the documents of the twin as last saved, the records with their yes", () => {
    expect([...files.keys()].sort()).toEqual([".greenline-export.json", "index.html"]);
    const documents = carried();
    expect(Object.keys(documents)).toEqual(
      expect.arrayContaining([
        "/api/changes",
        "/api/bindings",
        `/api/changes/${LIMITS}`,
        `/api/changes/${SEARCH}`,
      ]),
    );
    const listed = z
      .object({ changes: z.array(z.object({ id: z.string() }).loose()) })
      .loose()
      .parse(documents["/api/changes"]);
    expect(listed.changes.map((change) => change.id)).toEqual(
      expect.arrayContaining([LIMITS, SEARCH]),
    );
    // The list states what the pages state: each change's commits counted as its own page counts them (the overseer's look).
    const counted = z
      .object({
        changes: z.array(
          z
            .object({
              id: z.string(),
              commits: z.number().nullable(),
              lastAt: z.string().nullable(),
            })
            .loose(),
        ),
      })
      .loose()
      .parse(documents["/api/changes"]);
    for (const id of [LIMITS, SEARCH]) {
      const page = z
        .object({ commits: z.array(z.unknown()) })
        .loose()
        .parse(documents[`/api/changes/${id}/commits`]);
      const row = counted.changes.find((change) => change.id === id);
      expect(page.commits.length, id).toBeGreaterThan(0);
      expect(row?.commits, id).toBe(page.commits.length);
      expect(row?.lastAt, id).not.toBeNull();
    }
    // The desk carries no item of greenline's health, which the scratch home's status gave (the overseer's look).
    const desk = z
      .object({ care: z.array(z.object({ kind: z.string() }).loose()) })
      .loose()
      .parse(documents["/api/desk"]);
    expect(desk.care.map((item) => item.kind)).not.toContain("errors");
    expect(desk.care.map((item) => item.kind)).not.toContain("warnings");
    // The record with no owner's yes is held back, as a send holds it.
    expect(listed.changes.map((change) => change.id)).not.toContain(DRAFT);
    // The people, the practice, the settings and the interface stay with the viewer.
    for (const address of [
      "/api/people",
      "/api/settings",
      "/api/practice",
      "/api/interface",
      "/api/picture",
    ])
      expect(Object.keys(documents)).not.toContain(address);
  });

  it("finds no marker of a record with no yes, an unsaved edit, the local folder, a personal setting, a path of this machine or another person", () => {
    const here = recordsHere(space.ann.root);
    const forbidden = [
      MARKERS.noYes,
      MARKERS.unsaved,
      MARKERS.local,
      MARKERS.personal,
      MARKERS.another,
      DRAFT,
      QUOTA,
      BEXLEY.name,
      BEXLEY.handle,
      BEXLEY.branch,
      "Cal Moss",
      "old-export",
      space.ann.root,
      space.ann.home,
      space.dir,
      homedir(),
      ...(here === undefined ? [] : [here.store, here.folder]),
    ];
    for (const [path, text] of files)
      for (const marker of forbidden)
        expect(text.includes(marker), `${path} holds ${marker}`).toBe(false);
  });

  it("opens with no server and offers no save, sync, capture or pick: its policy admits no request and no form", () => {
    const page = files.get("index.html") ?? "";
    expect(page).toContain('data-export="static"');
    const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page)?.[1] ?? "";
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("frame-src 'none'");
    expect(policy).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/);
    // The client runs inline, so the page opens from its folder; it loads no script from anywhere.
    expect(page).toContain(`<script>${CLIENT}</script>`);
    expect(page).not.toMatch(/<script[^>]+src=/);
  });

  it("sends nothing", () => {
    expect(branchesOf(artifacts)).toEqual(artifactsBefore);
  });
});

describe("J-256 S1 the export's folder", () => {
  it("refuses a folder that holds a file the export did not write, and writes nothing", () => {
    const taken = mkdtempSync(join(tmpdir(), "greenline-export-taken-"));
    dirs.push(taken);
    writeFileSync(join(taken, "notes.txt"), "mine\n");
    const outcome = on(space.ann, () =>
      exportInspector(space.ann.root, space.env(space.ann), taken, CLIENT),
    );
    expect(outcome).toEqual({
      kind: "refused",
      reason: `${taken} holds notes.txt, which no export wrote; give an empty folder or one an export wrote`,
    });
    expect(readdirSync(taken)).toEqual(["notes.txt"]);
  });

  it("writes again into a folder an export wrote", () => {
    const outcome = on(space.ann, () =>
      exportInspector(space.ann.root, space.env(space.ann), folder, CLIENT),
    );
    expect(outcome.kind).toBe("written");
  });

  it("refuses a folder inside the repository reached through a link, though the folder does not stand yet", () => {
    const link = join(mkdtempSync(join(tmpdir(), "greenline-export-link-")), "code");
    dirs.push(join(link, ".."));
    symlinkSync(space.ann.root, link);
    const outcome = on(space.ann, () =>
      exportInspector(space.ann.root, space.env(space.ann), join(link, "site"), CLIENT),
    );
    expect(outcome.kind).toBe("refused");
    expect(existsSync(join(space.ann.root, "site"))).toBe(false);
  });

  it("refuses a folder inside the repository named `..site`, through a link that leads nowhere yet, and in another case where the volume ignores case", () => {
    const refused = (target: string): void => {
      const outcome = on(space.ann, () =>
        exportInspector(space.ann.root, space.env(space.ann), target, CLIENT),
      );
      expect(outcome.kind, target).toBe("refused");
    };
    refused(join(space.ann.root, "..site"));
    expect(existsSync(join(space.ann.root, "..site"))).toBe(false);
    const dangling = join(mkdtempSync(join(tmpdir(), "greenline-export-dangling-")), "out");
    dirs.push(join(dangling, ".."));
    symlinkSync(join(space.ann.root, "not-yet"), dangling);
    refused(dangling);
    refused(join(dangling, "site"));
    expect(existsSync(join(space.ann.root, "not-yet"))).toBe(false);
    // A volume that ignores case reads the repository by another spelling too; one that does not holds another folder.
    const spelled = space.ann.root.toUpperCase();
    if (spelled !== space.ann.root && existsSync(spelled)) refused(join(spelled, "site"));
  });

  it("writes a path of this machine as words in every spelling a document holds it", () => {
    const path = "/Users/o'brien/R&D shelf";
    const text = JSON.stringify({
      plain: `built in ${path}/a`,
      html: `<p>built in /Users/o&#39;brien/R&amp;D shelf/a</p>`,
      link: `file://${encodeURI(path)}/a`,
    });
    const written = withoutMachinePaths(text, [path]);
    expect(written).not.toContain("brien");
    expect(written.split("a folder on the exporting machine")).toHaveLength(4);
  });

  it("reads a scratch store of two branches alone: this twin at the tip it read, and main", () => {
    const here = on(space.ann, () => recordsHere(space.ann.root));
    if (here === undefined) throw new Error("Ann's checkout has no records folder");
    const twin = folderTwinOf(here.store, here.name) ?? "";
    // Ann's store holds more twins than this checkout's: the landed branch's and the holding twin.
    const all = [...storeRefsUnder(here.store, "refs/heads/")].map(([ref]) => ref);
    expect(all.length).toBeGreaterThan(2);
    // A tip read before a later save stands, whatever the branch holds at the copy.
    const read = "0123456789abcdef0123456789abcdef01234567";
    expect(scratchBranches(here.store, twin, read)).toBe(
      `create refs/heads/${twin} ${read}\ncreate refs/heads/main ${refValueOf(here.store, "refs/heads/main") ?? ""}\n`,
    );
  });

  it("carries a document under a folder at the address the page asks for it", () => {
    const atlas = {
      subsystems: { items: [] },
      documents: { items: [{ path: "docs/guide/a b.md" }, { path: "README.md" }] },
    };
    const carried = addressesOf((address) => (address === "/api/atlas" ? atlas : undefined));
    expect(carried).toEqual(
      expect.arrayContaining([
        atlasDocumentAddress("docs/guide/a b.md"),
        atlasDocumentAddress("README.md"),
      ]),
    );
    expect(atlasDocumentAddress("docs/guide/a b.md")).toBe(
      "/api/atlas/documents/docs/guide/a%20b.md",
    );
  });

  it("writes a held-back id as words only where it stands whole, never inside a longer id it keeps", () => {
    const text = JSON.stringify({
      held: "2026-10-24-auth",
      kept: "2026-10-24-auth-limits",
      address: "/api/changes/2026-10-24-auth",
      keptAddress: "/api/changes/2026-10-24-auth-limits/code",
      source: "ledger%2F2026-10-24-auth.md",
      keptSource: "ledger%2F2026-10-24-auth-limits.md",
      line: "the plan\n2026-10-24-auth is held",
      tab: "\t2026-10-24-auth",
      emphasis: "_2026-10-24-auth_ and notes_2026-10-24-auth.md",
    });
    expect(JSON.parse(withoutHeldIds(text, ["2026-10-24-auth"]))).toEqual({
      held: "a record this export holds back",
      kept: "2026-10-24-auth-limits",
      address: "/api/changes/a record this export holds back",
      keptAddress: "/api/changes/2026-10-24-auth-limits/code",
      source: "ledger%2Fa record this export holds back.md",
      keptSource: "ledger%2F2026-10-24-auth-limits.md",
      line: "the plan\na record this export holds back is held",
      tab: "\ta record this export holds back",
      emphasis: "_a record this export holds back_ and notes_a record this export holds back.md",
    });
  });

  it("refuses a folder inside the repository or the greenline home", () => {
    const inside = join(space.ann.root, "site");
    const outcome = on(space.ann, () =>
      exportInspector(space.ann.root, space.env(space.ann), inside, CLIENT),
    );
    expect(outcome.kind).toBe("refused");
    expect(existsSync(inside)).toBe(false);
  });

  it("is greenline inspect --export <folder>, refused with why where the client is not built", () => {
    const empty = join(mkdtempSync(join(tmpdir(), "greenline-export-cli-")), "out");
    dirs.push(join(empty, ".."));
    const writer = new RecordingWriter();
    const code = on(space.ann, () =>
      exportPages(empty, writer.writer, space.env(space.ann), undefined),
    );
    expect(code).toBe(1);
    expect(writer.err).toBe(
      "greenline inspect --export: the viewer's client is not built in this checkout: run pnpm build first; nothing was written\n",
    );
    const written = new RecordingWriter();
    expect(
      on(space.ann, () => exportPages(empty, written.writer, space.env(space.ann), CLIENT)),
    ).toBe(0);
    expect(written.out).toMatch(
      /^greenline inspect --export: wrote .+index\.html, \d+ documents of this checkout's twin as last saved, \d+ records with their owner's yes, 1 held back without one; open it from the folder, nothing was sent\n$/,
    );
    // The flag reaches the export through the CLI's own parser.
    mkdirSync(join(empty, "..", "parsed"));
    const parsed = new RecordingWriter();
    const ran = on(space.ann, () =>
      runCli(
        ["inspect", "--export", join(empty, "..", "parsed")],
        parsed.writer,
        "0.0.0-test",
        space.env(space.ann),
      ),
    );
    expect(ran, parsed.err).toBe(1);
    expect(parsed.err).toContain("greenline inspect --export: the viewer's client is not built");
  });
});
