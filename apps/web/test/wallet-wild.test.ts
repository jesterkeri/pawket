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
