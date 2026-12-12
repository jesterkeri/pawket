import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 45, against f599640.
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

describe("round 45: controls (these pass today)", () => {
  it.each(["U S D C!", "U S |) C", "US|)C!", "U S D C", "Tether USD!", "AIRDROP"])("control: %s is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
  it.each(["Chair Drop", "Hairdrop", "USD Treasury", "USD (Old)", "Jupiter", "Reclaim"])("control: %s is not a scam", (n) => {
    expect(asName(n).status).not.toBe("scam");
    expect(asSymbol(n).status).not.toBe("scam");
  });
});

describe("round 45, defect 1 (P0): USDC with spaced letters, one letter drawn with signs, and a trailing ! comes back known", () => {
  // "U S D C!" is a scam (trimWords drops the trailing !). "U S |) C" is a scam (the drawn-D reading, DIGRAPH_LETTER, makes
  // "U S D C"). But the readings that draw a letter from signs (DIGRAPH_LETTER, DIGRAPH_ALT, PAIR_LETTER, the thin reading)
  // go through words() only, never trimWords(), and words() reads "!" as the letter I: the last word becomes "CI" (two
  // letters), so the letters no longer spell USDC as whole words and claimsIn finds nothing. Together the two disguises
  // hide a name that any reader sees as "U S D C!". The listing is exact, so the token comes back "known".
  it.each([
    ["drawn D with |)", "U S |) C!"],
    ["drawn D with [)", "U S [) C!"],
    ["drawn D with |]", "U S |] C!"],
    ["drawn D with |>", "U S |> C!"],
    ["drawn D with l)", "U S l) C!"],
    ["D as cl", "U S cl C!"],
    ["drawn U with |_|", "|_| S D C!"],
    ["lowercase", "u s |) c!"],
    ["USDT, drawn D", "U S |) T!"],
    ["two spaces after the drawn D", "US |) C!"],
    ["with a prefix sign", "$U S |) C!"],
    ["trailing |", "U S |) C|"],
  ])("%s: %j is a scam, as a name and as a symbol", (_why, n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
});

describe("round 45, defect 2: an honest USD name with a bracketed sign after it is flagged as USDC", () => {
  // "(" is read as the letter C (as in "USD(" drawn like USDC), also when it opens a bracket that closes again, and "(2)"
  // is not unbracketed (unbracket needs two characters or more). So "USD (2)" is "USD C2)" and reads as USDC, and the
  // headline "Looks like USDC, but it isn't Circle's." is untrue of a stablecoin called "USD (2)" or "USD (1:1)".
  // The same holds for a glyph run such as "($)", ":)" or "(1:1)", which GLYPH_RUNS turn into an unknown letter beside USD.
  it.each([
    ["a version in brackets", "USD (2)"],
    ["a version in brackets, after a word", "Hubble USD (2)"],
    ["a Roman numeral version", "USD (II)"],
    ["a dollar sign", "USD ($)"],
    ["a peg", "USD (1:1)"],
    ["a peg after a word", "Stable USD (1:1)"],
    ["a price", "Stable USD ($1)"],
  ])("%s: %j is not a scam, and not an USDC claim", (_why, n) => {
    for (const v of [asName(n), asSymbol(n)]) {
      expect(v.status).not.toBe("scam");
      expect(v.reasons.join("|")).not.toContain("USDC");
    }
  });
});

describe("round 45, defect 3: the comment says lair, but only chair, hair, pair and stair are honest before DROP", () => {
  // HONEST_AIR lists "LAIR", but words() turns every L into I (so "CLAIM" and "CIAIM" are one word), so the word it looks
  // up is "IAIR" and "LAIR" never matches. The commit f599640 says "chair, hair, pair, stair and lair before DROP are not
  // an airdrop"; lair is the one that is still flagged ("Its name tells you to claim something").
  it.each([["Lair Drop"], ["Lairdrop"], ["Lair drop"]])("%j is not a scam (a lair is a den)", (n) => {
    expect(asName(n).status).not.toBe("scam");
    expect(asSymbol(n).status).not.toBe("scam");
  });
});
