import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { err, ok, type Result } from "../commons/result.ts";
import type { Manifest } from "../core/manifest.ts";
import {
  ARTIFACTS_REMOTE,
  FETCHED_PREFIX,
  forgeRepository,
  KEPT_PREFIX,
  knowledgePath,
  recordOfPath,
  type ShareView,
} from "../core/remote.ts";
import { BINDING_MESSAGE_KEY, bindingIdsOfMessage } from "../core/binding.ts";
import { CHANGE_ID, RECORDS } from "../core/store.ts";
import { installLayoutOf } from "./personal.ts";
import { withAuthorship } from "../core/others.ts";
import { writerAuthorship } from "./authorship.ts";
import { runForgeTool } from "./process.ts";
import {
  artifactsAddressOf,
  attachStore,
  nameRemote,
  noteTransport,
  PERSONAL_REFUSAL,
  RemoteRefused,
  SHARE_BEGUN_WORDS,
  shareBegun,
  transportNote,
  transportRun,
} from "./remote.ts";
import {
  artifactsAt,
  gitFirstLine,
  openStore,
  refValueOf,
  storeFolderPath,
  storeRefsUnder,
  storeRemoteOf,
  worktreeTwins,
  type GitRun,
} from "./store.ts";
import { runTransport, type TransportDone } from "./transport.ts";
import { FORGE_TOOL, readersDoor, visibilityOf, type ReadersCheck } from "./readers.ts";
import { catchUpFolder, refreshGuardLines, withWriterLock } from "./writer.ts";
import { rebindByChange } from "./redact.ts";

/*
 * The first share (J-254, rulings 5 and 27; N-77, section 15, statements 3
 * and 6): what would leave shown first, the count of changes, their dates
 * and the largest files, and nothing sent before the owner's choice. On the
 * owner's word, all of it or from now: the artifacts remote created private
 * through the forge's own tool where it does not stand, its visibility read
 * back, or its address printed for the owner to create by hand where no
 * forge tool is on the path; the same-readers check before anything is
 * sent, which refuses a public artifacts remote for a private code remote
 * and asks where it cannot read them; and, from now, the sent `main` begun
 * again at the pair's first commit with one commit of the knowledge as it
 * stands, the earlier history kept under a local name `send` never pushes.
 */

const QUIET: GitRun = { stdio: ["pipe", "pipe", "pipe"] };

/** The forge's own tool, which greenline runs and never stands in for. */

/** How many of the largest files the first share names. */
const LARGEST = 5;

/** The store's own twins, `main` and every `twin/<branch>`, with their tips, read by one git process. */
function ownTwins(store: string): ReadonlyMap<string, string> {
  const listed = artifactsAt(store).text(
    [
      "for-each-ref",
      "--format=%(refname:short) %(objectname)",
      "refs/heads/main",
      "refs/heads/twin/",
    ],
    QUIET,
  );
  return new Map(
    listed.split("\n").flatMap((line): [string, string][] => {
      const [name, tip] = line.trim().split(" ");
      return name === undefined || tip === undefined || name === "" ? [] : [[name, tip]];
    }),
  );
}

/**
 * What a first share of all of it would send (ruling 27): the changes whose
 * records the store's own twins hold, their dates by their ids, and the
 * largest files of their trees; read with git alone and sent nowhere.
 * @param store the store's folder
 * @returns the view
 */
export function shareView(store: string): ShareView {
  const changes = new Set<string>();
  const sizes = new Map<string, number>();
  const record = new RegExp(`^${RECORDS.ledger}/([^/]+)\\.md$`);
  for (const tip of ownTwins(store).values()) {
    const listed = artifactsAt(store).text(["ls-tree", "-r", "-l", "-z", tip], {
      ...QUIET,
      maxBuffer: 256 * 1024 * 1024,
    });
    for (const entry of listed.split("\0")) {
      const match = /^\d+ blob [0-9a-f]+\s+(\d+)\t(.+)$/s.exec(entry);
      if (match?.[1] === undefined || match[2] === undefined) continue;
      const path = match[2];
      sizes.set(path, Math.max(sizes.get(path) ?? 0, Number.parseInt(match[1], 10)));
      const id = record.exec(path)?.[1];
      if (id !== undefined && CHANGE_ID.test(id)) changes.add(id);
    }
  }
  const ids = [...changes].sort();
  const dates = ids.map((id) => id.slice(0, 10)).sort();
  return {
    changes: ids,
    from: dates[0],
    to: dates.at(-1),
    largest: [...sizes]
      .map(([path, bytes]) => ({ path, bytes }))
      .sort((a, b) => b.bytes - a.bytes || (a.path < b.path ? -1 : 1))
      .slice(0, LARGEST),
  };
}

/** Whether an address answers git, and whether it holds any branch, by one git process. */
function standing(store: string, address: string): "empty" | "holds" | "absent" {
  try {
    const listed = artifactsAt(store).text(["ls-remote", "--heads", address], transportRun());
    return listed.trim() === "" ? "empty" : "holds";
  } catch {
    return "absent";
  }
}

/** The owner's choice at the first share: all of it, or from now. */
export type ShareChoice = "all" | "from-now";

/** What a share did. */
export type Shared =
  | {
      readonly kind: "sent";
      readonly address: string;
      readonly created: boolean;
      readonly readers: ReadersCheck;
      readonly fromNow: FromNow | undefined;
      readonly sent: TransportDone;
    }
  | { readonly kind: "by-hand"; readonly address: string };

/**
 * Create the artifacts remote private through the forge's own tool and read
 * its visibility back (ruling 27): undefined where no forge tool is on the
 * path or the address names no forge repository, the owner then creating it
 * by hand.
 * @param root the code checkout's root
 * @param address the address
 * @returns created, the hand's turn, or why the forge refused
 */
function createRemote(root: string, address: string): Result<"created" | "by-hand", RemoteRefused> {
  const repository = forgeRepository(address);
  if (repository === undefined) return ok("by-hand");
  const created = runForgeTool(
    FORGE_TOOL,
    ["repo", "create", repository, "--private"],
    process.env,
    root,
  );
  if (created.kind === "missing") return ok("by-hand");
  if (created.code !== 0)
    return err(
      new RemoteRefused(
        `the forge's tool did not create ${repository}: ${created.stderr.trim().split("\n")[0] ?? ""}`,
      ),
    );
  const seen = visibilityOf(root, repository);
  if (seen !== "PRIVATE")
    return err(
      new RemoteRefused(
        `the forge reads ${repository} as ${seen === undefined ? "unknown" : seen.toLowerCase()}, not private, so nothing is sent; make it private and share again`,
      ),
    );
  return ok("created");
}

/** A twin a share from now built again: its name and where its old tip is kept. */
export interface Rebuilt {
  readonly twin: string;
  readonly kept: string;
}

/** What a share from now did to this store: where the earlier main is kept, whether the remote's main was taken, and each twin built again. */
export interface FromNow {
  readonly kept: string;
  readonly took: boolean;
  readonly rebuilt: readonly Rebuilt[];
}

/** The points a share from now passes, where a test's seam acts as a kill would. */
export type ShareStep = "begun" | "named" | "main" | "twin";

/** The name under `refs/kept/` that holds a commit for a branch: the one that holds it already, or the next free one. */
function keptName(store: string, branch: string, commit: string): string {
  const taken = storeRefsUnder(store, `${KEPT_PREFIX}${branch}-`);
  for (const [name, tip] of taken) if (tip === commit) return name;
  for (let n = 1; ; n++) {
    const name = `${KEPT_PREFIX}${branch}-${String(n)}`;
    if (!taken.has(name)) return name;
  }
}

/** The writer's person, the author and committer of a commit greenline builds. */
const WRITER = {
  GIT_AUTHOR_NAME: "greenline",
  GIT_AUTHOR_EMAIL: "writer@greenline.invalid",
  GIT_COMMITTER_NAME: "greenline",
  GIT_COMMITTER_EMAIL: "writer@greenline.invalid",
};

/** Whether a path is the knowledge's or a record's, which a share from now carries. */
function shared(path: string): boolean {
  return knowledgePath(path) || recordOfPath(path) !== undefined;
}

/** One entry of a tree as `update-index --index-info` takes it, or its removal where the tree lacks the path. */
function entriesAt(store: string, commit: string, paths: readonly string[]): readonly string[] {
  if (paths.length === 0) return [];
  const listed = artifactsAt(store)
    .text(["ls-tree", "-r", "-z", commit, "--", ...paths], {
      ...QUIET,
      maxBuffer: 256 * 1024 * 1024,
    })
    .split("\0")
    .filter((entry) => entry !== "");
  const present = new Map<string, string>();
  for (const entry of listed) {
    const match = /^(\d+) blob ([0-9a-f]+)\t(.+)$/s.exec(entry);
    if (match?.[3] !== undefined) present.set(match[3], `${match[1] ?? ""} ${match[2] ?? ""}`);
  }
  return paths.map((path) => {
    const entry = present.get(path);
    return entry === undefined ? `0 ${"0".repeat(40)}\t${path}` : `${entry}\t${path}`;
  });
}

/** A commit of a tree built from a base's tree with entries laid over it. */
function commitOver(
  store: string,
  base: string,
  entries: readonly string[],
  parent: string,
  message: string,
): string {
  const git = artifactsAt(store);
  const index = `${git.root}/greenline-share-index-${String(process.pid)}`;
  try {
    const indexed = { ...QUIET, env: { ...process.env, GIT_INDEX_FILE: index } };
    if (base === "") git.text(["read-tree", "--empty"], indexed);
    else git.text(["read-tree", base], indexed);
    if (entries.length > 0)
      git.text(["update-index", "--index-info"], { ...indexed, input: `${entries.join("\n")}\n` });
    const tree = git.text(["write-tree"], indexed).trim();
    return git
      .text(
        ["commit-tree", tree, "-p", parent, "-m", withAuthorship(message, writerAuthorship(store))],
        {
          ...QUIET,
          env: { ...process.env, ...WRITER },
        },
      )
      .trim();
  } finally {
    rmSync(index, { force: true });
  }
}

/** The commit of the knowledge as `main` holds it, on the pair's first commit. */
function knowledgeCommit(store: string, old: string, signature: string): string {
  const paths = artifactsAt(store)
    .text(["ls-tree", "-r", "-z", "--name-only", old], { ...QUIET, maxBuffer: 256 * 1024 * 1024 })
    .split("\0")
    .filter((path) => path !== "" && knowledgePath(path));
  return commitOver(
    store,
    "",
    entriesAt(store, old, paths),
    signature,
    "greenline: the knowledge as it stands, shared from now",
  );
}

/** Whether one commit of the store holds another. */
function holds(store: string, tip: string, commit: string): boolean {
  if (tip === commit) return true;
  try {
    artifactsAt(store).text(["merge-base", "--is-ancestor", commit, tip], QUIET);
    return true;
  } catch {
    return false;
  }
}

/** Where a twin left the old main: the best common commit of the two, or undefined where they share none. */
function leftAt(store: string, tip: string, old: string): string | undefined {
  try {
    return artifactsAt(store).text(["merge-base", tip, old], QUIET).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The record commits of a twin's own work, oldest first, each with the binding lines its message names. */
function recordCommits(
  store: string,
  tip: string,
  from: string,
): ReadonlyMap<string, readonly string[]> {
  const listed = artifactsAt(store).text(
    [
      "log",
      "--reverse",
      "--format=%x1e%H%x00%B",
      `--grep=^${BINDING_MESSAGE_KEY}:`,
      tip,
      "--not",
      from,
      "--",
    ],
    { ...QUIET, maxBuffer: 64 * 1024 * 1024 },
  );
  const out = new Map<string, readonly string[]>();
  for (const entry of listed.split("\x1e")) {
    const [hash = "", message = ""] = entry.split("\0");
    if (/^[0-9a-f]{40,64}$/.test(hash.trim())) out.set(hash.trim(), bindingIdsOfMessage(message));
  }
  return out;
}

/**
 * Begin the store again from now (rulings 27 and 32), under the store's
 * lock, each step one a rerun after a kill finds done and passes: `main`
 * begun at the pair's first commit with one commit of the knowledge as it
 * stands, or, where the remote already holds branches, the remote's `main`
 * taken as this store's, the earlier `main` kept under `refs/kept/`; and
 * each twin, a branch's or a checkout's holding twin, that still holds the
 * old history made one commit on the new `main` of the files it changed
 * since it left the old `main`, as they are at its tip and only the
 * knowledge's or a record's, its old tip kept
 * beside it, its commits bound again by their change's id, and each records
 * folder brought to its twin. No commit of the old history is replayed.
 * @param root the code checkout's root
 * @param store the store's folder
 * @param signature the pair's first commit
 * @param remoteMain the remote's main, where the remote holds branches
 * @param old the old main the share began from
 * @param at a test's seam at each step
 * @returns what it did, or why it could not
 */
function shareFromNow(
  root: string,
  store: string,
  signature: string,
  remoteMain: string | undefined,
  old: string,
  at?: (step: ShareStep) => void,
): Result<FromNow, RemoteRefused> {
  const done = withWriterLock(store, (held): Result<FromNow, RemoteRefused> => {
    const git = artifactsAt(store);
    const current = refValueOf(store, "refs/heads/main");
    if (current === undefined) return err(new RemoteRefused("the store has no main yet"));
    try {
      // main still holds the old history until it is begun again; a save on it since is kept with it.
      let kept = keptName(store, "main", old);
      if (holds(store, current, old)) {
        kept = keptName(store, "main", current);
        git.text(["update-ref", kept, current], QUIET);
        const base = remoteMain ?? knowledgeCommit(store, current, signature);
        git.text(["update-ref", "refs/heads/main", base, current], QUIET);
      }
      refreshGuardLines(held, "main");
      at?.("main");
      const main = refValueOf(store, "refs/heads/main") ?? signature;
      const rebuilt: Rebuilt[] = [];
      // A branch's twin and a checkout's holding twin alike, so no twin keeps the old history (ruling 32).
      const twins = [
        ...storeRefsUnder(store, "refs/heads/twin/"),
        ...storeRefsUnder(store, "refs/heads/detached/"),
      ];
      for (const [ref, tip] of twins) {
        const twin = ref.slice("refs/heads/".length);
        // A twin holds the old history where it shares a commit with the old main that the new main lacks.
        const left = leftAt(store, tip, old);
        if (left === undefined || holds(store, main, left)) continue;
        const changed = git
          .text(["diff", "--name-only", "--no-renames", "-z", left, tip, "--"], {
            ...QUIET,
            maxBuffer: 64 * 1024 * 1024,
          })
          .split("\0")
          .filter((path) => path !== "" && shared(path));
        const own = recordCommits(store, tip, left);
        const keptTwin = keptName(store, twin, tip);
        git.text(["update-ref", keptTwin, tip], QUIET);
        const message = [
          `greenline: ${twin}'s own work, shared from now`,
          "",
          ...[...own.values()].flat().map((id) => `${BINDING_MESSAGE_KEY}: ${id}`),
        ].join("\n");
        const next =
          changed.length === 0
            ? main
            : commitOver(store, main, entriesAt(store, tip, changed), main, message);
        git.text(["update-ref", ref, next, tip], QUIET);
        refreshGuardLines(held, twin);
        if (next !== main)
          rebindByChange(
            held,
            root,
            twin,
            new Map([...own.keys()].map((commit) => [commit, next])),
            own,
          );
        rebuilt.push({ twin, kept: keptTwin });
        at?.("twin");
      }
      // Each records folder follows its rebuilt twin, the earlier changes' records leaving it.
      for (const [twin, name] of worktreeTwins(store))
        if (twin === "main" || twin.startsWith("twin/") || twin.startsWith("detached/"))
          catchUpFolder({ store, name, folder: storeFolderPath(store, "records", name) });
      return ok({ kept, took: remoteMain !== undefined, rebuilt });
    } catch (error) {
      return err(new RemoteRefused(gitFirstLine(error instanceof Error ? error : String(error))));
    }
  });
  return done._tag === "ok" ? done.value : err(new RemoteRefused(done.error.message));
}

/**
 * The first share on the owner's word (rulings 5, 27 and 32): refused on a
 * personal install; the artifacts remote created where it does not stand,
 * or its address printed for the owner where no forge tool can; the
 * same-readers check before anything leaves; from now, refused once the
 * store names its remote unless an earlier one stands begun, its note
 * written before anything changes, the remote named, `main` and the twins
 * begun again and the note removed; then the first send.
 * @param root the code checkout's root
 * @param manifest the workspace's settings
 * @param choice the owner's choice
 * @param sameReaders the owner's word that the readers are the same, where the forge cannot read them
 * @param modes the modes' order, fastest first
 * @param at a test's seam at each step of a share from now
 * @returns what it did, or why not
 */
export function shareFirst(
  root: string,
  manifest: Manifest,
  choice: ShareChoice,
  sameReaders: boolean,
  modes?: () => readonly string[] | undefined,
  at?: (step: ShareStep) => void,
): Result<Shared, RemoteRefused> {
  if (installLayoutOf(root) === "personal") return err(new RemoteRefused(PERSONAL_REFUSAL));
  const pair = manifest.pair;
  if (pair === undefined)
    return err(new RemoteRefused("this install is unpaired; 'greenline init' creates its pair"));
  const opened = openStore(root, pair);
  if (opened._tag === "err") return err(new RemoteRefused(opened.error.message));
  const store = opened.value;
  const begun = shareBegun(store);
  if (choice === "from-now" && begun === undefined && sharedAlready(store))
    return err(
      new RemoteRefused(
        "this store names its artifacts remote already, so its history is not begun again: a share from now is the first share's choice alone",
      ),
    );
  if (choice === "all" && begun !== undefined) return err(new RemoteRefused(SHARE_BEGUN_WORDS));
  const address = artifactsAddressOf(root, manifest)?.address;
  if (address === undefined)
    return err(
      new RemoteRefused(
        "the code names no origin to derive the artifacts remote's address from; 'greenline attach <address>' names it",
      ),
    );
  let stands = standing(store, address);
  let created = false;
  if (stands === "absent") {
    const made = createRemote(root, address);
    if (made._tag === "err") return made;
    if (made.value === "by-hand") return ok({ kind: "by-hand", address });
    created = true;
    stands = standing(store, address);
    if (stands === "absent")
      return err(new RemoteRefused(`${address} does not answer git after it was created`));
  }
  const door = readersDoor(root, store, address, sameReaders);
  if (door.kind !== "open") return err(new RemoteRefused(door.reason));
  const readers = door.check;
  // From now notes that it has begun before it changes anything, so a kill leaves a store that sends nothing (ruling 32).
  let old = begun?.old ?? "";
  if (choice === "from-now") {
    if (old === "") old = refValueOf(store, "refs/heads/main") ?? "";
    if (old === "") return err(new RemoteRefused("the store has no main yet"));
    noteShareBegun(store, old);
    at?.("begun");
  }
  if (stands === "holds") {
    // From now on a remote that holds branches takes the remote's main, never merging this store's earlier one (ruling 32).
    const attached = attachStore(root, manifest, undefined, undefined, choice === "all");
    if (attached._tag === "err") return attached;
  } else {
    nameRemote(store, address);
    noteTransport(store, {
      ...(transportNote(store) ?? {}),
      address,
      at: new Date().toISOString(),
      answered: true,
    });
  }
  let fromNow: FromNow | undefined;
  if (choice === "from-now") {
    at?.("named");
    const restarted = shareFromNow(
      root,
      store,
      pair.signature,
      stands === "holds" ? refValueOf(store, `${FETCHED_PREFIX}main`) : undefined,
      old,
      at,
    );
    if (restarted._tag === "err") return restarted;
    fromNow = restarted.value;
    endShareBegun(store);
  }
  const sent = runTransport({ root, manifest, explicit: true, modes });
  if (sent.kind === "refused") return err(new RemoteRefused(sent.reason));
  if (sent.kind === "busy")
    return err(new RemoteRefused("another transport of this store held it past the wait"));
  return ok({ kind: "sent", address, created, readers, fromNow, sent });
}

/** Note that a share from now has begun, from which old main, before it changes anything. */
function noteShareBegun(store: string, old: string): void {
  mkdirSync(storeFolderPath(store, "local"), { recursive: true });
  writeFileSync(
    storeFolderPath(store, "sharing"),
    `${JSON.stringify({ old, at: new Date().toISOString() })}\n`,
  );
}

/** Remove the note once a share from now has finished. */
function endShareBegun(store: string): void {
  rmSync(storeFolderPath(store, "sharing"), { force: true });
}

/**
 * Whether a store names its artifacts remote, so the first share is behind it.
 * @param store the store's folder
 * @returns true where it does
 */
export function sharedAlready(store: string): boolean {
  return storeRemoteOf(store, ARTIFACTS_REMOTE) !== undefined;
}
