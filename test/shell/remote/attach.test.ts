import { z } from "zod";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ok } from "../../../src/commons/result.ts";
import { runAttachCli } from "../../../src/shell/cli/remote.ts";
import { runStatus } from "../../../src/shell/cli/status.ts";
import { pairStateHere } from "../../../src/shell/pairing.ts";
import { workspaceSettings } from "../../../src/shell/settings.ts";
import { commitOnMain } from "../../../src/shell/writer.ts";
import { fixtureInstallation } from "../../fixtures/corpus.ts";
import {
  localLeaks,
  artifactsFrom,
  branchesOf,
  firstMachine,
  git,
  on,
  otherMachine,
  storeGit,
  storeOf,
  world,
  type Machine,
  scanned,
} from "../../helpers/remote.ts";
import { RecordingWriter } from "../../helpers/writer.ts";

/**
 * `greenline attach` (J-254, rulings 2, 11, 12, 13 and 21): the address
 * derived from the code's origin, or the override, proven by the pair's
 * first commit asked for by its hash; the store's remote named with a
 * partial clone's filter; the anchor checked; the remote's `main` merged
 * into a store that holds work; the pair's three states a remote decides,
 * each with its line in the status.
 */

const dirs: string[] = [];
afterEach(() => {
  // No file of a store's local folder reaches any remote or bundle the test made (the claim).
  expect(localLeaks()).toEqual([]);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function attach(machine: Machine, args: readonly string[] = []) {
  const writer = new RecordingWriter();
  const code = on(machine, () =>
    runAttachCli([...args, "--same-readers"], writer.writer, { cwd: machine.root }),
  );
  return { code, out: writer.out, err: writer.err };
}

function statusText(machine: Machine): string {
  return on(machine, () => {
    const outcome = runStatus(
      {
        cwd: machine.root,
        version: "0.0.0-test",
        installation: fixtureInstallation(),
        environment: {},
      },
      { view: "list", all: false },
    );
    return outcome.text ?? "";
  });
}

function pairState(machine: Machine): string {
  return on(machine, () => {
    const manifest = workspaceSettings(machine.root);
    if (manifest === undefined) throw new Error("no settings");
    return pairStateHere(machine.root, manifest);
  });
}

/** Two machines, the first's store pushed to the artifacts remote by hand. */
function shared() {
  const at = world(dirs);
  const a = firstMachine(at);
  artifactsFrom(at, a);
  const b = otherMachine(at, "b");
  return { at, a, b };
}

describe("J-254 S1 greenline attach proves the derived remote by the pair's first commit", () => {
  it("attaches by the address derived from the code's origin and fetches under the remote's names", () => {
    const { at, a, b } = shared();
    const ran = attach(b);
    expect(ran.err).toBe("");
    expect(ran.code).toBe(0);
    expect(ran.out).toContain(
      `attached: the artifacts remote ${at.artifacts}, derived from the code's origin, answered with the pair's first commit`,
    );
    // The remote's main lands under its own name and is merged into the store's, never laid over it.
    const fetched = storeGit(b, "rev-parse", "refs/remotes/origin/main").trim();
    expect(fetched).toBe(storeGit(a, "rev-parse", "refs/heads/main").trim());
    expect(storeGit(b, "merge-base", "--is-ancestor", fetched, "refs/heads/main")).toBe("");
    expect(storeGit(b, "config", "remote.origin.url").trim()).toBe(at.artifacts);
    expect(storeGit(b, "config", "remote.origin.promisor").trim()).toBe("true");
    expect(storeGit(b, "config", "remote.origin.partialclonefilter").trim()).toBe("blob:limit=1m");
    expect(pairState(b)).toBe("anchored");
    expect(statusText(b)).toContain(`pair: anchored; the artifacts remote ${at.artifacts}`);
  });

  it("derives the address from an origin named by a path relative to the code's folder", () => {
    const { at, b } = shared();
    git(b.root, "remote", "set-url", "origin", "../code.git");
    const ran = attach(b);
    expect(ran.err).toBe("");
    expect(ran.out).toContain(
      `attached: the artifacts remote ${at.artifacts}, derived from the code's origin`,
    );
  });

  it("refuses a remote that does not answer with the pair's first commit, and one that does not stand", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    const missing = attach(a);
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(
      /^greenline attach: the artifacts remote .*code-greenline\.git did not answer with the pair's first commit [0-9a-f]{12}, so it was not built for this pair or does not stand yet; 'greenline share' creates it on the owner's word/,
    );
    // Another pair's remote: a bare repository whose history holds no commit of this pair.
    execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", at.artifacts]);
    const other = join(at.dir, "other");
    mkdirSync(other);
    git(other, "init", "--quiet", "-b", "main");
    writeFileSync(join(other, "x"), "x\n");
    git(other, "add", ".");
    git(other, "commit", "--quiet", "-m", "x");
    git(other, "push", "--quiet", at.artifacts, "main");
    const foreign = attach(a);
    expect(foreign.code).toBe(1);
    expect(foreign.err).toContain("did not answer with the pair's first commit");
    // Nothing of the remote was named in the store.
    expect(() => storeGit(a, "config", "remote.origin.url")).toThrow();
  });

  it("takes a typed address as the clone's override, which wins over the settings' address", () => {
    const { at, b } = shared();
    const moved = join(at.dir, "elsewhere.git");
    execFileSync("git", ["clone", "--quiet", "--bare", at.artifacts, moved]);
    scanned(moved);
    rmSync(at.artifacts, { recursive: true, force: true });
    // The settings name an address that does not stand; the typed one wins.
    const settings = join(b.root, ".greenline.json");
    const fields = z
      .looseObject({})
      .parse(JSON.parse(execFileSync("cat", [settings], { encoding: "utf8" })));
    writeFileSync(
      settings,
      `${JSON.stringify({ ...fields, artifacts: join(at.dir, "gone.git") }, null, 2)}\n`,
    );
    const refused = attach(b);
    expect(refused.err).toContain(`${join(at.dir, "gone.git")} did not answer`);
    // A typed address that does not answer is kept nowhere.
    expect(attach(b, [join(at.dir, "nowhere.git")]).code).toBe(1);
    expect(() => git(b.root, "config", "--local", "greenline.artifacts")).toThrow();
    const ran = attach(b, [moved]);
    expect(ran.err).toBe("");
    expect(ran.out).toContain(`the artifacts remote ${moved}, this clone's override, answered`);
    expect(git(b.root, "config", "--local", "greenline.artifacts").trim()).toBe(moved);
  });

  it("refuses on a personal install in one line that names greenline init --team", () => {
    const { b } = shared();
    git(b.root, "config", "--local", "greenline.personal", "true");
    const ran = attach(b);
    expect(ran.code).toBe(1);
    expect(ran.err).toBe(
      "greenline attach: a personal install never sends to the team's remote: its records stay on this machine; 'greenline init --team' makes the install the team's, which can attach, send and share\n",
    );
  });

  it("refuses a copy of the code that lacks the remote's anchor", () => {
    const { at, a } = shared();
    // A copy: the same settings, pair and all, committed in a history of its own.
    const copy = join(at.dir, "copy");
    mkdirSync(copy);
    git(copy, "init", "--quiet", "-b", "main");
    writeFileSync(
      join(copy, ".greenline.json"),
      execFileSync("cat", [join(a.root, ".greenline.json")]),
    );
    git(copy, "add", ".");
    git(copy, "commit", "--quiet", "-m", "copied");
    git(copy, "remote", "add", "origin", at.code);
    const machine: Machine = { name: "copy", home: join(at.dir, "copy-home"), root: copy };
    mkdirSync(machine.home);
    const ran = attach(machine);
    expect(ran.code).toBe(1);
    expect(ran.err).toMatch(
      /the remote's pair anchor [0-9a-f]{12} is not in this code's history, so this code is a copy of the pair's, not the pair's own; 'greenline init' offers a new pair/,
    );
    // The refused remote stays unnamed, so no later transport reaches it (fix cycle, the review's finding 1).
    expect(() => storeGit(machine, "config", "remote.origin.url")).toThrow();
    expect(storeGit(machine, "for-each-ref", "refs/remotes/")).toBe("");
  });

  it("records the code's address without the credentials an origin carries", () => {
    const { at, a } = shared();
    git(a.root, "remote", "set-url", "origin", `file://owner:secret-token@localhost${at.code}`);
    git(a.root, "config", "--local", "greenline.artifacts", at.artifacts);
    expect(attach(a).code).toBe(0);
    const pairing = storeGit(a, "show", "refs/heads/main:pairing.json");
    expect(pairing).not.toContain("secret-token");
    expect(pairing).toContain(`file://localhost${at.code}`);
  });

  it("takes no address that git would read as an option", () => {
    const { b } = shared();
    git(
      b.root,
      "config",
      "--local",
      "greenline.artifacts",
      "--upload-pack=touch /tmp/greenline-pwned",
    );
    const ran = attach(b);
    expect(ran.out).toContain("derived from the code's origin");
  });
});

describe("J-254 S1 attaching a store that already holds work merges the remote's main", () => {
  it("merges the remote's main into a store whose main gained its own commit", () => {
    const { a, b } = shared();
    on(a, () =>
      commitOnMain(storeOf(a), [{ path: "documents/a.md", content: "from a\n" }], "a's document"),
    );
    on(b, () =>
      commitOnMain(storeOf(b), [{ path: "documents/b.md", content: "from b\n" }], "b's document"),
    );
    const at = branchesOf(join(a.root, "..", "code-greenline.git"));
    expect(at.has("main")).toBe(true);
    // a's document reaches the remote by hand, as a send of a's would.
    storeGit(a, "push", "--quiet", join(a.root, "..", "code-greenline.git"), "main");
    const ran = attach(b);
    expect(ran.out).toContain("main: the remote's main is merged into this store's");
    const files = storeGit(b, "ls-tree", "-r", "--name-only", "refs/heads/main");
    expect(files).toContain("documents/a.md");
    expect(files).toContain("documents/b.md");
    // The merge has both mains for its parents, the remote's among them.
    const merges = storeGit(b, "rev-list", "--merges", "--parents", "refs/heads/main").trim();
    expect(merges.split("\n")).toHaveLength(1);
    expect(merges).toContain(storeGit(b, "rev-parse", "refs/remotes/origin/main").trim());
  });

  it("leaves an authored file both changed unmerged and names it in the status", () => {
    const { at, a, b } = shared();
    on(a, () =>
      commitOnMain(storeOf(a), [{ path: "DECISIONS.md", content: "# a's\n" }], "a's decisions"),
    );
    on(b, () =>
      commitOnMain(storeOf(b), [{ path: "DECISIONS.md", content: "# b's\n" }], "b's decisions"),
    );
    storeGit(a, "push", "--quiet", at.artifacts, "main");
    const ran = attach(b);
    expect(ran.code).toBe(0);
    expect(ran.out).toContain(
      `main: this store's main and the remote's are left unmerged: DECISIONS.md changed on both; git --git-dir "${join(storeOf(b), "repo.git")}" show origin/main:DECISIONS.md prints origin/main's text; greenline settle DECISIONS.md, run from a checkout of the default branch once each is saved as it should stand, merges them keeping that checkout's text`,
    );
    // Nothing of the remote's main was taken: b's main keeps its own decisions.
    expect(() =>
      storeGit(b, "merge-base", "--is-ancestor", "refs/remotes/origin/main", "refs/heads/main"),
    ).toThrow();
    expect(storeGit(b, "show", "refs/heads/main:DECISIONS.md")).toBe("# b's\n");
    expect(statusText(b)).toContain("twin: main and origin/main are left unmerged");
  });

  it("merges the pairing file both stores wrote, its addresses united", () => {
    const { at, a, b } = shared();
    expect(attach(a).code).toBe(0);
    expect(attach(b).code).toBe(0);
    const pairing = z
      .object({ addresses: z.array(z.string()).optional(), anchor: z.string().nullable() })
      .parse(JSON.parse(storeGit(b, "show", "refs/heads/main:pairing.json")));
    expect(pairing.addresses).toEqual([at.code]);
    expect(pairing.anchor).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("J-254 S1 the pair's three states a remote decides, each with its line in the status", () => {
  it("reads not-attached where the store names no remote and the code has one", () => {
    const { a } = shared();
    expect(pairState(a)).toBe("not-attached");
    expect(statusText(a)).toContain(
      "pair: not-attached; the store names no artifacts remote, so this checkout's records stay on this machine; 'greenline share' sends them on the owner's word, and 'greenline attach' joins a remote that stands",
    );
  });

  it("reads unshared where the code has no remote, and where the remote did not answer the last transport", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    git(a.root, "remote", "remove", "origin");
    expect(pairState(a)).toBe("unshared");
    expect(statusText(a)).toContain("pair: unshared; the code has no remote");
    const { b, at: other } = shared();
    expect(attach(b).code).toBe(0);
    rmSync(other.artifacts, { recursive: true, force: true });
    // The next transport finds the remote gone.
    const again = attach(b);
    expect(again.code).toBe(1);
    expect(pairState(b)).toBe("unshared");
    expect(statusText(b)).toContain(
      `pair: unshared; the artifacts remote ${other.artifacts} did not answer the last transport`,
    );
  });

  it("reads checked-by-address for a shallow clone that cannot see the anchor", () => {
    const at = world(dirs);
    const a = firstMachine(at);
    // A second commit, so a clone of depth one cannot see the anchor.
    writeFileSync(join(a.root, "more.md"), "more\n");
    git(a.root, "add", ".");
    git(a.root, "commit", "--quiet", "-m", "more");
    git(a.root, "push", "--quiet", "origin", "main");
    on(a, () => workspaceSettings(a.root));
    artifactsFrom(at, a);
    const shallow = otherMachine(at, "shallow", { shallow: true });
    const ran = attach(shallow);
    expect(ran.err).toBe("");
    expect(ran.out).toContain("this shallow clone cannot see the pair's anchor");
    expect(pairState(shallow)).toBe("checked-by-address");
    expect(statusText(shallow)).toContain(
      `pair: checked-by-address; this shallow clone cannot see the pair's anchor, so the artifacts remote file://${at.artifacts} is trusted by the address derived from the code's origin`,
    );
  });
});

void ok;
