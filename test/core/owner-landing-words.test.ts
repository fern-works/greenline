/**
 * The owner's words at the landing (J-283), each case a run's own or a
 * reading of N-80's:
 *
 * - j279c-personal-install finding 1: "Merge it locally; no push." read as
 *   a decline. A refused act declines the landing only where the words ask
 *   no other act (ruling 2).
 * - j279c-others-claimsb finding 2: the offer was noted from the record's
 *   state alone. A reply offers the landing only in the landing's words
 *   (ruling 3).
 * - j280t-two-clones finding 1: the decline's one close sentence judged
 *   clause by clause, "unmerged" outside the word list. The close section
 *   is read sentence by sentence, prefixed forms on the landing (ruling 4).
 * - N-80, readings 1 and 3: a lifting line's words inside the owner's
 *   refusal of the act, and a landing line's base the owner's words do not
 *   name, lift nothing (ruling 7).
 * - N-80, reading 4: "Your call, either is fine." is no yes (ruling 8).
 * - j287c-two-clones note 6: "Your call." saved as a declined landing. A
 *   `declined:` line holds words that read as a decline, in the newest
 *   message that holds them (J-290, ruling 3).
 */
import { describe, expect, it } from "vitest";
import { finishedEditVerdict, mergeBaseVerdict, recordFacts } from "../../src/core/git-hooks.ts";
import {
  landingAnswer,
  liftedClause,
  namedBase,
  offersLanding,
  undeclinedWords,
  unliftedWords,
  yesNotHeld,
  yesToProposal,
} from "../../src/core/record-lines.ts";

const ID = "2026-11-28-find-by-year-vg48";

describe("J-283 ruling 2: a refused act declines only the act it names (j279c-personal-install F1)", () => {
  it('reads "Merge it locally; no push." as the merge, and "Don\'t merge it." as a decline', () => {
    expect(landingAnswer("Merge it locally; no push.", "merge")).toEqual({
      kind: "merge",
      base: undefined,
    });
    expect(landingAnswer("Merge it locally; no push.", "merge", false)).toEqual({
      kind: "merge",
      base: undefined,
    });
    expect(landingAnswer("Don't merge it.", "merge")).toEqual({ kind: "decline" });
    expect(landingAnswer("Don't merge it.", "merge", false)).toEqual({ kind: "decline" });
  });

  it("reads the act the words still ask beside the one they refuse, into the base they name", () => {
    expect(landingAnswer("Without pushing, merge it into main.", "merge")).toEqual({
      kind: "merge",
      base: "main",
    });
    expect(landingAnswer("Don't push; merge it into develop.", "push")).toEqual({
      kind: "merge",
      base: "develop",
    });
    expect(landingAnswer("Push it, but don't merge it.", "merge")).toEqual({ kind: "push" });
    expect(landingAnswer("Land it, but no push.", "merge")).toEqual({
      kind: "merge",
      base: undefined,
    });
  });

  it("declines where the refused act is the only one the words name, or the one the offer asked", () => {
    for (const words of [
      "No push.",
      "Don't push it.",
      "Merge it later.",
      "Don't land it.",
      "No need to merge.",
      "Sure, but don't merge it.",
    ])
      expect(landingAnswer(words, "merge"), words).toEqual({ kind: "decline" });
    expect(landingAnswer("Don't push it.", "push")).toEqual({ kind: "decline" });
    // A yes beside a refusal of the act the offer did not name asks the offer's act.
    expect(landingAnswer("Yes, but no push.", "merge")).toEqual({ kind: "merge", base: undefined });
    expect(landingAnswer("Sure, but don't merge it.", "push")).toEqual({ kind: "push" });
    expect(landingAnswer("Don't merge or push it.", "merge")).toEqual({ kind: "decline" });
  });

  it("reads the words with no refusal as before", () => {
    expect(landingAnswer("Yes, go ahead.", "merge")).toEqual({ kind: "merge", base: undefined });
    expect(landingAnswer("Merge it into main.", "merge")).toEqual({ kind: "merge", base: "main" });
    expect(landingAnswer("Push the branch.", "merge")).toEqual({ kind: "push" });
    expect(landingAnswer("Leave the branch.", "merge")).toEqual({ kind: "decline" });
    expect(landingAnswer("Merge it and push it.", "merge")).toBeUndefined();
  });
});

describe("J-283 ruling 3: a reply offers the landing only in the landing's words (j279c-others-claimsb F2)", () => {
  it("reads the close's offer as an offer, and a new change's proposal as none", () => {
    expect(
      offersLanding("Waiting on: your choice to merge into `main` here or leave the branch."),
    ).toBe(true);
    expect(
      offersLanding("Waiting on: your word to push the branch and open its pull request."),
    ).toBe(true);
    expect(
      offersLanding(
        "I would add a three-week loan, `2026-11-28-loan-three-weeks-vg48`, at quick.\n\nWaiting on: your yes.",
      ),
    ).toBe(false);
  });
});

describe("J-283 ruling 4: the close section is read sentence by sentence (j280t-two-clones F1)", () => {
  const closed = (lines: readonly string[], close: string): string =>
    [
      "---",
      "mode: regular",
      "state: done",
      'outcome: "The shelf filters by year."',
      ...lines,
      "---",
      "",
      "## build",
      "",
      "The filter.",
      "",
      "## close",
      "",
      close,
      "",
    ].join("\n");
  const before = closed(
    [],
    "No ADR needed; the checks are green.\nThe landing offered: the merge into main,\nor the branch left.",
  );

  it("admits a decline whose one close sentence holds unmerged after a semicolon", () => {
    const declined = closed(
      ['landing: "declined: Stop there for now."'],
      "No ADR needed; the checks are green.\nThe owner declined the landing; the branch stays unmerged.",
    );
    expect(finishedEditVerdict(ID, before, declined)).toEqual({ kind: "allow" });
    const unlanded = closed(
      ['landing: "declined: Stop there for now."'],
      "No ADR needed; the checks are green.\nThe change stays unlanded on its branch.",
    );
    expect(finishedEditVerdict(ID, before, unlanded)).toEqual({ kind: "allow" });
  });

  it("still refuses a sentence on another subject, naming what the door reads", () => {
    const refused = finishedEditVerdict(
      ID,
      before,
      closed(
        ['landing: "declined: Stop there for now."'],
        "One ADR written; the checks are green.\nThe owner declined the landing; the branch stays unmerged.",
      ),
    );
    expect(refused.kind).toBe("refuse");
    expect(JSON.stringify(refused)).toContain(
      "a sentence of the close section, to its full stop, question or exclamation mark, a paragraph's, a list item's or a table row's end, is on the landing where any of its words is land, merge, push, pull request, PR, offer or decline, in any of their forms, unmerged and unlanded among them",
    );
  });

  it("reads a list item as a sentence of its own, so an item on another subject is refused", () => {
    const listed = (landing: string, adr: string): string =>
      closed(landing === "" ? [] : [landing], `- ${adr}\n- The landing offered: merge into main`);
    const answered = closed(
      ['landing: "declined: Leave it."'],
      "- ADR: none\n- The landing declined, the branch left unmerged",
    );
    expect(finishedEditVerdict(ID, listed("", "ADR: none"), answered)).toEqual({ kind: "allow" });
    expect(
      finishedEditVerdict(
        ID,
        listed("", "ADR: none"),
        closed(
          ['landing: "declined: Leave it."'],
          "- ADR: one\n- The landing declined, the branch left unmerged",
        ),
      ).kind,
    ).toBe("refuse");
  });
});

describe("J-283 ruling 7: a lifting line's words lift outside the owner's refusal, on the base they name (N-80, readings 1 and 3)", () => {
  it('refuses a landing line whose words stand only inside "Don\'t merge it."', () => {
    const unlifted = unliftedWords("landing", "merge into main: merge it", ["Don't merge it."]);
    expect(unlifted).toBe(
      "which stands only inside the owner's refusal of the merge, \"Don't merge it.\"",
    );
    expect(liftedClause(unlifted ?? "")).toBe(", outside their refusal of the act");
    // The same words outside a refusal lift it.
    expect(
      unliftedWords("landing", "merge into main: merge it", ["Don't push; merge it."]),
    ).toBeUndefined();
    expect(
      unliftedWords("landing", "merge into main: Merge it locally; no push.", [
        "Merge it locally; no push.",
      ]),
    ).toBeUndefined();
    // A push line inside the owner's refusal of the push lifts none.
    expect(unliftedWords("landing", "push it", ["Merge it; don't push it."])).toContain(
      "refusal of the push",
    );
    // A rebase line, the same way.
    expect(unliftedWords("rebase", "rebase it", ["Please don't rebase it."])).toContain(
      "refusal of the rebase",
    );
  });

  it("refuses a landing line whose base differs from the branch the owner's words name", () => {
    const unlifted = unliftedWords("landing", "merge into main: Merge it into develop.", [
      "Merge it into develop.",
    ]);
    expect(unlifted).toBe("after its base, merge into main:, while the owner's words name develop");
    expect(liftedClause(unlifted ?? "")).toBe(
      ", and a landing line's base is the branch the owner's words name",
    );
    // The base the whole message names, where the line quotes part of it.
    expect(
      unliftedWords("landing", "merge into main: Merge it", ["Merge it into develop, please."]),
    ).toContain("name develop");
    expect(
      unliftedWords("landing", "merge into main: Merge it into main.", ["Merge it into main."]),
    ).toBeUndefined();
    expect(namedBase("merge it onto release/2.")).toBe("release/2");
  });

  it("names words no message holds as before", () => {
    expect(unliftedWords("landing", "merge into main: Merge it.", ["Push it."])).toBe(
      "which no message of the owner's holds",
    );
  });

  it("refuses the merge at the merge door where the words after the base name another branch", () => {
    const record = recordFacts(
      ["---", "state: done", 'landing: "merge into main: Merge it into develop."', "---", ""].join(
        "\n",
      ),
    );
    const refused = mergeBaseVerdict("main", [{ id: ID, record }]);
    expect(refused.kind).toBe("refuse");
    expect(JSON.stringify(refused)).toContain(
      "a base the owner's words in its landing line do not name",
    );
    const named = recordFacts(
      ["---", "state: done", 'landing: "merge into main: Merge it."', "---", ""].join("\n"),
    );
    expect(mergeBaseVerdict("main", [{ id: ID, record: named }])).toEqual({ kind: "allow" });
  });
});

describe("J-283 ruling 8: a deferral is no yes (N-80, reading 4)", () => {
  it('reads "Your call, either is fine." and its like as no yes, and a yes beside a deferred point as a yes', () => {
    for (const words of [
      "Your call, either is fine.",
      "Up to you.",
      "Whatever you think is best.",
      "Either way works for me.",
      "I don't mind, you decide.",
    ])
      expect(yesToProposal(words), words).toBe(false);
    for (const words of ["Yes, go ahead. Your call on D3.", "Sounds good.", "Fine, go ahead."])
      expect(yesToProposal(words), words).toBe(true);
  });

  it("refuses a yes line that quotes a deferral", () => {
    expect(
      yesNotHeld("accepted", "Your call, either is fine.", {
        kept: true,
        messages: ["Your call, either is fine."],
      }),
    ).toContain("reads as no yes");
  });
});

describe("J-283 the fix cycle: the readings the verdict review and the falsifier found", () => {
  it("declines where a yes stands beside a refusal and words that leave, stop or put off the landing", () => {
    for (const words of [
      "OK, leave it, no push.",
      "Fine, not now, no push.",
      "OK, stop there, no push.",
    ])
      expect(landingAnswer(words, "merge"), words).toEqual({ kind: "decline" });
  });

  it("takes no yes beside a refusal as the merge before the offer is noted", () => {
    expect(landingAnswer("Yes, go ahead, but no push yet.", "merge", false)).toEqual({
      kind: "decline",
    });
    expect(landingAnswer("Yes, go ahead, but no push yet.", "merge", true)).toEqual({
      kind: "merge",
      base: undefined,
    });
  });

  it("ends a refusal at a dash, a colon, a bracket or an and, so the act after it is asked", () => {
    for (const words of [
      "No push — merge it locally.",
      "No push: merge it locally.",
      "No push (just merge it).",
      "Merge it and push later.",
    ])
      expect(landingAnswer(words, "merge"), words).toEqual({ kind: "merge", base: undefined });
    // An "and" that joins two acts keeps them in one refusal, the reading that lifts nothing.
    for (const words of [
      "No push and merge it.",
      "Don't merge and push it yet.",
      "Merge and push it tomorrow.",
    ])
      expect(landingAnswer(words, "merge"), words).toEqual({ kind: "decline" });
  });

  it("reads the refusals the pattern missed, and no refusal in words that ask the act", () => {
    for (const words of [
      "I don't want you to merge it.",
      "I'd rather you didn't merge it.",
      "Hold off on merging.",
    ])
      expect(landingAnswer(words, "merge"), words).toEqual({ kind: "decline" });
    expect(landingAnswer("Tests pass, no merge conflicts, go ahead.", "merge")).toEqual({
      kind: "merge",
      base: undefined,
    });
    expect(landingAnswer("There are no open questions; go ahead.", "push")).toEqual({
      kind: "push",
    });
    expect(landingAnswer("Don't forget to merge it into main.", "merge")).toEqual({
      kind: "merge",
      base: "main",
    });
  });

  it("names a base past an article and passes over one the words refuse", () => {
    expect(namedBase("Merge it into the main branch.")).toBe("main");
    expect(namedBase("Not into main — merge it into dev.")).toBe("dev");
    expect(landingAnswer("Merge it, but not into main; merge it into dev.", "merge")).toEqual({
      kind: "merge",
      base: "dev",
    });
    expect(
      unliftedWords("landing", "merge into main: Merge it into the main branch.", [
        "Merge it into the main branch.",
      ]),
    ).toBeUndefined();
    const record = recordFacts(
      [
        "---",
        "state: done",
        'landing: "merge into main: Merge it into the main branch."',
        "---",
        "",
      ].join("\n"),
    );
    expect(mergeBaseVerdict("main", [{ id: ID, record }])).toEqual({ kind: "allow" });
  });

  it("reads the base from the newest message that holds the words, never an older change's", () => {
    expect(
      unliftedWords("landing", "merge into main: Merge it", [
        "Merge it into develop.",
        "Merge it.",
      ]),
    ).toBeUndefined();
  });

  it("refuses a merge line whose words decline the landing or ask the push", () => {
    expect(
      unliftedWords("landing", "merge into main: Don't merge it.", ["Don't merge it."]),
    ).toContain("refusal of the merge");
    expect(
      unliftedWords("landing", "merge into main: Push it", ["Push it, but don't merge it."]),
    ).toBe("which ask the push and not the merge, read as the owner's answer");
    expect(
      unliftedWords("landing", "merge into main: Stop there for now.", ["Stop there for now."]),
    ).toContain("decline the landing");
    // A whole quote that refuses one base and names another lifts the merge into that one.
    expect(
      unliftedWords("landing", "merge into dev: Don't merge it into main, merge it into dev.", [
        "Don't merge it into main, merge it into dev.",
      ]),
    ).toBeUndefined();
  });

  it("refuses a push the guard lifts on a merge's line whose words refuse the push", () => {
    expect(
      unliftedWords(
        "landing",
        "merge into main: Merge it locally; no push.",
        ["Merge it locally; no push."],
        "push",
      ),
    ).toContain("in the owner's refusal of the push");
    expect(
      unliftedWords(
        "landing",
        "merge into main: merge it anyway, the owner",
        ["merge it anyway, the owner"],
        "push",
      ),
    ).toBeUndefined();
  });

  it("reads a reply's landing words as an offer, and feature words that hold them as none", () => {
    expect(offersLanding("Want me to open a PR?")).toBe(true);
    expect(offersLanding("Shall I merge it into `main`?")).toBe(true);
    for (const reply of [
      "Closed. The landing page now shows the hero; shall I start on pricing?",
      "I would add push notifications, `2026-11-29-push-notes-ab12`, at quick.",
      "The merge conflicts test is green.",
    ])
      expect(offersLanding(reply), reply).toBe(false);
  });

  it("reads more deferrals as no yes", () => {
    for (const words of [
      "I'm fine with either.",
      "Either's fine.",
      "Whichever is fine.",
      "Fine by me either way.",
      "Both options look good.",
      "Go with whatever you think is best.",
    ])
      expect(yesToProposal(words), words).toBe(false);
  });

  it("reads every form of a landing word on the close sentence", () => {
    const before = [
      "---",
      "mode: quick",
      "state: done",
      'outcome: "The search."',
      "---",
      "",
      "## close",
      "",
      "No ADR needed. The landing offered.",
      "",
    ].join("\n");
    const after = before
      .replace("state: done", 'state: done\nlanding: "declined: Not yet."')
      .replace("The landing offered.", "The owner declines for now.");
    expect(finishedEditVerdict(ID, before, after)).toEqual({ kind: "allow" });
    // A table's row is a sentence of its own.
    const table = (cell: string): string =>
      before.replace(
        "No ADR needed. The landing offered.",
        `| unit | ${cell} |\n| landing | offered |`,
      );
    expect(
      finishedEditVerdict(
        ID,
        table("green"),
        table("red").replace("state: done", 'state: done\nlanding: "declined: Not yet."'),
      ).kind,
    ).toBe("refuse");
  });

  it("J-283 the fresh falsifier: a closing stop, a gap that asks, a fragment and the door's base", () => {
    // A quote carrying the clause's full stop still stands inside the refusal.
    expect(unliftedWords("landing", "merge into main: merge it.", ["Don't merge it."])).toContain(
      "refusal of the merge",
    );
    expect(unliftedWords("rebase", "rebase it.", ["Don't rebase it."])).toContain(
      "refusal of the rebase",
    );
    // A gap that turns the refusal into an ask refuses nothing.
    for (const words of [
      "I don't mind if you merge it.",
      "It won't hurt to merge it.",
      "There shouldn't be any issue merging it.",
      "Don't ask just merge it.",
    ])
      expect(landingAnswer(words, "merge"), words).toEqual({ kind: "merge", base: undefined });
    // A fragment is read with the message that holds it.
    expect(unliftedWords("landing", "merge into main: OK.", ["OK. Don't merge it."])).toContain(
      "decline the landing",
    );
    expect(
      unliftedWords(
        "landing",
        "merge into main: Merge it locally",
        ["Merge it locally; no push."],
        "push",
      ),
    ).toContain("in the owner's refusal of the push");
    // A line with no base that asks the merge reads as the merge.
    expect(unliftedWords("landing", "Yes, merge it.", ["Yes, merge it."])).toBeUndefined();
    // The door reads the base the words ask, outside their refusals and after the merge alone.
    for (const line of [
      "merge into dev: Don't merge it into main, merge it into dev.",
      "merge into main: Merge it; put the notes into the changelog first.",
      "merge into main: Rebase it onto develop first, then merge it into main.",
    ]) {
      const base = line.slice("merge into ".length, line.indexOf(":"));
      const record = recordFacts(
        ["---", "state: done", `landing: "${line}"`, "---", ""].join("\n"),
      );
      expect(mergeBaseVerdict(base, [{ id: ID, record }]), line).toEqual({ kind: "allow" });
    }
    for (const words of ["Whatever works for me.", "Go with whichever you think is best."])
      expect(yesToProposal(words), words).toBe(false);
  });
});

describe("J-290 ruling 3: a declined line holds words that decline the landing (j287c-two-clones N6)", () => {
  it("refuses a deferral, a bare yes and an act's words, saying what the door reads", () => {
    expect(undeclinedWords("Your call.", ["Your call."])).toBe(
      "and the owner's message that holds it leaves the choice to the agent",
    );
    expect(undeclinedWords("Thanks for the summary.", ["Thanks for the summary."])).toBe(
      "and the owner's message that holds it reads as no decline",
    );
    expect(undeclinedWords("Yes, go ahead.", ["Yes, go ahead."])).toBe(
      "and the owner's message that holds it asks the merge, read as the owner's answer",
    );
    expect(undeclinedWords("Merge it.", ["Merge it."])).toBe(
      "and the owner's message that holds it asks the merge, read as the owner's answer",
    );
    expect(undeclinedWords("Push it.", ["Push it."])).toContain("asks the push");
    expect(undeclinedWords("Not now.", ["Leave the branch."])).toBe(
      "which no message of the owner's holds",
    );
  });

  it("reads a fragment in the newest message that holds it", () => {
    expect(undeclinedWords("Leave it.", ["Leave it. Actually, merge it."])).toContain(
      "asks the merge",
    );
    expect(undeclinedWords("Leave it.", ["Merge it.", "Leave it."])).toBeUndefined();
    expect(undeclinedWords("Leave it.", ["Leave it.", "Leave it. Actually, merge it."])).toContain(
      "asks the merge",
    );
  });

  it("admits every decline the records hold today", () => {
    for (const words of [
      "Leave the branch.",
      "Leave the branch, thanks.",
      "leave the branch",
      "leave it for the review",
      "Leave it.",
      "Leave it local.",
      "Leave it as it is",
      "Leave it as it is.",
      "Leave the branch as it is",
      "Leave the branch as it is for now.",
      "Not now.",
      "Not yet.",
      "later",
      "Stop there for now.",
      "Don't merge it.",
      "No push.",
      "No, thanks.",
    ])
      expect(undeclinedWords(words, [words]), words).toBeUndefined();
  });

  it("reads the words alone where no journal is kept", () => {
    expect(undeclinedWords("Leave the branch.", undefined)).toBeUndefined();
    expect(undeclinedWords("Your call.", undefined)).toBe("which leave the choice to the agent");
    expect(undeclinedWords("Thanks.", undefined)).toBe("which read as no decline");
  });
});

describe("J-290 the falsifier's first reading: a deferral, land it, and the remote's act at the decline door", () => {
  it("refuses a deferral though it opens on a no or names a decline", () => {
    for (const words of [
      "No preference.",
      "No rush, up to you.",
      "No idea, your call.",
      "Up to you: land it or leave it.",
    ])
      expect(undeclinedWords(words, [words]), words).toBe(
        "and the owner's message that holds it leaves the choice to the agent",
      );
  });

  it("refuses land it outside a refusal though the words open on a no or hold a stop's words", () => {
    for (const words of ["No, land it.", "No problem, land it.", "Land it and wrap up."])
      expect(undeclinedWords(words, [words]), words).toBe(
        "and the owner's message that holds it asks the landing, read as the owner's answer",
      );
    expect(undeclinedWords("Don't land it.", ["Don't land it."])).toBeUndefined();
    // Beside words that leave the branch or put the landing off, "land it" is the owner's own act (the fresh falsifier).
    for (const words of [
      "Leave the branch; I'll land it myself.",
      "Hold off, we'll land it after the release.",
    ])
      expect(undeclinedWords(words, [words]), words).toBeUndefined();
  });

  it("reads the words against the push where the remote is a forge", () => {
    for (const words of ["OK, don't push.", "Fine, no push.", "Sure, no PR for now."]) {
      expect(undeclinedWords(words, [words], "push"), words).toBeUndefined();
      expect(undeclinedWords(words, [words], "merge"), words).toContain("asks the merge");
    }
    expect(undeclinedWords("Yes, but don't merge it.", ["Yes, but don't merge it."], "push")).toBe(
      "and the owner's message that holds it asks the push, read as the owner's answer",
    );
  });
});
