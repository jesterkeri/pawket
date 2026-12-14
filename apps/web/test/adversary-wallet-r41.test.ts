import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 41, against e3ca910.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT
// (by ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0." and "Any disguised token
// shown as known is P0." and "a warm verdict takes under 100 ms per token for names up to a few thousand characters."
// Code comment (verdict.ts, `words`): "so separators and look-alikes cannot hide a claim"; (DIGRAPH_LETTER) "Letters drawn
// with two or three signs ... read as the letter".
//
// The listed token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and
// $250,000 of liquidity: the only thing between it and "known" is the claim check. A name in pure ASCII is never held
// back by `unusual`, so each defect-1 name below comes back "known".

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol }).status;

describe("round 41: controls, the drawings already caught and the honest names", () => {
  it.each(["US|)C", "Tet|-|er USD", "Clai|\\/|", "Clai|V|", "|_|SDC", "/-\\irdrop", "Airdro|>", "Ai|2drop", "USD7", "US$DC", "Cl@im"])(
    "control: %s is a scam",
    (n) => {
      expect(asName(n)).toBe("scam");
      expect(asSymbol(n)).toBe("scam");
    },
  );
  it.each(["Jupiter", "Reclaim", "USD+", "USDS", "Bonus DC", "Tether Gold", "PayPal USD"])("control: %s stays known", (n) => {
    expect(asName(n)).toBe("known");
  });
});

describe("round 41, defect 1: a letter drawn with several ASCII signs that DIGRAPH_LETTER and PAIR_LETTER do not know", () => {
  // Each name is the brand or bait word with ONE letter drawn in a standard leet spelling (U as [_], H as !-! }-{ |=| |~|,
  // M as /V\ (\/) ^^ [V] (V) |v|, A as /_\ /|\, P as |o |^, R as |~ |`, E as |= [=, D as I) (|, T as ~|~). All are pure
  // ASCII, so each comes back "known" for a listed token with renounced authorities.
  it.each([
    ["[_]SDC", "USDC, U as [_]"],
    ["USI)C", "USDC, D as I)"],
    ["US(|C", "USDC, D as (|"],
    ["USD~|~", "USDT, T as ~|~"],
    ["Tet!-!er USD", "Tether USD, H as !-!"],
    ["Tet}-{er USD", "Tether USD, H as }-{"],
    ["Tet|=|er USD", "Tether USD, H as |=|"],
    ["Tet|~|er USD", "Tether USD, H as |~|"],
    ["T|=ther USD", "Tether USD, E as |="],
    ["T[=ther USD", "Tether USD, E as [="],
    ["Clai/V\\", "Claim, M as /V\\"],
    ["Clai(\\/)", "Claim, M as (\\/)"],
    ["Clai^^", "Claim, M as ^^"],
    ["Clai[V]", "Claim, M as [V]"],
    ["Clai(V)", "Claim, M as (V)"],
    ["Clai|v|", "Claim, M as |v|"],
    ["/_\\irdrop", "Airdrop, A as /_\\"],
    ["/|\\irdrop", "Airdrop, A as /|\\"],
    ["Airdro|o", "Airdrop, P as |o"],
    ["Airdro|^", "Airdrop, P as |^"],
    ["Ai|~drop", "Airdrop, R as |~"],
    ["Ai|`drop", "Airdrop, R as |`"],
  ])("%s (%s) is a scam, as a name and as a symbol", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 41, defect 2: two look-alike letters the tables do not know in one word", () => {
  // `wildClaim` lets at most a quarter of a brand's letters be unknown look-alikes (one of AIRDROP's seven). Я is a
  // reversed R and Λ is an A without its bar; neither is in LOOKALIKE, CONFUSABLES or LATIN_MARKED, so a word that uses
  // two such letters is read by nothing and comes back unknown instead of scam (each one alone is caught: "AirdЯop").
  it("control: one such letter is caught", () => {
    expect(asName("AIRDЯOP")).toBe("scam");
    expect(asName("ΛIRDROP")).toBe("scam");
  });
  it.each(["AIЯDЯOP", "ΛIRDЯOP", "ΛIЯDROP"])("%s is a scam, as a name and as a symbol", (n) => {
    expect(asName(n)).toBe("scam");
    expect(asSymbol(n)).toBe("scam");
  });
});

describe("round 41, defect 3: one token with a long name and a long symbol takes over 100 ms warm", () => {
  // One right-to-left isolate and many one-letter words per unit, each of "cl", "rn", "|V|" (read as D, M, M in readings of their own), a
  // look-alike the tables do not know (Ж, read as a wild letter) and a dot. Each field is 4096 characters, the longest
  // a name or symbol can be before it is flagged too long, and a Token-2022 mint's name and symbol are not capped
  // on chain. Same shape as round 35's "a name and a symbol of 4095 characters each, one token, is under 100 ms".
  const fill = (unit: string, n = 4096) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
  const RLI = "⁧";
  const name = fill(`${RLI}a b c d e f g h cl rn |V| Vl ! Ж . `);
  const symbol = fill(`${RLI}a b c d e f g h |V| Vl ! Ж . cl rn `);
  const best = (n: string, s: string) => {
    tokenVerdict({ ...base, claimedName: n, claimedSymbol: s });
    let min = Infinity;
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      tokenVerdict({ ...base, claimedName: n, claimedSymbol: s });
      min = Math.min(min, performance.now() - t0);
    }
    return min;
  };
  // CHANGED (with the round-41 fix): names are now read whole up to 2048 characters, so a 4096-character name is the
  // too-long scam; the timing below still holds, and the boundary itself is timed after it.
  it("control: the name alone, with a short symbol, is the too-long scam", () => {
    expect(name.length).toBe(4096);
    expect(tokenVerdict({ ...base, claimedName: name, claimedSymbol: "X" }).status).toBe("scam");
  });
  it("a name and a symbol of 2048 characters each, read whole, is under 100 ms", () => {
    expect(best(name.slice(0, 2048), symbol.slice(0, 2048))).toBeLessThan(100);
    // CHANGED (12 Dec, Joshua: names are read whole up to 256 characters): 2048 characters is now the too-long scam
    expect(tokenVerdict({ ...base, claimedName: name.slice(0, 2048), claimedSymbol: "X" }).status).toBe("scam");
  });
  it("a name and a symbol of 4096 characters each is under 100 ms", () => {
    expect(symbol.length).toBe(4096);
    expect(best(name, symbol)).toBeLessThan(100);
  });
});
