import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 34, against 276fb0e.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT (by
// ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop,
// whatever the listing says. A disguise that keeps such a token from being a scam is P0."
// verdict.ts (the LOOKALIKE comment) says a sign such as "$" "!" "@" "|" "(" is read BOTH as the letter it imitates and, in
// letterWords and signWords, as a separator, "so no sign can be both a letter in one reading and hide the claim in the
// others" (adversary r33 made "US$DC" a scam on that ground). A fullwidth or small-form sign is a "fullwidth form", which
// the rule names. But plain() runs EARLY first: any character that is itself a key of LOOKALIKE (confusables.ts lists
// fullwidth "＄" "！" "＠" "｜" "（", small "﹩" "﹗" "﹫", presentation "︕" "︱" "﹙", and "￠") and whose NFKD is not a
// Latin letter is mapped straight to its letter ("＄" -> S) before NFKD can turn it into the ASCII sign. So the sign is read
// only as a letter, never as the separator the ASCII sign is, and "US＄DC" (USSDC) is not a claim while "US$DC" is.
// The same holds for CLAIM and AIRDROP ("CL！AIM", "AIR＄DROP").
//
// Any other scam test here that passes the ASCII sign must pass the fullwidth one: ＄ is NFKD "$" and draws the same
// (left-to-right, no right-to-left letter, so no reordering: UAX #9 W1-W7 leave the neutral/ET sign in place, N1 sits it
// between two L letters, level 0, drawn in reading order "US＄DC").

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (n: string) => tokenVerdict({ ...base, claimedName: n, claimedSymbol: "X" });
const asSymbol = (s: string) => tokenVerdict({ ...base, claimedName: "Pepe", claimedSymbol: s });

describe("round 34: a fullwidth or small-form sign used as a separator", () => {
  // controls: the ASCII signs are scams
  it.each([["US$DC"], ["US!DC"], ["US@DC"], ["US|DC"], ["US(DC"], ["US¢DC"], ["US$DT"], ["CL$AIM"], ["CL!AIM"], ["AIR$DROP"], ["AIR|DROP"]])(
    "control %s is a scam",
    (n) => expect(asName(n).status).toBe("scam"),
  );

  it.each([
    ["US＄DC"], ["US﹩DC"], ["US！DC"], ["US﹗DC"], ["US︕DC"], ["US＠DC"], ["US﹫DC"], ["US｜DC"], ["US︱DC"], ["US（DC"], ["US﹙DC"], ["US￠DC"],
    ["US＄DT"], ["US！DT"], ["CL＄AIM"], ["CL！AIM"], ["CL＠AIM"], ["AIR＄DROP"], ["AIR｜DROP"], ["ＵＳ＄ＤＣ"],
  ])("%s claims USDC, USDT or bait: a scam, as the ASCII sign is", (n) => {
    expect(asName(n).status).toBe("scam");
  });

  it("as a symbol", () => expect(asSymbol("US＄DC").status).toBe("scam"));
});
