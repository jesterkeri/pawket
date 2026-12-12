import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 44, against 4854cc7.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT (by
// ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0.", "Ordinary real Solana token
// names, in any language, are not flagged as scams." and "Reasons are plain English, true for the token".
//
// The token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and $250,000 of
// liquidity, so an honest all-ASCII name comes back "known"; only the claim and bait checks can stop it.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" });
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol });

describe("round 44: controls (these pass today)", () => {
  it.each(["CLAIM", "ᏟᏞᎪIᎷ", "CLⲀIM", "AIRDROP", "freeair drop", "USDC", "USD T", "USDT"])("control: %s is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
  it.each(["USD Treasury", "USD (Old)", "Jupiter", "Bonus DC", "Reclaim"])("control: %s is not a scam", (n) => {
    expect(asName(n).status).not.toBe("scam");
    expect(asSymbol(n).status).not.toBe("scam");
  });
});

describe("round 44, defect 1 (P0): CLAIM written in Cherokee letters, or with two unknown look-alikes, is not a scam", () => {
  // Ꮯ Ꮮ Ꭺ Ꮖ Ꮇ (U+13DF U+13DE U+13AA U+13C6 U+13B7) are five Cherokee capitals drawn exactly like C L A I M, a standard
  // homograph set. Four of them are in the look-alike tables; Ꮖ (the I) is not, and neither is Coptic Ⲁ (U+2C80, drawn
  // exactly like A). Two things then let the word through:
  //  - a word wholly in ONE other script is "that script's word" in matchesWild (no Latin letter, not mixed), so the one
  //    unknown Ꮖ in an otherwise fully mapped Cherokee word is not read as a wildcard, and fold() leaves the Ꮖ as a
  //    non-letter-A-Z that splits the word into "CLA" and "M";
  //  - a quarter of CLAIM (or AIRDROP) is one wildcard, so a second unknown look-alike (Ⲁ and Ꮖ together) is one too many.
  // Every name below has Latin or Cherokee letters only, so the claim is plain to a reader. Shown as a name or a symbol,
  // each comes back "unknown" ("unusual characters") instead of "scam".
  it.each([
    ["Cherokee CLAIM (Ꮯ Ꮮ Ꭺ Ꮖ Ꮇ)", "ᏟᏞᎪᏆᎷ"],
    ["Cherokee CLAIM, lowercase forms", "ꮯꮮꭺꮖꮇ"],
    ["Free Cherokee CLAIM", "Free ᏟᏞᎪᏆᎷ"],
    ["CLAIM with Coptic A and Cherokee I", "CLⲀᏆM"],
    ["AIRDROP with Coptic A and Cherokee I", "ⲀᏆRDROP"],
  ])("%s is a scam as a name", (_why, n) => {
    expect(asName(n).status).toBe("scam");
  });
  it.each([
    ["Cherokee CLAIM (Ꮯ Ꮮ Ꭺ Ꮖ Ꮇ)", "ᏟᏞᎪᏆᎷ"],
    ["CLAIM with Coptic A and Cherokee I", "CLⲀᏆM"],
    ["AIRDROP with Coptic A and Cherokee I", "ⲀᏆRDROP"],
  ])("%s is a scam as a symbol", (_why, n) => {
    expect(asSymbol(n).status).toBe("scam");
  });
});

describe("round 44, defect 2: an honest name that reads USD T-Bill is flagged as USDT, and the reason is untrue", () => {
  // claimsIn glues a word to the single-letter words after it ("TheUSD C"), and words() turns every sign into a break, so
  // "T-Bill" is the single letter T and the word BILL. "USD T-Bill" (a US dollar treasury bill) then spells USDT. The
  // reason shown is "Same name or symbol as USDT, but a different mint": untrue for a name nobody reads as USDT.
  // The same holds for "USD C-Note" (a hundred-dollar note) and "USD T-Bills Fund".
  it.each(["USD T-Bill", "USD T-Bills Fund", "Treasury USD T-Bill", "USD T-Note", "USD C-Note"])("%s is not a scam", (n) => {
    expect(asName(n).status).not.toBe("scam");
    expect(asSymbol(n).status).not.toBe("scam");
  });
});

describe("round 44, defect 3: ordinary words ending in AIR, followed by DROP, are flagged as an airdrop", () => {
  // endsInto lets any word ending in the first three letters of AIRDROP or more, followed by words spelling the rest,
  // count ("freeair drop"). So "Chair Drop", "Hair Drop", "Pair Drop" and "Fair Drop" (a fair launch drop) come back as
  // "The name tells you to claim something or announces an airdrop", which is untrue of a chair, hair or a pair.
  it.each(["Chair Drop", "Hair Drop", "Pair Drop", "Stair Drop", "Hairdrop"])("%s is not a scam", (n) => {
    const v = asName(n);
    expect(v.status).not.toBe("scam");
    expect(v.reasons.join(" ")).not.toContain("airdrop");
  });
});
