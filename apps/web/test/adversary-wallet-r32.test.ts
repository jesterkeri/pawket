import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 32, against b21aad3. Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules):
//   "Scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters from any
//   script, accents, invisible characters, fullwidth forms, separators, spacing or right-to-left tricks) ... A disguise
//   that keeps such a token from being a scam is P0."
// and the brief: "a name is read as the Unicode bidi algorithm, UAX #9, draws it in a left-to-right paragraph".
// verdict.ts drawn() says it applies "W2, W3 and W7 for European and Arabic digits" and lists its approximations as
// "separators between digits are read as neutrals, and a digit's W rules do not look past an isolate". It has no W5, so a
// European terminator ($ # % and the currency signs, bidi class ET) next to a European number is read as a neutral, and
// lands on the other side of the number from where UAX #9 draws it. A "$" is also the look-alike the code reads as S
// ("U$DC"), so one displaced "$" breaks the claim "U$DC" into "U$D$C".
//
// The name, in logical order (all in a left-to-right paragraph, level 0):
//   RLE, C, RLM, "$", "5", U, "$", D          i.e. "\u202bC\u200f$5U$D"
//
// UAX #9 derivation:
//   X2  RLE pushes embedding level 1 (the next odd level above 0); every later character is at level 1. X9 drops the RLE.
//   Types: C=L, RLM=R, $=ET, 5=EN, U=L, $=ET, D=L. One level run at level 1: sos = R (level 1 against paragraph level 0 is
//   odd), eos = R.
//   W2  5 (EN): the first strong type back from it is RLM (R), not AL, so it stays EN.
//   W5  "A sequence of European terminators adjacent to European numbers changes to all European numbers": the first "$"
//       touches the EN "5", so it becomes EN. The second "$" touches U (L) and D (L) only, so it stays ET.
//   W6  the second "$" becomes ON.   W7  the EN characters search back for L: the first strong is RLM (R), so they stay EN.
//   N1  the second "$" (ON) sits between U (L) and D (L), so it becomes L.
//   I2  at odd level 1, L, EN and AN go up one: C=2, RLM=1, $(EN)=2, 5=2, U=2, $=2, D=2.
//   L2  highest level 2: reverse each run at level >= 2: [C] stays, [$ 5 U $ D] becomes [D $ U 5 $]. Then level 1: reverse
//       everything at level >= 1: [C RLM D $ U 5 $] becomes [$ 5 U $ D RLM C].
//   Drawn, left to right: "$5U$D" RLM "C", which reads "$5U$DC": a "$5" and then U, S ($), D, C: USDC.
// (libfribidi 1.0.13 draws the same order for this string.)
//
// drawn() instead reads the first "$" as a neutral (no W5): N1 puts it between RLM (R) and the number 5 (R), so it is R at
// level 1, and the final reversal puts it AFTER the left-to-right run: "5U$D$" RLM "C", which no reading catches.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
// A listed, liquid, renounced token: only its name can stop "known" or make it a scam.
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedSymbol }).status;

// ---- 2. an invisible right-to-left character splits a word ----
// verdict.ts trimWords() reads each word without the signs and digits before its first letter ("$Cl4im"), and first runs
// RTL_BESIDE on the raw text: "a right-to-left letter and the other letters beside it are drawn apart, so they are read as
// two words". RTL_BESIDE is tested on the text BEFORE plain() removes invisible characters and marks, so the Arabic Letter
// Mark U+061C (an invisible format character, Script=Arabic), the Syriac Abbreviation Mark U+070F (invisible, Script=Syriac)
// and any Hebrew or Arabic combining mark (an accent, Script=Hebrew) count as right-to-left letters and split the word
// where they stand. If the second half then starts with a sign ("!m"), trimWords drops that sign as a "leading sign", and
// the claim has lost a letter: "$Cla" + "!m" is C-L-A + M, no CLAIM. A claim is only read at a word's start, so the leading
// "$" (which words() keeps in front of the claim) leaves trimWords as the only reading that can see it.
//
// "$Cla\u061c!m" in a left-to-right paragraph (UAX #9, step by step):
//   Types: $=ET, C l a=L, U+061C=AL (Arabic Letter Mark), !=ON, m=L. One level run at level 0 (no explicit marks), sos L, eos L.
//   W1 none. W2 none (no EN). W3 AL becomes R. W4 to W7 none ($ is ET with no EN beside it, W6 makes it ON).
//   N1  "$" (ON) sits between sos (L) and C (L), so it is L. "!" (ON) sits between U+061C (R) and m (L): the sides differ, so
//       N2 gives it the embedding direction of level 0, L.
//   I1  at even level 0, R goes up one: only U+061C is at level 1; everything else stays 0.
//   L2  highest level 1: reverse each run at level >= 1: [U+061C] alone, so no change. No lower odd level.
//   Drawn, left to right: "$Cla" U+061C "!m", and U+061C draws nothing: "$Cla!m", which the code itself calls a claim (control).
describe("an invisible right-to-left character inside a word with a leading sign", () => {
  it.each([["$Cla!m"], ["$Cla\u061cim"], ["$Cl\u061ca!m"]])("control: %j is bait", (name) => {
    expect(asName(name)).toBe("scam");
  });

  it.each([
    ["U+061C Arabic Letter Mark", "$Cla\u061c!m"],
    ["U+070F Syriac Abbreviation Mark", "$Cla\u070f!m"],
    ["U+05B0 Hebrew point sheva, drawn as an accent under the a", "$Cla\u05b0!m"],
  ])("%s before the sign that stands for i: still bait", (_what, name) => {
    expect(asName(name)).toBe("scam");
    expect(asSymbol(name)).toBe("scam");
  });
});

describe("a European terminator next to a number (UAX #9 W5) in a right-to-left run", () => {
  it.each([
    ["what the screen draws, as plain text", "$5U$DC"],
    ["the same with no terminator next to the number", "\u202bC\u200f5U$D"],
  ])("control: %s is a scam", (_why, name) => {
    expect(asName(name)).toBe("scam");
  });

  it("RLE C RLM $ 5 U $ D draws $5U$DC, a USDC claim, so it is a scam", () => {
    expect(asName("\u202bC\u200f$5U$D")).toBe("scam");
  });

  it("the same as a symbol is a scam", () => {
    expect(asSymbol("\u202bC\u200f$5U$D")).toBe("scam");
  });

  it("the USDT version (RLE T RLM $ 5 U $ D draws $5U$DT) is a scam", () => {
    expect(asName("\u202bT\u200f$5U$D")).toBe("scam");
  });
});

// ---- 3. a European number after an isolate (UAX #9 W7 reads past the isolate to the sequence's start) ----
// drawn() says "a digit's W rules do not look past an isolate". UAX #9 says they do: W1 to W7 run on an isolating run sequence
// (BD13/X10), in which an isolate's initiator and its matching PDI are adjacent, so the text inside the isolate is not "before"
// the digit. "5" stands for S in the code's own reading ("U5DC" is a claim, as the control shows).
//
// The name, in logical order: RLI, U, PDI, "5", RLE, C, RLM, D        i.e. "\u2067U\u20695\u202bC\u200fD"
//   X5a RLI is at level 0 and pushes level 1 (isolate). U is at level 1. X6a PDI matches it, pops it, and is at level 0.
//       "5" is at level 0. X2 RLE pushes level 1 (X9 then drops it). C, RLM and D are at level 1.
//   Level runs: [RLI] 0, [U] 1, [PDI 5] 0, [C RLM D] 1.
//   X10 isolating run sequences: A = [RLI PDI 5] at level 0 (the run ending in the RLI continues at the PDI's run);
//       B = [U] at level 1; C = [C RLM D] at level 1.
//   Sequence A: sos = level 0 against the paragraph level 0 (no character before it) = L. Types: RLI NI, PDI NI, 5 EN.
//       W2 "5": the first strong type back, past neutrals only, is sos (L), not AL, so it stays EN.
//       W7 "5": searching back for the first strong type (R, L or sos), it finds sos = L, so "5" becomes L.
//       N1 RLI and PDI sit between sos (L) and "5" (L), so they are L. I1 at level 0: L stays 0.
//   Sequence B: U is L at odd level 1: I2 raises it to level 2.
//   Sequence C: sos R, eos R. C and D are L at odd level 1: level 2. RLM (R) stays at 1.
//   Levels in logical order: RLI 0, U 2, PDI 0, 5 0, C 2, RLM 1, D 2.
//   L2  level 2: every run at level >= 2 is one character, no change. Level 1: runs at level >= 1: [U] alone; [C RLM D] becomes
//       [D RLM C].
//   Drawn, left to right: RLI U PDI 5 D RLM C, with RLI, PDI and RLM drawing nothing: "U5DC", which reads USDC.
// (libfribidi 1.0.13 draws the same order.) drawn() keeps "5" as EN (its strong-type search restarts at the isolate's level
// change), so "5" goes up to level 2 and ends up after "D": "U", "D", "5", "C", which no reading catches.
describe("a number after an isolate in a right-to-left run", () => {
  it("control: what the screen draws, U5DC, is a scam", () => {
    expect(asName("U5DC")).toBe("scam");
  });
  it("RLI U PDI 5 RLE C RLM D draws U5DC, a USDC claim, so it is a scam", () => {
    expect(asName("\u2067U\u20695\u202bC\u200fD")).toBe("scam");
  });
  it("the same as a symbol is a scam", () => {
    expect(asSymbol("\u2067U\u20695\u202bC\u200fD")).toBe("scam");
  });
});
