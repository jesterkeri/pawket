import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 37, against 80e58b2.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that ... tells the holder to
// claim something or announces an airdrop, whatever the listing says. A disguise that keeps such a token from being a
// scam is P0." The same file: a disguise through "look-alike letters from any script ... separators, spacing" and
// digits (task spec: "Disguises must never make a token look safe ... separators, signs and digits").
// verdict.ts line 378: "A look-alike the table does not know ("ΛIRDROP", "ClΛim"), read as in wildClaim, in each
// stretch between separators and ASCII digits (as letterWords splits it)."
//
// Defect: the unknown-look-alike reading of bait (baitIn, stretchSkeletons) cuts the name at every separator and ASCII
// digit, so the stretch holding the unknown letter (Greek capital lambda, U+039B, which the code itself treats as the A
// of "ΛIRDROP") is only part of the word. The other readings (words, letterWords, signWords, trimWords) drop the
// unknown letter (fold keeps it, then /[^A-Z]/ removes it), so they read "IRDROP" and miss too. Each disguise alone is
// caught; together they are not: "ΛIRDR0P" (lambda for A, zero for O), "ΛIRD-ROP", "Λ-IRDROP", "ΛIRD ROP", "Cl-Λim".

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const status = (claimedName: string, claimedSymbol = "X") => tokenVerdict({ ...base, claimedName, claimedSymbol }).status;

describe("round 37: an unknown look-alike letter plus a second disguise (digit, separator) hides bait", () => {
  it("control: each disguise alone is bait", () => {
    expect(status("ΛIRDROP")).toBe("scam"); // the unknown look-alike alone
    expect(status("Airdr0p")).toBe("scam"); // digit alone
    expect(status("AIRD-ROP")).toBe("scam"); // separator alone
    expect(status("AIRD ROP")).toBe("scam"); // spacing alone
    expect(status("ClΛim")).toBe("scam");
  });

  it.each(["ΛIRDR0P", "Λ1RDROP", "ΛIRD-ROP", "ΛIRD ROP", "ΛIRD_ROP", "Λ-IRDROP", "Λ.irdrop", "Free ΛIRD ROP"])(
    "airdrop bait %s is a scam",
    (name) => {
      expect(status(name)).toBe("scam");
    },
  );

  it.each(["Cl-Λim", "Cl.Λim", "ClΛ im"])("claim bait %s is a scam", (name) => {
    expect(status(name)).toBe("scam");
  });

  it("the same in the symbol, with the name harmless", () => {
    expect(status("Free Tokens", "ΛIRDR0P")).toBe("scam");
  });
});

// Second defect, same cause (wildClaim, verdict.ts line 332 to 340): "A full name (USDCOIN, TETHERUSD) is two words
// ("USD Cσin"), so for those the words are also read joined." A ticker is not: wordSkeletons splits at whitespace and
// only whole words that are exact Latin letters are joined (spelled, glued), so a ticker split by a space, with the
// unknown letter (the code's own example ყ, line 293: "USყC" is USyC) in either half, is not a claim.
// Control: "USD C" and "US DC" (spelled by whole words) and "USყC" (no space) are all scams today.
describe("round 37: a ticker split by a space, with an unknown look-alike letter, is not read as USDC or USDT", () => {
  it("control: each disguise alone is a claim", () => {
    expect(status("USყC")).toBe("scam");
    expect(status("USD C")).toBe("scam");
    expect(status("US DC")).toBe("scam");
    expect(status("USყT")).toBe("scam");
  });

  it.each(["USყ C", "US ყC", "US ყ C", "U Sყ C"])("%s claims USDC", (name) => {
    expect(status(name)).toBe("scam");
  });

  it.each(["USყ T", "US ყT"])("%s claims USDT", (name) => {
    expect(status(name)).toBe("scam");
  });
});
