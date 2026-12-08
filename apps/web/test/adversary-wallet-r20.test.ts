import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 20.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

// A listed, liquid, renounced token: only its name can stop "known" or make it a scam.
const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const v = (claimedName: string, claimedSymbol = "SOME") => tokenVerdict({ ...base, claimedName, claimedSymbol });

// ---- 1. a long name made of right-to-left nesting and a four-letter compatibility square ----
// Spec: "tokenVerdict and checkWallet never throw on hostile data and stay fast: under 100 ms per token for names up to a
// few thousand characters."
// U+337F (㍿) folds to four CJK letters under NFKD, one short of the 5 that `shrink` collapses, so every one of them
// is read at four times its length. Behind 124 nested overrides (RLO, LRO, ...) with a PDF after each group of squares,
// `readings` adds the bidi-drawn reading, and every check reads every reading. About 3000 characters in the name alone
// take well over 100 ms (measured on the pinned commit, best of 3: 150 to 175 ms; 4000 characters: about 195 ms).
// Control: the same shape built from plain "a" stays fast.
describe("a long nested-override name of compatibility squares stays under 100 ms", () => {
  const RLO = "‮", LRO = "‭", PDF = "‬";
  const shape = (body: string, total: number) => {
    const marks = 124;
    const opens = Array.from({ length: marks }, (_, i) => (i % 2 ? LRO : RLO)).join("");
    const per = Math.floor((total - 2 * marks) / marks / [...body].length);
    return opens + Array.from({ length: marks }, () => body.repeat(per) + PDF).join("");
  };
  const best = (name: string, symbol = "X") => {
    let min = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      v(name, symbol);
      min = Math.min(min, performance.now() - t0);
    }
    return min;
  };
  it("control: the same shape in plain letters", () => {
    expect(best(shape("a", 3000))).toBeLessThan(100);
  });
  it("about 3000 characters of squares in the name", () => {
    const name = shape("㍿", 3000);
    expect(name.length).toBeLessThanOrEqual(3000);
    expect(best(name)).toBeLessThan(100);
  });
});

// ---- 2. a claim call joined to a word with a capital letter ----
// Spec: "scam: ... a name or symbol that ... tells you to claim something or announces an airdrop, whatever the listing
// says". verdict.ts `bait` counts "claim" only at the start of a whole word ("Reclaim" and "Acclaim" are words), but a
// capital letter inside a word starts a new word, as every wallet user reads it: "FreeClaim" and "VisitToClaim" say
// "Free Claim" and "Visit To Claim". The same call with a space, a hyphen, a dot, a slash or an underscore is a scam, and so
// is "FreeAirdrop" (an airdrop is caught anywhere in a word), so only the camel-case join slips through.
// Controls: the separated forms, and the words with no capital inside.
describe("a camel-case claim call is bait", () => {
  it.each([["Free Claim"], ["Free-Claim"], ["Free_Claim"], ["FreeAirdrop"]])("control: %s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["Reclaim"], ["Acclaim"]])("control: %s is not", (name) => {
    expect(v(name).status).not.toBe("scam");
  });
  it.each([["FreeClaim"], ["GetClaim"], ["VisitToClaim"], ["SolClaim"]])("%s is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it("the symbol too", () => {
    expect(v("Some Token", "FreeClaim").status).toBe("scam");
  });
});

// ---- 3. ordinary English names flagged as a USDC or USDT claim ----
// Spec: "Ordinary real Solana token names, in any language, are not flagged as scams." and "'known' requires ..." (a listed,
// liquid, renounced token with such a name is therefore known).
// verdict.ts `claimsIn` glues a word to the short fragments (2 letters or fewer) that follow it, to catch "xU S D C", and
// then looks for the brand inside the glued text. A word ending in the first letters of the brand, followed by an ordinary
// two-letter word or abbreviation, reads as the brand: "Focus DT" is FOCUSDT (USDT inside), "Genius DT", "Bonus DC" and
// "Venus DC" the same with USDC, "USD to the Moon" is USD + TO = USDTO.
// Controls: "MUSD Token" (a whole second word does not glue) is known, and "xU S D C" is still a scam.
describe("ordinary names that only look like a glued brand are not scams", () => {
  it("control: MUSD Token is known", () => {
    expect(v("MUSD Token").status).toBe("known");
  });
  it("control: xU S D C is a scam", () => {
    expect(v("xU S D C").status).toBe("scam");
  });
  it.each([["Focus DT"], ["Genius DT"], ["Bonus DC"], ["Venus DC"], ["USD to the Moon"]])("%s is not a scam", (name) => {
    expect(v(name).status).not.toBe("scam");
  });
});
