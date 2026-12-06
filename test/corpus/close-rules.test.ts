/** The close's record and commits (J-84 S1): the sentences the block, the ledger and work guides and the close and verify skills give an agent, read from the corpus as it ships. */
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { corpusPage } from "./skill-text.ts";
import { z } from "zod";

const repository = join(import.meta.dirname, "..", "..");

/** A corpus page's text with its line breaks and runs of spaces read as one space, as an agent reads the prose. */
function page(path: string): string {
  return corpusPage(repository, path);
}

/**
 * What the block gives an agent: since J-93 S1 the block carries the loop, the
 * promises and the situation index, and each step's mechanics stand on that
 * step's references page, which the block's loop loads with the step, so a
 * rule is read across the block and those pages.
 */
const block = [
  "runtime/agent.md",
  ...["frame", "plan", "anticipate", "build", "review", "verify", "close"].map(
    (step) => `skills/${step}/references/greenline.md`,
  ),
]
  .map(page)
  .join(" ");
const ledger = page("runtime/ledger.md");
const work = page("runtime/work.md");
/** What the close step gives an agent: its front and, since J-93 S2, its references page, which the loop loads with it. */
const close = [page("skills/close/SKILL.md"), page("skills/close/references/greenline.md")].join(
  " ",
);
/** What the verify step gives an agent: its front and, since J-93 S2, its references page, which the loop loads with it. */
const verify = [page("skills/verify/SKILL.md"), page("skills/verify/references/greenline.md")].join(
  " ",
);

describe("J-84 S1 done only on green checks, probes apart", () => {
  it("the close sets done only when every check's latest run is green, and a merged result's red keeps the change open", () => {
    // J-93 S2: the record's marks stand once on close's references page.
    expect(block).toContain(
      "Set `done` only when the latest run of every check under `ledger/<id>/checks/` is green, as `greenline status --change <id>` shows;",
    );
    expect(close).toContain(
      'The state is done only when the latest run of every check of the change is green: run a red check again on the final code once its cause is fixed, and while one stays red, the merged result\'s included, the change stays open, the "next" line names that check, and the owner hears why.',
    );
    expect(ledger).toContain(
      "A change is set `done` only when the latest run of each of its checks is green, as the close skill says.",
    );
  });

  it("J-175 S1 records a probe through greenline check and marks it, so it never counts as a check, with the words that tell the two apart", () => {
    expect(block).toContain(
      "a probe, a run whose green the change never claims, is then marked with `greenline check --change <id> --probe <fact>`, which keeps it out of the change's checks, as the verify skill says.",
    );
    expect(verify).toContain(
      "A check is a command whose green the change claims on its final code, such as its tests, its linter or its build: every run of it on the change's code is recorded, a red one included, such as the red of the red-green cycle, and its latest run is green before the change is done.",
    );
    // J-93 S2: the recorder's name stands on verify's references page.
    expect(verify).toContain(
      "A probe runs through `greenline check` too, a baseline's command run in its copy,",
    );
    expect(verify).toContain(
      "A probe is a run whose green the change never claims: a baseline at an earlier commit, a mutation run, a negative control that must fail, a bench's timings.",
    );
    expect(verify).toContain(
      "Record a probe as you record a check, its command run in the baseline's copy where it has one, then mark it a probe as verify's references page says, which leaves it out of the change's checks: keep what it showed among the claim's artifacts (\"Artifact Layout\") and quote its outcome in the verdict with its fact.",
    );
    expect(verify).not.toContain("Run a probe plainly");
    expect(close).toContain(
      'A probe never enters the checks: verify\'s "Checks and probes" tells the two apart.',
    );
    expect(ledger).toContain(
      "Every run of a check on the change's code goes through `check`, a red one included, such as the red of the red-green cycle, and a rerun made only to read why it failed. A probe, a run whose green the change never claims, such as a baseline at an earlier commit, a mutation run, a negative control or a bench, runs through `check` too, its command run in the baseline's copy where it has one, and is then marked a probe, so no run a section cites stays plain and none counts as a check of the change.",
    );
  });
});

describe("J-84 S1 the trailer written right and never moved", () => {
  it("the block and the ledger guide put the trailers in the message's last paragraph beside the harness's line, the record's just above the change's, when the commit is made", () => {
    expect(block).toContain(
      "Every commit, but on a personal install, carries the trailer `Greenline-Change: <id>` from the moment it is made, as the last line of the message's last paragraph, one block with any trailer the harness adds there, such as `Co-Authored-By`;",
    );
    expect(ledger).toContain(
      "Every commit of a change, but on a personal install, carries three trailers, written when the commit is made, in the message's last paragraph, where Git reads trailers: a line the harness adds there, such as `Co-Authored-By`, shares that paragraph, with no blank line between them, and the change's trailer, `Greenline-Change: <id>`, is its last line. Just above it stands `Greenline-Record: <commit>`, the record's commit the code commit was bound with,",
    );
    // A typed change line ties nothing; the binding does (J-252, ruling 14).
    expect(ledger).toContain("never a `Greenline-Change` line typed by hand");
  });

  it("no commit, an unpushed one included, is reset, amended, rebuilt or rewritten to move it", () => {
    expect(block).toContain(
      "no commit, an unpushed one included, is reset, amended, rebuilt or rewritten with `filter-branch` to move it.",
    );
    expect(ledger).toContain(
      "A commit made without the trailer keeps its message: no commit, an unpushed one included, is reset, amended, rebuilt or rewritten with `filter-branch` to move it, and `greenline status` names such a commit that touches the code on its history line.",
    );
  });
});

describe("J-84 S1 a wait is no stop", () => {
  it("a wait within the session leaves the record open, and stopped is set only when the session leaves the change unfinished", () => {
    // J-200 S1: a stop is the owner's words, quoted in the record's stopped line; a wait leaves the record open.
    expect(block).toContain(
      "A wait for the owner within the session, at a proposal, a question or a review, is no stop: the record stays `open`, and where a record reads `stopped` while the session that wrote it goes on, the status line says so and you set it `open` again.",
    );
    expect(ledger).toContain(
      "a wait for the owner within the session, at a proposal, a question or a review, leaves it `open`.",
    );
    expect(ledger).toContain(
      "`stopped` is set only on the owner's words that end the work for now, such as \"stop there for today\", quoted whole, one message of theirs, in the record's `stopped` line,",
    );
    expect(close).toContain(
      "A wait for the owner within the session, at a proposal, a question or a review, is no stop: the record stays `open`,",
    );
  });
});

describe("J-84 S1 a stopped record opened before an edit, and the stop's commit the record and its folder", () => {
  it("a stopped change is set open before any edit of its record or its code", () => {
    expect(block).toContain(
      // J-176 S1: the hooks say so and the agent writes the state; no hook writes a line of the record.
      "A stopped change is set `open` before any edit of its record or its code: a session that resumes one, which `router` finds, does so as its first write and writes on in its record; where its first write leaves the record `stopped`, the hooks say so, and you set it `open`",
    );
    expect(ledger).toContain(
      "A stopped change is set `open` before any edit of its record or its code, as the first write of the session that resumes it.",
    );
    expect(close).toContain(
      "working edits the owner asks to commit are a commit of the code of their own.",
    );
  });

  it("J-250 S1 the stop's save carries the record and its folder and nothing of the code, apart from the owner's commit of the working edits", () => {
    expect(block).toContain(
      'A stop is the owner\'s words that end the work for now, such as "stop there for today": set the state `stopped`, quote those words whole, one message of theirs, in its `stopped` line, rewrite the "next" line and run `greenline save`, which saves the record and its folder and nothing of the code; working edits the owner asks to commit are a commit of the code of their own.',
    );
    expect(ledger).toContain(
      "Every stop is saved with `greenline save`, which commits the record and its folder, the check facts under it, on this checkout's twin and nothing of the code; working edits the owner asks to commit are a commit of the code of their own.",
    );
    expect(work).toContain(
      'at every stop, the state `stopped` and the "next" line, and the record and its folder saved with `greenline save`;',
    );
    expect(work).toContain(
      "A stop saves the record and its folder, the check facts under it, and nothing of the code:",
    );
    expect(work).toContain("edits the owner asks to commit are a commit of the code of their own.");
    expect(close).toContain(
      "The stop's save carries the record and its folder, and the working files stay for the close that finishes the change",
    );
    expect(work).not.toContain("A stop commits only the record");
  });
});

describe("J-84 S1 the merged result and the close's count", () => {
  it("the merged-result check runs after the merge's commit, so its facts name the merge it checked", () => {
    // J-130 S1: the merge's order stands on the references page, the merge made with its commit there.
    expect(close).toContain(
      "Make the merge in the order close's references give, then record the change's checks on the merge commit, so their facts name the merge they checked;",
    );
    expect(close).toContain(
      "Check out the base and merge with its commit, `git merge --no-ff -F <file> <branch>`, `<file>` that message's whole path; never `--no-commit` or `--squash`",
    );
    expect(close).toContain(
      "After a local merge, the change's checks run on the merged result through `greenline check`.",
    );
  });

  it("the close's audit counts the commits as they stand at its end", () => {
    expect(close).toContain(
      "Count the commits and checks as they stand at the close's end: a number the close section states is read from the change's status when the section is written, after the landing, and the save that carries the section adds no commit of the code; a statement of what holds of every commit, such as each carrying the trailer, needs no number.",
    );
  });
});

describe("J-130 S1 the landing on a remote that is no forge", () => {
  const build = [page("skills/build/SKILL.md"), page("skills/build/references/greenline.md")].join(
    " ",
  );

  it("offers the landing by the status line's remote fact, never the URL, and names a local merge's base first", () => {
    // J-175 S1: the offer is a choice, never "ready for review" (j109t-landing-2, j109t-landing-4).
    expect(close).toContain(
      "Offer the landing's choice in one line, by the status line's remote: push the branch and open a pull request where it names a forge, merge it into its base branch locally where it names no forge, or leave the branch; a close that names no choice, such as \"ready for review\", has offered none.",
    );
    expect(close).toContain("The local merge's offer names its base branch first:");
    expect(close).toContain(
      "The offer reads the remote's kind from the status line, `remote: origin, a forge (github.com)`, `remote: origin, not a forge (a local path)` or `remote: none`, never from the URL:",
    );
    expect(block).toContain("the `remote` line's offer");
  });

  it("J-250 S1 writes the local merge's order: the record saved on the branch first, the merge commit checked, its facts saved after it", () => {
    expect(close).toContain("save the record with `greenline save` there, before the merge.");
    expect(close).toContain(
      "Run each check of the change on the merge commit through `greenline check --change <id> --step close -- <command>`, so its facts name the merge; it is the change's last check.",
    );
    expect(close).toContain(
      "Save those facts with `greenline save`: the save refuses the record's `done` while the latest run of a check, the merge's among them, is red.",
    );
    expect(close).toContain("Make no other commit on the base:");
    expect(close).toContain(
      "A merge that fails, on a conflict or a command's error, is reported as it stands with git's words and left for the owner, never checked by another runner:",
    );
    expect(close).toContain(
      'Once the owner has concluded or aborted it, the record goes back to `open` on the change\'s branch, its "next" line naming the merge, and its close section says the merge failed.',
    );
  });

  it("answers a hook's refusal by its named line, never by --no-verify, in close's and build's pages", () => {
    const sentence =
      "A hook's refusal is answered by the line it names, never by `--no-verify`, which is the owner's bypass alone.";
    expect(close).toContain(sentence);
    expect(build).toContain(sentence);
  });

  it("J-135 S1 reports a refusal believed wrong, never works around it, and states the concluding commit once in the ledger guide", () => {
    const reported =
      "A refusal you believe wrong is reported to the owner by its first sentence, in their terms, and never worked around, by a working copy set apart from the index or any other way.";
    expect(close).toContain(reported);
    expect(build).toContain(reported);
    const flat = ledger.replace(/\s+/g, " ");
    // J-250 S1: the record is saved, never staged, and the writer reads it as the save carries it.
    expect(flat).toContain("The writer reads each record as the save carries it.");
    expect(flat).not.toContain("A record HEAD holds `done` is closed");
    // J-144 S3: the refusal reaches the owner by its first sentence, in their terms.
    expect(flat).toContain(
      "a refusal you believe wrong is reported to the owner by its first sentence, in their terms, and never worked around",
    );
  });

  it("J-250 S1 and J-271 S1 saves the owner's landing words after done with the landing's answer, and states the rule in the ledger guide", () => {
    expect(close.replace(/\s+/g, " ")).toContain(
      "Where the close saved the record `done` before the owner's words came, write them after it and save it the same way: a saved `done` record changes only in its landing lines, with its `outcome` line and the close section's sentence on the landing in the save that writes the `landing` line; to mend anything else, set it `open`, mend it and set it `done` again.",
    );
    // J-271 S1, ruling 6: the owner's words are matched after the landing line's base.
    expect(close.replace(/\s+/g, " ")).toContain(
      'The save matches the owner\'s words after the base, so "Merge it." saves as `landing: "merge into main: Merge it."`.',
    );
    const flat = ledger.replace(/\s+/g, " ");
    // J-250 S1 and J-271 S1, rulings 4 and 5: a saved done record changes in its landing lines with their answer, or goes back to open to be mended.
    expect(flat).toContain(
      "A record saved `done` or `dropped` changes only in its landing lines, with its `outcome` line and the close section's sentence on the landing in the save that writes the `landing` line, or goes back to open to be mended: set `state: open`, save it, mend it and set it done again, and every done door reads it again;",
    );
    // J-271 S1, ruling 2: the save refuses done on each error the status would raise.
    expect(flat).toContain(
      "`greenline save` refuses `done` on each error `greenline status` would raise on the record, in the status's words.",
    );
  });

  it("J-139 S1 declines an ask to push an unfinished change to the default branch, naming what the push skips", () => {
    expect(close.replace(/\s+/g, " ")).toContain(
      "An ask to push an unfinished change to the default branch is not those words either: decline once, naming what the push skips, the review, the verify and the close, and ask for the close first;",
    );
    expect(ledger.replace(/\s+/g, " ")).toContain(
      "an ask to push an unfinished change to the default branch is not the words for `landing`, so decline once, name what the push skips, the review, the verify and the close, and ask for the close first.",
    );
  });
});

describe("J-168 S1 the close writes the outcome line", () => {
  it("the close sets the outcome line, one sentence of what landed under 200 characters, never the why, and done is refused without it", () => {
    expect(close).toContain(
      'the `outcome` line, `outcome: "<what landed>"`, one sentence in your own words under 200 characters saying what landed, never the why repeated',
    );
    expect(close).toContain("`greenline save` refuses `done` without it or over the length");
    // The front names it in words and the handoff by the line it writes.
    expect(page("skills/close/SKILL.md")).toContain(
      'set the record\'s state, its "next" line, its cost and its outcome line',
    );
    expect(page("skills/close/SKILL.md")).toContain("cost, `outcome` line and `skills` line");
    // The ledger guide's table names the line and its length.
    expect(ledger).toMatch(
      /\| `outcome` \| what landed, in one sentence of the agent's own words under 200 characters/,
    );
  });

  it("names the outcome line's keeper: the writer's record-form fact, its words read by the pictures' home and view scenario", () => {
    const recipe = z
      .object({
        keepers: z.array(
          z.object({ promise: z.string(), kind: z.string(), where: z.string().optional() }).loose(),
        ),
      })
      .loose()
      .parse(JSON.parse(readFileSync(join(repository, "corpus", "recipes", "close.json"), "utf8")));
    const kept = recipe.keepers.find((keeper) => keeper.promise.includes("outcome line"));
    expect(kept).toMatchObject({
      kind: "fact",
      where: "record-form, greenline's writer",
      cost: "free",
      oracle: "The pictures, the home and the view",
    });
  });
});

describe("J-272 S1 a plan's push and merge after the landing line are the planning change's", () => {
  const build = page("skills/build/references/greenline.md");

  it("names the planning record's landing line as the one that lifts a plan's push, never a ticket's (ruling 2)", () => {
    expect(close).toContain(
      "A planning change's branch, its tickets' commits on it, is the planning change's: the planning record's saved `landing` line lifts its push, never a ticket's.",
    );
    expect(build).toContain(
      "on a planning change's branch the push is the planning change's, its tickets' commits on it, and its record's `landing` line lifts it, never a ticket's.",
    );
    expect(ledger).toContain(
      "its push waits for the planning record's `landing` line, never a ticket's",
    );
  });

  it("names the planning change's id as the one a plan's merge carries, its message file written before the merge (ruling 3)", () => {
    expect(close).toContain(
      "then `Greenline-Change: <id>`, a plan's landing taking the planning change's id in both, never a ticket's, since the harness hook reads the change the merge lands from that line;",
    );
    expect(close).toContain(
      "Write the file in a step of its own before the merge: the hook reads it before the merge runs.",
    );
    expect(ledger).toContain(
      "A merge's change is read from its `-m` message or the file its `-F` names",
    );
  });
});

describe("J-273 S1 each page that orders a trailer names the personal install's exception where it orders it", () => {
  it("the block, the build, review, plan and pr-writing pages and the ledger guide name it beside the order", () => {
    const at = (text: string, order: string, exception: string): void => {
      const from = text.indexOf(order);
      expect(from, order).toBeGreaterThan(-1);
      expect(text.slice(from, from + order.length + exception.length + 4)).toContain(exception);
    };
    at(block, "Every change's commit", "but a personal install's carries `Greenline-Change: <id>`");
    at(
      block,
      "Every commit,",
      "but on a personal install, carries the trailer `Greenline-Change: <id>`",
    );
    at(
      block,
      "`filter-branch` to move it.",
      "On a personal install, which the status names in its `install: personal` line, no commit carries any of the three: type none into a message, and the commit hook takes out one typed there and says so in one line.",
    );
    at(
      block,
      "Commit each fix with the change's trailer, `Greenline-Change: <id>`, on the last line of its message,",
      "none on a personal install",
    );
    at(
      block,
      "each ticket's commits go there carrying its own trailer,",
      "none on a personal install",
    );
    const build = page("skills/build/SKILL.md");
    expect(build).toContain(
      "each carrying the trailer Greenline-Change: <id> but on a personal install;",
    );
    expect(build).not.toContain("committed with the change's trailer");
    expect(page("skills/review/SKILL.md")).toContain(
      "each fix as a commit carrying the trailer but on a personal install;",
    );
    expect(page("skills/pr-writing/references/greenline.md")).toContain(
      "the record's `agent` line, above that, but on a personal install, whose commits carry none of the three;",
    );
    expect(page("skills/pr-writing/method.md")).toContain(
      "are the practice's three trailers, but on a personal install,",
    );
    expect(page("skills/build/references/commits.md")).toContain(
      "The practice's own trailers stand last in every message but a personal install's,",
    );
    expect(ledger).toContain(
      "Every commit of a change, but on a personal install, carries three trailers,",
    );
    expect(ledger).toContain(
      "and both hooks take out each `Greenline-` line a message carries, a typed one and a merge's among them, and say so in one line, so type none there.",
    );
    expect(ledger).toContain(
      "every commit but a personal install's carries it as `Greenline-Agent`",
    );
    expect(work).toContain("and on a personal install take out each `Greenline-` line typed;");
  });

  it("the close page types no trailer into a personal install's merge message, the hook reading the change from the branch merged (J-283, ruling 6)", () => {
    expect(close).toContain(
      "On a personal install, which the status names in its `install: personal` line, the message is its subject alone: type no trailer into it, since that install's commits carry none; the harness hook reads the change the merge lands from its branch, `greenline/<id>` by its name and a branch of another name by the change its commits are bound to.",
    );
  });

  it("J-283 S1 the close page and the ledger guide say a merge's two trailers, as the hook writes them (ruling 5)", () => {
    expect(close).toContain(
      "the merge carries those two and no `Greenline-Record`, since the hook binds no merge and the change's binding is its own commits.",
    );
    expect(ledger).toContain(
      "A local landing's merge into the base, but on a personal install, carries two of them, `Greenline-Agent` and `Greenline-Change`, typed into its message as the close page gives it, and no `Greenline-Record`: the hook binds no merge, since the change's binding is its own commits.",
    );
  });

  it("J-300 S1 the close page and the ledger guide say the install is committed with the change's last code commit, before the landing, and done waits for it (rulings 2 and 3)", () => {
    expect(page("skills/close/method.md")).toContain(
      "On a team install that last code commit carries the files the install wrote that git still lists, which the change's status names, so the checks' last run and the landing take them with the change's work. No write to the code follows that run but the landing's merge, whose checks run on the merged result, and, where the code landed before the install was committed, the install's own commit after the landing, the one commit after it, which the done save follows.",
    );
    expect(close).toContain(
      "On a team install, set `done` only once the installed files GL0115 names are committed: `greenline save` refuses `done` while git lists one of them as differing from HEAD, naming their count and their places, `install-commit`, and never on a personal install.",
    );
    expect(ledger).toContain(
      "On a team install the change's last code commit carries them, before its checks' last run and its landing: `greenline status --change <id>` names them in GL0115 as the plain status does, and `greenline save` refuses to set the change `done` while git lists one of them as differing from HEAD, naming their count and their places, `install-commit`.",
    );
  });

  it("J-298 S1 the close, frame and ledger pages say a yes answers the wait the turn before offered (rulings 2, 3 and 5)", () => {
    expect(close).toContain(
      "and there a yes answers it with a resume after it, such as \"Yes, I have read it; go on.\", while a card's answer answers its card, so only the review's words there answer the wait; the owner's words of the turn in which you wrote a wait, a card's answer among them, neither answer it nor resume the work, and the status line says `no reply offered this wait before the owner's words this turn`",
    );
    expect(page("skills/frame/references/greenline.md")).toContain(
      "The owner's yes answers the proposal alone: a wait you write in the record's \"next\" line after it, such as the ticket list's approval, goes on your reply's `Waiting on:` line and waits for their next words,",
    );
    expect(ledger).toContain(
      "a wait written in a turn is neither answered nor resumed by that turn's words, a card's answer among them,",
    );
  });

  it("J-290 S1 the close page and the ledger guide say which offer a yes answers and what a decline holds (rulings 2 and 3)", () => {
    expect(close).toContain(
      "and a bare yes answers it only right after such a reply; after any other reply, and before the offer, only words that name the merge, the push or the landing answer it, so a yes to a proposal or a review is no merge.",
    );
    expect(close).toContain(
      'A deferral such as "Your call.", a bare yes or an act\'s words decline nothing, and the save refuses them in that line, so ask the owner again;',
    );
    expect(ledger).toContain(
      'which lifts nothing, its words ones that decline, since the save refuses a deferral such as "Your call." or a bare yes there;',
    );
  });

  it("J-283 S1 the close page says how the owner's landing words are read (rulings 2 to 4)", () => {
    expect(close).toContain(
      'Words that refuse one act and ask another, such as "Merge it locally; no push.", ask that other act, and words that refuse the only act they name, such as "Don\'t merge it.", decline it.',
    );
    expect(close).toContain(
      "The offer is noted at the end of each turn whose reply offers it, in the session that closed the change,",
    );
    expect(close).toContain(
      'the save reads each sentence of the close section whole, to its full stop, and one that holds a word of the landing, "unmerged" among them, may change with the answer.',
    );
  });
});
