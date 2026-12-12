import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 52, against 11531e0.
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
const cp = (...n: number[]) => String.fromCodePoint(...n);

// The "Chinese style" fancy-text alphabet that text generators print for Latin capitals: each letter is one Bopomofo, Han
// or Canadian syllabics character drawn like it. Only the drawings of D (ᗪ) and a few others are in the look-alike tables.
const U_ = cp(0x3129); // ㄩ
const S_ = cp(0x4e02); // 丂
const D_ = cp(0x15ea); // ᗪ (known to the tables)
const C_ = cp(0x531a); // 匚
const T_ = cp(0x3112); // ㄒ
const L_ = cp(0x3125); // ㄥ
const A_ = cp(0x5342); // 卂
const I_ = cp(0x4e28); // 丨
const M_ = cp(0x722a); // 爪
const R_ = cp(0x5c3a); // 尺
const O_ = cp(0x3116); // ㄖ
const P_ = cp(0x5369); // 卩

describe("round 52: controls (these pass today)", () => {
  it.each(["USDC", "USDT", "CLAIM", "AIRDROP", "US" + D_ + "C", "U$DC"])("%s is a scam", (n) => bothWays(n));
});

describe("round 52: fancy text made of unknown look-alike letters", () => {
  // Three of USDC's four letters (ㄩ 丂 匚) are characters no table lists, and the wildcard allows one in four, so the
  // name reads as no claim at all. The same for USDT, CLAIM and AIRDROP.
  it.each([
    ["USDC in CJK fancy text", U_ + S_ + D_ + C_],
    ["USDT in CJK fancy text", U_ + S_ + D_ + T_],
    ["CLAIM in CJK fancy text", C_ + L_ + A_ + I_ + M_],
    ["AIRDROP in CJK fancy text", A_ + I_ + R_ + D_ + R_ + O_ + P_],
  ])("%s is a scam", (_why, n) => bothWays(n));
});

describe("round 52: a currency sign drawn like a letter", () => {
  // The signs are not letters, so no wildcard reads them and the name reads as separate words ("U" and "DC").
  // The ASCII dollar sign, and the unlisted "₫" and "₡", are read as the letter; ₴ (hryvnia, an S), ₳ (austral, an A)
  // and ₤ (lira, an L) are not.
  it.each([
    ["USDC with the hryvnia sign as S", "U" + cp(0x20b4) + "DC"],
    ["USDT with the hryvnia sign as S", "U" + cp(0x20b4) + "DT"],
    ["AIRDROP with the austral sign as A", cp(0x20b3) + "IRDROP"],
    ["CLAIM with the lira sign as L", "C" + cp(0x20a4) + "AIM"],
  ])("%s is a scam", (_why, n) => bothWays(n));
});
