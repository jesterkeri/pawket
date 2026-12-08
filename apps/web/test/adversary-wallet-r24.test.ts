import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 24.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const verdict = (name: string, symbol = "SOME") => tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });
const caution = (name: string) => verdict(name).reasons.filter((r) => /looks like a website/.test(r));

// ---- 1. real top-level domains missing from the generated list ----
// Spec: "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets one neutral caution
// reason". tlds.ts says it lists "every ASCII top-level domain", generated from the ICANN section of the Public Suffix
// List. The PSL writes some TLDs only as wildcard rules ("*.bd", "*.ck", "*.er", "*.fk", "*.jm", "*.kh", "*.mm", "*.np",
// "*.pg") and a generator that takes only bare top-level entries drops them. .za (South Africa) and .web, .wed, .merck are
// absent too. All of these are in IANA's root zone list (tlds-alpha-by-domain.txt, version 2026120800, fetched 8 Dec 2026).
describe("real top-level domains the generated list is missing", () => {
  it.each([["pepe.com"], ["pepe.co.za"], ["pepe.xyz"]])("control: %s gets the caution", (name) => {
    expect(caution(name)).toHaveLength(1);
  });
  it.each([["pepe.za"], ["pepe.web"], ["pepe.wed"], ["pepe.merck"], ["pepe.np"], ["pepe.pg"], ["pepe.kh"], ["pepe.jm"], ["pepe.bd"], ["pepe.mm"], ["pepe.er"], ["pepe.ck"], ["pepe.fk"]])(
    "%s gets the caution",
    (name) => {
      expect(caution(name)).toHaveLength(1);
    },
  );
});

// ---- 2. a look-alike letter or sign the skeleton does not read as the letter it imitates ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT ... through look-alike letters from any script" and
// "tells you to claim something". Unicode's own confusables.txt (UTS #39, version 18.0.0) maps U+028B (v with hook) to "u",
// U+2223 (divides) to "l", U+00A1 (inverted exclamation) to "i". verdict.ts reads ʋ as "V" and drops the two signs, so the
// claim is never spelled.
describe("look-alikes of U, L and I that Unicode confusables lists", () => {
  it.each([["USDC"], ["Claim"], ["USD Coin"]])("control: plain %s is scam", (name) => {
    expect(verdict(name).status).toBe("scam");
  });
  it.each([["ʋSDC"], ["ʋSDT"], ["ʋSD Coin"], ["C∣aim"], ["C│aim your prize"], ["Cla¡m"]])("%s is scam", (name) => {
    expect(verdict(name).status).toBe("scam");
  });
});

// ---- 3. two look-alikes the table does not know in one four-letter brand ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT ... through look-alike letters from any script". verdict.ts
// matchesWild allows at most a quarter of a brand's letters unknown ("one of USDC's four"), so a USDC drawn with two
// look-alikes that are not in the table (ꞟ U+A79F and ֆ U+0586 and ട U+0D1F are all listed by Unicode confusables.txt as
// u, s, s) is read as "??DC" and is not a claim. Each of these is a name a person reads as "USDC".
describe("two unknown look-alikes in one brand", () => {
  it.each([["ꞟֆDC"], ["ꞟടDC"], ["ꞟֆDT"]])("%s is scam", (name) => {
    expect(verdict(name).status).toBe("scam");
  });
});
