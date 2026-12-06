/**
 * The binding's pure half (J-252; N-77, section 10): the line's form, the
 * record commit's message, and the index's answer to which change a code
 * commit belongs to and in which state, read from the lines alone.
 */
import { describe, expect, it } from "vitest";
import {
  bindingChangesOfMessage,
  bindingFaults,
  bindingIdsOfMessage,
  bindingLineText,
  bindingMessage,
  bindingsPath,
  chainFaults,
  changesOwning,
  changeCommitIds,
  commitChanges,
  commitLines,
  commitState,
  holdsNoCode,
  isBindingsPath,
  landedLine,
  mergeTables,
  openPrepared,
  parseBindingLines,
  recordLine,
  type BindingLine,
  type BindingTable,
  type CodeCommit,
} from "../../src/core/binding.ts";
import { orderTrailerBlock } from "../../src/core/git-hooks.ts";
import * as readers from "../../src/readers/index.ts";

const CHANGE = "2026-11-24-rate-limit-k3x9";
const hex = (digit: string): string => digit.repeat(40);

let count = 0;
function line(fields: Partial<BindingLine> & Pick<BindingLine, "kind">): BindingLine {
  count += 1;
  return {
    v: 1,
    id: count.toString(16).padStart(16, "0"),
    change: CHANGE,
    at: `2026-11-24T10:00:${String(count).padStart(2, "0")}.000Z`,
    by: "binder",
    branch: `greenline/${CHANGE}`,
    tree: null,
    code: null,
    parents: null,
    patch: null,
    commit: null,
    of: null,
    from: null,
    previous: null,
    ...fields,
  };
}

function table(
  lines: readonly BindingLine[],
  records: Record<string, string[]> = {},
): BindingTable {
  const byChange = new Map<string, BindingLine[]>();
  for (const each of lines) byChange.set(each.change, [...(byChange.get(each.change) ?? []), each]);
  return { lines: byChange, records: new Map(Object.entries(records)) };
}

const commit = (hash: string, tree: string, parents: string[], record?: string): CodeCommit => ({
  hash,
  tree,
  parents,
  record,
});

const never = (): boolean => false;

describe("J-252 the binding line and the record commit's message", () => {
  it("reads back what it writes, one line an event, a line that does not read passed over", () => {
    const written = line({
      kind: "prepared",
      tree: hex("a"),
      parents: [hex("b")],
      patch: hex("c"),
    });
    const text = `${bindingLineText(written)}not json\n{"v":2}\n`;
    expect(parseBindingLines(text)).toEqual([written]);
    expect(bindingLineText(written).endsWith("\n")).toBe(true);
    expect(bindingLineText(written).split("\n")).toHaveLength(2);
  });

  it("names each line a record commit appended by its id, kind and change", () => {
    const lines = [line({ kind: "void" }), line({ kind: "prepared" })];
    const message = bindingMessage(lines);
    expect(message.split("\n")[0]).toBe(`bind ${CHANGE}`);
    expect(bindingIdsOfMessage(message)).toEqual(lines.map((each) => each.id));
    expect(bindingChangesOfMessage(message)).toEqual([CHANGE]);
  });

  it("places a change's bindings in its ledger folder, and knows that path from any other", () => {
    expect(bindingsPath(CHANGE)).toBe(`ledger/${CHANGE}/bindings.jsonl`);
    expect(isBindingsPath(bindingsPath(CHANGE))).toBe(true);
    expect(isBindingsPath(`ledger/${CHANGE}.md`)).toBe(false);
    expect(isBindingsPath(`ledger/${CHANGE}/checks/bindings.jsonl`)).toBe(false);
  });

  it("orders the record's trailer between the agent's and the change's, the change's last", () => {
    const message = [
      "feat: add b",
      "",
      `Greenline-Change: ${CHANGE}`,
      `Greenline-Record: ${hex("1")}`,
      "Co-Authored-By: A <a@example.com>",
      "Greenline-Agent: claude-code/opus",
      "",
    ].join("\n");
    expect(orderTrailerBlock(message)).toBe(
      [
        "feat: add b",
        "",
        "Co-Authored-By: A <a@example.com>",
        "Greenline-Agent: claude-code/opus",
        `Greenline-Record: ${hex("1")}`,
        `Greenline-Change: ${CHANGE}`,
        "",
      ].join("\n"),
    );
  });
});

describe("J-252 the index's answer: which change a commit belongs to, and in which state", () => {
  it("binds a commit whose trailer names the record commit of a prepared line with its tree", () => {
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    const known = table([prepared], { [hex("e")]: [prepared.id] });
    const state = commitState(known, commit(hex("c"), hex("a"), [hex("b")], hex("e")), never);
    expect(state).toEqual({ state: "bound", change: CHANGE, line: prepared });
  });

  it("finds raw a commit whose trailer names a record commit of another tree, and a typed change line counts for nothing", () => {
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    const known = table([prepared], { [hex("e")]: [prepared.id] });
    expect(commitState(known, commit(hex("c"), hex("f"), [hex("b")], hex("e")), never).state).toBe(
      "raw",
    );
    expect(commitState(known, commit(hex("d"), hex("9"), [hex("8")]), never).state).toBe("raw");
  });

  it("finds loose a commit naming a record commit the store does not hold, and bound once the record arrives", () => {
    const arriving = commit(hex("c"), hex("a"), [hex("b")], hex("e"));
    expect(commitState(table([]), arriving, never)).toEqual({ state: "loose", record: hex("e") });
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    expect(
      commitState(table([prepared], { [hex("e")]: [prepared.id] }), arriving, () => true).state,
    ).toBe("bound");
  });

  it("binds a commit with no trailer to an open prepared line with its tree and parents, as a personal install's, never to a voided one", () => {
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    const made = commit(hex("c"), hex("a"), [hex("b")]);
    expect(commitState(table([prepared]), made, never).state).toBe("bound");
    expect(
      commitState(table([prepared]), commit(hex("c"), hex("a"), [hex("9")]), never).state,
    ).toBe("raw");
    const voided = line({ kind: "void", of: prepared.id });
    expect(commitState(table([prepared, voided]), made, never).state).toBe("raw");
    expect(openPrepared(table([prepared, voided]))).toEqual([]);
  });

  it("ties a commit by the strongest of the lines that name it: a hand's word over a guess, the latest of equal strength", () => {
    const guess = line({ kind: "guess", commit: hex("c"), tree: hex("a") });
    const other = "2026-11-24-other-k3x9";
    const hand = line({
      kind: "late",
      by: "hand",
      change: other,
      commit: hex("c"),
      tree: hex("a"),
    });
    const tied = commitLines(table([guess, hand]));
    expect(tied.get(hex("c"))?.change).toBe(other);
    const later = line({ kind: "guess", commit: hex("c"), tree: hex("a") });
    expect(commitLines(table([guess, hand, later])).get(hex("c"))?.id).toBe(hand.id);
    expect(commitState(table([guess]), commit(hex("c"), hex("a"), []), never).state).toBe("guess");
    expect(commitState(table([guess, hand]), commit(hex("c"), hex("a"), []), never).state).toBe(
      "late",
    );
  });

  it("holds a bound line to the tree its prepared line named, and lists a change's commits in the order written", () => {
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    const bound = line({ kind: "bound", of: prepared.id, commit: hex("c"), tree: hex("a") });
    const rebound = line({ kind: "rebound", commit: hex("d"), from: hex("c"), tree: hex("7") });
    const known = table([prepared, bound, rebound]);
    expect(commitState(known, commit(hex("c"), hex("a"), [hex("b")]), never)).toEqual({
      state: "bound",
      change: CHANGE,
      line: prepared,
    });
    expect(changeCommitIds(known, CHANGE)).toEqual([hex("c"), hex("d")]);
  });

  it("names each commit whose tree is not the tree its binding named, and none git does not hold, which proves nothing either way", () => {
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    const bound = line({ kind: "bound", of: prepared.id, commit: hex("c"), tree: hex("a") });
    const late = line({ kind: "late", commit: hex("d"), tree: hex("6") });
    const known = table([prepared, bound, late], { [hex("e")]: [prepared.id] });
    const faults = bindingFaults(
      known,
      new Map([
        [hex("c"), hex("f")],
        [hex("d"), undefined],
        [hex("9"), hex("8")],
      ]),
      new Map([[hex("9"), hex("e")]]),
    );
    expect(faults.map((fault) => fault.commit)).toEqual([hex("c"), hex("9")]);
    expect(faults[0]?.reason).toContain("has the tree ffffffffffff");
    expect(faults[1]?.reason).toContain("names the record commit eeeeeeeeeeee");
    expect(
      bindingFaults(
        known,
        new Map([
          [hex("c"), hex("a")],
          [hex("d"), hex("6")],
        ]),
        new Map(),
      ),
    ).toEqual([]);
  });

  it("merges the twins' lines by their ids, each change's in the order written", () => {
    const first = line({ kind: "prepared" });
    const second = line({ kind: "void", of: first.id });
    const merged = mergeTables([table([second, first]), table([first])]);
    expect(merged.lines.get(CHANGE)).toEqual([first, second]);
  });
});

describe("J-252 a guess is labelled and counts for no reader until it is bound by hand", () => {
  it("leaves a guessed commit out of the change's commits and the history's map, and takes it once a hand's line binds it", () => {
    const guess = line({ kind: "guess", commit: hex("c"), tree: hex("a") });
    const guessed = table([guess]);
    expect(changeCommitIds(guessed, CHANGE)).toEqual([]);
    expect(commitChanges(guessed).has(hex("c"))).toBe(false);
    const hand = line({ kind: "late", by: "hand", commit: hex("c"), tree: hex("a") });
    const bound = table([guess, hand]);
    expect(changeCommitIds(bound, CHANGE)).toEqual([hex("c")]);
    expect(commitChanges(bound).get(hex("c"))).toBe(CHANGE);
  });
});

describe("J-252 ruling 20: a binding never crosses a change", () => {
  it("matches a commit by its record or by tree and parents only among the lines of the changes whose branch it is on", () => {
    const other = "2026-11-24-other-k3x9";
    const prepared = line({ kind: "prepared", change: other, tree: hex("a"), parents: [hex("b")] });
    const known = table([prepared], { [hex("e")]: [prepared.id] });
    const mine = { open: new Set([CHANGE]), carried: new Set([CHANGE]) };
    // An open prepared line of another change: a commit with no trailer and its tree and parents is not taken.
    expect(commitState(known, commit(hex("c"), hex("a"), [hex("b")]), never, mine).state).toBe(
      "raw",
    );
    // The same commit's trailer naming the other change's record is no match either.
    expect(
      commitState(known, commit(hex("c"), hex("a"), [hex("b")], hex("e")), never, mine).state,
    ).toBe("raw");
    // Unscoped, as a reader with no branch reads it, the match stands.
    expect(commitState(known, commit(hex("c"), hex("a"), [hex("b")]), never).state).toBe("bound");
    expect(recordLine(known, hex("e"))?.change).toBe(other);
    // A door's scope (ruling 32): the carried record is taken from any change, the tree and parents only for the branch's.
    const door = { open: new Set([CHANGE]) };
    expect(
      commitState(known, commit(hex("c"), hex("a"), [hex("b")], hex("e")), never, door).state,
    ).toBe("bound");
    expect(commitState(known, commit(hex("c"), hex("a"), [hex("b")]), never, door).state).toBe(
      "raw",
    );
  });
});

describe("J-252 ruling 30: a change's own branch", () => {
  it("names each change a prepared line was written on the branch for, and none a command's line names", () => {
    const own = line({ kind: "prepared", branch: "feature" });
    const elsewhere = line({ kind: "prepared", change: "2026-11-24-other-k3x9", branch: "other" });
    const commanded = line({ kind: "bound", change: "2026-11-24-third-k3x9", branch: "feature" });
    const known = table([own, elsewhere, commanded]);
    expect([...changesOwning(known, "feature")]).toEqual([CHANGE]);
    expect([...changesOwning(known, undefined)]).toEqual([]);
  });
});

describe("J-252 ruling 28: each change's lines chain by the line before", () => {
  it("names a line whose previous binding no twin holds, and none where the chain is whole", () => {
    const first = line({ kind: "prepared" });
    const second = line({ kind: "void", of: first.id, previous: first.id });
    expect(chainFaults(table([first, second]))).toEqual([]);
    const lost = line({ kind: "prepared", previous: "0123456789abcdef", commit: null });
    const faults = chainFaults(table([first, lost]));
    expect(faults.map((fault) => fault.commit)).toEqual([lost.id]);
    expect(faults[0]?.reason).toContain("which no twin holds");
  });
});

describe("J-253 ruling 21 the binding lines' reader in greenline/readers", () => {
  it("exports the core's own reader of the lines, the landed kind among them, and adds nothing", () => {
    expect(readers.parseBindingLines).toBe(parseBindingLines);
    expect(readers.mergeTables).toBe(mergeTables);
    expect(readers.commitLines).toBe(commitLines);
    expect(readers.changeCommitIds).toBe(changeCommitIds);
    expect(readers.commitState).toBe(commitState);
    expect(readers.landedLine).toBe(landedLine);
  });

  it("reads a landed line, which ties the landed commit to its change and says how it was found", () => {
    const landed: BindingLine = {
      v: 1,
      id: "0123456789abcdef",
      kind: "landed",
      change: "2026-11-24-loans",
      at: "2026-11-24T12:00:00.000Z",
      by: "finder",
      branch: "main",
      tree: "a".repeat(40),
      code: null,
      parents: ["b".repeat(40)],
      patch: null,
      commit: "c".repeat(40),
      of: null,
      from: null,
      previous: null,
      how: "tree",
    };
    const lines = readers.parseBindingLines(`${JSON.stringify(landed)}\n`);
    expect(lines).toEqual([landed]);
    const table = readers.mergeTables([
      { lines: new Map([["2026-11-24-loans", lines]]), records: new Map() },
    ]);
    expect(readers.landedLine(table, "2026-11-24-loans")?.how).toBe("tree");
    expect(readers.changeCommitIds(table, "2026-11-24-loans")).toEqual(["c".repeat(40)]);
    expect(bindingLineText(lines[0] ?? landed).endsWith(`"how":"tree"}\n`)).toBe(true);
  });
});

describe("J-282 a change with no binding line of code", () => {
  it("reads a change with no line, a void, an aborted commit's prepared line or a records landing as holding no code", () => {
    expect(holdsNoCode(table([]), CHANGE)).toBe(true);
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    expect(holdsNoCode(table([prepared]), CHANGE)).toBe(true);
    const voided = line({ kind: "void", of: prepared.id });
    expect(holdsNoCode(table([prepared, voided]), CHANGE)).toBe(true);
    const landed = line({ kind: "landed", by: "command", branch: "main", how: "records" });
    expect(holdsNoCode(table([landed]), CHANGE)).toBe(true);
  });

  it("reads a bound commit, a late one and a guess as code", () => {
    const prepared = line({ kind: "prepared", tree: hex("a"), parents: [hex("b")] });
    const bound = line({ kind: "bound", of: prepared.id, commit: hex("c"), tree: hex("a") });
    expect(holdsNoCode(table([prepared, bound]), CHANGE)).toBe(false);
    expect(
      holdsNoCode(table([line({ kind: "late", by: "command", commit: hex("d") })]), CHANGE),
    ).toBe(false);
    expect(
      holdsNoCode(table([line({ kind: "guess", by: "command", commit: hex("e") })]), CHANGE),
    ).toBe(false);
  });
});
