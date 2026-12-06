import type {
  ItemAuthor,
  PeopleDocument,
  PictureAge,
  PictureAgeDocument,
  TwinView,
  Unread,
} from "../../core/inspector/documents.ts";
import { INSPECT_SCHEMA } from "../../core/inspector/contract.ts";
import { fieldWords, type OthersReport } from "../../core/others.ts";
import { personHere } from "../authorship.ts";
import { othersHere, peopleClaimed } from "../others.ts";
import { remoteHere } from "../remote.ts";
import { workspaceSettings } from "../settings.ts";
import { recordsHere } from "../store.ts";
import { anotherPerson, personAuthor } from "./origins.ts";

/*
 * The People view's documents (J-256, rulings 8, 13 and 14): who holds which
 * branch, each open change on another person's twin by its typed fields,
 * the handles claimed on the artifacts' `main`, the decisions this checkout
 * has not been told, and the picture's age, the store's last fetch as the
 * status says it. Every field is read through the product's own readers,
 * `othersHere`, `peopleClaimed` and `remoteHere`, and every field another
 * person wrote passes `fieldWords`, as the status prints it. No line of
 * another person's record is read here: the others' index holds none.
 */

/** No reading of other people yet. */
const NO_OTHERS: OthersReport = {
  picture: null,
  claims: [],
  changes: [],
  decisions: [],
  toldDecisions: [],
  handle: null,
};

/** An author no trailer names. */
const NOBODY: ItemAuthor = { handle: null, name: null, agent: null };

/**
 * The picture of the other twins, as the status says it (ruling 14): the
 * store's last fetch, none where the store names no remote or never fetched.
 * @param root the code checkout's root
 * @returns the picture's age
 */
function pictureAgeOf(root: string): PictureAge {
  const manifest = workspaceSettings(root);
  const remote = manifest === undefined ? undefined : remoteHere(root, manifest);
  return {
    remote: remote?.named === true,
    fetched: remote?.named === true ? (remote.fetched ?? null) : null,
  };
}

/**
 * The picture's age, the bar's document.
 * @param root the code checkout's root
 * @returns the document
 */
export function pictureAgeDocument(root: string): Unread<PictureAgeDocument> {
  return { schema: INSPECT_SCHEMA, kind: "picture-age", picture: pictureAgeOf(root) };
}

/** A field another person wrote, as a line prints it; null stays null. */
function field(value: string | undefined | null): string | null {
  return value === undefined || value === null ? null : fieldWords(value);
}

/**
 * The People view's document (rulings 8 and 13).
 * @param root the code checkout's root
 * @returns the document
 */
export function peopleDocument(root: string): Unread<PeopleDocument> {
  const report = othersHere(root) ?? NO_OTHERS;
  const here = recordsHere(root);
  const me = personHere(root);
  const claimOf = new Map(report.claims.map((claim) => [claim.branch, claim]));
  return {
    schema: INSPECT_SCHEMA,
    kind: "people",
    picture: pictureAgeOf(root),
    you: { handle: report.handle, name: me.name ?? null, clone: here?.name ?? null },
    claims: report.claims.map((claim) => ({
      branch: fieldWords(claim.branch),
      holder: anotherPerson({
        handle: field(claim.holder.handle) ?? undefined,
        name: fieldWords(claim.holder.name),
        clone: fieldWords(claim.holder.clone),
      }),
      files: claim.files.map(fieldWords),
      since: fieldWords(claim.since),
      seen: claim.seen,
      stale: claim.stale,
      common: claim.common.map(fieldWords),
    })),
    changes: report.changes.map((change) => {
      const claim = claimOf.get(change.branch);
      const twin: TwinView | null =
        claim === undefined
          ? null
          : {
              name: `twin/${fieldWords(change.branch)}`,
              holder: anotherPerson({
                handle: field(claim.holder.handle) ?? undefined,
                name: fieldWords(claim.holder.name),
                clone: fieldWords(claim.holder.clone),
              }),
            };
      const author = personAuthor({
        handle: field(change.author.handle) ?? undefined,
        name: field(change.author.name) ?? undefined,
      });
      return {
        id: fieldWords(change.id),
        state: fieldWords(change.state),
        stamp: change.stamp,
        origin: { author, branch: fieldWords(change.branch), twin, binding: null },
      };
    }),
    handles:
      here === undefined
        ? []
        : peopleClaimed(here.store).map((claim) => ({
            handle: claim.handle,
            name: fieldWords(claim.name),
            since: claim.since,
            yours: claim.handle === report.handle,
          })),
    decisions: report.decisions.map((decision) => ({
      entry: fieldWords(decision.entry),
      author:
        personAuthor({
          handle: field(decision.author.handle) ?? undefined,
          name: field(decision.author.name) ?? undefined,
        }) ?? NOBODY,
      commit: decision.commit,
      at: decision.at,
    })),
  };
}
