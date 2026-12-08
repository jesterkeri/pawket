import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 19.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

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
// The same token with no CoinGecko listing, which is where the website caution shows.
const unlisted = (claimedName: string) => tokenVerdict({ ...base, listing: { state: "none" }, claimedName, claimedSymbol: "SOME" });

// ---- 1. a right-to-left override with a left-to-right override nested inside it ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through ... right-to-left
// tricks)" and "Disguises must never make a token look safe. That covers ... right-to-left tricks".
// verdict.ts `readings` reads a name as stored, reversed whole, and with each RLO run reversed in place. A nested LRO
// (U+202D) inside the RLO is level 2 in the Unicode bidi algorithm, so its run is drawn left to right inside the
// right-to-left one: "‮CD‭US" is drawn U S D C (checked with libfribidi 1.x, fribidi_log2vis, which gives
// "‮US‭DC"). None of the three readings is USDC.
// Controls: the plain override, which is already a scam.
describe("an override with a nested left-to-right override still draws USDC", () => {
  it("control: the plain override is a scam", () => {
    expect(v("‮CDSU").status).toBe("scam");
  });
  it.each([["‮CD‭US"], ["‮CD‭US‬"]])("%j is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it("the symbol field too", () => {
    expect(v("Some Token", "‮CD‭US").status).toBe("scam");
  });
  it("USDT: TD under an override, then US", () => {
    expect(v("‮TD‭US").status).toBe("scam");
  });
});

// ---- 2. bait with a look-alike letter the table does not know ----
// Spec: "scam: ... a name or symbol that ... tells you to claim something or announces an airdrop, whatever the listing
// says" and "Disguises must never make a token look safe. That covers look-alike letters from any script".
// A USDC or USDT claim survives one unknown look-alike (verdict.ts wildClaim reads it as "?"), but `bait` only reads
// `words` and `letterWords`, which drop a letter they do not know. Greek capital lambda is a Latin A without its bar
// (ΛIRDROP, ClΛim), the ideographic zero 〇 is an O, ϻ (Greek small san) is an M and ǀ (dental click) is an I.
// Controls: the same unknown look-alike inside a USDC claim is already a scam; the same bait with a mapped one too.
describe("bait with one unmapped look-alike letter is still bait", () => {
  it("control: USDC with one unmapped look-alike is a scam", () => {
    expect(v("ՍЅԀⲦ").status).toBe("scam");
  });
  it("control: bait with a mapped Cyrillic look-alike is a scam", () => {
    expect(v("Аirdrop").status).toBe("scam");
  });
  it.each([["ΛIRDROP"], ["ClΛim"], ["Airdr〇p"], ["Claiϻ"],["Claǀm"], ["Ɐirdrop"]])("%s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
});

// ---- 3. a web address ending in a real top-level domain written in its ASCII form ----
// Spec: "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets one neutral
// caution reason". tlds.ts has .рф and .онлайн as Unicode, and every ASCII TLD of three or more letters, but not the
// ASCII forms of the internationalised ones (xn--p1ai is .рф, xn--80asehdb is .онлайн), which a browser's address bar
// takes as written and which resolve.
// Controls: the Unicode form of the same TLD gets the caution.
describe("an address ending in an xn-- top-level domain gets the website caution", () => {
  it("control: the Unicode forms do", () => {
    expect(unlisted("pepe.рф").reasons).toContain(CAUTION);
    expect(unlisted("pepe.онлайн").reasons).toContain(CAUTION);
  });
  it.each([["pepe.xn--p1ai"], ["pepe.xn--80asehdb"], ["pepe.XN--P1AI"]])("%s", (name) => {
    expect(unlisted(name).reasons).toContain(CAUTION);
  });
});
