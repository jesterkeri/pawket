import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 53, against f563ac8.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules):
//   - "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets exactly one neutral
//     caution ... never on a plain name ("Mr.Pepe", "Pepe 1.50", "Dr. Me")."
//   - "Reasons are plain English, true for the token".
//   - "'known' requires all of: ... no honeypot flag ..."
//
// The tokens below are unlisted (listing "none") for the caution tests, since a listed token never gets the caution.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";
const unlisted: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: null, isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 }, listing: { state: "none" },
};
const listed: VerdictInput = {
  ...unlisted,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};

describe("round 53, defect 1: the letters www before a dot make a plain name a website", () => {
  // LINK reads `www\.` anywhere in the name, with no start-of-word check (the "t.me" branch has one). So the stretched
  // interjection "Awww." or "Meowww." is cautioned as "looks like a website", which is untrue for the name: there is no
  // host, no top-level domain and no path.
  it.each(["Awww. Cute Cat", "Meowww. Cat", "Awww.", "Wowww. Such Coin"])("%s is a plain name and gets no website caution", (n) => {
    const v = tokenVerdict({ ...unlisted, claimedName: n, claimedSymbol: "X" });
    expect(v.reasons).not.toContain(CAUTION);
  });
  it.each(["Awww. Cute Cat", "Meowww. Cat"])("%s is not cautioned as a symbol either", (n) => {
    const v = tokenVerdict({ ...unlisted, claimedName: "Cute Cat", claimedSymbol: n });
    expect(v.reasons).not.toContain(CAUTION);
  });
  // controls: real addresses still get the caution
  it.each(["www.pepe.com", "www.pepe", "Visit www. pepe", "pepe.com"])("%s keeps its caution (control)", (n) => {
    const v = tokenVerdict({ ...unlisted, claimedName: n, claimedSymbol: "X" });
    expect(v.reasons).toContain(CAUTION);
  });
});

describe("round 53, defect 2: a CoinGecko honeypot answer of \"no\" or \"false\" is read as \"couldn't tell\"", () => {
  // CoinGecko's token info writes the authorities as the words "no" and "yes" (packages/coingecko/test/docs-examples.ts:
  // mint_authority "no") and is_honeypot as the string "unknown" there. verdict.ts already reads the strings "true" and
  // "yes" as a honeypot flag, but any other text, including "no" and "false", is treated as an answer that cannot be
  // read: the reason "CoinGecko couldn't tell whether it can be sold" is untrue (it said it can), and a token with every
  // other check passed is never "known".
  it.each(["no", "false", " No ", "FALSE"])("honeypot answer %j on an otherwise clean listed token", (hp) => {
    const v = tokenVerdict({ ...listed, coingecko: { ...(listed.coingecko as Extract<VerdictInput["coingecko"], { state: "data" }>), isHoneypot: hp } });
    expect(v.reasons).not.toContain("CoinGecko couldn’t tell whether it can be sold");
    expect(v.status).toBe("known");
  });
  // controls
  it("honeypot answer \"unknown\" is still not known (control)", () => {
    const v = tokenVerdict({ ...listed, coingecko: { ...(listed.coingecko as Extract<VerdictInput["coingecko"], { state: "data" }>), isHoneypot: "unknown" } });
    expect(v.status).toBe("unknown");
  });
  it("honeypot answer \"yes\" is still a scam (control)", () => {
    const v = tokenVerdict({ ...listed, coingecko: { ...(listed.coingecko as Extract<VerdictInput["coingecko"], { state: "data" }>), isHoneypot: "yes" } });
    expect(v.status).toBe("scam");
  });
});
