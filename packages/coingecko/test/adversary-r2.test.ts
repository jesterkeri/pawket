import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "../src/index";

// Adversary round 2. Mocked fetch only.
const KEY = "CG-SENTINEL-KEY-0123456789";
const env = { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "demo" };

describe("the key header is not forwarded across a redirect", () => {
  it("asks fetch not to follow redirects (fetch keeps custom headers on cross-origin redirects)", async () => {
    let seen: Record<string, unknown> = {};
    const f: FetchLike = async (_url, init) => {
      seen = init as unknown as Record<string, unknown>;
      return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ tether: { usd: 1 } }) };
    };
    await createCoinGecko({ fetch: f, env }).simplePrice(["tether"], ["usd"]);
    expect(["error", "manual"]).toContain(seen.redirect);
  });
});

describe("a call never throws", () => {
  it("a response whose headers throw on a 429 still ends in a typed result", async () => {
    const f: FetchLike = async () => ({
      status: 429,
      headers: { get: () => { throw new Error("boom"); } },
      text: async () => "",
    });
    const out = await createCoinGecko({ fetch: f, env }).simplePrice(["tether"], ["usd"]).then(
      (r) => r,
      () => "threw" as const,
    );
    expect(out).not.toBe("threw");
  });

  it("a response with no numeric status is not treated as success", async () => {
    const f = (async () => ({
      headers: { get: () => null },
      text: async () => JSON.stringify({ tether: { usd: 1 } }),
    })) as unknown as FetchLike;
    const out = await createCoinGecko({ fetch: f, env }).simplePrice(["tether"], ["usd"]);
    expect(out.ok).toBe(false);
  });
});

describe("token info for another address", () => {
  it("info whose address is not the one asked for is a typed error", async () => {
    const asked = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    const other = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const f: FetchLike = async () => ({
      status: 200,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({ data: { attributes: { address: other, name: "USD Coin", symbol: "USDC", decimals: 6, mint_authority: null, freeze_authority: null } } }),
    });
    const out = await createCoinGecko({ fetch: f, env }).solanaTokenInfo(asked);
    expect(out.ok).toBe(false);
  });
});
