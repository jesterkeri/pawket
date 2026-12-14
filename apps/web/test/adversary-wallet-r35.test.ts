import { describe, expect, it } from "vitest";
import { CONFUSABLES } from "../src/lib/live/confusables";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 35, against 2b6596c.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "`tokenVerdict` and `checkWallet` never throw on hostile
// data, and a warm verdict takes under 100 ms per token for names up to a few thousand characters."
// verdict.ts, in drawn() (the comment above firstStrongRtl): "nested isolates in a name of a few thousand characters
// stay cheap."
//
// Defect: balanced nested isolates deeper than the 125-level limit (X5a, X6a: overflow isolates) make drawn()
// quadratic. An overflow isolate opener is not pushed, so every opener past depth 125 sits at the same level as its
// matching closing mark; the isolating-run-sequence builder (the `for (let first...)` loop) starts a new sequence at
// each of those openers and walks the whole chain of closing marks after it, because the inner `for (let i = first; ; )`
// never stops at a character that is already in a sequence (`inSeq` is only checked for `first`). About 2000 openers
// and 2000 closers (4095 characters, inside the 4096 a name may have before it is flagged too long) cost about 180 ms
// warm on the machine this was run on, and the cost grows with the square of the length. The same string without
// the isolate marks is checked in a few milliseconds.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const RLI = "⁧";
const LRI = "⁦";
const FSI = "⁨";
const PDI = "⁩";
const nested = (open: string, inner: string, n: number) => open.repeat(n) + inner + PDI.repeat(n);
// warm call first, then the best of three
const best = (name: string, symbol = "X") => {
  tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });
  let min = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });
    min = Math.min(min, performance.now() - t0);
  }
  return min;
};

describe("round 35: balanced nested isolates past the depth limit", () => {
  it("control: the same length in plain letters is fast", () => {
    expect(best("a".repeat(4095))).toBeLessThan(100);
  });

  it("control: 100 nested isolates repeated to the same length are fast (none past the limit)", () => {
    expect(best(nested(RLI, "a", 100).repeat(20))).toBeLessThan(100);
  });

  it.each([
    ["right-to-left isolates", RLI, "a"],
    ["left-to-right isolates", LRI, "a"],
    ["first-strong isolates", FSI, "א"],
  ])("4095 characters of %s nested is under 100 ms", (_label, open, inner) => {
    const name = nested(open, inner, 2047);
    expect(name.length).toBe(4095);
    expect(best(name)).toBeLessThan(100);
  });

  it("a name and a symbol of 4095 characters each, one token, is under 100 ms", () => {
    // different strings, so no per-verdict cache answers the second
    expect(best(nested(RLI, "a", 2047), nested(LRI, "b", 2047))).toBeLessThan(100);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Defect 2. Spec (AGENTS.md): "Scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through
// look-alike letters from any script, accents, invisible characters, fullwidth forms, separators, spacing ...), or that
// tells the holder to claim something or announces an airdrop ... A disguise that keeps such a token from being a scam is
// P0." and the task spec: "Disguises must never make a token look safe. That covers ... signs and digits".
// verdict.ts reads a single sign as the letter it imitates ("$" S, "(" C, "|" I, "!" I, "4" A, "7" T) and as a separator,
// so "U$DC" and "US|DC" are scams. A letter drawn with TWO signs is the same disguise in the oldest leet spelling: "|)" is
// a D, "|_|" and "(_)" are a U. Read as a letter sequence, "US|)C" is U S I ) C: words() keeps "USIC" (the "|" is read as
// I, the ")" dropped), and letterWords and signWords split at both signs into "US" and "C", so no reading ever holds D.
const asName = (n: string) => tokenVerdict({ ...base, claimedName: n, claimedSymbol: "X" });
const asSymbol = (s: string) => tokenVerdict({ ...base, claimedName: "Pepe", claimedSymbol: s });

describe("round 35: a letter drawn with two signs (leet digraphs)", () => {
  it.each([["U$DC"], ["US|DC"], ["USD("], ["U5DC"]])("control %s is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
  });

  it.each([
    ["US|)C", "D as |)"],
    ["US[)C", "D as [)"],
    ["|_|SDC", "U as |_|"],
    ["(_)SDC", "U as (_)"],
    ["US|)T", "USDT, D as |)"],
    ["|_|S|)C", "U and D both as digraphs"],
  ])("%s (%s) claims USDC or USDT: a scam", (n) => {
    expect(asName(n).status).toBe("scam");
    expect(asSymbol(n).status).toBe("scam");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Defect 3. verdict.ts (comment on DOTTED): "A web address disguised with digits, or with spaces on both sides of the dot
// ("sol . c0m"), read after foldMixed." and AGENTS.md: a name shaped like a web address "(a real top-level domain ...)"
// gets the neutral caution. "pepe . com" gets it. "pepe . рф" does not, though "pepe.рф" does and .рф is in IDN_TLDS:
// the spaced reading runs on foldMixed, which turns the Cyrillic letters of the TLD into look-alike Latin ones ("рф" is
// "Pф"), so no IDN top-level domain written in letters that have look-alikes (Cyrillic, Greek, Armenian) can match there;
// the unspaced reading uses composed(), which keeps them.
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";
const cautionOf = (n: string) => tokenVerdict({ ...base, claimedName: n, claimedSymbol: "X" }).reasons.includes(CAUTION);

describe("round 35: a spaced dot before a top-level domain written in Cyrillic or Armenian", () => {
  it.each([["pepe . com"], ["pepe . c0m"], ["pepe.рф"], ["pepe.онлайн"], ["pepe.հայ"], ["pepe . 中国"]])(
    "control %s gets the caution",
    (n) => expect(cautionOf(n)).toBe(true),
  );
  it.each([["Dr. Me"], ["Mr.Pepe"], ["Pepe 1.50"], ["Pepe . Рубль"]])("control %s gets none", (n) => expect(cautionOf(n)).toBe(false));

  it.each([["pepe . рф"], ["pepe . онлайн"], ["pepe . ком"], ["pepe . срб"], ["pepe . рус"], ["pepe . հայ"]])(
    "%s is spaced like pepe . com and gets the caution too",
    (n) => expect(cautionOf(n)).toBe(true),
  );
});

// ---------------------------------------------------------------------------------------------------------------------
// Defect 4 (a generated-file header the data contradicts). confusables.ts: "every single character outside ASCII whose
// prototype ... is one ASCII letter, or one of the signs and digits ..., except decimal digits, which stay digits so prices
// stay prices." The table holds U+11DE0, U+11DE1 (Garo digits 0, 1) and U+1CCF0, U+1CCF1, U+1CCF3, U+1CCF4, U+1CCF5,
// U+1CCF7 (outlined digits), all general category Nd, mapped to O, L, O, L, E, A, S, T.
describe("round 35: confusables.ts header says decimal digits are excluded", () => {
  it("no character of the table is a decimal digit", () => {
    const digits = [...CONFUSABLES.matchAll(new RegExp("..", "gsu"))].map((m) => [...m[0]][0]!).filter((c) => /\p{Nd}/u.test(c));
    expect(digits.map((c) => c.codePointAt(0)!.toString(16))).toEqual([]);
  });
});
