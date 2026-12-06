import { markedHarness } from "../core/git-hooks.ts";
import type { Authorship, Person } from "../core/others.ts";
import type { Holder } from "../core/remote.ts";
import { personalHandle } from "./settings.ts";
import {
  checkoutNameOf,
  checkoutPaths,
  codeConfigValue,
  globalConfigValue,
  worktreeTwins,
} from "./store.ts";

/*
 * Who writes (J-255, rulings 10 and 20; N-77, section 16, statement 4):
 * this person, by the handle kept in their settings and git's own name, and
 * the agent and the session a harness marks its shell with. Each is read
 * from files and the environment with no git process, so a save, a hook
 * and the binder start none more for it. Who wrote a record is read from
 * the artifacts' trailers and a claim, never from a code commit.
 */

/** The longest a session's id is carried. */
const SESSION_MAX = 80;

/**
 * Git's own name for a person in a checkout, as git would author a commit
 * there: the author's name the environment sets, the clone's own
 * configuration, then the person's.
 * @param root the code checkout's root, where one is known
 * @returns the name, or undefined where none is set
 */
export function gitNameOf(root: string | undefined): string | undefined {
  const named = [
    process.env["GIT_AUTHOR_NAME"],
    root === undefined ? undefined : codeConfigValue(root, "user.name"),
    globalConfigValue("user.name"),
  ].find((name) => name !== undefined && name.trim() !== "");
  return named?.trim();
}

/**
 * This person, as greenline names them in a checkout: the handle claimed,
 * where one is, and git's name.
 * @param root the code checkout's root, where one is known
 * @returns the person
 */
export function personHere(root: string | undefined): Person {
  return { handle: personalHandle(), name: gitNameOf(root) };
}

/**
 * The holder a claim made in a checkout names (ruling 20): the handle,
 * git's name and the clone, the checkout's name in its store.
 * @param root the code checkout's root
 * @returns the holder
 */
export function holderHere(root: string): Holder {
  const person = personHere(root);
  return {
    handle: person.handle,
    name: person.name ?? "unknown",
    clone: checkoutNameOf(root) ?? "a clone",
  };
}

/** The agent a harness marks the shell with, and the session it names, where it names one. */
function agentHere(): Pick<Authorship, "agent" | "session"> {
  const environment = process.env;
  const agent = markedHarness(environment);
  if (agent === undefined) return {};
  const session = [environment["CLAUDE_CODE_SESSION_ID"], environment["CODEX_THREAD_ID"]].find(
    (each) => each !== undefined && each.trim() !== "",
  );
  return { agent, session: session?.trim().slice(0, SESSION_MAX) };
}

/**
 * Who writes an artifacts commit on a twin (ruling 20): the handle, git's
 * name in the checkout whose records folder holds the twin, or else any of
 * the store's checkouts, and the agent and the session the environment
 * marks; each left out where it is not known.
 * @param store the store's folder
 * @param twin the twin the commit is made on, where one is
 * @returns the four, as known
 */
export function writerAuthorship(store: string, twin?: string): Authorship {
  const paths = checkoutPaths(store);
  const holder = twin === undefined ? undefined : worktreeTwins(store).get(twin);
  const root = (holder === undefined ? undefined : paths[holder]) ?? Object.values(paths)[0];
  const person = personHere(root);
  return { handle: person.handle, name: person.name, ...agentHere() };
}
