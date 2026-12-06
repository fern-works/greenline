/**
 * A ticket's open with no further wait (J-285, rulings 2, 3 and 5; the run
 * j279c-planned-work, finding 1): the sentences the plan and anticipate
 * references pages give an agent, read from the corpus as it ships, the
 * keepers their recipes name for them, and the ledger's entries that record
 * the change.
 */
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { corpusPage } from "./skill-text.ts";

const repository = join(import.meta.dirname, "..", "..");
const plan = corpusPage(repository, "skills/plan/references/greenline.md");
const anticipate = corpusPage(repository, "skills/anticipate/references/greenline.md");

const keeper = z.looseObject({
  promise: z.string(),
  page: z.string(),
  kind: z.string(),
  where: z.string().optional(),
  oracle: z.string().optional(),
});
const recipe = z.looseObject({ keepers: z.array(keeper) });

function keepersOf(skill: string): readonly z.infer<typeof keeper>[] {
  const path = join(repository, "corpus", "recipes", `${skill}.json`);
  return recipe.parse(JSON.parse(readFileSync(path, "utf8"))).keepers;
}

describe("J-285 a ready ticket opens with no wait, and a premise review's edit to a mode goes back", () => {
  it("the plan page names the status's line and the turn's opening as holding the open with no wait", () => {
    expect(plan).toContain(
      "A ticket then opens under its approved mode, or one the owner names as it opens, with no further wait, on the planning change's branch: while the list is complete and the planning change unfinished, `greenline status` and the turn's opening name each ready ticket as opening so, and the owner's approval of the list is its yes.",
    );
  });

  it("the plan and anticipate pages say one rule on a premise review's edit to an approved ticket", () => {
    expect(plan).toContain(
      "A premise review's finding that changes an approved ticket's mode goes back to the owner, as a change to the list they approved; one that changes only a ticket's order or its words is written into `tickets.md`, and the list stays approved.",
    );
    expect(anticipate).toContain(
      "Where the work splits, a finding that changes an approved ticket's mode goes back to the owner, who approved each mode with the list; one that changes only a ticket's order or its words is written into `tickets.md` and recorded in the section, and the list stays approved.",
    );
  });

  it("the plan's recipe keeps the open by the status's ready line, and both recipes name the premise review's rule a prose gap with its scenario", () => {
    const planKeepers = keepersOf("plan");
    expect(planKeepers).toContainEqual(
      expect.objectContaining({
        page: "references/greenline.md",
        kind: "fact",
        where: "opens under its approved mode, <mode>, with no further wait",
        cost: "free",
        oracle: "Planned work",
      }),
    );
    for (const skill of ["plan", "anticipate"])
      expect(
        keepersOf(skill).filter(
          (entry) =>
            entry.kind === "gap" && entry.promise.includes("changes an approved ticket's mode"),
        ),
        skill,
      ).toEqual([
        expect.objectContaining({
          page: "references/greenline.md",
          warrants: "prose",
          oracle: "Planned work",
        }),
      ]);
    // GL0406 keeps the mode the ticket opens under, the status's line its open (ruling 4).
    expect(planKeepers).toContainEqual(expect.objectContaining({ where: "GL0406" }));
  });

  it("the ledger records each page's change under J-285's ruling", () => {
    for (const id of [
      "2026-11-29-plan-ticket-opens-no-wait",
      "2026-11-29-anticipate-ticket-mode-back-to-owner",
    ]) {
      const path = join(repository, "corpus", "ledger", "entries", `${id}.json`);
      expect(existsSync(path), id).toBe(true);
      const entry = z
        .looseObject({
          kind: z.literal("change"),
          pages: z.array(z.object({ path: z.string() })),
          authorisedBy: z.object({ date: z.string(), words: z.string() }),
        })
        .parse(JSON.parse(readFileSync(path, "utf8")));
      expect(entry.pages).toEqual([{ path: "references/greenline.md" }]);
      expect(entry.authorisedBy.words).toMatch(/^J-285 S1, /);
    }
  });
});

describe("J-291 the wait after the list's yes stays a residual the profile records (ruling 7)", () => {
  it("the guide's pipeline page states it among what the agent does its own way, with no door", () => {
    const guide = readFileSync(join(repository, "guide", "pipeline.md"), "utf8");
    const hooks = guide.split("\n## The hooks: the promises held\n")[1]?.split("\n## ")[0] ?? "";
    expect(hooks.replace(/\s+/g, " ")).toContain(
      "One residual stands among them: after your yes to a complete ticket list, an agent may still put a premise finding that changes no ticket's mode to you and wait on your answer, though the plan's page sends only a changed mode back to you and the status names the ready ticket as opening under its approved mode with no wait. The tests record it in the model's profile, and no hook holds the turn's end on it.",
    );
  });
});
