import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 38, against fac9475.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT
// (by ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0." and "Any disguised token
// shown as known is P0." Task spec: "Disguises must never make a token look safe ... separators, signs and digits
// (including letters drawn with several signs) ... and any combination of these."
//
// Defect: a sign that stands for a letter ("$" is S, "5" is S, "(" is C, "@" is A, "0" is O, "7" is T) together with a
// separator that is itself one of those signs ("|", "!", or a digit) hides the claim. Each disguise alone is caught;
// together they are not, because no reading of the name takes both roles:
//   - words (verdict.ts line 195) and trimWords (line 215) read every sign as a letter, so the separator "|" becomes
//     the letter I ("U$D|C" reads USIDC), and "!" and digits likewise;
//   - letterWords (line 199) uses foldLetters, which leaves ASCII signs alone, so "$" and "(" are not letters there
//     ("U$D|C" reads "U" and "D" and "C");
//   - signWords (line 205) makes every sign a separator, "$" included.
// The code comment on signWords (lines 201 to 204) states the intent this breaks: "so no sign can be both a letter in
// one reading and hide the claim in the others". Two different signs, one a letter and one a separator, defeat all
// readings at once. The fifth reading (DIGRAPH) only knows multi-sign letters, so it does not help.
// The comment on `words` at line 193 ("so separators and look-alikes cannot hide a claim") is contradicted the same way.
//
// The listed token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and
// $250,000 of liquidity, so the only thing between it and "known" is the claim check.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const status = (claimedName: string, claimedSymbol = "X") => tokenVerdict({ ...base, claimedName, claimedSymbol }).status;

describe("round 38: a sign standing for a letter plus a separator sign hides the claim", () => {
  it("control: a plain listed token is known", () => {
    expect(status("Jupiter", "JUP")).toBe("known");
  });

  it("control: each disguise alone is a claim", () => {
    expect(status("U$DC")).toBe("scam"); // sign for a letter alone
    expect(status("U5DC")).toBe("scam");
    expect(status("US|DC")).toBe("scam"); // "|" as a separator alone
    expect(status("USD|C")).toBe("scam");
    expect(status("U$D-C")).toBe("scam"); // a separator that is no look-alike, with the sign for a letter
    expect(status("U$D C")).toBe("scam");
    expect(status("Air|drop")).toBe("scam");
    expect(status("Airdr0p")).toBe("scam");
    expect(status("Cl|aim")).toBe("scam");
    expect(status("Cl@im")).toBe("scam");
  });

  it.each(["U$D|C", "U$|DC", "U|$DC", "U5|DC", "US|D(", "USD|(", "U$D!C", "U5D!C"])(
    "USDC with a sign for one letter and %s is a scam, not known",
    (name) => {
      expect(status(name)).toBe("scam");
    },
  );

  it.each(["U$D|T", "U5|DT", "U$D!T", "US|D7"])("USDT %s is a scam", (name) => {
    expect(status(name)).toBe("scam");
  });

  it.each(["7ETHER|USD", "Tether|U5D", "T3THER|USD", "TETHER|U$D"])("Tether USD %s is a scam", (name) => {
    expect(status(name)).toBe("scam");
  });

  it.each(["USD|Co1n", "U5D|Co1n", "U$D|Coin"])("USD Coin %s is a scam", (name) => {
    expect(status(name)).toBe("scam");
  });

  it.each(["Air|dr0p", "Ai|rdr0p", "Free Air|dr0p", "@irdr|op", "Cl|@im", "Cl!@im"])("bait %s is a scam", (name) => {
    expect(status(name)).toBe("scam");
  });

  it("the same in the symbol, with the name harmless", () => {
    expect(status("Pepe", "U$D|C")).toBe("scam");
    expect(status("Pepe", "Air|dr0p")).toBe("scam");
  });
});
