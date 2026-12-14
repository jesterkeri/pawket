import { describe, expect, it } from "vitest";
import { CONFUSABLES } from "../src/lib/live/confusables";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 36, against 6f8d74b.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT
// (by ticker or full name, through look-alike letters from any script, accents, invisible characters, ...), or that
// tells the holder to claim something or announces an airdrop, whatever the listing says. A disguise that keeps such
// a token from being a scam is P0."
// verdict.ts line 127: "Unicode's own look-alikes (confusables.ts: ...)"; confusables.ts header: "every single
// character outside ASCII whose prototype, once combining marks are dropped, is one ASCII letter ... Invisible and
// combining characters are written escaped."
//
// Defect: confusables.ts holds seven spacing marks that Unicode lists as look-alikes of "o" (and one of "x"): Telugu
// anusvara U+0C02, Kannada U+0C82, Malayalam U+0D02, Sinhala U+0D82, Batak U+1BEA and U+1BEC, Grantha U+11302.
// They are in the table, but plain() (verdict.ts, afterEarly) removes every \p{M} character (these are category Mc)
// BEFORE any look-alike lookup, so the table entry is never reached and the mark simply vanishes: "Airdrంp" reads as
// "Airdrp", and "USD Cంin" reads as "USD Cin", neither of which is bait or a USDC claim. The name is only "unknown"
// (with the unusual-characters reason), where the spec requires "scam".

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const status = (claimedName: string, claimedSymbol = "X") => tokenVerdict({ ...base, claimedName, claimedSymbol }).status;

// each is a spacing mark (Mc) that confusables.ts maps to the capital O
const MARKS = [
  ["Telugu anusvara", "\u{c02}"],
  ["Kannada anusvara", "\u{c82}"],
  ["Malayalam anusvara", "\u{d02}"],
  ["Sinhala anusvara", "\u{d82}"],
  ["Batak vowel sign", "\u{1bea}"],
  ["Grantha anusvara", "\u{11302}"],
] as const;

describe("round 36: a spacing mark the look-alike table maps to a letter is dropped before the lookup", () => {
  it("control: the plain words are scams", () => {
    expect(status("Airdrop")).toBe("scam");
    expect(status("USD Coin")).toBe("scam");
  });

  it("control: the table does list each mark as the letter O", () => {
    const table = CONFUSABLES.match(/../gu)!.map((p) => [...p]);
    for (const [, mark] of MARKS) expect(table.find(([c]) => c === mark)?.[1]).toBe("O");
  });

  it.each(MARKS)("%s in place of the o of Airdrop is bait", (_n, mark) => {
    expect(status(`Airdr${mark}p`)).toBe("scam");
  });

  it.each(MARKS)("%s in place of the o of USD Coin is a USDC claim", (_n, mark) => {
    expect(status(`USD C${mark}in`)).toBe("scam");
  });

  it("the same, in the symbol, with the name harmless", () => {
    expect(status("Free Tokens", "AIRDR\u{c02}P")).toBe("scam");
  });
});
