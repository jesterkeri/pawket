import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 49, against a7fd811.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol ... that tells the holder to claim
// something or announces an airdrop, whatever the listing says. A disguise that keeps such a token from being a scam is
// P0." and "Any disguised token shown as known is P0."
//
// The token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and $250,000 of
// liquidity, so only the name checks can hold it back from "known".

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" });
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol });

describe("round 49: controls (these pass today)", () => {
  it.each(["Chair Drop", "Hair Drop", "Repair Drop", "Reclaim", "Jupiter"])("control: %s is not a scam", (n) => {
    expect(asName(n).status).not.toBe("scam");
  });
  it.each(["Free Airdrop", "FREEAIRDROP", "BTCAIRDROP", "SOLAIRDROPS", "SOL AIRDROP", "SolAirdrop", "SOL-AIRDROP"])("control: %s is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
  });
});

describe("round 49, defect 1: a coin ticker ending in L, I, P or H, glued to AIRDROP, is treated as an honest word", () => {
  // baitIn exempts a word that ends in AIRDROP when the letters before DROP end in HAIR, PAIR, LAIR, IAIR (L reads as I),
  // STAIR, EDAIR and a few whole words (HONEST_AIR_END), so that "Hairdrop" and "Chairdrop" are not airdrops. The pattern
  // is anchored only at the END of what comes before DROP, so any prefix is allowed: "SOLAIRDROP" is SOL + AIRDROP, but
  // "SOLAIR" ends in LAIR and is read as a word like "lair". The same goes for ETH, XRP, JUP, TRUMP and SUI, which end in
  // H, P, P, P and I. "SOLAIRDROPS" and "BTCAIRDROP" are caught, so the token is a scam or not by the last letter of the
  // coin it names. A listed token with such a name comes back "known", with no reason.
  const NAMES = ["SOLAIRDROP", "ETHAIRDROP", "XRPAIRDROP", "JUPAIRDROP", "TRUMPAIRDROP", "SUIAIRDROP", "solairdrop", "ethairdrop"];
  it.each(NAMES)("%s is a scam, as a name and as a symbol", (n) => {
    for (const v of [asName(n), asSymbol(n)]) {
      expect(v.status).toBe("scam");
      expect(v.reasons.join(" ")).toContain("airdrop");
    }
  });
  it("the same ticker with a spaced Air Drop is a scam too (SOLAIR DROP)", () => {
    expect(asName("SOLAIR DROP").status).toBe("scam");
  });
});
