import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 48, against 797c56e.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Ordinary real Solana token names, in any language, are not
// flagged as scams." and "Reasons are plain English, true for the token". And verdict.ts: "known" ... "passes every
// other check (... its name raises nothing)", with `unusual` documented as "Characters outside plain printable ASCII, as
// written".
//
// The token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and $250,000 of
// liquidity, so only the name checks can hold it back from "known".

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" });
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol });

describe("round 48: controls (these pass today)", () => {
  it.each(["Chair Drop", "Hair Drop", "Pair Drop", "Reclaim", "Unclaimed", "Jupiter"])("control: %s is not a scam", (n) => {
    expect(asName(n).status).not.toBe("scam");
  });
  it.each(["Free Airdrop", "freeair drop", "Claim", "Quit Claim"])("control: %s is a scam", (n) => {
    expect(asName(n).status).toBe("scam");
  });
  it("control: another unusual character keeps a listed token from known, with the unusual-characters reason", () => {
    const v = asName("Jupiter☺");
    expect(v.status).toBe("unknown");
    expect(v.reasons.join(" ")).toContain("unusual characters");
  });
});

describe("round 48, defect 1: an ordinary English word ending in -air, before Drop, is flagged as an airdrop", () => {
  // endsInto reads any word ending in the first three letters of AIRDROP or more, followed by words spelling the rest, as
  // "freeair drop". Round 44 exempted only HAIR, CHAIR, PAIR, STAIR and LAIR (HONEST_AIR), so every other word that ends in
  // "air" ("Repair", "Despair", "Affair", "Impair", "Flair", "Eclair", "Corsair", "Wheelchair", "Mohair", "Blair") is still
  // read as an airdrop, and the token is a scam with the reason "The name tells you to claim something or announces an
  // airdrop", which is untrue of a repair, a flair or an eclair.
  it.each(["Repair Drop", "Despair Drop", "Affair Drop", "Impair Drop", "Flair Drop", "Eclair Drop", "Corsair Drop", "Wheelchair Drop", "Mohair Drop", "Blair Drop"])(
    "%s is not a scam, as a name and as a symbol",
    (n) => {
      for (const v of [asName(n), asSymbol(n)]) {
        expect(v.status).not.toBe("scam");
        expect(v.reasons.join(" ")).not.toContain("airdrop");
      }
    },
  );
});

describe("round 48, defect 2: a character that shrink() makes an ASCII bracket is invisible to the unusual-characters check", () => {
  // clipName runs shrink() first, which replaces a character that expands to more than four characters with no Latin
  // letter or digit by the first character of its NFKD form. For U+321D (parenthesized Korean "ojeon") and U+321E
  // ("ohu") that first character is the ASCII "(", so `text` (built from the shrunk name) is plain ASCII and `unusual`
  // never fires: a listed token whose name holds a non-ASCII character comes back "known", with no reason. The `unusual`
  // comment says "Characters outside plain printable ASCII, as written".
  it.each(["㈝", "㈞"])("a listed token named Jupiter + U+%s is not known and says its name is unusual", (_c) => {
    for (const v of [asName(`Jupiter${_c}`), asSymbol(`JUP${_c}`)]) {
      expect(v.status).toBe("unknown");
      expect(v.reasons.join(" ")).toContain("unusual characters");
    }
  });
});

describe("round 48, defect 3: honest English words with claim inside them are flagged as telling you to claim something", () => {
  // gluedClaim exempts only the prefixes of HONEST_CLAIM_PREFIX (re, pro, de, ac, ex, dis, counter, un, non, self); a
  // claim glued after any other prefix is a scam: "Quitclaim" (a quitclaim deed), "Overclaim", "Misclaim", "Preclaim".
  it.each(["Quitclaim", "Quitclaim Deed", "Overclaim", "Misclaim", "Preclaim"])("%s is not a scam", (n) => {
    const v = asName(n);
    expect(v.status).not.toBe("scam");
    expect(v.reasons.join(" ")).not.toContain("claim something");
  });
});
