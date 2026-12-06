import { describe, expect, it } from "vitest";
import {
  commitsOfChanges,
  deletedRecords,
  unclaimedCommits,
  type GitHistory,
  type LoggedCommit,
  type PathStatus,
} from "../../src/core/change-history.ts";

const P = "2026-10-04-plan-login";
const T1 = "2026-10-04-ticket-form";
const T2 = "2026-10-04-ticket-api";

function commit(
  hash: string,
  parents: readonly string[],
  paths: readonly (readonly [PathStatus, string])[] = [],
  changes: readonly string[] = [],
): LoggedCommit {
  return { hash, parents, changes, paths: paths.map(([status, path]) => ({ status, path })) };
}

function read(commits: readonly LoggedCommit[]): GitHistory {
  return { kind: "read", head: commits[0]?.hash, commits };
}

const none: ReadonlySet<string> = new Set();

describe("a change's commits", () => {
  it("J-249 a commit belongs to a change by its trailer alone, since no record rides in a code commit", () => {
    const history = read([
      commit("c3", ["c2"], [["M", "src/a.ts"]], [T1]),
      commit("c2", ["c1"], [["M", "src/b.ts"]]),
      commit("c1", [], [["A", "README.md"]]),
    ]);
    expect(commitsOfChanges(history, [T1]).get(T1)).toEqual({
      kind: "known",
      commits: [{ hash: "c3", shared: false }],
      files: ["src/a.ts"],
    });
  });

  it("S5 a squash that carries two trailers is shared and both changes keep it", () => {
    const answers = commitsOfChanges(read([commit("s1", [], [["M", "src/x.ts"]], [T1, T2])]), [
      T1,
      T2,
    ]);
    for (const id of [T1, T2])
      expect(answers.get(id)).toEqual({
        kind: "known",
        commits: [{ hash: "s1", shared: true }],
        files: ["src/x.ts"],
      });
  });

  it("S5 a commit shared with a change whose record is gone is still marked shared", () => {
    const history = read([commit("c1", [], [["M", "src/x.ts"]], [T1, "2026-10-01-dropped"])]);
    expect(commitsOfChanges(history, [T1]).get(T1)).toEqual({
      kind: "known",
      commits: [{ hash: "c1", shared: true }],
      files: ["src/x.ts"],
    });
  });

  it("S5 the ledger's earlier formats name no change", () => {
    const history = read([
      commit(
        "c1",
        [],
        [
          ["M", ".greenline/ledger/README.md"],
          ["A", "ledger/records/2026-10-04-x.json"],
          ["A", "ledger/receipts/r.json"],
          ["A", "src/z.ts"],
        ],
      ),
    ]);
    expect(commitsOfChanges(history, ["README", "records", "receipts"])).toEqual(
      new Map([
        ["README", { kind: "known", commits: [], files: [] }],
        ["records", { kind: "known", commits: [], files: [] }],
        ["receipts", { kind: "known", commits: [], files: [] }],
      ]),
    );
    expect(unclaimedCommits(history, none)).toEqual({ kind: "known", items: ["c1"] });
  });

  it("J-250 S1 leaves the project's old greenline folder out of a change's files and of the commits no change claims (ruling 26, N-78)", () => {
    const history = read([
      commit("c2", ["c1"], [["M", ".greenline/ledger/2026-10-04-x.md"]]),
      commit(
        "c1",
        [],
        [
          ["M", "src/a.ts"],
          ["A", ".greenline/ledger/2026-10-04-ticket-form.md"],
        ],
        [T1],
      ),
    ]);
    expect(commitsOfChanges(history, [T1]).get(T1)).toEqual({
      kind: "known",
      commits: [{ hash: "c1", shared: false }],
      files: ["src/a.ts"],
    });
    expect(unclaimedCommits(history, none)).toEqual({ kind: "known", items: [] });
  });

  it("S5 a change history never mentions has no commits, and a repository with no commit has none either", () => {
    expect(commitsOfChanges(read([commit("c1", [], [["A", "a"]])]), [T1]).get(T1)).toEqual({
      kind: "known",
      commits: [],
      files: [],
    });
    const empty: GitHistory = { kind: "read", head: undefined, commits: [] };
    expect(commitsOfChanges(empty, [T1]).get(T1)).toEqual({
      kind: "known",
      commits: [],
      files: [],
    });
    expect(unclaimedCommits(empty, none)).toEqual({ kind: "known", items: [] });
  });
});

describe("deleted records, read on the twin (J-249, ruling 20)", () => {
  const record = (id: string): string => `ledger/${id}.md`;

  it("S5 a record history shows as added and later deleted is reported, and one added again is not", () => {
    const history = read([
      commit("c4", ["c3"], [["A", record(T2)]]),
      commit("c3", ["c2"], [["D", record(T2)]]),
      commit("c2", ["c1"], [["D", record(T1)]]),
      commit(
        "c1",
        [],
        [
          ["A", record(T1)],
          ["A", record(T2)],
          ["D", record(P)],
        ],
      ),
    ]);
    expect(deletedRecords(history)).toEqual({ kind: "known", items: [T1] });
  });

  it("S5 deleting a change's folder, not its record, reports nothing", () => {
    const history = read([
      commit("c2", ["c1"], [["D", `ledger/${T1}/report.md`]]),
      commit(
        "c1",
        [],
        [
          ["A", record(T1)],
          ["A", `ledger/${T1}/report.md`],
        ],
      ),
    ]);
    expect(deletedRecords(history)).toEqual({ kind: "known", items: [] });
  });
});

describe("commits that belong to no change", () => {
  it("S5 only first-parent commits that are not merges, touch code and claim no change are listed", () => {
    const history = read([
      // A merge is never listed, even one whose reader gave it paths.
      commit("m1", ["c4", "side1"], [["A", "src/merged.ts"]]),
      commit("side1", ["c3"], [["A", "src/side.ts"]]),
      commit("c4", ["c3"], [["M", ".greenline.json"]]),
      commit("c3", ["c2"], [["M", "src/claimed.ts"]], [T1]),
      commit("c2", ["c1"], [["M", "src/free.ts"]]),
      commit("c1", [], [["A", "src/first.ts"]]),
    ]);
    expect(unclaimedCommits(history, none)).toEqual({ kind: "known", items: ["c2", "c1"] });
  });

  it("S5 a commit that touches only files greenline installed belongs to no change and is not listed", () => {
    const history = read([
      commit(
        "c2",
        ["c1"],
        [
          ["M", "AGENTS.md"],
          ["M", ".claude/skills/review/SKILL.md"],
        ],
      ),
      commit(
        "c1",
        [],
        [
          ["M", "AGENTS.md"],
          ["A", "src/own.ts"],
        ],
      ),
    ]);
    const installed = new Set(["AGENTS.md", ".claude/skills/review/SKILL.md"]);
    expect(unclaimedCommits(history, installed)).toEqual({ kind: "known", items: ["c1"] });
  });
});

describe("history that cannot say", () => {
  it("S5 a shallow clone, a missing git, a directory that is not a repository and an unfinished log answer unknown, never no commits", () => {
    for (const why of ["shallow", "no-git", "not-a-repository", "unreadable"] as const) {
      const history: GitHistory = { kind: "unknown", why, detail: "d" };
      expect(commitsOfChanges(history, [T1, T2])).toEqual(
        new Map([
          [T1, { kind: "unknown", why }],
          [T2, { kind: "unknown", why }],
        ]),
      );
      expect(deletedRecords(history)).toEqual({ kind: "unknown", why });
      expect(unclaimedCommits(history, none)).toEqual({ kind: "unknown", why });
    }
  });
});
