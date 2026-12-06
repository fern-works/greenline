import { err, ok, type Result } from "../commons/result.ts";
import type { Manifest } from "../core/manifest.ts";
import {
  fieldWords,
  handleForm,
  parsePersonFile,
  personPath,
  serializePersonFile,
  type HandleLearnt,
} from "../core/others.ts";
import { ARTIFACTS_REMOTE, forgeRepository } from "../core/remote.ts";
import { gitNameOf } from "./authorship.ts";
import { runForgeTool } from "./process.ts";
import { FORGE_TOOL } from "./readers.ts";
import { fetchRemote, mergeRemoteMain, RemoteRefused, standingStoreOf } from "./remote.ts";
import { savePersonalHandle } from "./settings.ts";
import { codeOriginOf, readOnMain, storeRemoteOf } from "./store.ts";
import { commitOnMain } from "./writer.ts";

/*
 * The handle (J-255, ruling 10; N-77, section 16, statement 4): the
 * person's own act, never an agent's, which claims the name this person
 * writes under. Where the code's remote is a forge's and the forge's tool is
 * on the path, the login is read from the tool, a call that changes
 * nothing; otherwise the name typed is taken, and the claim says it was
 * typed. The handle is kept in the person's settings and claimed on the
 * artifacts' `main` through the writer as `people/<handle>.json`; the first
 * claim of a name `main` holds keeps it.
 */

/** What starts a claim of a handle: the checkout, its settings, the name typed, and the environment the forge's tool runs in. */
export interface HandleRequest {
  readonly root: string;
  readonly manifest: Manifest;
  readonly typed?: string | undefined;
  readonly environment: NodeJS.ProcessEnv;
}

/** What a claim of a handle did: the handle, how it was learnt, and whether `main` held it for this person already. */
export interface HandleClaimed {
  readonly handle: string;
  readonly learnt: HandleLearnt;
  readonly already: boolean;
}

/** The login the forge's tool reads, where the code's remote is a forge's and the tool answers. */
function forgeLogin(root: string, environment: NodeJS.ProcessEnv): string | undefined {
  const origin = codeOriginOf(root);
  if (origin === undefined || forgeRepository(origin) === undefined) return undefined;
  const read = runForgeTool(FORGE_TOOL, ["api", "user", "--jq", ".login"], environment, root);
  const login = read.kind === "answered" && read.code === 0 ? read.stdout.trim() : "";
  return handleForm(login) ? login : undefined;
}

/**
 * Claim a handle (ruling 10): read from the forge's tool where it can be,
 * typed otherwise; refused where it is no forge's login, where the forge
 * read another than the name typed, and where `main` holds it for another
 * person, with who holds it.
 * @param request what starts it
 * @returns what it did, or the one line that says why not
 */
export function claimHandle(request: HandleRequest): Result<HandleClaimed, RemoteRefused> {
  const { root, manifest, typed } = request;
  const login = forgeLogin(root, request.environment);
  if (login !== undefined && typed !== undefined && typed !== login)
    return err(
      new RemoteRefused(
        `the forge's tool reads the login ${login}, and a handle is the forge's login; run 'greenline handle' with no name, or 'greenline handle ${login}'`,
      ),
    );
  const handle = login ?? typed;
  if (handle === undefined)
    return err(
      new RemoteRefused(
        "no forge's tool on the path read a login for this code's remote, so name the handle: greenline handle <name>",
      ),
    );
  if (!handleForm(handle))
    return err(
      new RemoteRefused(
        `${fieldWords(handle)} is no forge's login: a handle is letters, digits and hyphens, starting with a letter or a digit, at most 39 of them`,
      ),
    );
  const learnt: HandleLearnt = login === undefined ? "typed" : "forge";
  const store = standingStoreOf(root, manifest);
  if (store === undefined)
    return err(new RemoteRefused("this install has no store yet; 'greenline status' builds it"));
  // The remote's main is read first, so a name another person claimed there is known.
  if (storeRemoteOf(store, ARTIFACTS_REMOTE) !== undefined) {
    const fetched = fetchRemote(store);
    if (fetched._tag === "err") return fetched;
    mergeRemoteMain(store);
  }
  const name = gitNameOf(root) ?? "unknown";
  const path = personPath(handle);
  const held = parsePersonFile(readOnMain(store, path) ?? "");
  if (held !== undefined && (held.name !== name || name === "unknown"))
    return err(
      new RemoteRefused(
        `the handle ${handle} is held on the artifacts' main by ${fieldWords(held.name)}, claimed ${fieldWords(held.since)}; claim another name`,
      ),
    );
  if (held === undefined) {
    const committed = commitOnMain(
      store,
      [
        {
          path,
          content: serializePersonFile({ handle, name, learnt, since: new Date().toISOString() }),
        },
      ],
      `greenline: the handle ${handle} claimed`,
    );
    if (committed._tag === "err") return err(new RemoteRefused(committed.error.message));
  }
  const saved = savePersonalHandle(handle);
  if (saved._tag === "err") return err(new RemoteRefused(saved.error.message));
  return ok({ handle, learnt, already: held !== undefined });
}
