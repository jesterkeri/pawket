import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 42, against 2ab3e64.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Ordinary real Solana token names, in any language, are
// not flagged as scams." and "Reasons are plain English, true for the token". The scam reason for these names is
// "Same name or symbol as USDC, but a different mint" (and USDT): untrue for a name nobody reads as either.
// Code comments (verdict.ts): the claim check says 'A word that only starts the same way does not count ("USD Treasury"
// is not USDT)' and 'a ticker split this way is an ordinary name ("Bonus DC", "Focus DT")'; the glyph rule says
// 'A single sign is punctuation ("USD+", "USD/SOL", "Mr.Pepe")'.
//
// The listed token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and
// $250,000 of liquidity, so an honest ASCII name comes back "known"; the only thing that can stop it is the claim check.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" });
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol });

describe("round 42: controls (these pass today)", () => {
  it.each(["U-S-D-C", "USDC_v2", "US|)C", "USD7", "Tether-USD", "USD Coin", "USD-Coin", "Claim", "FreeAirdrop"])("control: %s is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
  it.each(["USD Treasury", "USD Token", "USD v2", "USD 1", "USD Vault", "Bonus DC", "Focus DT", "USD+", "USD/SOL", "USD (Treasury)", "Pepe..."])(
    "control: %s is not a scam",
    (n) => {
      expect(asName(n).status).toBe("known");
      expect(asSymbol(n).status).toBe("known");
    },
  );
});

describe("round 42, defect 1: a sign and one of I l 1 V v beside USD is read as an unknown letter, so USD plus punctuation claims USDC and USDT", () => {
  // The glyph rule (GLYPH_RUNS in verdict.ts) turns any run of signs with the bar letters beside it into one unknown letter,
  // and that run is "two or more characters" even when only ONE of them is a sign ("-1", ".v", "(v"). "USD" plus any unknown
  // letter is then a claim (3 of USDC's 4 letters exact, 1 wild). The plain spellings "USD v2" and "USD 1" are known.
  it.each(["USD-v2", "USD.v2", "USD_v2", "USD (v2)", "Stable USD (v2)", "USD [v2]", "USD-1", "USD.1", "USD+1", "USD/1", "USD-lite", "USD-Vault", "USD/lp", "wUSD-v2"])(
    "%s is an honest name, not a claim to be USDC or USDT",
    (n) => {
      expect(asName(n).status).not.toBe("scam");
      expect(asSymbol(n).status).not.toBe("scam");
    },
  );
  // Two signs are not a letter either when nothing in the name is drawn with them: an ellipsis or a double plus.
  it.each(["USD...", "USD++", "USD!!", "Stable USD...", "USD**"])("%s is an honest name, not a claim to be USDC or USDT", (n) => {
    expect(asName(n).status).not.toBe("scam");
    expect(asSymbol(n).status).not.toBe("scam");
  });
});

describe("round 42, defect 2: a separator between two words joins them, so a word ending in US or starting USD claims a ticker", () => {
  // words() reads a hyphen, slash or underscore as no separator at all, so "USD-Treasury" is the one word USDTREASURY and
  // "Bonus-DC" is BONUSDC, while the comment says 'USD Treasury is not USDT' and 'Bonus DC' is an ordinary name.
  it.each(["USD-Treasury", "USD-Token", "USD/TRY", "USD-Cash", "USD-Cat", "USD.Capital", "Bonus-DC", "Campus-DC", "Focus-DT", "Genius-DT"])(
    "%s is an honest name, not a claim to be USDC or USDT",
    (n) => {
      expect(asName(n).status).not.toBe("scam");
      expect(asSymbol(n).status).not.toBe("scam");
    },
  );
});
