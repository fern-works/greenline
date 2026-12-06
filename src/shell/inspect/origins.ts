import type { CommitState } from "../../core/binding.ts";
import type {
  BindingView,
  ItemAuthor,
  LandingView,
  Origin,
  StateTally,
  TwinHolderView,
  TwinView,
} from "../../core/inspector/documents.ts";
import type { Authorship, Person } from "../../core/others.ts";
import type { Holder } from "../../core/remote.ts";
import { holdingTwin, RECORDS } from "../../core/store.ts";
import { personHere } from "../authorship.ts";
import { changeBindings, type ChangeBindings } from "../binder.ts";
import { lastWriters, type LastWrite } from "../others.ts";
import { holdersOf, twinFacts } from "../records.ts";
import { codeHeadOf, codeTwinOf, folderTwinOf, recordsHere, refValueOf } from "../store.ts";

/*
 * The four fields every item of the viewer carries (J-256, rulings 10 to
 * 12): its author, read from the writer's trailers of its last commit on
 * this checkout's twin and never from a code commit; its branch, the code
 * branch the twin belongs to; the twin with its holder, a person and a
 * clone and never a path; and, for a commit or a change, its binding state
 * as the binder gives it. Each is read through the product's own readers:
 * the twin's writers (`lastWriters`), the holders the derived index keeps
 * (`holdersOf`, `twinFacts`) and a change's commits with their states
 * (`changeBindings`). No rule of which line ties a commit or of how an
 * author is told is kept here.
 */

/** The folders of the records folder whose items carry an author. */
const ITEM_FOLDERS: readonly string[] = [
  `${RECORDS.ledger}/`,
  `${RECORDS.plans}/`,
  `${RECORDS.visuals}/`,
];

/** Every path's last write, and every folder's newest under it, by the path or the folder with its slash. */
type Writers = ReadonlyMap<string, LastWrite>;

/** The writers each twin's tip was read for, so a server reads one tip's log once. */
const READ = new Map<string, Writers>();

/** The writers of a tip, each path's and each folder's above it, read once for the tip. */
function writersAt(store: string, tip: string): Writers {
  const key = `${store}\u0000${tip}`;
  const known = READ.get(key);
  if (known !== undefined) return known;
  const byPath = new Map<string, LastWrite>();
  for (const [path, last] of lastWriters(store, tip, ITEM_FOLDERS, false)) {
    const parts = path.split("/");
    const keys = [
      path,
      ...parts.slice(0, -1).map((_, at) => `${parts.slice(0, at + 1).join("/")}/`),
    ];
    for (const each of keys) {
      const held = byPath.get(each);
      if (held === undefined || last.order < held.order) byPath.set(each, last);
    }
  }
  // One tip's log is kept per server; an older one goes once the twin moves on.
  if (READ.size > 8) READ.clear();
  READ.set(key, byPath);
  return byPath;
}

/** An author as the contract carries it, null where the commit carries none. */
function authorOf(by: Authorship): ItemAuthor | null {
  if (by.handle === undefined && by.name === undefined && by.agent === undefined) return null;
  return { handle: by.handle ?? null, name: by.name ?? null, agent: by.agent ?? null };
}

/**
 * A person of the others' index as an author (J-255, ruling 13).
 * @param person the person
 * @returns the author, null where nothing names them
 */
export function personAuthor(person: Person): ItemAuthor | null {
  return authorOf({ handle: person.handle, name: person.name });
}

/**
 * Another person's clone as a twin's holder (J-256, ruling 11).
 * @param holder the holder a claim names
 * @returns the holder
 */
export function anotherPerson(holder: Holder): TwinHolderView {
  return {
    whose: "another-person",
    handle: holder.handle ?? null,
    name: holder.name,
    clone: holder.clone,
  };
}

/**
 * A commit's binding state as the contract carries it.
 * @param state the binder's state
 * @param record the record commit it is tied to
 * @returns the binding
 */
export function commitBinding(state: CommitState, record: string | null): BindingView {
  return {
    kind: "commit",
    state: state.state,
    change: state.state === "raw" || state.state === "loose" ? null : state.change,
    record,
  };
}

/**
 * A change's landing as the contract carries it.
 * @param bindings the change's commits and its landing
 * @returns the landing, or null
 */
export function landingOf(bindings: ChangeBindings | undefined): LandingView | null {
  const line = bindings?.landed;
  return line === undefined ? null : { commit: line.commit, how: line.how ?? null, at: line.at };
}

/**
 * A change's commits counted in each state.
 * @param bindings the change's commits and its landing
 * @returns the tally
 */
export function tallyOf(bindings: ChangeBindings | undefined): StateTally {
  const tally = { bound: 0, late: 0, guess: 0, raw: 0, loose: 0 } satisfies StateTally;
  for (const each of bindings?.commits ?? []) tally[each.state.state] += 1;
  return tally;
}

/** What the viewer reads once for a document's items: this checkout's twin, its holder, its branch and its writers. */
export interface Origins {
  readonly branch: string | null;
  readonly twin: TwinView | null;
  /**
   * An item's four fields from its paths in the records folder, a folder with its slash.
   * @param paths the item's paths
   * @param binding its binding state, null for an item that is neither a commit nor a change
   */
  of(paths: readonly string[], binding?: BindingView | null): Origin;
  /**
   * Each change's commits with their states and its landing, read once for the changes asked.
   * @param changes the changes
   */
  bindings(changes: readonly string[]): ReadonlyMap<string, ChangeBindings>;
  /**
   * A change's four fields, its commits counted by state with its landing.
   * @param change the change's id
   * @param bindings its commits and landing, read with {@link Origins.bindings}
   */
  change(change: string, bindings: ChangeBindings | undefined): Origin;
}

/** The paths of a change's record and its folder. */
export function changePaths(change: string): readonly string[] {
  return [`${RECORDS.ledger}/${change}.md`, `${RECORDS.ledger}/${change}/`];
}

/** The twin a checkout's records are on, and who holds it: this checkout, or the checkout that holds its branch's twin (J-262). */
function twinHere(root: string): TwinView | null {
  const here = recordsHere(root);
  if (here === undefined) return null;
  const name = folderTwinOf(here.store, here.name);
  if (name === undefined) return null;
  const me = personHere(root);
  const person = { handle: me.handle ?? null, name: me.name ?? null };
  // Where this checkout writes on its holding twin for a branch another checkout holds, that checkout is named by its clone (J-256, ruling 11).
  const held = name === holdingTwin(here.name) && twinFacts(root)?.twinHolder !== null;
  const other = held
    ? holdersOf(here.store).twins[codeTwinOf(root, here.name)]?.checkout
    : undefined;
  return other === undefined || other === here.name
    ? { name, holder: { whose: "this-checkout", ...person, clone: here.name } }
    : { name, holder: { whose: "another-checkout", ...person, clone: other } };
}

/**
 * The viewer's reading of the four fields for a document's items (J-256,
 * rulings 11 and 12).
 * @param root the code checkout's root
 * @returns the reading
 */
export function originsOf(root: string): Origins {
  const here = recordsHere(root);
  const twin = twinHere(root);
  const head = codeHeadOf(root);
  const branch = head.kind === "branch" ? head.branch : null;
  const tip =
    here === undefined || twin === null
      ? undefined
      : refValueOf(here.store, `refs/heads/${twin.name}`);
  let writers: Writers | undefined;
  const author = (paths: readonly string[]): ItemAuthor | null => {
    if (here === undefined || tip === undefined) return null;
    writers ??= writersAt(here.store, tip);
    let last: LastWrite | undefined;
    for (const path of paths) {
      const found = writers.get(path);
      if (found !== undefined && (last === undefined || found.order < last.order)) last = found;
    }
    return last === undefined ? null : authorOf(last.by);
  };
  const of = (paths: readonly string[], binding: BindingView | null = null): Origin => ({
    author: author(paths),
    branch,
    twin,
    binding,
  });
  return {
    branch,
    twin,
    of,
    bindings: (changes) => changeBindings(root, changes),
    change: (change, bindings) =>
      of(changePaths(change), {
        kind: "change",
        counts: tallyOf(bindings),
        landed: landingOf(bindings),
      }),
  };
}
