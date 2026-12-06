import { fieldWords, personWords } from "../../core/others.ts";
import type { Installation } from "../../core/installation.ts";
import { bindLate } from "../binder.ts";
import { claimOfBranch } from "../others.ts";
import { transportNote } from "../remote.ts";
import { saveRecords } from "../save.ts";
import { workspaceSettings } from "../settings.ts";
import { checkoutPaths, recordsHere } from "../store.ts";
import { codeBranchOf, transportOwed } from "../transport.ts";
import { SaveRefused, WriterBusy } from "../writer.ts";

/*
 * A save from the viewer goes to this checkout's twin at once (J-256, ruling
 * 15): the view writes its file in the records folder as it always has, and
 * then the product's own save runs, as `greenline save` runs it, with the
 * writer's doors as they are. A refusal is shown with its line and the file
 * stays as written. The send it owes starts in the background, as the
 * save's does; while another person's twin claim holds this branch's twin,
 * the save is made as any other and one line says that its send waits for a
 * takeover and names the holder. A settings save, of `.greenline.json` or of
 * the house rulings in the code's tree, commits nothing and never comes here.
 */

/** What the save to the twin came to, in the lines the page shows beside the save. */
export interface TwinSaved {
  /** Whether a commit stands on the twin for the save, or nothing changed since the last one. */
  readonly saved: boolean;
  readonly lines: readonly string[];
}

/** How the viewer starts the send a save owes, detached; a test's server starts none. */
export type SendStarter = (args: readonly string[]) => void;

/**
 * The line beside a save while another person's twin claim holds this
 * branch's twin (ruling 15), naming the holder; none where no claim holds it.
 * @param root the code checkout's root
 * @returns the line, or undefined
 */
function sendWaitsLine(root: string): string | undefined {
  const here = recordsHere(root);
  const branch = codeBranchOf(root);
  // The branch's send waits whichever twin this checkout writes on for it, its holding twin among them.
  if (here === undefined || branch === undefined) return undefined;
  const claim = claimOfBranch(here.store, branch);
  const mine = new Set(Object.keys(checkoutPaths(here.store)));
  const another =
    claim !== undefined && !claim.own && !mine.has(claim.holder.clone) ? claim : undefined;
  const refused = transportNote(here.store)?.claimedElsewhere?.includes(branch) === true;
  if (another === undefined && !refused) return undefined;
  const holder =
    another === undefined
      ? "another clone"
      : `${personWords(another.holder)}, from the clone ${fieldWords(another.holder.clone)},`;
  return `Its send waits for a takeover: ${holder} holds the twin claim of ${fieldWords(branch)}; 'greenline takeover ${fieldWords(branch)}', which the owner runs in their own terminal, takes it over.`;
}

/**
 * Save this checkout's records folder on its twin, as `greenline save`
 * does, after the viewer wrote a file there.
 * @param root the code checkout's root
 * @param installation the installation the server reads under
 * @param start how the send a save owes starts, where it starts one
 * @returns what the save came to
 */
export function saveToTwin(
  root: string,
  installation: Installation,
  start: SendStarter | undefined,
): TwinSaved {
  const manifest = workspaceSettings(root);
  if (manifest === undefined)
    return {
      saved: false,
      lines: ["It is not on the twin: the workspace's settings do not read."],
    };
  // A commit the hooks left unbound is bound late at a command, as the save binds it (J-252, ruling 16).
  bindLate(root);
  const saved = saveRecords(
    { root, manifest, line: () => installation.modes, installation: () => installation },
    "save",
  );
  if (saved._tag === "err") {
    if (saved.error instanceof SaveRefused)
      return {
        saved: false,
        lines: [
          `The writer did not save it on the twin, and the file stays as written: ${saved.error.refusal.reason}`,
        ],
      };
    // The page names no path of this machine; 'greenline save' says the rest (J-256, ruling 19).
    return {
      saved: false,
      lines: [
        saved.error instanceof WriterBusy
          ? "It is not on the twin yet: the writer is busy, and the next save takes it."
          : "It is not on the twin yet, and the file stays as written; 'greenline save' names why.",
      ],
    };
  }
  const { commit } = saved.value;
  if (transportOwed(root, manifest)) start?.(["send", "--background"]);
  const waits = sendWaitsLine(root);
  return {
    saved: true,
    lines: [
      commit.paths.length === 0
        ? `It stands on ${commit.twin} as last saved.`
        : `It is saved on ${commit.twin} as ${commit.commit.slice(0, 12)}.`,
      ...(waits === undefined ? [] : [waits]),
    ],
  };
}
