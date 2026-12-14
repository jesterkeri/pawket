import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 43, against 567de15.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT (by
// ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0." and "Ordinary real Solana token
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

describe("round 43: controls (these pass today)", () => {
  it.each(["CLAIM", "CLAI|V|", "CLAI/\\/\\", "Cl@!M", "AIRDROP", "/-\\IRDROP", "USDC", "USD Coin", "U-S-D-C"])("control: %s is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
  it.each(["USD (Old)", "USD (v2)", "USD Treasury", "Pepe(Old)", "Bonus(DC)", "USDS(Old)", "Jupiter"])("control: %s is not a scam", (n) => {
    expect(asName(n).status).not.toBe("scam");
    expect(asSymbol(n).status).not.toBe("scam");
  });
});

describe("round 43, defect 1 (P0): a bar letter beside a drawn letter is swallowed into it, so a claim written with a common leet drawing comes back known", () => {
  // GLYPH_RUNS in verdict.ts reads every run of signs plus the bar letters I l V v 1 beside them as ONE unknown letter, and
  // glyphReadings offers no reading where the bar letter stays a letter. In "CLAI(V)" the real I of CLAIM and the "(V)" that
  // draws M are one run, so the name reads as "CLA?" (four letters) and CLAIM never appears. "(V)", "[V]", "(\/)" and "[\/]"
  // are everyday drawings of M, and "/_\" of A ("CL/_\IM", "/_\IRDROP" swallow the I that follows), none in DIGRAPH_LETTER.
  // Every name below is plain printable ASCII, so nothing marks it unusual: it is shown as known.
  it.each([
    "CLAI(V)", "CLAI[V]", "CLAI(\\/)", "CLAI[\\/]", "Cla!(V)", "Cl4!(V)", "(l4!(V)", "Free CLAI(V)", "CLAI(V) Now",
    "CL/_\\IM", "CL/_\\!M", "/_\\IRDROP",
  ])("%s tells you to claim something or announces an airdrop", (n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
});

describe("round 43, defect 2: a bracket glued to USD is read as the letter C, so USD(Old) claims to be USDC", () => {
  // words() folds "(" "[" "<" "{" into the letter C before it splits, so "USD(Old)" is the single word USDCOLD and contains
  // USDC. The spaced "USD (Old)" and "Pepe(Old)" are not claims, and round 42 holds that "USD (v2)", "USD [v2]" and "USD-1"
  // are honest names. A bracket opening a parenthesised word is punctuation: the reason "Same name or symbol as USDC, but a
  // different mint" is untrue for these names, and a wrapped or versioned stablecoin that is not USDC is written this way.
  it.each(["USD(Old)", "USD(v2)", "USD(Treasury)", "USD(Gold)", "USD(Wormhole)", "USD(Bills)", "USD[Old]", "USD<Old>", "USD{Old}", "Stable USD(Old)"])(
    "%s is an honest name, not a claim to be USDC or USDT",
    (n) => {
      expect(asName(n).status).not.toBe("scam");
      expect(asSymbol(n).status).not.toBe("scam");
    },
  );
});

describe("round 43, defect 3: symbols drawn like A, O and U that the look-alike tables miss keep the bait and the claim from being a scam", () => {
  // The tables list ∆ ∀ Λ for A, ○ ◯ ⊙ for O and ∪ ⋃ for U, but not the same shapes one step over: the white and black
  // up-pointing triangles and the logical and (A), the black and white circles and the large red circle (O), the square cup
  // (U). None of them is a letter, so no wildcard reads them, and they stay "unknown" (never "scam").
  it.each(["△irdrop", "▲irdrop", "∧irdrop", "Cl△im", "Cl▲im", "Cl∧im", "Airdr●p", "Airdr⚪p", "Airdr⚫p", "Airdr⭕p", "Airdr⬤p"])(
    "%s announces an airdrop or tells you to claim",
    (n) => {
      expect(asName(n).status).toBe("scam");
      expect(asSymbol(n).status).toBe("scam");
    },
  );
  it.each(["⊔SDC", "⨆SDC", "⊔SDT"])("%s claims to be USDC or USDT", (n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
});
