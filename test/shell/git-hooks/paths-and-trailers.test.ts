/**
 * A commit's trailers are one change's (J-143 S1). The rules on its paths, another change's file
 * swept in and a finished record beside code, left git with J-249 (ruling 17): no record rides in a
 * code commit.
 */
import { describe, expect, it } from "vitest";
import {
  useShims,
  BRANCH,
  checkout,
  commitFile,
  fixture,
  type Fixture,
  opened,
  record,
  remote,
  saveRecords,
  trailerOf,
  usePath,
} from "./shared.ts";

useShims();

describe("J-143 S1 a commit's trailers are one change's", () => {
  const PLANNING = "2026-10-19-renew-and-late";
  const RENEW = "2026-10-19-renew-once";
  const LATE = "2026-10-19-days-late";

  /** A planning change on its own branch, its two tickets open beside it, its record naming the plan or not, as the run wrote it. */
  function planned(planLine: readonly string[]): Fixture {
    usePath();
    const space = fixture();
    checkout(space, "-b", `greenline/${PLANNING}`);
    space.write(`ledger/${PLANNING}.md`, record(["choice: owner", "state: open", ...planLine]));
    for (const [id, ticket] of [
      [RENEW, "renew-once"],
      [LATE, "days-late"],
    ] as const)
      space.write(
        `ledger/${id}.md`,
        record(["choice: accepted", "state: open", "plan: 2026-10-01-renew", `ticket: ${ticket}`]),
      );
    const open = saveRecords(space);
    expect(open.code, open.err).toBe(0);
    return space;
  }

  for (const [named, planLine] of [
    ["names no plan", []],
    ["names its plan", ["plan: 2026-10-01-renew"]],
  ] as const)
    it(`admits a ticket's own trailer on the planning change's branch whose record ${named}, and refuses two tickets' trailers in one commit`, () => {
      const space = planned(planLine);
      const ticket = commitFile(
        space,
        "shelf.js",
        "renew a loan once",
        "-m",
        `Greenline-Change: ${RENEW}`,
      );
      expect(ticket.code, ticket.err).toBe(0);
      expect(trailerOf(space)).toBe(RENEW);
      const lead = commitFile(
        space,
        "plan.txt",
        "the plan's own",
        "-m",
        `Greenline-Change: ${PLANNING}`,
      );
      expect(lead.code, lead.err).toBe(0);
      expect(trailerOf(space)).toBe(PLANNING);
      const mixed = commitFile(
        space,
        "both.js",
        "both tickets",
        "-m",
        `Greenline-Change: ${RENEW}\nGreenline-Change: ${LATE}`,
      );
      expect(mixed.code).not.toBe(0);
      expect(mixed.err).toContain(`'Greenline-Change: ${RENEW}' and 'Greenline-Change: ${LATE}'`);
      const foreign = commitFile(
        space,
        "z.js",
        "another's",
        "-m",
        "Greenline-Change: 2026-10-19-zz",
      );
      expect(foreign.code).not.toBe(0);
    });

  it("gives a ticket of a plan no record names to no other change's branch", () => {
    const space = planned([]);
    const other = "2026-10-19-other";
    checkout(space, "-b", `greenline/${other}`);
    space.write(`ledger/${other}.md`, record(["choice: accepted", "state: open"]));
    expect(saveRecords(space).code).toBe(0);
    const own = commitFile(space, "o.js", "the other change's own");
    expect(own.code, own.err).toBe(0);
    expect(trailerOf(space)).toBe(other);
    const stray = commitFile(space, "x.js", "a ticket's", "-m", `Greenline-Change: ${RENEW}`);
    expect(stray.code).not.toBe(0);
    expect(stray.err).toContain(`'Greenline-Change: ${RENEW}'`);
  });

  it("reads a declined landing answer as no landing: a push of the branch is refused, naming the answer", () => {
    usePath();
    const space = opened([
      "choice: accepted",
      "state: done",
      'outcome: "The change landed."',
      'landing: "declined: Leave the branch, thanks."',
    ]);
    remote(space);
    const refused = space.git("push", "--quiet", "origin", BRANCH);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(
      `the owner's answer declining the landing, "Leave the branch, thanks.", which lifts no push`,
    );
  });
});
