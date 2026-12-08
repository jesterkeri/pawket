import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 18.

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
const v = (claimedName: string, claimedSymbol = "SOME") => tokenVerdict({ ...base, claimedName, claimedSymbol });

// ---- 1. a USDC or USDT spelled wholly in look-alikes, one of them not in the table ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters ...)"
// and "Disguises must never make a token look safe. That covers look-alike letters from any script".
// wildClaim reads a letter it does not know as "?", but needs one Latin-script letter in the word (verdict.ts
// matchesWild: `latin > 0`), so a word with no Latin letter and one look-alike missing from LOOKALIKE is not read
// as a claim. Armenian Ս (U), Cyrillic Ѕ (S), Cyrillic Ԁ (D) and Coptic Ⲧ (T, U+2CA6) is drawn USDT.
// Controls: the same word with a letter the table knows (Cyrillic Т), which is already a scam.
describe("a claim written with no Latin letter and one unmapped look-alike", () => {
  it("control: Ս Ѕ Ԁ with Cyrillic Т is a scam", () => {
    expect(v("ՍЅԀТ").status).toBe("scam");
  });
  it.each([["ՍЅԀⲦ"], ["ՍՏԴⲦ"], ["ՍЅᗞⲦ"], ["ՍЅԀҪ"]])("%s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it("the symbol field too", () => {
    expect(v("Some Token", "ՍЅԀⲦ").status).toBe("scam");
  });
});

// ---- 2. ordinary names in other scripts that carry a Latin abbreviation ----
// Spec: "Ordinary real Solana token names, in any language, are not flagged as scams."
// wildClaim reads every CJK, Hangul, Thai or Arabic letter as "?", and a "?" matches any brand letter, so
// "SD" between two such letters is "?SD?" (USDC with 2 of 4 unknown) and "DC" after two is "??DC".
// "迷你SD卡" is "mini SD card" and "서울DC" is "Seoul DC": nothing here is a stablecoin.
// Controls: the same names with a space or alone are not flagged, so the phrase itself is not bait.
describe("ordinary names in other scripts are not scams", () => {
  it.each([["SD卡"], ["Washington DC"], ["迷你 SD 卡"]])("control %j is not a scam", (name) => {
    expect(v(name).status).not.toBe("scam");
  });
  it.each([["迷你SD卡"], ["マイクロSDカード"], ["서울DC"], ["美国DC"], ["ไทยDC"], ["بيتكوينDC"]])("%s is not a scam", (name) => {
    expect(v(name).status).not.toBe("scam");
  });
});

// ---- 3. bait or a USDC claim in the middle of a long name ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT ... or that tells you to claim something or
// announces an airdrop, whatever the listing says", and "stay fast: under 100 ms per token for names up to a few
// thousand characters", so a few thousand characters are meant to be judged. verdict.ts `clipLine` keeps only the first
// and last 512 characters of a name over 1024, and `clip` keeps only 4 lines, so what is in between is never read
// and the verdict is "unknown" ("too long") instead of "scam".
// Controls: the same words near either end, which are scams.
describe("a claim in the middle of a long name is still a claim", () => {
  const pad = "a".repeat(600);
  it.each([["Claim"], ["USDC"], ["Airdrop"]])("control: %s at the end of a long name is a scam", (w) => {
    expect(v(`${pad}${pad} ${w}`).status).toBe("scam");
  });
  it.each([["Claim"], ["USDC"], ["Airdrop"]])("%s in the middle of a 1200-character name is a scam", (w) => {
    expect(v(`${pad} ${w} ${pad}`).status).toBe("scam");
  });
  it("on the fifth source line", () => {
    expect(v("x\nx\nx\nx\nx\nClaim").status).toBe("scam");
  });
});
