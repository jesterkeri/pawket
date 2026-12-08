import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 30, against d1917b7. Spec (AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or
// USDT (by ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks) ... A disguise that keeps such a token from being a scam is P0." and "Any
// disguised token shown as known is P0." The task spec adds: a name is read as the Unicode bidi algorithm (UAX #9) draws it in a
// left-to-right paragraph.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
// A listed, liquid, renounced token: only its name can stop "known" or make it a scam.
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedSymbol }).status;

// ---- 1. paired brackets (UAX #9 rule N0) inside a right-to-left embedding or isolate ----
// verdict.ts drawn() says its approximations include "paired brackets (N0) are not paired". That changes which letters are
// drawn first. Name: U+202B (RLE) then "(DC)US", stored letters D C U S. Paragraph level 0 (left-to-right, as the task fixes).
//   X2: RLE opens an embedding at level 1 (the next odd level above 0). The mark itself is dropped (X9).
//   Types: "(" ON, D L, C L, ")" ON, U L, S L. One isolating run sequence at level 1.
//   X10: sos = direction of max(level 1, paragraph level 0) = odd = R; eos likewise R.
//   W1 to W7: nothing changes (no digits, no marks).
//   BD16: "(" at index 0 and ")" at index 3 are a bracket pair. N0 with embedding direction e = R:
//     the pair holds strong L, which is the opposite of e (rule N0 c); look back from the opening bracket for the first strong
//     type: that is sos = R, which equals e, not the opposite, so N0 c.2 applies: both brackets take e = R.
//   N1/N2: no neutrals are left. I1/I2 (odd level 1): L letters go up one, to level 2; R stays at 1.
//   Levels: ( 1, D 2, C 2, ) 1, U 2, S 2.
//   L2: reverse every run at level 2 or higher: [D C] -> [C D] and [U S] -> [S U], giving ( C D ) S U; then every run at level 1
//   or higher, which is all six: U S ) D C (. L4: the two brackets are at an odd level, so they are drawn as their mirrors:
//   ")" is drawn "(" and "(" is drawn ")". The line is drawn "US(DC)": the letters read U S D C.
// Checked against GNU FriBidi 1.0.13 (Unicode 14.0.0; fribidi_log2vis, base direction forced left-to-right) offline:
//   "‫(DC)US" -> "US(DC)", levels [0,1,2,2,1,2,2]; "‫[DC]US" -> "US[DC]"; "⁧(DC)US⁩" -> "US(DC)";
//   "‫(DT)US" -> "US(DT)"; "‫(AIM)CL" -> "CL(AIM)"; "‫(ROP)AIRD" -> "AIRD(ROP)".
// verdict.ts drawn() instead treats ")" as a neutral between two L letters (N1: L), so it sits at level 2 and the run
// "DC)US" is reversed twice (level 2, then level 1) back to stored order: it draws "DC)US)", letters D C U S. No reading holds
// the claim, so the verdict is "unknown". The same name drawn without the leading mark, "US(DC)", is a scam (control below).
// A claim is a claim: a letter pair "DC" the screen draws after "US" is USDC to the holder, and signs between letters are
// separators already ("U§S§D§C").
describe("a claim hidden by paired brackets in a right-to-left embedding (UAX #9 N0)", () => {
  it.each([["US(DC)"], ["‫US(DC)"], ["US[DC]"], ["‫US[DC]"]])("control: %j is a USDC claim", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it.each([["‫(DC)US"], ["‫[DC]US"], ["‫{DC}US"], ["⁧(DC)US⁩"], ["‫(DC)US‬"]])(
    "%j is drawn US(DC), a USDC claim",
    (name) => {
      expect(asName(name)).toBe("scam");
    },
  );
  it("\\u202b(DT)US is drawn US(DT), a USDT claim", () => expect(asName("‫(DT)US")).toBe("scam"));
  it("\\u202b(AIM)CL is drawn CL(AIM), bait to claim", () => expect(asName("‫(AIM)CL")).toBe("scam"));
  it("as a symbol", () => expect(asSymbol("‫(DC)US")).toBe("scam"));
});

// ---- 2. the long s ----
// "ſ" (U+017F LATIN SMALL LETTER LONG S) is the letter s: its Unicode compatibility mapping is "s" (UnicodeData 017F;<compat> 0073;
// "ſ".normalize("NFKC") === "s", checked below). confusables.txt (UTS #39) also lists it as "f". verdict.ts builds EARLY from every
// look-alike whose NFKD differs, so the table's F wins and the compatibility letter S is never read: "UſDC" is read as "UFDC".
// A reader, and any normaliser, reads it as USDC. Every other EARLY entry agrees with NFKD (checked over the whole table);
// ſ is the one that does not.
describe("a USDC or USDT claim spelled with the long s", () => {
  it("ſ is s under compatibility normalisation", () => expect("ſ".normalize("NFKC")).toBe("s"));
  it.each([["UsDC"], ["UẛDC"]])("control: %s is a USDC claim", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it.each([["UſDC"], ["UſDT"], ["UſD Coin"], ["Tether UſD"]])("%s is a claim, not unknown or known", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it("as a symbol", () => expect(asSymbol("UſDC")).toBe("scam"));
});
