import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lastWriters } from "../../../src/shell/others.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { runFetchCli, runSendCli } from "../../../src/shell/cli/remote.ts";
import { startInspector, type InspectorHandle } from "../../../src/shell/inspect/server.ts";
import { recordsHere, refValueOf } from "../../../src/shell/store.ts";
import { readRecords, writeRecords } from "../../helpers/records.ts";
import { runOn } from "../../helpers/remote-acts.ts";
import { git, on, storeGit } from "../../helpers/remote.ts";
import {
  BEXLEY,
  LIMITS,
  MARKERS,
  peopleWorld,
  QUOTA,
  SEARCH,
  shelfRecord,
  type PeopleWorld,
} from "./people-fixture.ts";

/**
 * The viewer on the new layout (J-256, rulings 8 and 10 to 16), through its
 * real seam: the inspector over Ann's checkout in a world of three people
 * and one remote. The contract answers as version 3 and every item carries
 * its author, its branch, its twin with its holder and its binding state;
 * the Bindings view goes from a change's commits to the record commits and
 * back, each of the five states among them and a landed change; the People
 * view shows another person's work as fields alone, a stale claim marked,
 * the handles claimed and a decision not yet told; no answer and no page
 * holds a line of another person's record; the bar's picture is the store's
 * last fetch, and a fetch reaches an open page at its next read; and a save
 * from the viewer is on the twin when it returns, refused with its line by
 * the writer's doors, committing nothing for a settings save, and made with
 * its send's wait named while another's claim holds the twin.
 */

const dirs: string[] = [];
let space: PeopleWorld;
let handle: InspectorHandle;
let before: string | undefined;
const started: (readonly string[])[] = [];

beforeAll(async () => {
  space = peopleWorld(dirs);
  // The server reads Ann's home for every answer, as `greenline inspect` run there would.
  before = process.env["GREENLINE_HOME"];
  process.env["GREENLINE_HOME"] = space.ann.home;
  handle = await startInspector(space.ann.root, space.env(space.ann), 0, undefined, {
    start: (args) => started.push(args),
  });
}, 240_000);

afterAll(async () => {
  await handle.close();
  process.env["GREENLINE_HOME"] = before;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A document of the served contract, by its address under /api/. */
async function read(
  address: string,
): Promise<{ status: number; body: unknown; tag: string | null }> {
  const response = await fetch(`${handle.url}api/${address}`);
  return {
    status: response.status,
    body: await response.json(),
    tag: response.headers.get("etag"),
  };
}

const origin = z.object({
  author: z
    .object({ handle: z.string().nullable(), name: z.string().nullable() })
    .loose()
    .nullable(),
  branch: z.string().nullable(),
  twin: z
    .object({
      name: z.string(),
      holder: z.object({ whose: z.string(), clone: z.string() }).loose(),
    })
    .nullable(),
  binding: z.unknown(),
});
const tally = z.object({
  bound: z.number(),
  late: z.number(),
  guess: z.number(),
  raw: z.number(),
  loose: z.number(),
});

describe("J-256 S1 the contract's four fields on every item (rulings 10 to 12)", () => {
  it("answers as version 3, and a change carries its author, branch, twin and its commits by state", async () => {
    const contract = z.object({ schema: z.string(), version: z.number() }).loose();
    expect(contract.parse((await read("contract")).body)).toMatchObject({
      schema: "greenline.inspect/v3",
      version: 3,
    });
    const listed = z
      .object({ changes: z.array(z.object({ id: z.string(), origin }).loose()) })
      .loose()
      .parse((await read("changes")).body);
    for (const change of listed.changes) expect(change.origin, change.id).toBeDefined();
    const limits = listed.changes.find((change) => change.id === LIMITS);
    expect(limits?.origin.author?.name).toBe("Ann Lee");
    expect(limits?.origin.branch).toBe("feature");
    expect(limits?.origin.twin).toMatchObject({
      name: "twin/feature",
      holder: { whose: "this-checkout", clone: recordsHere(space.ann.root)?.name },
    });
    const binding = z
      .object({ kind: z.literal("change"), counts: tally, landed: z.unknown() })
      .parse(limits?.origin.binding);
    expect(binding.counts).toEqual({ bound: 1, late: 1, guess: 1, raw: 1, loose: 1 });
    expect(binding.landed).toBeNull();
    const search = listed.changes.find((change) => change.id === SEARCH);
    expect(search?.origin.binding).toMatchObject({ kind: "change", landed: { how: "commits" } });
  });

  it("gives each of a change's commits its state and the record commit it is tied to", async () => {
    const commits = z
      .object({
        origin,
        commits: z.array(
          z
            .object({
              hash: z.string(),
              origin: origin.extend({
                binding: z
                  .object({
                    kind: z.literal("commit"),
                    state: z.string(),
                    record: z.string().nullable(),
                  })
                  .nullable(),
              }),
            })
            .loose(),
        ),
      })
      .loose()
      .parse((await read(`changes/${LIMITS}/commits`)).body);
    expect(commits.origin.author?.name).toBe("Ann Lee");
    const states = new Map(commits.commits.map((commit) => [commit.hash, commit.origin.binding]));
    expect(states.get(space.commits.bound)).toMatchObject({ state: "bound" });
    expect(states.get(space.commits.late)).toMatchObject({ state: "late" });
  });

  it("reads an item's author from its last commit on the twin, not recorded where that commit carries no trailer", () => {
    // A twin of two commits: the first by the writer with its trailers, the second by git alone with none.
    const store = mkdtempSync(join(tmpdir(), "greenline-writers-"));
    dirs.push(store);
    const repository = join(store, "repo.git");
    const work = join(store, "work");
    execFileSync("git", ["init", "--quiet", "--bare", repository]);
    execFileSync("git", ["init", "--quiet", work]);
    const commit = (path: string, message: string): void => {
      mkdirSync(join(work, dirname(path)), { recursive: true });
      writeFileSync(join(work, path), `${message}\n`);
      execFileSync("git", ["-C", work, "add", "."]);
      execFileSync("git", [
        "-C",
        work,
        "-c",
        "user.name=git",
        "-c",
        "user.email=g@example.com",
        "commit",
        "--quiet",
        "-m",
        message,
      ]);
    };
    commit("ledger/a.md", "save\n\nGreenline-Handle: ann\nGreenline-Name: Ann Lee");
    commit("ledger/b.md", "save\n\nGreenline-Name: Ann Lee");
    commit("ledger/b.md", "a commit with no trailer");
    execFileSync("git", ["-C", work, "push", "--quiet", repository, "HEAD:refs/heads/twin"]);
    const tip = execFileSync("git", ["--git-dir", repository, "rev-parse", "twin"], {
      encoding: "utf8",
    }).trim();
    const read = lastWriters(store, tip, ["ledger/"], false);
    expect(read.get("ledger/a.md")?.by).toMatchObject({ handle: "ann", name: "Ann Lee" });
    // The newest commit of b names no one: its author is not recorded, never the older commit's.
    expect(read.get("ledger/b.md")?.by).toEqual({});
    // Signed, as another's open change is told, the newest commit with a trailer counts.
    expect(lastWriters(store, tip, ["ledger/"], true).get("ledger/b.md")?.by).toMatchObject({
      name: "Ann Lee",
    });
  });
});

describe("J-256 S1 the Bindings view (ruling 13)", () => {
  it("goes from a change's commits to the record commit each is tied to and back, each state and a landing", async () => {
    const view = z
      .object({
        changes: z.array(
          z.object({
            change: z.object({ id: z.string() }).loose(),
            counts: tally,
            landed: z.object({ how: z.string().nullable() }).loose().nullable(),
            commits: z.array(
              z
                .object({ hash: z.string(), state: z.string(), record: z.string().nullable() })
                .loose(),
            ),
            records: z.array(z.object({ record: z.string(), commits: z.array(z.string()) })),
          }),
        ),
        unmerged: z.array(z.unknown()),
      })
      .loose()
      .parse((await read("bindings")).body);
    const limits = view.changes.find((change) => change.change.id === LIMITS);
    const states = new Map(limits?.commits.map((commit) => [commit.hash, commit]));
    expect(states.get(space.commits.bound)?.state).toBe("bound");
    expect(states.get(space.commits.late)?.state).toBe("late");
    expect(states.get(space.commits.guess)?.state).toBe("guess");
    expect(states.get(space.commits.raw)).toMatchObject({ state: "raw", record: null });
    expect(states.get(space.commits.loose)).toMatchObject({
      state: "loose",
      record: "e".repeat(40),
    });
    // From a record commit back to the code commits tied to it.
    const bound = states.get(space.commits.bound)?.record;
    expect(limits?.records.find((record) => record.record === bound)?.commits).toContain(
      space.commits.bound,
    );
    expect(view.changes.find((change) => change.change.id === SEARCH)?.landed?.how).toBe("commits");
    // Each change and commit of the view carries its four fields too, its author among them.
    const items = z
      .object({
        changes: z.array(
          z.object({ origin, commits: z.array(z.object({ origin }).loose()) }).loose(),
        ),
      })
      .loose()
      .parse((await read("bindings")).body);
    for (const change of items.changes) {
      expect(change.origin.binding).toMatchObject({ kind: "change" });
      for (const commit of change.commits)
        expect(commit.origin.binding).toMatchObject({ kind: "commit" });
    }
    expect(items.changes.find((change) => change.origin.author !== null)?.origin.author?.name).toBe(
      "Ann Lee",
    );
  });
});

describe("J-256 S1 the People view (rulings 8 and 13)", () => {
  it("shows who holds which branch, a stale claim marked, the others' open changes, the handles and a decision not told", async () => {
    const people = z
      .object({
        picture: z.object({ remote: z.boolean(), fetched: z.string().nullable() }),
        you: z.object({ handle: z.string().nullable(), name: z.string().nullable() }).loose(),
        claims: z.array(
          z
            .object({
              branch: z.string(),
              holder: z
                .object({ name: z.string().nullable(), handle: z.string().nullable() })
                .loose(),
              stale: z.boolean(),
              files: z.array(z.string()),
            })
            .loose(),
        ),
        changes: z.array(z.object({ id: z.string(), state: z.string(), origin }).loose()),
        handles: z.array(z.object({ handle: z.string(), yours: z.boolean() }).loose()),
        decisions: z.array(z.object({ entry: z.string() }).loose()),
      })
      .loose()
      .parse((await read("people")).body);
    expect(people.picture.remote).toBe(true);
    expect(people.picture.fetched).not.toBeNull();
    expect(people.you).toMatchObject({ handle: null, name: "Ann Lee" });
    expect(people.claims.find((claim) => claim.branch === BEXLEY.branch)).toMatchObject({
      holder: { name: BEXLEY.name, handle: BEXLEY.handle },
      stale: false,
    });
    expect(people.claims.find((claim) => claim.branch === "old-export")?.stale).toBe(true);
    const quota = people.changes.find((change) => change.id === QUOTA);
    expect(quota).toMatchObject({ state: "open" });
    expect(quota?.origin.author?.handle).toBe(BEXLEY.handle);
    expect(quota?.origin.twin?.holder.whose).toBe("another-person");
    expect(people.handles.map((each) => each.handle)).toContain(BEXLEY.handle);
    expect(people.decisions.map((each) => each.entry)).toContain(
      "- Shelves hold at most 200 items.",
    );
  });

  it("holds no line of another person's record in any answer of the contract or in the page", async () => {
    const addresses = [
      "contract",
      "search",
      "desk",
      "changes",
      "plans",
      "discussions",
      "bindings",
      "people",
      "picture",
      "knowledge",
      "pictures",
      "atlas",
      "practice",
      "roster",
      "settings",
      "interface",
      "catalog",
      `changes/${LIMITS}`,
      `changes/${LIMITS}/commits`,
      `changes/${LIMITS}/checks`,
      `changes/${LIMITS}/source`,
      `changes/${QUOTA}`,
      `changes/${QUOTA}/source`,
    ];
    for (const address of addresses) {
      const text = await (await fetch(`${handle.url}api/${address}`)).text();
      expect(text, address).not.toContain(MARKERS.another);
    }
    // The new documents name no path of this machine: a twin's holder is a person and a clone (ruling 11).
    for (const address of [
      "bindings",
      "people",
      "picture",
      "changes",
      `changes/${LIMITS}/commits`,
    ]) {
      const text = await (await fetch(`${handle.url}api/${address}`)).text();
      for (const path of [space.ann.root, space.ann.home, space.dir])
        expect(text.includes(path), `${address} names ${path}`).toBe(false);
    }
    for (const path of ["/", "/people", "/bindings", `/changes/${QUOTA}`]) {
      const page = await (await fetch(`${handle.url}${path.slice(1)}`)).text();
      expect(page, path).not.toContain(MARKERS.another);
    }
  });
});

describe("J-256 S1 the bar's picture and the cache (ruling 14)", () => {
  it("says the picture's age from the store's last fetch, and a fetch reaches an open page at its next read", async () => {
    const first = await read("people");
    const picture = z.object({
      picture: z.object({ remote: z.boolean(), fetched: z.string().nullable() }),
    });
    expect(picture.parse((await read("picture")).body).picture.remote).toBe(true);
    // Bexley opens another change and sends; Ann's next fetch moves the derived index.
    on(space.bex, () =>
      writeRecords(
        space.bex.root,
        "ledger/2026-11-25-shelf-quota-two.md",
        shelfRecord("2026-11-25-shelf-quota-two", { yes: true }),
      ),
    );
    git(space.bex.root, "switch", "--quiet", BEXLEY.branch);
    expect(runOn(space.bex, runSendCli).code).toBe(0);
    expect(runOn(space.ann, runFetchCli).code).toBe(0);
    const next = await read("people");
    expect(next.tag).not.toBe(first.tag);
  });
});

describe("J-256 S1 a save from the viewer goes to the twin at once (ruling 15)", () => {
  /** The settings' revisions as the page reads them. */
  async function revisions(): Promise<{ readonly manifest: string; readonly decisions: string }> {
    return z
      .object({ revisions: z.object({ manifest: z.string(), decisions: z.string() }).loose() })
      .loose()
      .parse((await read("settings")).body).revisions;
  }

  const twinTip = (): string | undefined => {
    const here = recordsHere(space.ann.root);
    return here === undefined ? undefined : refValueOf(here.store, "refs/heads/twin/feature");
  };

  it("is on this checkout's twin when it returns, and a settings save commits nothing", async () => {
    // The unsaved edit of the record is put back as saved, so the save carries the book alone.
    on(space.ann, () =>
      writeRecords(space.ann.root, `ledger/${LIMITS}.md`, shelfRecord(LIMITS, { yes: true })),
    );
    const tip = twinTip();
    const response = await fetch(`${handle.url}api/policy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        expectedRevision: (await revisions()).decisions,
        body: "# Decisions\n\n- Ann's decision, saved from the viewer.\n",
      }),
    });
    const answer = z
      .object({ twin: z.object({ saved: z.boolean(), lines: z.array(z.string()) }) })
      .loose()
      .parse(await response.json());
    expect(answer.twin.saved).toBe(true);
    expect(answer.twin.lines[0]).toMatch(/^It is saved on twin\/feature as [0-9a-f]{12}\.$/);
    expect(twinTip()).not.toBe(tip);
    expect(storeGit(space.ann, "show", "twin/feature:DECISIONS.md")).toContain(
      "saved from the viewer",
    );
    // The settings save edits .greenline.json in the code's tree and commits nothing.
    const after = twinTip();
    const settings = await fetch(`${handle.url}api/manifest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        expectedRevision: (await revisions()).manifest,
        targets: ["claude-code", "codex"],
      }),
    });
    expect(settings.status).toBe(200);
    expect(
      z
        .object({})
        .loose()
        .parse(await settings.json()),
    ).not.toHaveProperty("twin");
    expect(twinTip()).toBe(after);
    expect(readFileSync(join(space.ann.root, ".greenline.json"), "utf8")).toContain("codex");
  });

  it("shows a refusal of the writer's doors with its line, the file as written", async () => {
    // A record set done with no check and no owner's words, which the writer's doors refuse.
    on(space.ann, () =>
      writeRecords(
        space.ann.root,
        `ledger/${LIMITS}.md`,
        shelfRecord(LIMITS, { yes: true, state: "done" }),
      ),
    );
    const tip = twinTip();
    const response = await fetch(`${handle.url}api/policy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        expectedRevision: (await revisions()).decisions,
        body: "# Decisions\n\n- A second decision, refused with the record.\n",
      }),
    });
    const answer = z
      .object({ twin: z.object({ saved: z.boolean(), lines: z.array(z.string()) }) })
      .loose()
      .parse(await response.json());
    expect(answer.twin.saved).toBe(false);
    expect(answer.twin.lines[0]).toMatch(
      /^The writer did not save it on the twin, and the file stays as written: /,
    );
    expect(twinTip()).toBe(tip);
    expect(on(space.ann, () => readRecords(space.ann.root, "DECISIONS.md"))).toContain(
      "A second decision",
    );
    on(space.ann, () =>
      writeRecords(space.ann.root, `ledger/${LIMITS}.md`, shelfRecord(LIMITS, { yes: true })),
    );
  });

  it("makes a save while another's claim holds the twin, and says that its send waits", async () => {
    // Ann moves to the branch whose twin claim Bexley holds.
    git(space.ann.root, "switch", "--quiet", "-c", BEXLEY.branch);
    writeFileSync(join(space.ann.root, "quota.js"), "export const quota = 1;\n");
    started.length = 0;
    const response = await fetch(`${handle.url}api/policy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        expectedRevision: (await revisions()).decisions,
        body: "# Decisions\n\n- A decision on Bexley's branch.\n",
      }),
    });
    const answer = z
      .object({ twin: z.object({ saved: z.boolean(), lines: z.array(z.string()) }) })
      .loose()
      .parse(await response.json());
    expect(answer.twin.saved).toBe(true);
    expect(answer.twin.lines.join("\n")).toContain(
      `Its send waits for a takeover: ${BEXLEY.handle} (${BEXLEY.name}), from the clone`,
    );
    // The send it owes starts in the background, as the save's does; nothing is refused.
    expect(started).toContainEqual(["send", "--background"]);
  });
});
