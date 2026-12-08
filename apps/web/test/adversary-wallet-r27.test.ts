import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 27. Spec for all three (AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or
// USDT (... through look-alike letters from any script, accents, invisible characters, fullwidth forms, separators,
// spacing or right-to-left tricks) ... A disguise that keeps such a token from being a scam is P0." and the brief:
// "a name is read as the Unicode bidi algorithm, UAX #9, draws it in a left-to-right paragraph". The visual strings
// quoted below were also computed with libfribidi (libfribidi.so.0.4.0 through ctypes: fribidi_get_bidi_types,
// fribidi_get_bracket_types, fribidi_get_par_embedding_levels_ex with a left-to-right paragraph, fribidi_reorder_line).

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "x", claimedSymbol: "X", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 }, listing: { state: "none" },
};
const asName = (name: string) => tokenVerdict({ ...base, claimedName: name }).status;

// ---- 1. a first-strong isolate (FSI, U+2068) over an Arabic letter is a right-to-left isolate (UAX #9 X5c) ----
// Name "US" FSI "ا" "DC" PDI (U+2068, U+0627, U+2069). Paragraph level 0 (U is the first strong letter, P2 and P3).
//   FSI (X5c)    applies P2 and P3 to the text up to its PDI: the first strong character is ARABIC LETTER ALEF (type AL),
//                so the FSI is treated as an RLI (X5b): the FSI itself stays at level 0, the isolate is level 1.
//   ا            AL, W3 makes it R; level 1.
//   D, C         L at level 1 (an odd level): I2 puts a left-to-right letter one level up: level 2.
//   PDI (X6a)    level 0.
// Levels in logical order: U0 S0 FSI0 ا1 D2 C2 PDI0.
// L2, from level 2 down to the lowest odd level, 1:
//   level 2: reverse [D C] -> [C D].       Text: U S FSI ا C D PDI.
//   level 1: reverse [ا C D] -> [D C ا].    Text: U S FSI D C ا PDI.
// The screen draws U S D C ا = "USDC" with an alef after it (libfribidi: visual "US⁨DCا⁩").
// verdict.ts `drawn` treats every U+2068 as a left-to-right isolate (an LRI), so it draws "USا" then "DC": the alef sits
// between S and D and no reading shows USDC (the alef is read as the letter l, so the unchanged text is "USIDC").
// The same name with U+2067 (RLI, which `drawn` does know) is a scam, so this is the FSI alone.
describe("a first-strong isolate over an Arabic letter (UAX #9 X5c)", () => {
  it("a name that draws USDC is a scam", () => expect(asName("US⁨اDC⁩")).toBe("scam"));
  it("also without the closing PDI", () => expect(asName("US⁨اDC")).toBe("scam"));
  it("control: the same name as an RLI is a scam", () => expect(asName("US⁧اDC⁩")).toBe("scam"));
  it("control: the name as drawn, with nothing hidden, is a scam", () => expect(asName("USDCا")).toBe("scam"));
});

// ---- 2. a neutral at the end of a level run takes the direction of the next run's level (UAX #9 X10: sos and eos) ----
// Name "XU" RLM " " RLO "CDS" (U+200F, U+202E). Paragraph level 0 (X is the first strong letter).
//   X, U         L, level 0.
//   RLM          R, level 0; I1 puts a right-to-left character on an even level one up: level 1.
//   space        WS, a neutral, level 0. RLO (X4) is removed from the text by X9.
//   C, D, S      under the override (X4: next odd level, 1; override status R) they are all R, level 1.
// The level runs are [X U RLM space] at level 0 and [C D S] at level 1 (the RLO opens the second).
// X10: the isolating run sequence [X U RLM space] ends where a run of level 1 follows, so its eos is the direction of the
// higher of the two levels, 1 (odd): R. (sos is the higher of the paragraph level 0 and 0: L.)
// N1: the space is a neutral with R (the RLM) before it and R (eos) after it, so it becomes R; I1: level 1.
// Levels in logical order: X0 U0 RLM1 space1 C1 D1 S1.
// L2: reverse the one run at level 1 or more, [RLM space C D S] -> [S D C space RLM].
// The screen draws X U S D C space RLM = "XUSDC " (libfribidi: visual "XUSDC‮ ‏"). "XUSDC" is a word that
// contains USDC, a claim by this file's own rule (`claims`: "inside one word (USDC_v2)").
// verdict.ts `drawn` (N1: "after" is the level's own direction, L, whenever the next character is at another level)
// leaves the space at level 0, between RLM and the override run, so it draws "XU", space, "SDC": two words, no claim.
// The other readings do not show it either: the override regex reverses "CDS" in place to "SDC" but leaves the space
// between U and S as typed ("XU SDC").
describe("a neutral at the end of a level run (UAX #9 X10 eos)", () => {
  it("a name that draws XUSDC is a scam", () => expect(asName("XU‏ ‮CDS")).toBe("scam"));
  it("with a Hebrew letter for the right-to-left mark", () => expect(asName("XUא ‮CDS")).toBe("scam"));
  it("control: the name as drawn, with nothing hidden, is a scam", () => expect(asName("XUSDC ")).toBe("scam"));
});

// ---- 3. latin-lookalikes.ts: its own header rule leaves out ꭏ ----
// The header: "every Latin letter named "LATIN ... LETTER X WITH ...", "X BAR", "X STROKE", a small capital X, or a dotless
// I or J, that NFKD does not already turn into X. Each pair is the letter, then the plain capital it is drawn from."
// U+AB4F is named "LATIN SMALL LETTER U BAR WITH SHORT RIGHT LEG" (Unicode 15.0.0, the version the header names; Python
// 3.12 unicodedata.name), a "U BAR", and NFKD leaves it alone, but LATIN_MARKED has no pair for it: it is not read as U.
// One unknown letter is still caught by the wild-letter rule (at most a quarter of USDC's four letters, "ꭏSDC" is a scam).
// A second unknown look-alike spends the quarter: U+0481 (CYRILLIC SMALL LETTER KOPPA, a c with a tail) is in no table,
// and "USDҁ" alone is a scam the same way. With ꭏ mapped by the header's rule, "ꭏSDҁ" has one unknown letter and is one.
describe("a letter the generated table's own header says it holds (U BAR)", () => {
  it("ꭏ for U with one other unknown look-alike is a scam", () => expect(asName("ꭏSDҁ")).toBe("scam"));
  it("control: ꭏ alone is a scam (the wild-letter rule)", () => expect(asName("ꭏSDC")).toBe("scam"));
  it("control: ҁ alone is a scam (the wild-letter rule)", () => expect(asName("USDҁ")).toBe("scam"));
});
