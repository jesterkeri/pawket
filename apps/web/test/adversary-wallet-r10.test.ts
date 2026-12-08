import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 10. Pure verdict inputs, no network.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Some Token",
  claimedSymbol: "SOME",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const verdict = (claimedName: string, claimedSymbol = "SOME") => tokenVerdict({ ...base, claimedName, claimedSymbol });

// Spec: "scam: a name or symbol that claims to be USDC or USDT ... through look-alike letters" and
// "Disguises (look-alike letters from any script, ...) must not make a token look safe".
// The LOOKALIKE table is a hand-written list: any look-alike it lacks is dropped by the skeleton, so the
// claim reads as another word and the token is only "unknown". Cases: the Armenian small seh (looks like u),
// Lisu letters (a whole alphabet of Latin look-alikes), the Cherokee lowercase forms of capitals the table
// already holds (Ꮯ is mapped, ꮯ is not), the Latin alpha and the Cyrillic palochka (look like a and l).
describe("a look-alike letter outside the table still reads as the letter it imitates", () => {
  it.each([
    ["սsdc", "USDC with an Armenian small seh for U"],
    ["ꓴꓢꓓꓚ", "USDC written in Lisu letters"],
    ["USDꮯ", "USDC with the Cherokee lowercase form of the mapped Ꮯ"],
    ["USꭰC", "USDC with the Cherokee lowercase form of the mapped Ꭰ"],
    ["USDꭲ", "USDT with the Cherokee lowercase form of the mapped Ꭲ"],
  ])("%s claims a stablecoin (%s)", (name) => {
    expect(verdict(name).status).toBe("scam");
  });

  it.each([
    ["Clɑim", "Latin alpha for a"],
    ["Cӏaim", "Cyrillic palochka for l"],
    ["ꓚꓡꓮꓲꓟ", "Lisu letters"],
  ])("%s is bait (%s)", (name) => {
    expect(verdict(name).status).toBe("scam");
  });
});

// Spec: "unknown: ... A token whose name looks like a website gets the neutral caution ... when unlisted" and
// "A website-shaped name that escapes the caution when unlisted" is a win. The top-level domains are a closed
// list, and the checks read only a-z for the domain ending, so a real address with another ending, a look-alike
// letter in the ending, or an invisible filler (Hangul filler U+3164 is a letter, not a format character)
// next to the dot is not seen.
describe("a website-shaped name does not escape the caution when unlisted", () => {
  it.each([
    ["jup.ag"],
    ["fun.wtf"],
    ["rewards.page"],
    ["sol.zip"],
    ["sol.cօm"],
    ["sol.ㅤcom"],
    ["free.xyzㅤ"],
  ])("%j", (name) => {
    const v = verdict(name, "FREE");
    expect(v.status).toBe("unknown");
    expect(v.reasons).toContain(CAUTION);
  });
});

// Spec: "a plain name that is not an address (e.g. "Mr.Pepe", "Pepe 1.50") gets no website caution".
// A sentence with a full stop and a space, then a word that is also a web ending ("Inc. To", "Dr. Me"),
// is read as an address because the check closes up the spaces around every dot. The symbol is joined
// to the name too, so a name ending in a full stop plus a symbol like ME does the same.
describe("a plain name is not given the website caution", () => {
  it.each([["Pepe Inc. To Moon", "PEPE"], ["Dr. Me", "DRME"], ["Super Pepe Inc.", "ME"]])("%j / %s", (name, symbol) => {
    const v = verdict(name, symbol);
    expect(v.reasons).not.toContain(CAUTION);
  });
});
