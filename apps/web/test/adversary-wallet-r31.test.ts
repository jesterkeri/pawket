import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 31, against 2ce1da4. Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules):
//   "Scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters from any
//   script, accents, invisible characters, fullwidth forms, separators, spacing or right-to-left tricks), or that tells
//   the holder to claim something or announces an airdrop, whatever the listing says. A disguise that keeps such a
//   token from being a scam is P0."
//   "Any disguised token shown as known is P0."
//   "A name shaped like a web address (...) gets exactly one neutral caution ... never on a listed token".
//   "tokenVerdict ... never throw[s] on hostile data".
// verdict.ts claims(): "True when a name claims `brand`: inside one word ("USDC_v2"), or spelled exactly by whole words
// ("Official U S D C", "USD Coin")", plus claimsIn's glued(): "A word followed by single letters reads as one ("xU S D C",
// "TheUSD C")".

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
// A listed, liquid, renounced token: only its name can stop "known" or make it a scam.
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const unlisted: VerdictInput = { ...base, listing: { state: "none" } };
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedSymbol }).status;

// ---- 1. a spaced full name, or a spaced "air drop", with letters attached to its first word ----
// "USD Coin" is USDC's full name and is a scam claim: "USD Coin", "Wrapped USD Coin", "xUSD C" and "xUSDCoin" all are (controls
// below). But when the first word of the spaced name carries letters in front ("wUSD", "WrappedUSD", "xTether") the words are
// ["WUSD", "COIN"]: no word contains "USDCOIN", spelled() needs the first word to BE "USD", and glued() only continues over
// one-letter words, so no reading finds it and a listed token is "known". Same for bait: "freeairdrop" is a scam (airdrop
// "anywhere inside one word") and so is "free air drop", but "freeair drop" is ["FREEAIR", "DROP"]: includes() fails,
// joinFrom() starts at the word start and "FREEAIR" does not start with AIRDROP.
describe("a spaced claim whose first word has letters attached", () => {
  it.each([["Wrapped USD Coin"], ["USD Coin"], ["xUSD C"], ["xUSDCoin"], ["Wrapped Tether USD"], ["free air drop"], ["freeairdrop"], ["airdro p"]])(
    "control: %j is a scam",
    (name) => {
      expect(asName(name)).toBe("scam");
    },
  );
  it.each([["USD Treasury"], ["MUSD Token"], ["Tether Gold"]])("control: %j is not flagged", (name) => {
    expect(asName(name)).toBe("known");
  });
  it.each([["WrappedUSD Coin"], ["wUSD Coin"], ["xUSD Coin"], ["myUSD Coin"]])("%j claims to be USDC (its full name, spaced)", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it.each([["xTether USD"], ["myTether USD"]])("%j claims to be USDT (its full name, spaced)", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it.each([["freeair drop"], ["myair drop"], ["bigair drop"], ["freeairdro p"]])("%j announces an airdrop", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it("as a symbol too", () => {
    expect(asSymbol("wUSD Coin")).toBe("scam");
    expect(asSymbol("freeair drop")).toBe("scam");
  });
});

// ---- 2. the website caution is missing on an address after the first 256 characters ----
// "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets exactly one neutral
// caution". shaped() cuts each reading at MAX_NAME_SCAN + 1 = 257 characters before reading it, so a 272-character name that
// ends in "pepe.com" (or "https://evil.xyz") gets only "unusually long", never the caution. The rule has no length limit.
describe("the website caution on a long name", () => {
  const caution = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";
  const pad = "Pepe Token ".repeat(24); // 264 characters
  it("control: the same address inside the first 256 characters gets the caution", () => {
    const v = tokenVerdict({ ...unlisted, claimedName: "Pepe Token pepe.com" });
    expect(v.reasons).toContain(caution);
  });
  // CHANGED (12 Dec, Joshua: names are read whole up to 256 characters): a 264-character name is now the too-long scam;
  // the caution is checked on the longest name still read whole, ending in the address
  it.each([["pepe.com"], ["https://evil.xyz"], ["t.me/pepe"]])("a 264-character name ending in %s", (tail) => {
    const name = `${pad}${tail}`;
    expect(tokenVerdict({ ...unlisted, claimedName: name }).status).toBe("scam");
    const whole = `${"Pepe Token ".repeat(23)}${tail}`.slice(-256);
    expect([...whole].length).toBeLessThanOrEqual(256);
    expect(whole.endsWith(tail)).toBe(true);
    const v = tokenVerdict({ ...unlisted, claimedName: whole });
    expect(v.status).toBe("unknown");
    expect(v.reasons).toContain(caution);
  });
});

// ---- 3. a token with no mint is "verified" on devnet ----
// "verified" is "one of the mints Pawket names", decided by the mint alone. On devnet TETHER_USDT_MINT.devnet is undefined, so
// `t.mint === TETHER_USDT_MINT[t.network]` is true for a missing mint (undefined === undefined), and the token is "verified:
// Tether's USDT, the verified mint". checkWallet cannot reach this today (toAddress(undefined) throws first), but the rule
// "tokenVerdict never throws / never trusts on hostile data" is broken for any caller that hands it parsed RPC data.
describe("a missing mint", () => {
  it("is never verified", () => {
    const v = tokenVerdict({ ...base, network: "devnet", mint: undefined as unknown as string });
    expect(v.status).not.toBe("verified");
  });
});
