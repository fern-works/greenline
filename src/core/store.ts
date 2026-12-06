/*
 * The store, its pure half (J-246, J-248, J-250; `docs/SPEC.md`, "The
 * store"): every place of the practice, named once. A project's places are
 * paths from the workspace's root, `/`-separated as git and the records
 * write them: the settings file `.greenline.json`, the guides in each
 * harness's skills folder and dsh's wiring; no greenline folder stands in
 * the project. The greenline home's places are paths from the home, a
 * store's places paths from its folder in the home, its local files among
 * them, and the artifacts' files paths in the artifacts' tree. With them,
 * the pattern of a change's id, which a plan's directory takes too, and the
 * name of a store's folder. The shell half, `src/shell/store.ts`, joins a place to its
 * root and holds both git handles. No other module of `src/` names a place
 * (the gate's `store-paths` row). It imports nothing, so the inspector's
 * browser app reads it as the core does.
 */

/** The practice's old folder at a workspace's root before 0.3.0, which no install writes and the before-write guard refuses (N-77, section 13), and the greenline home's name in the person's home folder. */
const FOLDER = ".greenline";

/**
 * Every place of a project, each a path from the workspace's root (J-250,
 * ruling 21): the settings file and each harness's own wiring that names
 * greenline; no greenline folder stands in the project (N-77, section 3).
 */
export interface StorePlaces {
  /** The project's one settings file, at the root: what `.greenline.json` holds (`docs/SPEC.md` §5). */
  readonly settings: string;
  /** The practice's old folder, which no install writes: the before-write guard refuses a write under it and names the right folder. */
  readonly folder: string;
  /** The hook configuration dsh's bridge reads, in that harness's own wiring. */
  readonly dshHooks: string;
}

/** A place the store names. */
export type StorePlace = keyof StorePlaces;

/** Every place of a project, as a path from the workspace's root. */
export const STORE: StorePlaces = {
  settings: `${FOLDER}.json`,
  folder: FOLDER,
  dshHooks: ".dsh/hooks/greenline.json",
};

/**
 * The places an install wrote, as an owner names them: the settings file
 * first where it is among them, then each file at the root by its name and each top folder by its
 * name with a slash, a folder that holds one file named by that file's path;
 * `init`'s line and the writer's `install-commit` refusal name them so
 * (J-291, ruling 2; J-300, ruling 2).
 * @param written the files the install wrote, their paths from the root
 * @returns the places, sorted after the settings file
 */
export function installedPlaces(written: Iterable<string>): readonly string[] {
  const byTop = new Map<string, string[]>();
  let settings = false;
  for (const path of written) {
    if (path === STORE.settings) {
      settings = true;
      continue;
    }
    const [top = path] = path.split("/");
    byTop.set(top, [...(byTop.get(top) ?? []), path]);
  }
  const places = [...byTop.entries()].map(([top, paths]) =>
    paths.length === 1 ? (paths[0] ?? top) : `${top}/`,
  );
  return [...(settings ? [STORE.settings] : []), ...places.toSorted()];
}

/** The roster's folder in each harness's tree, where the skills, the guides and the notices stand (J-250, ruling 21). */
export const SKILL_ROOTS = {
  "claude-code": ".claude/skills",
  codex: ".agents/skills",
} as const;

/** The guides and the notices, each a file in the roster's folder of every harness the workspace targets (J-250, ruling 21). */
export const GUIDES = {
  /** The work guide: the homes, the lifetimes, the plan directory, the settings. */
  work: "WORK.md",
  /** The ledger guide: the change record and the skeleton of each mode. */
  ledger: "LEDGER.md",
  /** The third-party notices. */
  notices: "THIRD_PARTY_NOTICES.md",
} as const;

/** A guide or the notices. */
export type Guide = keyof typeof GUIDES;

/**
 * A guide's path from a workspace's root in one harness's tree.
 * @param target the harness, by its target's name
 * @param guide the guide
 * @returns the path
 */
export function guidePlace(target: keyof typeof SKILL_ROOTS, guide: Guide): string {
  return `${SKILL_ROOTS[target]}/${GUIDES[guide]}`;
}

/** The ledger guide as a refusal and the brief name it: its file's name, which stands in the roster's folder beside the skills. */
export const LEDGER_GUIDE_NAME: string = GUIDES.ledger;

/**
 * The places of a records folder (J-249, ruling 18), each a path in the
 * folder, which is a path in the artifacts' tree too: the ledger but its
 * guide, the plan directories, the visuals, the decisions book and the
 * policy changes, in today's shapes.
 */
export interface RecordsPlaces {
  /** The ledger: the change records and their folders. */
  readonly ledger: string;
  /** The connector's receipts, which move with the ledger. */
  readonly receipts: string;
  /** The discussions' records. */
  readonly discussions: string;
  /** The interface home: the marks and the captures' index with no change open. */
  readonly interface: string;
  /** The plan directories. */
  readonly plans: string;
  /** The visual home. */
  readonly visuals: string;
  /** The decision book. */
  readonly decisions: string;
  /** The policy changes the viewer records. */
  readonly policyChanges: string;
}

/** A place of a records folder. */
export type RecordsPlace = keyof RecordsPlaces;

/** The places of a records folder, each a path in the folder and in the artifacts' tree. */
export const RECORDS: RecordsPlaces = {
  ledger: "ledger",
  receipts: "ledger/receipts",
  discussions: "ledger/discussions",
  interface: "ledger/interface",
  plans: "plans",
  visuals: "visuals",
  decisions: "DECISIONS.md",
  policyChanges: "policy-changes.json",
};

/**
 * The places a record lived in the project before 0.3.0, each a path from
 * the workspace's root, which the before-write guard refuses and names the
 * records folder for (J-249, ruling 24): the ledger, the plans and the
 * visuals. Any other path under the old folder is refused too, naming the
 * store's local folder for the working files and the records folder for the
 * rest (J-250, ruling 21).
 */
export const PROJECT_RECORDS: readonly string[] = [
  `${FOLDER}/ledger`,
  `${FOLDER}/plans`,
  `${FOLDER}/visuals`,
];

/** The working files' old place in the project, which the before-write guard names the store's local folder for. */
export const PROJECT_WORKING: string = `${FOLDER}/tmp`;

/**
 * The project's greenline folder before 0.3.0 (J-250): none stands in a
 * project since, and a path under it in a commit made before is the
 * practice's own, a record or a working file that rode in the code, never a
 * change's code, so the history's readers leave it out of a change's files.
 */
export const PROJECT_FOLDER: string = FOLDER;

/**
 * A place as the source of a regular expression, each character a pattern
 * reads specially escaped, so a pattern over paths names the place once.
 * @param place the place
 * @returns the escaped source
 */
export function placePattern(place: StorePlace): string {
  return STORE[place].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A place of a records folder as the source of a regular expression over
 * paths in the folder, escaped as {@link placePattern} escapes.
 * @param place the place
 * @returns the escaped source
 */
export function recordsPattern(place: RecordsPlace): string {
  return RECORDS[place].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The greenline home's folder in the person's home folder, where `GREENLINE_HOME` names none other. */
export const HOME_FOLDER: string = FOLDER;

/** The places of the greenline home, each a path from the home. */
export interface HomePlaces {
  /** The stores, one folder per codebase. */
  readonly stores: string;
  /** The person's settings: a default and an entry per codebase where it differs. */
  readonly settings: string;
  /** The git hooks' scripts an older git reaches through `core.hooksPath`; they name no project. */
  readonly hooks: string;
}

/** A place of the greenline home. */
export type HomePlace = keyof HomePlaces;

/** The places of the greenline home, as paths from the home. */
export const HOME: HomePlaces = {
  stores: "stores",
  settings: "settings.json",
  hooks: "hooks",
};

/** The places of one store, each a path from the store's folder. */
export interface StoreFolderPlaces {
  /** The artifacts' one history, a bare repository. */
  readonly repository: string;
  /** The records folders, one per code checkout, each a worktree of the repository on its twin. */
  readonly records: string;
  /** The local files, in no records folder: they never leave the machine. */
  readonly local: string;
  /** The stem of the writer's own git index, one file per commit beside it (J-249, ruling 21). */
  readonly index: string;
  /** The writer's lock, held from the parent's tree to the folder's own index (J-249, ruling 21). */
  readonly lock: string;
  /** The derived index: each twin's guard lines, stamped with its commit (J-249, ruling 16). */
  readonly derived: string;
  /** The derived index's holders: which checkout holds each twin, its code folder, and the holding twins that wait for a merge (J-262, ruling 6). */
  readonly holders: string;
  /** The derived index's bindings, a folder kept by the change: each change's binding lines on every twin and the record commits that appended them, which answers which record a code commit belongs to (J-252, rulings 5 and 34; N-77, section 5, statement 7). */
  readonly bindings: string;
  /** The binder's notes, one pair of files for each checkout by its name: the last prepared binding, and the code commits the hooks saw made (J-252, rulings 3 and 12). */
  readonly binder: string;
  /** The derived index of other people: their twin claims, their twins' open changes and the decisions `main` gained, which a hook reads with no git process (J-255, ruling 13). */
  readonly others: string;
  /** What each checkout was told of other people, one file by the checkout's name (J-255, rulings 15 and 21). */
  readonly told: string;
  /** The twins left unmerged and the file that kept each, by the receiving twin, which the status names (J-253, rulings 10 and 17). */
  readonly unmerged: string;
  /** The pages a twin took from another before a refresh, each with the blob it took, by the twin (J-253, ruling 14). */
  readonly taken: string;
  /** For each checkout, the code's refs its twins' work last read, so a command that finds them unmoved starts no git process (J-253, ruling 18). */
  readonly followed: string;
  /** The files a released checkout's doors refused, one folder for each released checkout by its name (J-262, ruling 10). */
  readonly released: string;
  /** For each checkout whose holding twin stands in for a branch's twin another checkout held, that twin, one file by the checkout's name (J-262, ruling 8). */
  readonly holding: string;
  /** Each records folder's base: the commit of its twin its files were last laid at, by the checkout's name (J-249, ruling 21). */
  readonly bases: string;
  /** The checkouts' names, each with the path that last used it (J-249, ruling 11). */
  readonly checkouts: string;
  /** The local event log of what a snapshot left unsaved and why. */
  readonly events: string;
  /** Files set aside while a records folder is built over them (J-249, ruling 12). */
  readonly aside: string;
  /** The lock bodies the artifacts hold, copied for a read that starts no git process. */
  readonly locks: string;
  /** The pairing file as `main` last held it, copied for a read that starts no git process. */
  readonly pairing: string;
  /** The working files, one folder for each change by its id, shared by the store's checkouts; `greenline tidy` removes a closed change's (J-250, ruling 21). */
  readonly work: string;
  /** A session's facts: the turn counter, the turn's words and the owner's journal, shared by the store's checkouts. */
  readonly sessions: string;
  /** The practice files a check's code tree left out, one file by the set's key, which the status rebuilds a check's tree under (J-292, ruling 3). */
  readonly practices: string;
  /** A session's skill loads noted for no change. */
  readonly skillLoads: string;
  /** The calls the harness events hold between a tool's start and its end. */
  readonly calls: string;
  /** The inspectors' address files, one for each checkout by its name. */
  readonly inspectAddress: string;
  /** The workspace's write lock, held while a command writes. */
  readonly workspaceLock: string;
  /** What the last transport to and from the artifacts remote saw, which the status reads with no git process (J-254, rulings 12 and 17). */
  readonly transport: string;
  /** The transport's lock: one transport runs for a store at a time (ruling 17). */
  readonly transportLock: string;
  /** The mark a transport leaves where another held the lock, so the holder runs once more and carries what came since (ruling 17). */
  readonly transportAgain: string;
  /** The redactions made here, each by the first commit it rewrote, so no fetch of the old twin lays the path back (J-254, rulings 27 and 35). */
  readonly redacted: string;
  /** The note a share from now leaves before it changes anything, and removes once it finishes; while it stands nothing is sent (J-254, ruling 32). */
  readonly sharing: string;
}

/** A place of a store. */
export type StoreFolderPlace = keyof StoreFolderPlaces;

/** The places of one store, as paths from the store's folder. */
export const STORE_FOLDER: StoreFolderPlaces = {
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
};

/** The file in a code checkout's own git directory that names its records folder (J-249, ruling 11). */
export const CHECKOUT_FILE = "greenline-checkout";

/** The environment variable that marks a git process as greenline's writer; the store's own hook refuses a ref change without it (J-249, ruling 22). */
export const WRITER_MARK = "GREENLINE_WRITER";

/**
 * A checkout's name (J-249, ruling 11): the code checkout's folder name
 * made safe for a ref, a hyphen and four random characters.
 * @param folder the code checkout's folder name
 * @param tail four random characters, letters and digits
 * @returns the name
 */
export function checkoutName(folder: string, tail: string): string {
  const name = folder
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/\.lock$/, "");
  return `${name === "" ? "checkout" : name}-${tail}`;
}

/** Where the code's HEAD is, as its files say: on a branch, detached at a commit, or on a branch not yet born. */
export type CodeHead =
  | { readonly kind: "branch"; readonly branch: string }
  | { readonly kind: "detached"; readonly commit: string };

/**
 * A checkout's holding twin (N-77, sections 6 and 11; J-262, ruling 2):
 * `detached/<checkout>`, for both of its uses, a checkout with no branch and
 * a checkout whose branch's twin another checkout of the machine holds.
 * @param checkout the checkout's name
 * @returns the twin's branch name in the artifacts
 */
export function holdingTwin(checkout: string): string {
  return `detached/${checkout}`;
}

/**
 * The twin of the code's HEAD (N-77, sections 6 and 11): `main` for the
 * code's default branch, `twin/<branch>` for any other, and the holding
 * twin `detached/<checkout>` for a checkout with no branch.
 * @param head where the code's HEAD is
 * @param defaultBranch whether the branch is the code's default
 * @param checkout this checkout's name
 * @returns the twin's branch name in the artifacts
 */
export function twinOf(head: CodeHead, defaultBranch: boolean, checkout: string): string {
  if (head.kind === "detached") return holdingTwin(checkout);
  return defaultBranch ? "main" : `twin/${head.branch}`;
}

/**
 * A twin's whole ref in the store (J-254, ruling 14): a branch of the store
 * by its name, `main`, `twin/<branch>` or a holding twin, and a fetched twin
 * by the whole ref it was fetched under, `refs/remotes/<source>/<branch>`,
 * never laid over a branch of the store.
 * @param twin the twin's name, or a fetched twin's whole ref
 * @returns the whole ref
 */
export function twinRef(twin: string): string {
  return twin.startsWith("refs/") ? twin : `refs/heads/${twin}`;
}

/**
 * A twin's name as the status and a merge's message show it: a fetched
 * twin's ref without `refs/remotes/`, so `origin/twin/<branch>`.
 * @param twin the twin's name or whole ref
 * @returns the name shown
 */
export function twinShown(twin: string): string {
  return twin.replace(/^refs\/remotes\//, "").replace(/^refs\/heads\//, "");
}

/** The files of the artifacts' tree on `main` this job writes, each a path in the tree. */
export const ARTIFACTS = {
  /** The pairing file: the pair's id and signature, the anchor and the code's addresses. */
  pairing: "pairing.json",
  /** The artifacts' format number. */
  format: "format",
  /** The lock bodies, each under the digest of its own content. */
  locks: "locks",
} as const;

/**
 * A lock body's path in the artifacts' tree, under the digest of its own content.
 * @param digest the lock's digest
 * @returns the path
 */
export function lockPlace(digest: string): string {
  return `${ARTIFACTS.locks}/${digest}.json`;
}

/** How many characters of the signature a store's folder name carries. */
export const STORE_SIGNATURE_CHARACTERS = 12;

/**
 * The name of a codebase's store in the home: the project's folder name,
 * lower case with anything but a letter, a digit, a dot, an underscore or a
 * hyphen made a hyphen, then the signature's first characters.
 * @param project the code checkout's folder name
 * @param signature the pair's signature
 * @returns the store's folder name under `stores/`
 */
export function storeName(project: string, signature: string): string {
  const name = project
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+/, "");
  return `${name === "" ? "project" : name}-${signature.slice(0, STORE_SIGNATURE_CHARACTERS)}`;
}

/** The slug of an id: lowercase words of letters and digits joined by single hyphens. */
const SLUG = String.raw`[a-z0-9]+(?:-[a-z0-9]+)*`;

/**
 * A change's id, a date and a slug, as the source to embed in a larger
 * pattern; it captures nothing. The slug admits the four random characters
 * `greenline open` appends (J-250, ruling 17), so the pattern reads every id
 * as it did before the tail; a plan directory takes its planning change's id
 * (ruling 19).
 */
export const CHANGE_ID_SOURCE: string = String.raw`\d{4}-\d{2}-\d{2}-${SLUG}`;

/** A change id's pattern: a date and a slug, the year, month and day captured; `changeId` also requires the date to be real. */
export const CHANGE_ID: RegExp = new RegExp(String.raw`^(\d{4})-(\d{2})-(\d{2})-${SLUG}$`);
