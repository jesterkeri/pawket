import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 46, against 5f305ca.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT (by
// ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0." and "Any disguised token shown
// as known is P0."
//
// The token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and $250,000 of
// liquidity, so a name in pure ASCII is never held back by `unusual`: only the claim and bait checks can stop it.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol }).status;

describe("round 46: controls (these pass today)", () => {
  // each disguise alone is caught: [_] and |~ by the glyph reading (an unknown letter), |) and |> by DIGRAPH_LETTER
  it.each(["[_]SDC", "US|)C", "Tet|=|er USD", "Tether US|)", "Ai|~drop", "Airdro|>", "US|)(|C"])("control: %s is a scam", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 46, defect 1 (P0): two letters drawn with signs, one from the drawing table and one unknown to it, come back known", () => {
  // claims() reads the glyph (unknown-letter) drawings only in the text as written, where a table drawing such as "|)"
  // is still two signs, so it too is a wild letter: two wild letters are more than the quarter a four-letter brand
  // allows. The table readings (DIGRAPH_LETTER, PAIR_LETTER, thin) read a name with the table drawings turned into
  // letters but never read the unknown drawings as wild letters, so "[_]" stays signs. Each drawing alone is a scam;
  // both together read USDC to any person, and a listed token with renounced authorities comes back "known".
  it.each([
    ["USDC, U as [_], D as |)", "[_]S|)C"],
    ["USDC, U as [_], $ and D as |)", "[_]$|)C"],
    ["USDC, U as [_], D as [)", "[_]S[)C"],
    ["USDC, U as [_], D as |]", "[_]S|]C"],
    ["USDT, U as [_], D as |)", "[_]S|)T"],
    ["Tether USD, H as |=|, D as |>", "Tet|=|er U$|>"],
    ["Airdrop, R as |~, D as |)", "Ai|~|)rop"],
    ["Airdrop, R as |~, P as |>", "Ai|~dro|>"],
    ["Airdrop, A as /|\\, P as |>", "/|\\irdro|>"],
    ["Claim, C as (|, M as /V\\", "(|ai/V\\"],
  ])("%s: %j is a scam, as a name and as a symbol", (_why, n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 46, defect 2 (P0): the drawn-D table has |) |> |] |} I) l) but not its sibling spellings with the other bar letters", () => {
  // I, l, 1 and | are all drawn as a bar, and ) > ] } all close the bowl of a D. The table lists six of the sixteen
  // pairs; one sign with a bar letter is punctuation to the glyph reading ("USD+", "USD/SOL"), so the other ten are read
  // by nothing and a pure-ASCII USDC or USDT comes back "known".
  it.each(["USI>C", "USl>C", "US1>C", "USI]C", "USl]C", "US1]C", "USI}C", "US1}C", "US1)C", "USI>T", "US1)T"])(
    "%s is a scam, as a name and as a symbol",
    (n) => {
      expect(asName(n)).toBe("scam");
      expect(asSymbol(n)).toBe("scam");
    },
  );
});
