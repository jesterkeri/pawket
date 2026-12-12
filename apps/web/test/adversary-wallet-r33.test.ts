import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 33, against c2ce1bc.
//
// Defect 1. Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or
// USDT (by ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth
// forms, separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an
// airdrop, whatever the listing says. A disguise that keeps such a token from being a scam is P0."
// verdict.ts says of the RTL_BESIDE rule: "A right-to-left letter and the other letters beside it are drawn apart, so
// they are read as two words ("اCLAIM")", and (adversary r29) a lone Arabic letter in front of a claim must not hide it.
// But RTL_BESIDE is applied only in trimWords, the one reading that folds a "$" or a digit INSIDE a word as the letter it
// imitates. The other three readings treat the Arabic alef as the Latin "I" (confusables: ا is L, here I) and glue it to
// the word next to it, so a sign used as a separator ("US$DC", "CL$AIM", "US5DC") reads as USSDC in the only reading that
// splits the alef off, and as "IUS" + "DC" in the rest. A name the code calls a scam without the alef is not one with it.
//
// How a screen draws it (UAX #9, left-to-right paragraph, level 0), for "US$DC" + ARABIC LETTER ALEF (U+0627):
//   Types: U L, S L, $ ET, D L, C L, ALEF AL.  W1 none.  W2 none (no EN).  W3 AL becomes R.  W4 none.
//   W5 "$" (ET) touches no European number, so it stays ET.  W6 ET becomes ON.  W7 none.
//   N1 "$" (ON) sits between S (L) and D (L), so it becomes L.   I1 at level 0: L stays 0, R (the alef) goes to level 1.
//   L2 reverse runs at level >= 1: the alef alone. Drawn, left to right: U S $ D C ALEF, i.e. "US$DC" and the alef.
// With the alef in front it is the same: ALEF (level 1, alone) then U S $ D C at level 0. So the letters of the claim
// stay in reading order and adjacent; the alef is one more glyph beside them, not a reordering.
//
// Defect 2. Spec: "Reasons are plain English, true for the token" and a code comment the code contradicts is a finding.
// The reason "Its name is unusually long, so we couldn’t check all of it" is given for any name+symbol over
// MAX_NAME_SCAN (256) characters, but since adversary r31 the checks read the whole name (up to 4096 characters, past
// that it is a scam). MAX_NAME_SCAN's own comment ("The longest stretch of a name the website checks read") is
// contradicted too. A 300-character name is read in full, so the reason is false for it.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (n: string) => tokenVerdict({ ...base, claimedName: n, claimedSymbol: "X" });
const asSymbol = (s: string) => tokenVerdict({ ...base, claimedName: "Pepe", claimedSymbol: s });
const ALEF = "ا";

describe("round 33: a sign used as a separator, beside a right-to-left letter", () => {
  // controls: the same claims are scams without the letter, and with the letter beside a plain separator
  it.each([["US$DC"], ["US5DC"], ["US1DC"], ["CL$AIM"], ["C$LAIM"], ["US-DC"], ["CL-AIM"], [`${ALEF}US-DC`], [`${ALEF}CL-AIM`], [`US-DC${ALEF}`]])(
    "control %s is a scam",
    (n) => expect(asName(n).status).toBe("scam"),
  );

  it.each([
    [`${ALEF}US$DC`], [`US$DC${ALEF}`], [`${ALEF}US5DC`], [`US5DC${ALEF}`], [`${ALEF}US1DC`], [`US1DC${ALEF}`],
    [`${ALEF}CL$AIM`], [`${ALEF}C$LAIM`], [`${ALEF}CLA$IM`], [`${ALEF}US$$DC`], [`US$DT${ALEF}`], [`${ALEF}US,$/DC`],
  ])("%s claims USDC, USDT or bait: a scam, as it is without the letter", (n) => {
    const v = asName(n);
    expect(v.status).toBe("scam");
  });

  it("as a symbol", () => expect(asSymbol(`US$DC${ALEF}`).status).toBe("scam"));
});

describe("round 33: the long-name reason is true", () => {
  // 300 characters, no claim: read in full, so nothing was left unchecked
  const long = `${"Pepe ".repeat(59)}Pepe`; // 299 characters
  it("the checks do read a claim at the very end of a 300-character name (proof it is read in full)", () => {
    expect(long.length).toBeGreaterThan(256);
    expect(asName(`${long} USDC`).status).toBe("scam");
  });
  // CHANGED (12 Dec, Joshua: names are read whole up to 256 characters): a 300-character name is now the too-long scam;
  // the longest name read whole (256) does not say it could not be checked in full, and its very end is read
  it("so a 300-character name does not say it could not be checked in full", () => {
    expect(tokenVerdict({ ...base, listing: { state: "none" }, claimedName: long, claimedSymbol: "X" }).status).toBe("scam");
    const whole = long.slice(0, 251) + " USDC";
    expect(whole.length).toBe(256);
    expect(asName(whole).status).toBe("scam");
    const v = tokenVerdict({ ...base, listing: { state: "none" }, claimedName: long.slice(0, 256), claimedSymbol: null });
    expect(v.status).toBe("unknown");
    expect(v.reasons.join("|")).not.toMatch(/couldn.t check all of it/);
  });
});
