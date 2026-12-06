/** The reviewer's brief kept from the builder (J-89 S1): the sentences the ledger guide, the work guide and the review, verify and close skills give an agent, read from the corpus as it ships. */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { corpusPage } from "./skill-text.ts";

const repository = join(import.meta.dirname, "..", "..");

/** A corpus page's text with its line breaks and runs of spaces read as one space, as an agent reads the prose. */
function page(path: string): string {
  return corpusPage(repository, path);
}

const ledger = page("runtime/ledger.md");
const work = page("runtime/work.md");
const review = page("skills/review/SKILL.md");
const reviewers = page("skills/review/references/reviewers.md");
const brief = page("skills/review/references/brief.md");
const verify = page("skills/verify/SKILL.md");
const close = page("skills/close/SKILL.md");
/** A step's references page, where its commands and paths stand since J-93 S2. */
const references = (step: string): string => page(`skills/${step}/references/greenline.md`);

describe("J-89 S1 the builder never handles a brief file", () => {
  it("the ledger guide has greenline brief write the brief of every step that starts a fresh agent into the change's folder, and the builder never open one", () => {
    // J-192 S1: anticipate's brief and design's are the command's too, each carrying the nonce its report cites.
    expect(ledger).toContain(
      "The brief of every step that starts a fresh agent, design's, anticipate's, review's and verify's, is a file the builder never writes: `greenline brief --change <id> --step <step> --round <n>`",
    );
    // J-250 S1: the brief is a local file of the change's working folder, which no save commits.
    expect(ledger).toContain("`brief-<step>-<n>.md` in the change's working folder");
    expect(ledger).toContain("Start the agent with that path and nothing else.");
    expect(ledger).toContain(
      "The builder never opens, copies, diffs or derives a brief file, one the command wrote included: a read of one is a finding for the next review",
    );
    expect(ledger).toContain("(GL0408)");
    expect(ledger).toContain("anticipate's `--artifact` and `--contract`");
    expect(ledger).not.toContain("Anticipate's brief is the builder's file");
    expect(ledger).not.toContain("`work/<id>/brief-<step>-<n>.md`");
    expect(work).not.toContain("`work/<id>/brief-<step>-<n>.md`");
  });

  it("the reviewers page has the command write each reviewer's brief and the builder start the reviewer with its path alone", () => {
    expect(reviewers).toContain("You never write a reviewer's brief.");
    expect(reviewers).toContain(
      'For each reviewer run `greenline brief --change <id> --step review --round <n> --intent "<your intent paragraph>"`',
    );
    expect(reviewers).toContain("start the reviewer with that path and nothing else");
    expect(reviewers).toContain(
      "Never open, copy, diff or derive a brief file, one the command wrote for you included: a read of one is a finding for the next review",
    );
    expect(reviewers).toContain("which the reviewer alone reads whole");
    expect(reviewers).not.toContain("work/<id>/brief-review-<n>.md");
  });

  it("the review skill and the reviewer's page say the same", () => {
    // J-93 S2: the command is named on review's references page; the front keeps the rule.
    expect(references("review")).toContain(
      "starts each reviewer with the brief file `greenline brief` writes, and never reads the reviewer's brief or a brief file.",
    );
    expect(review).toContain("nor a brief file, which the builder never opens.");
    expect(brief).toContain(
      "the file the brief command wrote from the record, whose path the builder gave you",
    );
    expect(references("review")).toContain(
      "Its brief is the file `greenline brief` wrote from the record",
    );
  });

  it("the verify skill starts its fresh agent with the path the command prints", () => {
    // J-93 S2: the independent depth stands on verify's references page.
    expect(references("verify")).toContain(
      "It is started with the path `greenline brief --change <id> --step verify --round 1` prints, and nothing else",
    );
    expect(references("verify")).toContain(
      "The builder never writes, opens, copies, diffs or derives a brief file.",
    );
    expect(verify + references("verify")).not.toContain("work/<id>/brief-verify-1.md");
  });

  it("J-250 S1 the close section names each brief the command wrote, from the status listing, never by a link", () => {
    expect(close).toContain(
      "the name of each brief the change's status lists, taken from that listing and never by opening one, and never a link, since the tidy removes the working folder that holds them",
    );
    // J-93 S2: the status command and the brief command stand on close's references page.
    expect(references("close")).toContain(
      "the files it changed and each brief as `greenline brief` wrote it",
    );
  });
});
