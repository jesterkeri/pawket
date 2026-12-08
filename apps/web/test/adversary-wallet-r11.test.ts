import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 11. Pure verdict inputs, no network.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

const listed: VerdictInput = {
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
  tokenVerdict({ ...listed, listing: { state: "none" }, claimedName, claimedSymbol, ...over });

// Spec: "Any name with characters outside plain ASCII can never be known."
describe("a name with non-ASCII characters is never known", () => {
  it.each([["Ｊｕｐｉｔｅｒ", "JUP"], ["Jupiter", "ＪＵＰ"], ["Jupiter ﬁnance", "JUP"], ["Jupiter․", "JUP"], ["Ⅼido", "LDO"]])(
    "%j / %s",
    (name, sym) => {
      expect(tokenVerdict({ ...listed, claimedName: name, claimedSymbol: sym }).status).not.toBe("known");
    },
  );
});

// Spec: "A plain name that is not an address gets no website caution, e.g. ... 'Pepe 1.50'".
describe("a plain name with a number is not given the website caution", () => {
  it.each([["Pepe 1.5x"], ["Pepe 2.5k"], ["Pepe 1.5M"], ["Pepe v1.0a"]])("%j", (name) => {
    expect(v(name, "PEPE").reasons).not.toContain(CAUTION);
  });
});

// Spec: "scam: a name or symbol that claims to be USDC or USDT ... through look-alike letters"
describe("two unmapped look-alikes still claim the brand", () => {
  it.each([["ɄSDƇ"], ["ƱSDƇ"], ["ɄSƊC"]])("%j", (name) => {
    expect(v(name).status).toBe("scam");
  });
});

// Spec: "An input (RPC answer, CoinGecko answer, name) that makes the check ... take more than 1 second on one token."
// A Token-2022 name can be far longer than any real one. The claims, bait and unusual checks read the whole
// name (only the website checks cap at 256), and U+FDFA expands to 18 letters under NFKD.
describe("a very long name is judged in under a second", () => {
  it("200,000 characters that expand under NFKD", () => {
    const t0 = Date.now();
    tokenVerdict({ ...listed, claimedName: "ﷺ".repeat(200_000) });
    expect(Date.now() - t0).toBeLessThan(1000);
  }, 60_000);
});

// Spec: "A website-shaped name that escapes the caution when unlisted"
// Setup change (wallet r11 fix): "claim.digital" became "free.digital". "claim" is bait, which the spec makes a
// scam flag, so that name is a scam and carries no caution; the assertion is unchanged.
describe("a website-shaped name with a less common ending", () => {
  it.each([["free.cloud"], ["rewards.gold"], ["free.digital"], ["jup.pizza"], ["sol.meme"]])("%j", (name) => {
    expect(v(name, "FREE").reasons).toContain(CAUTION);
  });
});
