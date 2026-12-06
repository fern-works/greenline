/** The store's shell half (J-246, J-248): the root found, a place joined to it, the home and a store, and both git handles. */
import { join } from "node:path";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, describe, expect, it } from "vitest";
import { STORE } from "../../src/core/store.ts";
import { sha256Hex } from "../../src/commons/hash.ts";
import { makePair } from "../../src/core/pair.ts";
import { commitOnMain } from "../../src/shell/writer.ts";
import {
  artifactsAt,
  findGitRoot,
  gitAt,
  greenlineHome,
  homeInsideRepository,
  homePath,
  localPath,
  localStoreOf,
  lockBody,
  openStore,
  readOnMain,
  storeFolderOf,
  storePath,
} from "../../src/shell/store.ts";
import { execGit } from "../helpers/records.ts";

const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), "store-"));
  roots.push(root);
  return root;
}

/** A repository with one commit holding `a.txt`. */
function repository(): string {
  const root = scratch();
  const git = (...args: string[]) =>
    execGit("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
  git("init", "--quiet");
  writeFileSync(join(root, "a.txt"), "one\n");
  git("add", "a.txt");
  git(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "one",
  );
  return root;
}

describe("storePath", () => {
  it("J-250 S1 joins a project's place to the root: the settings file and dsh's wiring", () => {
    expect(storePath("/w", "settings")).toBe(join("/w", ".greenline.json"));
    expect(storePath("/w", "dshHooks")).toBe(join("/w", ".dsh", "hooks", "greenline.json"));
  });
});

describe("findGitRoot", () => {
  it("walks up to the directory holding .git, file or folder, with no git process", () => {
    const root = scratch();
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "a", "b"), { recursive: true });
    expect(findGitRoot(join(root, "a", "b"))).toBe(root);
    const linked = scratch();
    writeFileSync(join(linked, ".git"), "gitdir: /elsewhere\n");
    expect(findGitRoot(linked)).toBe(linked);
  });

  it("finds none above a directory no .git stands over", () => {
    expect(findGitRoot("/")).toBeUndefined();
  });
});

describe("gitAt", () => {
  it("runs git in the repository it was made for and returns its output as text", () => {
    const root = repository();
    const git = gitAt(root);
    expect(git.root).toBe(root);
    expect(git.text(["ls-files"], { stdio: ["ignore", "pipe", "ignore"] })).toBe("a.txt\n");
    expect(git.text(["hash-object", "--stdin"], { input: "one\n" }).trim()).toMatch(
      /^[0-9a-f]{40}$/,
    );
  });

  it("returns bytes where asked, as cat-file's batch reads them", () => {
    const root = repository();
    const out = gitAt(root).bytes(["cat-file", "--batch"], {
      input: "HEAD:a.txt\n",
      stdio: ["pipe", "pipe", "ignore"],
    });
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString("utf8")).toMatch(/^[0-9a-f]{40} blob 4\none\n\n$/);
  });

  it("throws as git's own refusal, its exit status kept", () => {
    const root = repository();
    let status: unknown;
    try {
      gitAt(root).text(["cat-file", "-e", "0000000000000000000000000000000000000000"], {
        stdio: ["ignore", "ignore", "ignore"],
      });
    } catch (error) {
      if (error instanceof Error && "status" in error) status = error.status;
    }
    expect(status).toBe(1);
  });

  it("answers in the background with git's output, or with the error", async () => {
    const root = repository();
    const answer = (args: readonly string[]) =>
      new Promise<{ error: boolean; out: string }>((done) => {
        gitAt(root).answer(
          args,
          { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
          (error, out) => done({ error: error !== null, out }),
        );
      });
    expect(await answer(["ls-files"])).toEqual({ error: false, out: "a.txt\n" });
    expect((await answer(["rev-parse", "--verify", "nope^{commit}"])).error).toBe(true);
  });

  it("reaches the place the store names, from the root", () => {
    const root = repository();
    mkdirSync(join(storePath(root, "dshHooks"), ".."), { recursive: true });
    writeFileSync(storePath(root, "dshHooks"), "{}\n");
    expect(
      gitAt(root).text(["ls-files", "--others", "--", ".dsh"], {
        stdio: ["ignore", "pipe", "ignore"],
      }),
    ).toBe(".dsh/hooks/greenline.json\n");
  });
});

describe("the greenline home and a store (J-248, rulings 3 and 15)", () => {
  const pair = makePair(new Uint8Array(16).fill(7));
  const withHome = <T>(home: string, run: () => T): T => {
    const before = process.env["GREENLINE_HOME"];
    process.env["GREENLINE_HOME"] = home;
    try {
      return run();
    } finally {
      process.env["GREENLINE_HOME"] = before;
    }
  };

  it("is the folder GREENLINE_HOME names, its places joined below it", () => {
    const home = scratch();
    withHome(home, () => {
      expect(greenlineHome()).toBe(home);
      expect(homePath("settings")).toBe(join(home, "settings.json"));
      expect(homePath("stores", "x")).toBe(join(home, "stores", "x"));
    });
  });

  it("names a new store from the project's folder, and finds a standing one by the signature alone", () => {
    const home = scratch();
    withHome(home, () => {
      const prefix = pair.signature.slice(0, 12);
      expect(storeFolderOf("/code/Shelf", pair.signature)).toBe(
        join(home, "stores", `shelf-${prefix}`),
      );
      mkdirSync(join(home, "stores", `elsewhere-${prefix}`), { recursive: true });
      expect(storeFolderOf("/code/shelf-clone", pair.signature)).toBe(
        join(home, "stores", `elsewhere-${prefix}`),
      );
    });
  });

  it("J-250 S1 puts a workspace's local files in its store's local folder, and an unpaired one's in a store named for its real path", () => {
    const home = scratch();
    withHome(home, () => {
      const root = repository();
      const unpaired = localPath(root, "work", "2026-01-02-a");
      expect(unpaired.startsWith(join(home, "stores", "unpaired-"))).toBe(true);
      expect(unpaired.endsWith(join("local", "work", "2026-01-02-a"))).toBe(true);
      writeFileSync(join(root, STORE.settings), `${JSON.stringify({ pair })}\n`);
      expect(localPath(root, "sessions", "s.json")).toBe(
        join(storeFolderOf(root, pair.signature), "local", "sessions", "s.json"),
      );
      expect(localStoreOf(root)).toBe(storeFolderOf(root, pair.signature));
    });
  });

  it("knows a home inside the repository from one outside it, a home not made yet among them", () => {
    const root = scratch();
    withHome(join(root, "inside", "home"), () => expect(homeInsideRepository(root)).toBe(true));
    withHome(scratch(), () => expect(homeInsideRepository(root)).toBe(false));
  });

  it("makes the store with the first commit the pair's id builds, and finds it whole the second time", () => {
    const home = scratch();
    withHome(home, () => {
      const made = openStore("/code/shelf", pair);
      expect(made._tag).toBe("ok");
      if (made._tag !== "ok") return;
      const git = artifactsAt(made.value);
      expect(git.text(["rev-parse", "refs/heads/main"]).trim()).toBe(pair.signature);
      expect(git.text(["config", "gc.auto"]).trim()).toBe("0");
      expect(openStore("/code/shelf", pair)).toEqual(made);
    });
  });

  it("finishes a store a stop left between git's init and its configuration", () => {
    const home = scratch();
    withHome(home, () => {
      const folder = storeFolderOf("/code/shelf", pair.signature);
      mkdirSync(folder, { recursive: true });
      execGit("git", ["init", "--quiet", "--bare", join(folder, "repo.git")]);
      const made = openStore("/code/shelf", pair);
      if (made._tag !== "ok") throw made.error;
      const git = artifactsAt(made.value);
      expect(git.text(["symbolic-ref", "HEAD"]).trim()).toBe("refs/heads/main");
      expect(git.text(["config", "gc.auto"]).trim()).toBe("0");
      expect(git.text(["rev-parse", "refs/heads/main"]).trim()).toBe(pair.signature);
    });
  });

  it("refuses a store whose main does not start from the pair's first commit", () => {
    const home = scratch();
    withHome(home, () => {
      const other = makePair(new Uint8Array(16).fill(9));
      const made = openStore("/code/shelf", other);
      if (made._tag !== "ok") throw made.error;
      // A pair whose signature names the same folder, as a copy of another's store would.
      const folder = storeFolderOf("/code/shelf", other.signature);
      const moved = join(home, "stores", `shelf-${pair.signature.slice(0, 12)}`);
      renameSync(folder, moved);
      const refused = openStore("/code/shelf", pair);
      expect(refused._tag === "err" && refused.error.message).toContain(
        `does not start from ${pair.signature}`,
      );
    });
  });

  it("commits named files on main through an index of its own for each commit, never the code's, and a file held as given makes no commit", () => {
    const home = scratch();
    const code = repository();
    withHome(home, () => {
      const made = openStore(code, pair);
      if (made._tag !== "ok") throw made.error;
      // A hook's environment points git at the code; the store's handle never follows it.
      const before = process.env["GIT_DIR"];
      process.env["GIT_DIR"] = join(code, ".git");
      process.env["GIT_INDEX_FILE"] = join(code, ".git", "index");
      try {
        const first = commitOnMain(made.value, [{ path: "a/b.json", content: "{}\n" }], "one");
        expect(first._tag).toBe("ok");
        expect(readOnMain(made.value, "a/b.json")).toBe("{}\n");
        const again = commitOnMain(made.value, [{ path: "a/b.json", content: "{}\n" }], "two");
        expect(again).toEqual(first);
        // Each commit takes an index of its own in the store's local files, gone once the ref moved (J-249, ruling 21).
        expect(
          readdirSync(join(made.value, "local")).filter((name) => name.startsWith("index")),
        ).toEqual([]);
        expect(existsSync(join(made.value, "repo.git", "index"))).toBe(false);
      } finally {
        if (before === undefined) delete process.env["GIT_DIR"];
        else process.env["GIT_DIR"] = before;
        delete process.env["GIT_INDEX_FILE"];
      }
      expect(gitAt(code).text(["status", "--porcelain"])).toBe("");
      expect(gitAt(code).text(["rev-list", "--count", "HEAD"]).trim()).toBe("1");
    });
  });

  it("reads a lock's body by its digest from the local copy, else from main, and none for a digest main does not hold", () => {
    const home = scratch();
    withHome(home, () => {
      const made = openStore("/code/shelf", pair);
      if (made._tag !== "ok") throw made.error;
      const body = '{"lock":1}\n';
      const digest = sha256Hex(body);
      commitOnMain(made.value, [{ path: `locks/${digest}.json`, content: body }], "lock");
      expect(lockBody(made.value, digest)).toBe(body);
      expect(readFileSync(join(made.value, "local", "locks", `${digest}.json`), "utf8")).toBe(body);
      rmSync(join(made.value, "local", "locks"), { recursive: true });
      expect(lockBody(made.value, digest)).toBe(body);
      expect(lockBody(made.value, "0".repeat(64))).toBeUndefined();
    });
  });
});
