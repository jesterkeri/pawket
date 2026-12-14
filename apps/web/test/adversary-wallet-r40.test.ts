import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 40, against 7b07172.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT
// (by ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0." and "Any disguised token
// shown as known is P0." Code comments: verdict.ts `words` ("so separators and look-alikes cannot hide a claim") and
// the DIGRAPH_LETTER comment ("Letters drawn with two or three signs ... read as the letter").
//
// A name with any character outside printable ASCII can never be "known" (`unusual`), so the only disguises that can
// reach "known" are pure ASCII ones. The listed token below has a CoinGecko listing that matches its mint, renounced
// authorities, no honeypot flag and $250,000 of liquidity: the only thing between it and "known" is the claim check.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol }).status;

describe("round 40: controls, the forms already caught and the honest forms", () => {
  it.each(["Tether USD", "USD Coin", "Airdrop", "Claim", "Cl@im", "T3th3r USD", "US|)C", "Tet|-|er USD", "Free Claim", "FREEAIRDROP", "USD("])(
    "control: %s is a scam",
    (n) => {
      expect(asName(n)).toBe("scam");
      expect(asSymbol(n)).toBe("scam");
    },
  );
  it.each(["Jupiter", "Reclaim", "Proclaim", "Declaim", "Acclaim", "Unclaimed", "Bonus DC", "Focus DT"])("control: %s stays known", (n) => {
    expect(asName(n)).toBe("known");
  });
});

describe("round 40, defect 1: a claim call written as one glued word (all capitals or all small letters) is not read as a claim", () => {
  // `baitIn` takes CLAIM only at a word's start so that "Reclaim" stays a word, and `camel` only splits a small letter
  // before a capital. "FREECLAIM" and "freeclaim" read as "free claim" to a person, but come back "known".
  it.each(["FREECLAIM", "freeclaim", "NOWCLAIM", "SOLCLAIM", "GETCLAIM", "FREE_SOL_CLAIM_NOW"])("%s is a scam", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 40, defect 2: ASCII signs that are the standard leet look of a letter, but that LOOKALIKE and DIGRAPH_LETTER do not know", () => {
  // each is the exact brand or bait word with one letter drawn the usual leet way (C as [ < {, D as |] |}, H as [-] (-) :-:
  // /-/, N as [\] <\> {\} //, E as [-, P as |D, R as I2 |? /2); all pure ASCII, so each comes back "known"
  it.each([
    ["[laim", "C as ["],
    ["<laim", "C as <"],
    ["{laim", "C as {"],
    ["USD<", "C as <"],
    ["USD[", "C as ["],
    ["US|]C", "D as |]"],
    ["US|}C", "D as |}"],
    ["Tet[-]er USD", "H as [-]"],
    ["Tet(-)er USD", "H as (-)"],
    ["Tet:-:er USD", "H as :-:"],
    ["Tet/-/er USD", "H as /-/"],
    ["USD Coi[\\]", "N as [\\]"],
    ["USD Coi<\\>", "N as <\\>"],
    ["USD Coi{\\}", "N as {\\}"],
    ["USD Coi//", "N as //"],
    ["T[-ther USD", "E as [-"],
    ["Airdro|D", "P as |D"],
    ["Tethe|? USD", "R as |?"],
    ["Tethe/2 USD", "R as /2"],
  ])("%s (%s) is a scam", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 40, defect 3: signs and symbols outside ASCII drawn like a letter (not a letter, so no wildcard) hide the claim", () => {
  // None of these is `\p{L}`, so the wildcard reading never sees them, and none is in LOOKALIKE ("©" is C and "§" is S, but
  // "®" is not R, "€" not E, "∆" not A, "○" not O). They can never be known (`unusual`), but are "unknown", not the scam
  // the rule asks for.
  it.each([
    ["Cl∆im", "A as the increment sign"],
    ["∆irdrop", "A as the increment sign"],
    ["Cl∀im", "A as the upside-down A"],
    ["T€ther USD", "E as the euro sign"],
    ["Teth€r USD", "E as the euro sign"],
    ["Tethe® USD", "R as the registered sign"],
    ["Ai®drop", "R as the registered sign"],
    ["Airdr○p", "O as the white circle"],
    ["Airdr◯p", "O as the large circle"],
    ["Airdr⊙p", "O as the circled dot"],
    ["Airdro₱", "P as the peso sign"],
    ["C£aim", "L as the pound sign"],
  ])("%s (%s) is a scam", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

// Added with the round-40 fixes: honest names the new readings must leave alone.
describe("round 40 fixes: honest names stay known", () => {
  it.each(["SOCIALMEDIA", "OFFICIALMINT", "Disclaimer", "DISCLAIMER", "Counterclaim", "EXCLAIM", "UNRECLAIMED", "Pepe Coin", "Bonk {Inu}", "Sol <3"])(
    "%s stays known",
    (n) => {
      expect(asName(n)).toBe("known");
    },
  );
});
