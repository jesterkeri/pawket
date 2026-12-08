import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 22.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

// A listed, liquid, renounced token: only its name can stop "known" or make it a scam.
const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const v = (claimedName: string, claimedSymbol = "SOME", listed = true) =>
  tokenVerdict({ ...base, claimedName, claimedSymbol, listing: listed ? base.listing : { state: "none" } });

// ---- 1. a neutral between two letters inside a right-to-left embedding or isolate ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters,
// separators or spacing) ... Disguises must never make a token look safe. That covers ... separators, spacing and
// right-to-left tricks."
// UAX 9 rule N1 gives a neutral (space, hyphen, dot) between two left-to-right letters the letters' direction, so inside
// an odd-level embedding it sits at level 2 with them. verdict.ts `drawn` leaves every neutral at the embedding level
// (level 1), and so reorders it away from its letters and reads "USCD" where the screen draws "USD C". The right-to-left
// mark (U+200F, strong R, invisible) is what splits the left-to-right runs so the stretch is reversed at all.
// Drawn orders below were computed with bidi-js 1.0.3 (a UAX 9 implementation), left-to-right paragraph, marks removed.
describe("neutrals between letters inside a right-to-left embedding", () => {
  it.each([
    ["US⁧D C‏", "USD C"],
    ["T⁧D S‏U", "TUD S"],
  ])("control: %j draws %s and is a scam (drawn reads it)", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([
    ["U⁧D C‏S", "USD C"],
    ["U‫D C‏S‬", "USD C"],
    ["U⁧D-C‏S", "USD-C"],
    ["U⁧D.C‏S", "USD.C"],
    ["U⁧D T‏S", "USD T"],
    ["U‫D T‏S‬", "USD T"],
  ])("%j is drawn as %s, a claim to be USDC or USDT", (name, _drawn) => {
    expect(v(name).status).toBe("scam");
  });
  it("the plain drawn text is a scam (so the claim is what the screen shows)", () => {
    for (const shown of ["USD C", "USD-C", "USD.C", "USD T"]) expect(v(shown).status).toBe("scam");
  });
});

// ---- 2. two look-alike letters the table does not know ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (... through look-alike letters ...)" and "Disguises must
// never make a token look safe. That covers look-alike letters from any script".
// wildClaim allows one unknown letter in USDC ("a quarter of its letters") and two make the name unknown, not a scam.
// Ɖ (U+0189, Latin capital African D) is drawn exactly like Đ (U+0110), which the table maps to D, and Deseret 𐐕 (U+10415)
// is drawn like C (Unicode confusables: 𐐕 to C). Each alone is caught (controls); together they are not.
describe("two look-alike letters the table does not know", () => {
  it.each([["USĐC"], ["USƉC"], ["USD𐐕"]])("control: %s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["USƉ𐐕"], ["usƉ𐐽"]])("%s reads USDC and is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
});

// ---- 3. a real top-level domain directly followed by text in another script ----
// Spec: "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets one neutral caution
// reason". Chinese, Japanese, Thai and Korean are written without spaces, so "pepe.com免费" is how such a name ends an
// address; LINK and DOTTED demand that no letter or number follows the TLD, so any letter of another script hides it.
describe("an address followed directly by text in another script", () => {
  const caution = (name: string) => v(name, "SOME", false).reasons.filter((r) => /looks like a website/.test(r));
  it.each([["免费pepe.com"], ["pepe.com 免费"], ["pepe.com，免费"], ["t.me/x免费"]])("control: %s gets the caution", (name) => {
    expect(caution(name)).toHaveLength(1);
  });
  it.each([["pepe.com免费"], ["visit pepe.com免费领取"], ["sol.fun空投"], ["pepe.xyz免费"], ["pepe.comбесплатно"], ["pepe.com무료"]])(
    "%s gets the caution",
    (name) => {
      expect(caution(name)).toHaveLength(1);
    },
  );
  it.each([["Mr.Pepe"], ["Pepe 1.50"], ["Dr. Me"]])("control: the plain name %s gets none", (name) => {
    expect(caution(name)).toHaveLength(0);
  });
});
