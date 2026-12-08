import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 21.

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

// ---- 1. a sign that is a look-alike letter, used as a separator ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters,
// separators or spacing), or that tells you to claim something or announces an airdrop, whatever the listing says."
// "U-S-D-C" and "U•S•D•C" are scams. verdict.ts reads a name two ways: `words` folds every look-alike to its letter
// (so "§" becomes S: "USSSDSC") and `letterWords` folds only NON-ASCII look-alikes to letters (so "§" is S again: same
// string), and it splits on whatever is left. ASCII signs in the table ("|", "$", "!") survive letterWords as
// separators, but non-ASCII signs in the table ("§" S, "¢" and "©" C, "₮" T, "∪" U) are turned into letters in BOTH
// readings, so used as the separator they are never one. The token is not "known" only because `unusual` fires; it is
// not a scam.
describe("a look-alike sign used as the separator of USDC or USDT is still a claim", () => {
  it.each([["U-S-D-C"], ["U•S•D•C"], ["U|S|D|C"], ["U$S$D$C"]])("control: %s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["U§S§D§C"], ["U¢S¢D¢C"], ["U©S©D©C"], ["U∪S∪D∪C"], ["U§S§D§T"]])("%s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it("the same separators between the letters of CLAIM", () => {
    expect(v("C§L§A§I§M").status).toBe("scam");
  });
});

// ---- 2. "@" for A, "(" for C: the commonest ASCII look-alikes ----
// Spec: "Disguises must never make a token look safe" and "scam: ... tells you to claim something or announces an
// airdrop". LOOKALIKE maps the digits 4, 3, 1, 0, 5, 7 and the signs "$", "|", "!" to the letters they imitate, and
// "Cl4im" and "C|aim" are scams, but "@" (A) and "(" (C), the most common ASCII stand-ins, are not in it. With a CoinGecko
// listing the verdict is "known", the status the spec forbids for a disguised token.
describe("'@' and '(' read as the letters they imitate", () => {
  it.each([["Cl4im"], ["4irdrop"], ["C|aim"]])("control: %s is bait", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["Cl@im"], ["@irdrop"], ["Free @irdrop"], ["(laim"]])("%s is bait", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it("USD( is USDC", () => {
    expect(v("USD(").status).toBe("scam");
  });
  it.each([["Pepe @ moon"], ["@lice"], ["Jupiter"]])("control: %s is not flagged by any of this", (name) => {
    expect(v(name).status).toBe("known");
  });
});
