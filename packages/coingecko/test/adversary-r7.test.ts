import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "../src/index";

// Adversary round 7. Mocked fetch only. Attacks that the client's guards stop, kept as regression tests.

const KEY = "SENTINEL-KEY-r7";
const env = { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "demo" };
const reply = (status: number, body: string) => ({ status, headers: { get: () => null }, text: async () => body });

describe("hostile ids and answers end in a typed result, never a throw or the key", () => {
  it("an id of __proto__ is a parse error, not a made-up price", async () => {
    const f: FetchLike = async () => reply(200, JSON.stringify({ solana: { usd: 1 } }));
    const cg = createCoinGecko({ fetch: f, env });
    const r = await cg.simplePrice(["__proto__"], ["usd"]);
    expect(r.ok).toBe(false);
  });
  it("a fetch that throws an error whose message holds the key does not leak it", async () => {
    const f: FetchLike = async () => {
      const e = new Error(`boom ${KEY}`);
      e.name = `Err${KEY}`;
      throw e;
    };
    const cg = createCoinGecko({ fetch: f, env });
    const r = await cg.simplePrice(["solana"], ["usd"]);
    expect(JSON.stringify(r)).not.toContain(KEY);
  });
  it("token info for another mint is refused", async () => {
    const other = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    const asked = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const f: FetchLike = async () =>
      reply(200, JSON.stringify({ data: { attributes: { address: other, name: "n", symbol: "s", decimals: 6, mint_authority: null, freeze_authority: null } } }));
    const r = await createCoinGecko({ fetch: f, env }).solanaTokenInfo(asked);
    expect(r.ok).toBe(false);
  });
});
