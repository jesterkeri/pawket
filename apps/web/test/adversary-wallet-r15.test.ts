import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 15.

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

// ---- 1. a USDC or USDT claim separated by "|", "!", "$" or a digit ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters,
// separators or spacing) ... whatever the listing says" and "Disguises must never make a token look safe ...
// separators, spacing".
// words() folds "|", "!", "$" and the digits 0 1 3 4 5 7 into the letters they imitate BEFORE it drops non-letters,
// so a separator from that table becomes a letter: "U|S|D|C" reads "UISIDIC", "USD|Coin" reads "USDICOIN", and the
// claim is never seen. letterWords (which keeps those characters as separators) is used for bait only. The name is
// plain ASCII, so a listed one is "known". Plain "-", "." and "_" separators are caught (controls below).
describe("a USDC or USDT claim separated by a symbol or digit is still a scam", () => {
  it.each([["U-S-D-C"], ["U2S2D2C"], ["U.S.D.C"], ["USD-Coin"], ["Tether-USD"]])("control %s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["U|S|D|C"], ["U!S!D!C"], ["USD|Coin"], ["USD!Coin"], ["Tether|USD"], ["U|S|D|T"], ["U!S!D!T"]])("%s as name", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["U|S|D|C"], ["USD|Coin"], ["U!S!D!T"]])("%s as symbol", (sym) => {
    expect(v("Dollar", sym).status).toBe("scam");
  });
  it("U1S1D1C, listed, is never known", () => {
    expect(v("U1S1D1C").status).not.toBe("known");
  });
});

// ---- 2. an ordinary name in Armenian is read as a USDC claim ----
// Spec: "Ordinary real Solana token names, in any language, are not flagged as scams."
// The look-alike table maps Armenian ս to U and տ to S (via capital Տ); every other Armenian letter is read as "?",
// and wildClaim accepts a stretch of a word that matches the brand with at most half its letters "?". "Հայաստան"
// (Armenia, in Armenian) holds "ստ" next to two more letters: ?  ?  ?  ?  U  S  ?  ? contains "US??", which is
// USDC with two wildcards. "ստանալ" ("to receive") and "Ստեղծագործ" ("creative") do the same.
describe("an ordinary Armenian word is not a USDC claim", () => {
  it.each([["Հայաստան"], ["ստանալ"], ["Ստեղծագործ"]])("%s", (name) => {
    expect(v(name).status).not.toBe("scam");
  });
});

// ---- 3. other titles written before a dot ----
// Spec: "A plain name that is not an address gets no website caution. Examples: 'Mr.Pepe', 'Pepe 1.50', 'Dr. Me'."
// r14 found "Capt.Fox", "Rev.Dog", "Mx.Me" and the fix was a list of titles in LABEL. The list is finite: an
// abbreviation outside it (Pvt, Cpl, Ft, Mt) before a word that is also a real ending (.fox, .dog) is still read as
// a web address. Unlisted, so the caution is the only rule that applies (no claim, no bait, plain ASCII).
describe("an abbreviation before a dot is a name, not an address", () => {
  const unlisted = (name: string) => v(name, "SOME", { listing: { state: "none" } });
  it.each([["Capt.Fox"], ["Mr.Pepe"]])("control %s", (name) => {
    expect(unlisted(name).reasons).not.toContain(CAUTION);
  });
  it.each([["Pvt.Fox"], ["Cpl.Dog"], ["Ft.Dog"], ["Mt.Fox"]])("%s", (name) => {
    expect(unlisted(name).reasons).not.toContain(CAUTION);
  });
});
