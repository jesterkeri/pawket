import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 28, against 02bbd23. Spec for the first two (AGENTS.md, Code Review Rules): "Scam: a name or symbol that
// claims to be USDC or USDT (... through look-alike letters from any script, ... or right-to-left tricks), or that tells the
// holder to claim something or announces an airdrop, whatever the listing says. A disguise that keeps such a token from
// being a scam is P0." and the brief: "a name is read as the Unicode bidi algorithm, UAX #9, draws it in a left-to-right
// paragraph". The visual strings below were computed with libfribidi (libfribidi.so.0 through ctypes:
// fribidi_get_bidi_types, fribidi_get_bracket_types, fribidi_get_par_embedding_levels_ex with a left-to-right paragraph,
// fribidi_reorder_line, and fribidi_get_mirror_char for L4 on every character at an odd level).

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "x", claimedSymbol: "X", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 }, listing: { state: "none" },
};
const asName = (name: string) => tokenVerdict({ ...base, claimedName: name }).status;
const asSymbol = (symbol: string) => tokenVerdict({ ...base, claimedSymbol: symbol }).status;

// ---- 1. implicit reordering: no direction mark at all (`readings` only draws a name that holds one) ----
// Name "FREE " ARABIC LETTER ALEF (U+0627) "4RDROP". Paragraph level 0 (F is the first strong letter, P2 and P3).
//   F R E E, space   L (the space is a neutral between L and R: N2 takes the embedding direction, L): level 0.
//   ALEF             AL; W3 makes it R. I1: R at an even level goes up one: level 1.
//   4                EN. W2: the first strong letter before it is the AL, so it becomes AN. I1: AN at an even level goes up two: 2.
//   R D R O P        L, level 0.
// Levels in logical order: F0 R0 E0 E0 sp0 ALEF1 4:2 R0 D0 R0 O0 P0.
// L2, from level 2 down to the lowest odd level 1:
//   level 2: reverse [4] (one character, nothing moves).
//   level 1: reverse [ALEF 4] into [4 ALEF].
// The screen draws "FREE 4" ALEF "RDROP" (libfribidi: "FREE 4اRDROP"). The table reads 4 as A and alef as I (the same
// letters "4irdrop" and "اRDROP" are read as), so the screen shows FREE AIRDROP: an airdrop announced, a scam.
// verdict.ts `readings` returns the name as typed unless it holds one of U+202A to U+202E or U+2066 to U+2069, so `drawn` never
// runs on this name. In the name as typed the digit sits between the alef and the R, no reading spells AIRDROP, and the
// token is "unknown". Only the explicit marks reorder in `readings`; the implicit rules (W2, I1, I2 and L2) reorder here too.
describe("implicit bidi reordering of an Arabic or Hebrew letter next to a digit", () => {
  const drawsAirdrop = "FREE ا4RDROP";
  it("a name that draws FREE 4IRDROP (airdrop) is a scam", () => expect(asName(drawsAirdrop)).toBe("scam"));
  it("a symbol that draws it is a scam", () => expect(asSymbol(drawsAirdrop)).toBe("scam"));
  it("with a Hebrew vav (also read as I) for the alef", () => expect(asName("FREE ו4RDROP")).toBe("scam"));
  it("control: the name as drawn, with nothing hidden, is a scam", () => expect(asName("FREE 4اRDROP")).toBe("scam"));
  it("control: a plain name with an Arabic letter and a digit is not", () => expect(asName("FREE ا 4")).not.toBe("scam"));
});

// ---- 2. L4: a mirrored character is drawn as its mirror image when its resolved direction is R ----
// UAX #9 L4: "A character is depicted by a mirrored glyph if and only if (a) the resolved directionality of that character is R,
// and (b) the Bidi_Mirrored property value of that character is Yes" (BidiMirroring.txt: U+0029 mirrors U+0028, U+2283 mirrors U+2282).
// Name "USD" RLO ")" (U+202E, U+0029). Paragraph level 0 (U is the first strong letter).
//   U S D   L, level 0.
//   RLO     X4: next odd level, 1, override R. Removed by X9.
//   )       forced to R by the override (X6), level 1. L2: a run of one, nothing moves.
//   L4      ")" is Bidi_Mirrored and resolves to R, so it is drawn with its mirror image, "(".
// The screen draws "USD(" (libfribidi: "USD("). The same with U+2283, drawn as U+2282 (the table maps U+2282 to C).
// This repo already holds that "USD(" is USDC (adversary-wallet-r21: "USD( is USDC") and "USD⊂" is a scam too (controls below).
// verdict.ts `drawn` never mirrors, and neither does any other reading: ")" is dropped by the letter readings, so the name reads USD.
describe("a mirrored character under a right-to-left override (UAX #9 L4)", () => {
  it.each([["USD‮)"], ["USD‮⊃"], ["‮)DSU"]])("%j draws a USDC look-alike and is a scam", (name) => {
    expect(asName(name)).toBe("scam");
    expect(asSymbol(name)).toBe("scam");
  });
  it.each([["USD("], ["USD⊂"], ["‮(DSU"]])("control: %j is a scam", (name) => expect(asName(name)).toBe("scam"));
});

// ---- 3. a bare domain whose last label ends in a character a browser accepts in a host name ----
// Spec: "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets exactly one neutral
// caution ... never on a plain name". `LABEL` is made of letters, numbers, symbols (So) and hyphens, and a bare domain needs a label
// right before the dot, so "pepe_.com" ("_" is read as a space, "pepe .com") and the rest below never match, while "pepe-.com",
// "pepe!.com" and "pepe$.xyz" do. The WHATWG URL parser (Node's `new URL`, checked in the test) accepts every one of them as a host,
// so a browser opens them: they are addresses.
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";
const reasons = (name: string) => tokenVerdict({ ...base, claimedName: name }).reasons;
describe("a bare domain ending its label with a host character other than a letter or hyphen", () => {
  it.each([["pepe_.com"], ["pepe+.com"], ["pepe*.com"], ["pepe~.com"], ["pepe&.com"], ["pepe'.com"], ["pepe=.xyz"], ["pepe,.com"]])(
    "%s is a host name and gets the caution",
    (name) => {
      expect(new URL(`http://${name}/`).hostname).toBe(name);
      expect(reasons(name)).toContain(CAUTION);
    },
  );
  it.each([["pepe.com"], ["pepe-.com"], ["pepe!.com"], ["pepe$.xyz"]])("control: %s gets the caution", (name) => expect(reasons(name)).toContain(CAUTION));
  it.each([["Mr.Pepe"], ["Pepe 1.50"], ["Dr. Me"]])("control: %s does not", (name) => expect(reasons(name)).not.toContain(CAUTION));
});
