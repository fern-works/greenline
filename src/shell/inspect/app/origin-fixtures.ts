import type {
  BindingView,
  BindingsDocument,
  BoundCommitView,
  ChangeBindingsView,
  ClaimView,
  CommitStateName,
  HandleView,
  ItemAuthor,
  Origin,
  OtherChangeView,
  PeopleDocument,
  PictureAge,
  TwinView,
  UntoldDecisionView,
} from "../../../core/inspector/documents.ts";

/*
 * The four fields the catalogue's specimens carry (J-256): an author by
 * handle and name, an author not recorded, this checkout's twin, the
 * holding twin another checkout of the machine stands behind, and another
 * person's twin; a change's commits counted by state with its landing, and
 * a commit in each of the five states. The fixtures read them; nothing here
 * reads the repository.
 */

/** This person, as the records name them. */
const ANN: ItemAuthor = { handle: "ann", name: "Ann Lee", agent: "claude-code" };

/** Another person, with a handle claimed. */
export const BEA: ItemAuthor = { handle: "bea", name: "Bea Park", agent: null };

/** This checkout's twin of the branch `feature`, which it holds. */
const HERE_TWIN: TwinView = {
  name: "twin/feature",
  holder: { whose: "this-checkout", handle: "ann", name: "Ann Lee", clone: "shelf-a1b2" },
};

/** The holding twin this checkout writes on while another checkout of the machine holds its branch's twin (J-262). */
export const HOLDING_TWIN: TwinView = {
  name: "detached/shelf-c3d4",
  holder: { whose: "another-checkout", handle: "ann", name: "Ann Lee", clone: "shelf-a1b2" },
};

/** Another person's twin of the branch `limits`. */
const BEA_TWIN: TwinView = {
  name: "twin/limits",
  holder: { whose: "another-person", handle: "bea", name: "Bea Park", clone: "shelf-e5f6" },
};

/** An item on this checkout's twin with its author, and no binding state. */
export const RECORD_ORIGIN: Origin = {
  author: ANN,
  branch: "feature",
  twin: HERE_TWIN,
  binding: null,
};

/** An item whose last commit carries no trailer: its author not recorded. */
export const UNRECORDED_ORIGIN: Origin = { ...RECORD_ORIGIN, author: null };

/** A change with a commit in each state, landed by its name. */
export const CHANGE_ORIGIN: Origin = {
  ...RECORD_ORIGIN,
  binding: {
    kind: "change",
    counts: { bound: 2, late: 1, guess: 1, raw: 1, loose: 1 },
    landed: {
      commit: "9c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d",
      how: "name",
      at: "2026-11-25T16:40:00.000Z",
    },
  },
};

/** A change with no commit yet. */
export const BARE_CHANGE_ORIGIN: Origin = {
  ...RECORD_ORIGIN,
  binding: {
    kind: "change",
    counts: { bound: 0, late: 0, guess: 0, raw: 0, loose: 0 },
    landed: null,
  },
};

/** A record commit the fixtures' commits are tied to. */
const RECORD_COMMIT = "4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f";

/**
 * A commit's four fields in a state.
 * @param state the commit's state
 * @param change the change it is tied to
 * @returns the fields
 */
export function commitOrigin(state: CommitStateName, change: string): Origin {
  const binding: BindingView = {
    kind: "commit",
    state,
    change: state === "raw" || state === "loose" ? null : change,
    record: state === "raw" ? null : RECORD_COMMIT,
  };
  return { ...RECORD_ORIGIN, binding };
}

/** The ids the views' fixtures name. */
const LIMITS = "2026-11-25-shelf-limits-a1b2";
const SEARCH = "2026-11-24-shelf-search-a1b2";

/** One commit in a state, for the Bindings view. */
function bound(
  hash: string,
  subject: string,
  state: CommitStateName,
  change: string,
): BoundCommitView {
  return {
    hash,
    subject,
    date: "2026-11-25T15:10:00.000Z",
    state,
    change: state === "raw" || state === "loose" ? null : change,
    record: state === "raw" ? null : state === "loose" ? "e".repeat(40) : RECORD_COMMIT,
    origin: commitOrigin(state, change),
  };
}

/** A change with a commit in each of the five states, and a landed one (J-256, ruling 17). */
export const CHANGE_BINDINGS: readonly ChangeBindingsView[] = [
  {
    change: { id: LIMITS, name: "Shelf limits", address: `/changes/${LIMITS}` },
    state: "in-progress",
    counts: { bound: 1, late: 1, guess: 1, raw: 1, loose: 1 },
    landed: null,
    origin: CHANGE_ORIGIN,
    commits: [
      bound(
        "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
        "Name the limit in the config",
        "loose",
        LIMITS,
      ),
      bound("2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c", "Fix a typo in the README", "raw", LIMITS),
      bound("3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d", "Count the shelf's items", "guess", LIMITS),
      bound(
        "4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e",
        "Refuse a shelf past its limit",
        "late",
        LIMITS,
      ),
      bound("5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f", "Add the limit's test", "bound", LIMITS),
    ],
    records: [
      {
        record: RECORD_COMMIT,
        commits: [
          "5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f",
          "4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e",
          "3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d",
        ],
      },
      { record: "e".repeat(40), commits: ["1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b"] },
    ],
  },
  {
    change: { id: SEARCH, name: "Shelf search", address: `/changes/${SEARCH}` },
    state: "done",
    counts: { bound: 2, late: 0, guess: 0, raw: 0, loose: 0 },
    origin: { ...CHANGE_ORIGIN, author: BEA },
    landed: {
      commit: "9c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d",
      how: "name",
      at: "2026-11-24T18:00:00.000Z",
    },
    commits: [
      bound(
        "6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a",
        "Search the shelf by title",
        "bound",
        SEARCH,
      ),
      bound("7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b", "Index the titles", "bound", SEARCH),
    ],
    records: [
      {
        record: RECORD_COMMIT,
        commits: [
          "7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b",
          "6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a",
        ],
      },
    ],
  },
];

/** The picture of the other people, taken a while ago. */
export const PICTURE_TAKEN: PictureAge = { remote: true, fetched: "2026-11-25T15:30:00.000Z" };

/** No picture: the store names no remote. */
export const NO_PICTURE: PictureAge = { remote: false, fetched: null };

/** Another person's live claim, and a stale one (J-256, ruling 17). */
export const CLAIMS: readonly ClaimView[] = [
  {
    branch: "limits",
    holder: BEA_TWIN.holder,
    files: ["src/shelf.js", "src/limits.js"],
    since: "2026-11-25T09:00:00.000Z",
    seen: "2026-11-25T15:30:00.000Z",
    stale: false,
    common: ["src/shelf.js"],
  },
  {
    branch: "old-export",
    holder: { whose: "another-person", handle: null, name: "Cal Moss", clone: "shelf-g7h8" },
    files: ["src/export.js"],
    since: "2026-11-10T09:00:00.000Z",
    seen: "2026-11-11T09:00:00.000Z",
    stale: true,
    common: [],
  },
];

/** An open change on another person's twin, by its fields alone. */
export const OTHER_CHANGES: readonly OtherChangeView[] = [
  {
    id: "2026-11-25-shelf-quota-e5f6",
    state: "open",
    stamp: "2026-11-25T14:00:00.000Z",
    origin: { author: BEA, branch: "limits", twin: BEA_TWIN, binding: null },
  },
];

/** A decision this checkout has not been told. */
export const UNTOLD: readonly UntoldDecisionView[] = [
  {
    entry: "- Shelves hold at most 200 items.",
    author: BEA,
    commit: "8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c",
    at: "2026-11-25T12:00:00.000Z",
  },
];

/** The handles claimed on the artifacts' main. */
export const HANDLES: readonly HandleView[] = [
  { handle: "ann", name: "Ann Lee", since: "2026-11-20T09:00:00.000Z", yours: true },
  { handle: "bea", name: "Bea Park", since: "2026-11-21T09:00:00.000Z", yours: false },
];

/** The People view's fields where another person is at work. */
export const PEOPLE_FIELDS: Omit<PeopleDocument, "schema" | "kind" | "read"> = {
  picture: PICTURE_TAKEN,
  you: { handle: "ann", name: "Ann Lee", clone: "shelf-a1b2" },
  claims: CLAIMS,
  changes: OTHER_CHANGES,
  handles: HANDLES,
  decisions: UNTOLD,
};

/** The People view's fields on a machine alone: no remote, no picture and no handle claimed. */
export const ALONE_FIELDS: Omit<PeopleDocument, "schema" | "kind" | "read"> = {
  picture: NO_PICTURE,
  you: { handle: null, name: "Ann Lee", clone: "shelf-a1b2" },
  claims: [],
  changes: [],
  handles: [],
  decisions: [],
};

/** The Bindings view's fields. */
export const BINDINGS_FIELDS: Omit<BindingsDocument, "schema" | "kind" | "read"> = {
  branch: "feature",
  twin: HERE_TWIN,
  changes: CHANGE_BINDINGS,
  bare: 1,
  unmerged: [{ with: "twin/other", files: ["ledger/2026-11-23-shelf-shared.md"], by: "follow" }],
  unavailable: null,
};
