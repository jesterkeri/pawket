import { describe, expect, it } from "vitest";
import { createCoinGecko, parseTokenInfo, type FetchLike } from "../src/index";

// Adversary round 8. Mocked fetch only.

const MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const KEY = "SENTINEL-KEY-r8";
const env = { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "demo" };
const reply = (status: number, body: string) => ({ status, headers: { get: () => null }, text: async () => body });
const info = (over: Record<string, unknown>) => ({
  data: { attributes: { address: MINT, name: "Plain Coin", symbol: "PLAIN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: true, ...over } },
});

// A token creator may leave the symbol (or name) empty. The security fields in the same answer, above all
// is_honeypot, must still reach the caller: dropping the whole answer loses a warning.
describe("token info with an empty symbol or name still carries its honeypot flag", () => {
  it.each([["symbol"], ["name"]])("empty %s", (field) => {
    const t = parseTokenInfo(info({ [field]: "" }));
    expect(t.isHoneypot).toBe(true);
  });
  it("through the client", async () => {
    const f: FetchLike = async () => reply(200, JSON.stringify(info({ symbol: "" })));
    const r = await createCoinGecko({ fetch: f, env }).solanaTokenInfo(MINT);
    expect(r.ok).toBe(true);
  });
});
