import { describe, expect, it } from "vitest";
import { createCoinGecko, parseMarketChartRange, parseSimplePrice, type FetchLike } from "../src/index";

// Adversary round 3. Mocked fetch only.
const env = { COINGECKO_API_KEY: "CG-SENTINEL-KEY-0123456789", COINGECKO_PLAN: "demo" };

describe("a call asks only for what it was given", () => {
  it("a coin id of '..' cannot rewrite the path to another endpoint", async () => {
    const urls: string[] = [];
    const f: FetchLike = async (url) => {
      urls.push(url);
      return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ prices: [[1_800_000_000_000, 5]] }) };
    };
    await createCoinGecko({ fetch: f, env }).historicalPrice("..", "usd", 1_800_000_000_000);
    for (const u of urls) expect(new URL(u).pathname.startsWith("/api/v3/coins/")).toBe(true);
  });
});

describe("a price is real and positive", () => {
  it("a historical point of 0 is an error, not a price", () => {
    expect(() => parseMarketChartRange({ prices: [[1_800_000_000_000, 0]] }, 1_800_000_000_000, 7_200_000)).toThrow();
  });
  it("a negative historical point is an error", () => {
    expect(() => parseMarketChartRange({ prices: [[1_800_000_000_000, -3]] }, 1_800_000_000_000, 7_200_000)).toThrow();
  });
  it("a live price of 0 is an error", () => {
    expect(() => parseSimplePrice({ tether: { usd: 0 } }, ["tether"], ["usd"])).toThrow();
  });
});
