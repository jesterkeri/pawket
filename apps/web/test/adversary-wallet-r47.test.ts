import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 47, against 4e8f2e9.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT (by
// ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0." and "Any disguised token shown
// as known is P0."
//
// The token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and $250,000 of
// liquidity, so a name in pure ASCII is never held back by `unusual`: only the claim and bait checks can stop it.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol }).status;

describe("round 47: controls (these pass today)", () => {
  // the table spellings, with the bar as |
  it.each(["US|)C", "|_|SDC", "Tet|-|er USD", "Tethe|2 USD", "Airdro|D", "Te-|-her USD", "Ai|2drop", "USD Coi|\\|", "USD Coi/\\/"])(
    "control: %s is a scam",
    (n) => {
      expect(asName(n)).toBe("scam");
      expect(asSymbol(n)).toBe("scam");
    },
  );
});

describe("round 47, defect 1 (P0): a drawing from DIGRAPH_LETTER with its | written as I, l or 1 is read by nothing", () => {
  // Round 46 found this for the drawn D (|) |> |] |}) and the fix added I> l> 1> I] ... I) l) 1) to the table. The same
  // family is open for every other drawing that has a bar in it: I, l, 1 and | are one stroke to a reader (the code itself
  // reads I and L as one letter, "CIaim", and the bar letters are one family in GLYPH_RUNS), but only |-|, |2, |_|, -|-,
  // |\| and |D are in DIGRAPH_LETTER. A drawing with ONE kind of sign and a bar letter is "punctuation" to the glyph
  // reading ("USD+", "USD/SOL"), so nothing reads these, and the pure-ASCII claim comes back "known".
  it.each([
    ["Tether USD, H as I-I", "TetI-Ier USD"],
    ["Tether USD, H as l-l", "Tetl-ler USD"],
    ["Tether USD, H as 1-1", "Tet1-1er USD"],
    ["Tether USD, R as I2", "TetheI2 USD"],
    ["Tether USD, R as l2", "Tethel2 USD"],
    ["Airdrop, R as I2", "AiI2drop"],
    ["Airdrop, R as l2", "Ail2drop"],
    ["USDC, U as I_I", "I_ISDC"],
    ["USDC, U as l_l", "l_lSDC"],
    ["USDT, U as l_l", "l_lSDT"],
    ["USD Coin, N as I\\I", "USD CoiI\\I"],
    ["USD Coin, N as l\\l", "USD Coil\\l"],
    ["USD Coin, N as /V (the usual leet N)", "USD Coi/V"],
    ["Tether USD, T as -I-", "-I-ether USD"],
    ["Tether USD, T as -l-", "-l-ether USD"],
  ])("%s: %j is a scam, as a name and as a symbol", (_why, n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 47, defect 2 (P0): D drawn as c and a bar letter is read only when the bar letter is l", () => {
  // PAIR_LETTER has /cl/gi (D). A capital I, a 1 or a | after the c draws the same shape in most sans-serif fonts, and the
  // word lists treat I and l as one letter everywhere else ("CIaim", "Alrdrop"), but "CI", "c1" and "c|" are read by nothing.
  it.each(["USclC", "USCIC", "USc1C", "USc|C", "AirCIrop", "Airc1rop", "USCI Coin", "TetherUSCI"])(
    "%s is a scam, as a name and as a symbol",
    (n) => {
      expect(asName(n)).toBe("scam");
      expect(asSymbol(n)).toBe("scam");
    },
  );
});

describe("round 47, defect 3: a verdict over a 2048-character name and a 2048-character symbol takes more than the 100 ms the spec allows", () => {
  // Spec: "a warm verdict takes under 100 ms per token, whatever its name and symbol hold (each is read whole up to 2048
  // characters ...)". A name of mixed Latin, Arabic, Cyrillic, fullwidth, emoji and sign characters with direction marks, and
  // the same text reversed as the symbol, is neither long enough to be a scam on length nor in any one script. No single
  // function dominates (profile: skeletonOf, matchesWild, plain, the NFKD pass, the hyphen lookbehind): the cost is spread over
  // every reading of both texts. As in rounds 20, 35 and 41 the fastest of several runs is taken, after a warm-up.
  const make = (bag: string, seed0: number) => {
    let seed = seed0;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
    const rng = (a: number, b: number) => String.fromCodePoint(a + Math.floor(rnd() * (b - a + 1)));
    const MARKS = ["‮", "‭", "‫", "‪", "‬", "⁦", "⁧", "⁨", "⁩"];
    const gen: Record<string, () => string> = {
      l: () => rng(0x61, 0x7a), M: () => pick(MARKS), A: () => rng(0x620, 0x64a), S: () => pick([..."!\"#$%&'()*+,-./:[]{}<>|"]),
      C: () => rng(0x400, 0x4ff), F: () => rng(0xff21, 0xff5a), E: () => rng(0x1f300, 0x1f64f), W: () => pick([" ", "_"]),
      H: () => rng(0x5d0, 0x5ea), N: () => rng(0x1d400, 0x1d7ff),
    };
    let s = "";
    while ([...s].length < 2048) s += gen[pick([...bag])]!();
    return [...s].slice(0, 2048).join("");
  };
  const best = (name: string, symbol: string) => {
    tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });
    let min = Infinity;
    for (let i = 0; i < 6; i++) {
      const t0 = performance.now();
      tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });
      min = Math.min(min, performance.now() - t0);
    }
    return min;
  };
  it.each([["lMASCFEWHN", 2], ["lMASCFEWHN", 1], ["MAAASSSSSCCCCWFFEE", 1]])("bag %s seed %d: name and reversed symbol, 2048 characters each, under 100 ms", (bag, seed) => {
    const name = make(bag, seed);
    expect([...name]).toHaveLength(2048);
    const symbol = [...name].reverse().join("");
    expect(best(name, symbol)).toBeLessThan(100);
  });
});
