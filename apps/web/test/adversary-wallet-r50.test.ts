import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 50, against aef2798.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT ...
// through look-alike letters from any script, accents, invisible characters, fullwidth forms, separators, spacing or
// right-to-left tricks, or that tells the holder to claim something or announces an airdrop, whatever the listing says.
// A disguise that keeps such a token from being a scam is P0."
//
// The token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and $250,000 of
// liquidity, so only the name checks can hold it back from "known" (a non-ASCII name always keeps it at "unknown", so a
// disguised name below comes back "unknown", never "scam").
//
// Characters that are invisible or easy to mistake in an editor are written as code points here, never typed.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" });
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol });
const cp = (n: number) => String.fromCodePoint(n);
const bothWays = (n: string) => {
  for (const v of [asName(n), asSymbol(n)]) expect(v.status).toBe("scam");
};

const LUNATE_C = cp(0x3f2); // ϲ GREEK LUNATE SIGMA SYMBOL, drawn like a C
const LUNATE_CAP_C = cp(0x3f9); // Ϲ GREEK CAPITAL LUNATE SIGMA SYMBOL
const ACUTE = cp(0x301);
const SOLIDUS = cp(0x338); // combining long solidus overlay
const VS16 = cp(0xfe0f);
const CGJ = cp(0x34f); // combining grapheme joiner (a mark, Mn)

describe("round 50: controls (these pass today)", () => {
  it.each([
    "USI)C", "US|)C", "USD" + LUNATE_C, "US|)" + cp(0x441), "CLAI|V|", "CLAIM", LUNATE_C + "LAIM", "US|" + cp(0x200b) + ")C",
    "U" + ACUTE + "SDC",
  ])("control: %j is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
  });
});

describe("round 50, defect 1: a lunate sigma as the C of a claim is lost when another letter is drawn with signs", () => {
  // The lunate sigmas are mapped to C in the look-alike table, and "USDϲ" and "ϲLAIM" are scams. But signTexts() starts its
  // sign readings from composed() (NFKC), which turns ϲ into the final sigma ς and Ϲ into Σ, neither of which the table maps
  // to a letter, so the drawn-letter readings ("I)" or "|)" as D, "|V|" as M) no longer see a C. Every other reading sees
  // the C but not the drawing. So one lunate sigma plus one drawn letter hides the claim. The same names with a Cyrillic
  // с, a Latin C or the roman numeral Ⅽ are scams.
  it.each([
    ["USI)" + LUNATE_C],
    ["USI)" + LUNATE_CAP_C],
    ["U" + cp(0x15a) + "I)" + LUNATE_C],
    [LUNATE_C + "LAI|V|"],
    [LUNATE_CAP_C + "LAI|V|"],
  ])("%s is a scam, as a name and as a symbol", (n) => bothWays(n));
});

describe("round 50, defect 2: a combining mark on a sign of a letter drawn with signs hides the claim", () => {
  // signTexts() reads a drawn letter ("|)" is D, "|V|" is M, "|_|" is U, "rn" is M) from composed(), which is NFKC: it joins a
  // base and its mark but strips no mark, so "|" + U+0301 + ")" is no longer the pair "|)" that DIGRAPH looks for (and r +
  // U+0301 becomes the one letter ŕ, so "rn" is gone). The other readings strip the mark (plain) but know nothing of the
  // drawing, and the glyph readings do not strip it at all. So an accent, a combining slash, a variation selector or a
  // combining grapheme joiner on one sign of ONE drawn letter keeps USDC and CLAIM from being seen. The spec lists
  // "accents" and "invisible characters" among the disguises, and "US|<ZWSP>)C" (an invisible character in the same place)
  // is already a scam, so only the marks are missed.
  it.each([
    ["accent on the bar of a drawn D", "US|" + ACUTE + ")C"],
    ["combining long solidus on the bar", "US|" + SOLIDUS + ")C"],
    ["variation selector on the bar", "US|" + VS16 + ")C"],
    ["combining grapheme joiner on the bar", "US|" + CGJ + ")C"],
    ["accent inside a drawn U", "|_" + ACUTE + "|SDC"],
    ["accent inside a drawn M of CLAIM", "CLAI|" + ACUTE + "V|"],
    ["accent on the V of a drawn M", "CLAI|V" + ACUTE + "|"],
    ["accent on the r of an rn drawn M", "Clai" + "r" + ACUTE + "n"],
  ])("%s: %j is a scam, as a name and as a symbol", (_what, n) => bothWays(n));
});

describe("round 50, defect 3: a look-alike of the bar sign inside a letter drawn with signs hides the claim", () => {
  // The drawn letters of DIGRAPH_LETTER ("|)" D, "|V|" M, "|_|" U) are matched on the text as written, with ASCII "|" only.
  // "US|)C" and "USl)C" are scams, but the same name with U+2223 DIVIDES, U+2502 BOX DRAWINGS LIGHT VERTICAL or U+01C0 LATIN
  // LETTER DENTAL CLICK, each drawn exactly like the bar, is not: the readings that fold them to an l do not know the
  // drawing, and the drawing readings do not fold them.
  const BARS = [cp(0x2223), cp(0x2502), cp(0x1c0)];
  it.each(BARS.map((b) => [b]))("bar U+%s", (b) => {
    for (const n of ["US" + b + ")C", b + "_" + b + "SDC", "CLAI" + b + "V" + b, "US" + b + ">C"]) bothWays(n);
  });
});
