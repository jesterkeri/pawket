import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 16.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

// A listed, liquid, renounced token: the only thing that can stop "known" is its name.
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
const v = (claimedName: string, claimedSymbol = "SOME", over: Partial<VerdictInput> = {}) =>
  tokenVerdict({ ...base, claimedName, claimedSymbol, ...over });
const unlisted = { listing: { state: "none" } } as const;

// ---- 1. a right-to-left override that only reverses the END of the claim ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters,
// separators or spacing) ... whatever the listing says" and "Disguises must never make a token look safe. That covers
// ... right-to-left tricks."
// "US‮CD" is drawn "USDC": the override reverses only the run after it ("CD" shows as "DC"). either() reads the
// whole string forwards ("USCD") and the whole string backwards ("DCSU"), so neither reading is USDC and the claim is
// missed. Same for "USD ‮NIOC" (draws "USD Coin") and "Tether‮DSU" (draws "TetherUSD").
// Controls: an override at the very start or a single character after it is already caught.
describe("a right-to-left override that reverses only the tail of a claim is still a scam", () => {
  it.each([["‮CDSU"], ["USD‮C"], ["Pepe ‮CDSU"]])("control %j is a scam", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["US‮CD"], ["US‮CD‬"], ["US‮TD‬"], ["USD ‮NIOC"], ["Tether‮DSU"], ["Pepe US‮CD"]])(
    "%j as name",
    (name) => {
      expect(v(name).status).toBe("scam");
    },
  );
  it("US‮CD as symbol", () => {
    expect(v("Dollar", "US‮CD").status).toBe("scam");
  });
});

// ---- 2. speed with long names that expand under NFKD ----
// Spec: "tokenVerdict and checkWallet never throw on hostile data and stay fast: under 100 ms per token for names up to a
// few thousand characters."
// wallet.ts joins up to three sources' names (Token-2022, Metaplex, CoinGecko), one per line, and verdict.ts keeps up to
// 1024 characters of each line before clipping. U+FDFA folds to 18 letters, so two such lines in the name and two in the
// symbol (about 4000 characters in all) make plain() and the look-alike passes read ~70 000 characters, several times.
// Measured on the pinned commit: 144 to 191 ms per call. Control: one such line is 38 ms.
describe("a token with long names stays under 100 ms", () => {
  const line = "ﷺ".repeat(1024);
  const best = (name: string, symbol: string) => {
    let min = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });
      min = Math.min(min, performance.now() - t0);
    }
    return min;
  };
  it("control: one long line", () => {
    expect(best(line, "X")).toBeLessThan(100);
  });
  it("two long lines in the name and two in the symbol", () => {
    const two = `${line}\n${line}b`;
    expect(best(two, two)).toBeLessThan(100);
  });
});

// ---- 3. a scheme other than http(s) ----
// Spec: "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets one neutral caution
// reason". LINK only knows "https?:", so "ipfs://", "ftp://" and "wss://" names, which open as links in wallets and
// browsers that handle them, get no caution and read as a plain unlisted name.
// Controls: "https://" is caught; a name with a colon that is not a scheme gets none.
describe("a name with a scheme other than http gets the website caution", () => {
  it.each([["https://free"], ["Pepe: the coin"]])("control %j", (name) => {
    const r = v(name, "SOME", unlisted).reasons.includes(CAUTION);
    expect(r).toBe(name.startsWith("https"));
  });
  it.each([["ipfs://Qmabc"], ["ftp://free"], ["wss://free"]])("%s gets the caution", (name) => {
    expect(v(name, "SOME", unlisted).reasons).toContain(CAUTION);
  });
});
