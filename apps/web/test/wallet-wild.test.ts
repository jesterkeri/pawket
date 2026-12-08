// Look-alikes outside the table: a word mixing an unknown letter with Latin ones still claims the brand.
import { describe, expect, it } from "vitest";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

const base: VerdictInput = {
  mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", network: "mainnet", claimedName: "x", claimedSymbol: "X", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 }, listing: { state: "none" },
};
const status = (name: string) => tokenVerdict({ ...base, claimedName: name }).status;

describe("unknown look-alikes", () => {
  it.each(["ᎥUSDC", "UടDC", "USყC", "ԐSDT"])("%s claims a dollar", (n) => expect(status(n)).toBe("scam"));
  it.each(["日本円", "USD 日本", "Привет", "日本USD", "Ψ Coin", "東京 Tokyo"])("%s is not a claim", (n) => expect(status(n)).not.toBe("scam"));
});

const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";
const reasons = (name: string) => tokenVerdict({ ...base, claimedName: name }).reasons;

describe("website endings from the public suffix list", () => {
  it.each(["sol.ninja", "free.cloud", "jup.pizza", "sol.0rg", "s0l.c0m"])("%s gets the caution", (n) => expect(reasons(n)).toContain(CAUTION));
  it.each(["Mr.Dog", "Dr.Cat", "Mrs.Doge", "Pepe 3x", "Pepe 1.5x", "Mr.Pepe"])("%s does not", (n) => expect(reasons(n)).not.toContain(CAUTION));
});

describe("enclosed letters and other scripts", () => {
  it.each(["🅤🅢🅓🅒", "🇺🇸🇩🇨", "USD¢", "USD⊤"])("%s claims a dollar", (n) => expect(status(n)).toBe("scam"));
  it.each(["🇺🇸 Dollar Coin", "🇳🇬 Naira", "Пепе Монета", "Кот.Мур"])("%s is not a claim", (n) => expect(status(n)).not.toBe("scam"));
  it.each(["Кот.Мур", "Пепе Монета"])("%s gets no website caution", (n) => expect(reasons(n)).not.toContain(CAUTION));
});

describe("marked Latin letters and reversed text", () => {
  it.each(["ʉʂɖƈ", "USĐC", "U̶SDC", "‮CDSU", "⁧TDSU"])("%s claims a dollar", (n) => expect(status(n)).toBe("scam"));
  it.each(["Đồng Việt", "Łódź Coin", "‮olleh"])("%s is not a claim", (n) => expect(status(n)).not.toBe("scam"));
});
