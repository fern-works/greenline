/** The store's pure half (J-246, J-248, J-250): every place of a project, the home and a store, named once. */
import { describe, expect, it } from "vitest";
import {
  ARTIFACTS,
  CHANGE_ID,
  CHANGE_ID_SOURCE,
  HOME,
  GUIDES,
  HOME_FOLDER,
  PROJECT_WORKING,
  SKILL_ROOTS,
  STORE,
  STORE_FOLDER,
  PROJECT_RECORDS,
  RECORDS,
  checkoutName,
  guidePlace,
  placePattern,
  recordsPattern,
  storeName,
  twinOf,
  holdingTwin,
} from "../../src/core/store.ts";

describe("STORE", () => {
  it("J-250 S1 names a project's places: the settings file, the old folder refused, and dsh's wiring; no greenline folder stands in the project", () => {
    expect(STORE).toEqual({
      settings: ".greenline.json",
      folder: ".greenline",
      dshHooks: ".dsh/hooks/greenline.json",
    });
  });

  it("J-250 S1 names the guides and the notices in the roster's folder of each harness's tree", () => {
    expect(SKILL_ROOTS).toEqual({ "claude-code": ".claude/skills", codex: ".agents/skills" });
    expect(GUIDES).toEqual({
      work: "WORK.md",
      ledger: "LEDGER.md",
      notices: "THIRD_PARTY_NOTICES.md",
    });
    expect(guidePlace("claude-code", "ledger")).toBe(".claude/skills/LEDGER.md");
    expect(guidePlace("codex", "work")).toBe(".agents/skills/WORK.md");
  });

  it("names a records folder's places as paths in the folder (J-249, ruling 18), and the old places the guard refuses", () => {
    expect(RECORDS).toEqual({
      ledger: "ledger",
      receipts: "ledger/receipts",
      discussions: "ledger/discussions",
      interface: "ledger/interface",
      plans: "plans",
      visuals: "visuals",
      decisions: "DECISIONS.md",
      policyChanges: "policy-changes.json",
    });
    // The old places, which the before-write guard refuses and names the right folder for.
    expect(PROJECT_RECORDS).toEqual([
      ".greenline/ledger",
      ".greenline/plans",
      ".greenline/visuals",
    ]);
    expect(PROJECT_WORKING).toBe(".greenline/tmp");
  });

  it("holds no manifest or lock in the project", () => {
    expect(Object.values(STORE).some((place) => /manifest|lock\.json/.test(place))).toBe(false);
  });
});

describe("the home and a store", () => {
  it("names the home's places from the home, and a store's from its folder (N-77, section 5)", () => {
    expect(HOME_FOLDER).toBe(".greenline");
    expect(HOME).toEqual({ stores: "stores", settings: "settings.json", hooks: "hooks" });
    expect(STORE_FOLDER).toEqual({
      repository: "repo.git",
      records: "records",
      local: "local",
      index: "local/index",
      lock: "local/writer.lock",
      derived: "local/derived",
      holders: "local/derived/holders.json",
      bindings: "local/derived/bindings",
      binder: "local/binder",
      others: "local/derived/others.json",
      told: "local/derived/told",
      unmerged: "local/derived/unmerged.json",
      taken: "local/derived/taken.json",
      followed: "local/followed",
      released: "local/released",
      holding: "local/holding",
      bases: "local/bases",
      checkouts: "local/checkouts.json",
      events: "local/events.jsonl",
      aside: "local/aside",
      locks: "local/locks",
      pairing: "local/pairing.json",
      work: "local/work",
      sessions: "local/sessions",
      practices: "local/practices",
      skillLoads: "local/skill-loads",
      calls: "local/calls",
      inspectAddress: "local/inspect",
      workspaceLock: "local/workspace.lock",
      transport: "local/transport.json",
      transportLock: "local/transport.lock",
      transportAgain: "local/transport.again",
      redacted: "local/redacted.json",
      sharing: "local/sharing.json",
    });
    expect(ARTIFACTS).toEqual({ pairing: "pairing.json", format: "format", locks: "locks" });
  });

  it("names a store from the project's folder and the signature's first twelve characters", () => {
    const signature = "0123456789abcdef0123456789abcdef01234567";
    expect(storeName("shelf", signature)).toBe("shelf-0123456789ab");
    expect(storeName("My Project", signature)).toBe("my-project-0123456789ab");
    expect(storeName(".hidden", signature)).toBe("hidden-0123456789ab");
    expect(storeName("...", signature)).toBe("project-0123456789ab");
  });
});

describe("placePattern", () => {
  it("escapes a place for a regular expression, so its dots match only dots", () => {
    const settings = new RegExp(`^${placePattern("settings")}$`);
    expect(placePattern("folder")).toBe(String.raw`\.greenline`);
    expect(placePattern("settings")).toBe(String.raw`\.greenline\.json`);
    expect(settings.test(".greenline.json")).toBe(true);
    expect(settings.test("xgreenline.json")).toBe(false);
    expect(recordsPattern("decisions")).toBe(String.raw`DECISIONS\.md`);
  });
});

describe("a checkout's name and its twin (J-249, rulings 11 and 13)", () => {
  it("names a checkout from its folder made safe for a ref and four characters", () => {
    expect(checkoutName("Book Shelf", "ab12")).toBe("book-shelf-ab12");
    expect(checkoutName("..x.lock", "ab12")).toBe("x-ab12");
    expect(checkoutName("...", "ab12")).toBe("checkout-ab12");
  });

  it("gives main to the default branch, twin/<branch> to any other and a holding twin to no branch", () => {
    expect(twinOf({ kind: "branch", branch: "main" }, true, "c-ab12")).toBe("main");
    expect(twinOf({ kind: "branch", branch: "feature/x" }, false, "c-ab12")).toBe("twin/feature/x");
    expect(twinOf({ kind: "detached", commit: "a".repeat(40) }, false, "c-ab12")).toBe(
      "detached/c-ab12",
    );
  });

  it("names one holding twin for both of its uses, a checkout with no branch and one whose branch's twin is held (J-262, ruling 2)", () => {
    expect(holdingTwin("c-ab12")).toBe("detached/c-ab12");
    expect(twinOf({ kind: "detached", commit: "a".repeat(40) }, false, "c-ab12")).toBe(
      holdingTwin("c-ab12"),
    );
  });
});

describe("the id's pattern", () => {
  it("reads a change's id as a date and a slug, the date's parts captured", () => {
    expect(CHANGE_ID.exec("2026-11-22-rate-limit")?.slice(1, 4)).toEqual(["2026", "11", "22"]);
    for (const refused of [
      "2026-11-22",
      "2026-11-22-",
      "2026-11-22-Rate",
      "26-11-22-a",
      "2026-11-22-a--b",
    ])
      expect(CHANGE_ID.test(refused)).toBe(false);
  });

  it("gives the same id as a source to embed, capturing nothing", () => {
    const inside = new RegExp(`^x/(${CHANGE_ID_SOURCE})/y$`);
    expect(inside.exec("x/2026-11-22-rate-limit/y")?.slice(1)).toEqual(["2026-11-22-rate-limit"]);
    expect(inside.test("x/2026-11-22/y")).toBe(false);
  });

  it("J-250 S1 reads an id ending in the checkout's four characters as it reads one without, the pattern unchanged", () => {
    expect(CHANGE_ID.test("2026-11-22-rate-limit-k3x9")).toBe(true);
    expect(CHANGE_ID.test("2026-11-22-rate-limit")).toBe(true);
  });
});
