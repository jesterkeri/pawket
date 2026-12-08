import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 12. Pure verdict inputs, no network.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const v = (claimedName: string, claimedSymbol = "SOME", over: Partial<VerdictInput> = {}) =>
  tokenVerdict({ ...base, claimedName, claimedSymbol, ...over });

// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters, ...)"
// and "Disguises (look-alike letters from any script ...) must never make a token look safe."
// Negative squared letters (U+1F170 block) spell the ticker and have no NFKD form, so neither the look-alike
// table nor the wildcard (which only reads \p{L}) sees them: the skeleton is empty and the claim is lost.
describe("a ticker spelled in negative squared letters is still a claim", () => {
  it.each([["🆄🆂🅳🅲"], ["🆄🆂🅳🆃"]])("%s as name", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["🆄🆂🅳🅲"], ["🆄🆂🅳🆃"]])("%s as symbol", (sym) => {
    expect(v("Dollar", sym).status).toBe("scam");
  });
});

// Spec: "scam: a name or symbol that claims to be USDC ... whatever the listing says."
// wallet.ts joins every name the chain and CoinGecko give, one per line. A Token-2022 name can be far longer
// than 1024 characters, and tokenVerdict judges only the first 1024 of the joined text, so a second source
// (Metaplex, CoinGecko) that says "USDC" after it is never read and the scam flag is lost.
describe("a claim after a very long first name is still a claim", () => {
  it("second source says USDC", () => {
    const joined = `${"a".repeat(1100)}\nUSDC`;
    expect(v(joined, "SOME").status).toBe("scam");
  });
  it("second source says Tether USD in the symbol list", () => {
    const joined = `${"a".repeat(1100)}\nUSDT`;
    expect(v("Some", joined).status).toBe("scam");
  });
});

// Spec: "unknown: ... A token whose name looks like a website gets the neutral caution ... when unlisted"
// and "A website-shaped name that escapes the caution when unlisted" is a win. Internationalised endings
// (.рф, .中国, .みんな) are real web endings; tlds.ts lists only ASCII ones, so these escape the caution.
describe("a website with a non-ASCII ending gets the caution when unlisted", () => {
  it.each([["pepe.рф"], ["pepe.中国"], ["free.みんな"], ["pepe.онлайн"]])("%s", (name) => {
    expect(v(name, "PEPE").reasons).toContain(CAUTION);
  });
});
