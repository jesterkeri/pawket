import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 17.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

// A listed, liquid, renounced token: the only thing that can stop "known" is its name.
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
const v = (claimedName: string, claimedSymbol = "SOME", over: Partial<VerdictInput> = {}) =>
  tokenVerdict({ ...base, claimedName, claimedSymbol, ...over });
const unlisted = { listing: { state: "none" } } as const;

// ---- 1. a right-to-left override in front of bait or a web address ----
// Spec: "scam: a name or symbol that ... tells you to claim something or announces an airdrop, whatever the listing says."
// "Disguises must never make a token look safe. That covers ... right-to-left tricks."
// "A name shaped like a web address ... gets one neutral caution reason".
// U+202E reverses what follows, so "‮MIALC" is drawn "CLAIM" and "‮moc.pepe" is drawn "pepe.com". The USDC and
// USDT checks read a name both ways and as drawn (verdict.ts `either`), but bait() and the website checks read it
// forwards only, so the same trick passes them.
// Controls: the same words written the plain way, and an override that spells USDC (already a scam).
describe("a right-to-left override cannot hide bait or a web address", () => {
  it.each([["Claim"], ["Airdrop"], ["‮CDSU"]])("control %j", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it("control: pepe.com gets the caution when written plainly", () => {
    expect(v("pepe.com", "SOME", unlisted).reasons).toContain(CAUTION);
  });
  it.each([["‮MIALC"], ["‮MIALC‬"], ["Cla‮MI"], ["‮PORDRIA"], ["⁧MIALC"], ["Free ‮PORDRIA"]])(
    "bait %j is a scam",
    (name) => {
      expect(v(name).status).toBe("scam");
    },
  );
  it("bait in the symbol, ‮MIALC, is a scam", () => {
    expect(v("Dollar", "‮MIALC").status).toBe("scam");
  });
  it.each([["‮moc.pepe"], ["‮moc.pepe‬"], ["pepe‮moc."], ["‮em.t"], ["‮//:sptth"], ["⁧moc.pepe"]])(
    "web address %j gets the website caution",
    (name) => {
      expect(v(name, "SOME", unlisted).reasons).toContain(CAUTION);
    },
  );
});

// ---- 2. a claim that falls in the gap clipLine leaves out ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT ..."; "A name shaped like a web address ... gets one neutral
// caution reason"; "tells you to claim something".
// clipLine counts characters as they EXPAND under NFKD and keeps the first and last 512 expanded characters. U+FDFA
// expands to 18, so 29 of them on each side of a word put the word in the dropped gap: the name is 62 characters
// (not "too long", all of it shown by wallet.ts, which shows 60), yet the checks never read the middle.
// Controls: 28 on each side is still read; so is the same word with no padding.
describe("a claim between long runs of expanding characters is still read", () => {
  const pad = (n: number, word: string) => `${"ﷺ".repeat(n)}${word}${"ﷺ".repeat(n)}`;
  it.each([["USDC"], ["Claim"]])("control: %s with 28 either side is a scam", (word) => {
    expect(v(pad(28, ` ${word} `)).status).toBe("scam");
  });
  it("control: sol.fun with 28 either side gets the caution", () => {
    expect(v(pad(28, " sol.fun "), "SOME", unlisted).reasons).toContain(CAUTION);
  });
  it.each([["USDC"], ["USDT"], ["USD Coin"], ["Claim"], ["Airdrop"]])("%s with 29 either side is a scam", (word) => {
    const name = pad(29, ` ${word} `);
    expect([...name].length).toBeLessThan(100);
    expect(v(name).status).toBe("scam");
  });
  it("sol.fun with 29 either side gets the website caution", () => {
    expect(v(pad(29, " sol.fun "), "SOME", unlisted).reasons).toContain(CAUTION);
  });
  it("USDC in the symbol with 29 either side is a scam", () => {
    expect(v("Dollar", pad(29, " USDC ")).status).toBe("scam");
  });
});

// ---- 3. an airdrop announced inside one word ----
// Spec: "scam: ... or that tells you to claim something or announces an airdrop". "FreeAirdrop", "SolAirdrop" and
// "BonkAirdrop" announce one, but bait() only looks for a word that STARTS with it. "Airdrop" occurs inside no ordinary
// word, so this costs no false alarm; the words that merely contain "claim" ("Reclaim", "Acclaim") are controls and stay
// unflagged (wallet-listing.test.ts).
describe("an airdrop announced inside a longer word is a scam", () => {
  it.each([["Airdrop"], ["Free Airdrop"]])("control %j", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["Reclaim"], ["Acclaim"]])("control: %s is not flagged", (name) => {
    expect(v(name).status).not.toBe("scam");
  });
  it.each([["FreeAirdrop"], ["SolAirdrop"], ["BonkAirdrop"], ["xAirdrop"], ["PEPEAIRDROP"]])("%s", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it("FreeAirdrop as a symbol", () => {
    expect(v("Dollar", "FreeAirdrop").status).toBe("scam");
  });
});
