import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 39, against acce6e9.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT
// (by ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0." and "Any disguised token
// shown as known is P0." Code comment on DIGRAPH_LETTER (verdict.ts line 236): "Letters drawn with two or three signs
// ... read as the letter in a fifth reading", and on `words` (line 193): "so separators and look-alikes cannot hide a claim".
//
// A name with any character outside printable ASCII can never be "known" (`unusual`, verdict.ts line 436), so the only
// disguises that can reach "known" are pure ASCII ones: letters, digits and signs. This round attacks those.
//
// Defect 1: DIGRAPH_LETTER knows M, U, A, T, D, R, L and O drawn with several signs, but not the standard leet forms of
// H ("|-|", "}{", "]-["), N ("|\|", "/\/") and P ("|>", "|*"). Those three letters sit in "Tether USD" (H), "USD Coin" (N)
// and "airdrop" (P), so each full name and the airdrop call can be written in plain ASCII and come back "known".
// Defect 2: single ASCII signs drawn like a letter that LOOKALIKE does not map: "^" is A, "#" is H. "Cl^im" and
// "Tet#er USD" read as the claim and the brand, and come back "known".
// Defect 3: two letters drawn like one ("rn" is m, "cl" is d, "IVI" is M): "Clairn", "Airclrop", "USclC" come back "known".
//
// The listed token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and
// $250,000 of liquidity, so the only thing between it and "known" is the claim check.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol }).status;

describe("round 39: controls, the plain forms and the forms already handled are scams", () => {
  it.each(["Tether USD", "USD Coin", "Airdrop", "Claim", "Clai|\\/|", "Cl@im", "T3TH3R USD", "Tether US|)", "US|)C"])("control: %s", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
  it("control: a plain listed token is known", () => {
    expect(asName("Jupiter")).toBe("known");
  });
});

describe("round 39: letters drawn with several signs that DIGRAPH_LETTER does not know (H, N, P)", () => {
  // each of these is the exact full name or the airdrop call, with one letter drawn the usual leet way
  it.each([
    ["Tet|-|er USD", "H as |-|"],
    ["Tet}{er USD", "H as }{"],
    ["Tet]-[er USD", "H as ]-["],
    ["USD Coi|\\|", "N as |\\|"],
    ["USD Coi/\\/", "N as /\\/"],
    ["Air|>rop", "P as |>"],
    ["Air|*rop", "P as |*"],
    ["Free Air|>rop", "P as |>, after a word"],
  ])("%s (%s) is not known", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 39: single signs drawn like a letter that LOOKALIKE does not map (^ is A, # is H)", () => {
  it.each(["Cl^im", "^irdrop", "Tet#er USD"])("%s is not known", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 39: two letters drawn like one (rn is m, cl is d, IVI is M)", () => {
  it.each(["Clairn", "ClaIVI", "ClailVl", "Airclrop", "USclC", "USclT", "Tether USclT"])("%s is not known", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});
