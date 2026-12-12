import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 51, against 90acddb.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT ...
// through look-alike letters from any script, accents, invisible characters, fullwidth forms, separators, spacing or
// right-to-left tricks, or that tells the holder to claim something or announces an airdrop, whatever the listing says.
// A disguise that keeps such a token from being a scam is P0."
//
// The token below has a CoinGecko listing that matches its mint, renounced authorities, no honeypot flag and $250,000 of
// liquidity, so only the name checks can hold it back from "known". A non-ASCII name always keeps it at "unknown", so a
// disguised name comes back "unknown", never "known"; the defect is that it does not come back "scam".
//
// Characters that are easy to mistake in an editor are written as code points, never typed.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName, claimedSymbol: "X" });
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedName: "Jupiter", claimedSymbol });
const bothWays = (n: string) => {
  for (const v of [asName(n), asSymbol(n)]) expect(v.status).toBe("scam");
};
const cp = (n: number) => String.fromCodePoint(n);

const DOTTED_LUNATE_C = cp(0x3fe); // Ͼ GREEK CAPITAL DOTTED LUNATE SIGMA SYMBOL, drawn like a C (no table maps it)
const SHO = cp(0x3f7); // Ϸ GREEK CAPITAL LETTER SHO, drawn like a P (no table maps it)

describe("round 51: controls (these pass today)", () => {
  it.each([
    "USD" + DOTTED_LUNATE_C, // one unknown look-alike letter: read as a wildcard
    "AIRDRO" + SHO,
    "US|)C", // D drawn with two signs, the C a real C
    "|_|S|)C",
    "CLAIM",
    "CLAI|V|",
    DOTTED_LUNATE_C + "LAIM",
  ])("%s is a scam", (n) => bothWays(n));
});

describe("round 51: a letter drawn with signs beside an unknown look-alike letter", () => {
  // Each name has exactly one unknown look-alike letter (a wildcard, a quarter of USDC's four letters, which is allowed)
  // and the rest read exactly, one of them as a sign drawing the tables know. Each half passes alone (the controls
  // above); together they come back "unknown". The reading of the name with its drawings turned into letters
  // ("USD" + Ͼ) is never read with wildcards: glyphTexts feeds wildClaim only the glyph readings of each sign
  // reading, and a reading with no ASCII sign left in it has none.
  it.each([
    ["D drawn as |) then a look-alike C", "US|)" + DOTTED_LUNATE_C],
    ["D drawn as [) then a look-alike C", "US[)" + DOTTED_LUNATE_C],
    ["U drawn as |_| then a look-alike C", "|_|SD" + DOTTED_LUNATE_C],
    ["U drawn as (_) then a look-alike C", "(_)SD" + DOTTED_LUNATE_C],
    ["D drawn as cl then a look-alike C", "USCL".replace("CL", "cl") + DOTTED_LUNATE_C],
    ["C of CLAIM a look-alike, M drawn as |V|", DOTTED_LUNATE_C + "LAI|V|"],
    ["C of CLAIM a look-alike, M drawn as rn", DOTTED_LUNATE_C + "LAIrn"],
    ["AIRDROP with D drawn as |) and a look-alike P", "Air|)ro" + SHO],
  ])("%s is a scam", (_why, n) => bothWays(n));
});
