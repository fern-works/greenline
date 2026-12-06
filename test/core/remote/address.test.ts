import { describe, expect, it } from "vitest";
import { addressOrder, derivedAddress, forgeRepository } from "../../../src/core/remote.ts";

/**
 * The artifacts remote's address (J-254, rulings 2 and 11; N-77, section 3,
 * statement 4, and point P13): derived from the code's origin for every
 * form of origin, a trailing `.git` taken off, `-greenline` added to the
 * last part of the path and the `.git` put back; a typed override in the
 * clone's own git configuration wins over an address `.greenline.json`
 * holds, which wins over the derived one.
 */
describe("J-254 S1 the artifacts remote's address is derived from the code's origin", () => {
  const forms: readonly (readonly [string, string])[] = [
    ["https://github.com/acme/shelf.git", "https://github.com/acme/shelf-greenline.git"],
    ["https://github.com/acme/shelf", "https://github.com/acme/shelf-greenline"],
    ["https://github.com/acme/shelf/", "https://github.com/acme/shelf-greenline"],
    ["https://github.com/acme/shelf.git/", "https://github.com/acme/shelf-greenline.git"],
    ["git@github.com:acme/shelf.git", "git@github.com:acme/shelf-greenline.git"],
    ["git@github.com:shelf.git", "git@github.com:shelf-greenline.git"],
    ["ssh://git@github.com:22/acme/shelf.git", "ssh://git@github.com:22/acme/shelf-greenline.git"],
    ["file:///srv/git/shelf.git", "file:///srv/git/shelf-greenline.git"],
    ["/srv/git/shelf.git", "/srv/git/shelf-greenline.git"],
    ["/srv/git/shelf", "/srv/git/shelf-greenline"],
    ["../shelf", "../shelf-greenline"],
    ["C:\\repos\\shelf.git", "C:\\repos\\shelf-greenline.git"],
  ];
  for (const [origin, derived] of forms)
    it(`derives ${derived} from ${origin}`, () => {
      expect(derivedAddress(origin)).toBe(derived);
    });

  it("derives nothing from an origin with no path to name", () => {
    expect(derivedAddress("")).toBeUndefined();
    expect(derivedAddress("   ")).toBeUndefined();
    expect(derivedAddress("https://github.com/")).toBeUndefined();
    expect(derivedAddress(".git")).toBeUndefined();
  });

  it("takes the clone's override first, then the settings' address, then the derived one", () => {
    const derived = "https://github.com/acme/shelf-greenline.git";
    expect(
      addressOrder({ override: "/srv/mine.git", settings: "/srv/team.git", origin: "x/shelf.git" }),
    ).toEqual({ address: "/srv/mine.git", from: "override" });
    expect(addressOrder({ settings: "/srv/team.git", origin: "x/shelf.git" })).toEqual({
      address: "/srv/team.git",
      from: "settings",
    });
    expect(addressOrder({ origin: "https://github.com/acme/shelf.git" })).toEqual({
      address: derived,
      from: "derived",
    });
    expect(addressOrder({})).toBeUndefined();
  });

  it("names the forge's repository of a GitHub address, and none of another", () => {
    expect(forgeRepository("https://github.com/acme/shelf-greenline.git")).toBe(
      "acme/shelf-greenline",
    );
    expect(forgeRepository("git@github.com:acme/shelf-greenline.git")).toBe("acme/shelf-greenline");
    expect(forgeRepository("ssh://git@github.com/acme/shelf-greenline")).toBe(
      "acme/shelf-greenline",
    );
    expect(forgeRepository("/srv/git/shelf-greenline.git")).toBeUndefined();
    expect(forgeRepository("https://gitlab.example.com/acme/shelf.git")).toBeUndefined();
  });
});
