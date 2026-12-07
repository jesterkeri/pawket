import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getRates, pegCheck } from "../src/lib/live/rates";

// Real response recorded from CoinGecko on 2026-12-07 (see packages/coingecko/test/fixtures/README.md)
const fixture = readFileSync(new URL("../../../packages/coingecko/test/fixtures/simple_price.json", import.meta.url), "utf8");
const reply = (status: number, body: string) => ({ status, headers: { get: () => null }, text: async () => body });
const client = (f: FetchLike) =>
  createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });

describe("getRates", () => {
  it("shapes the recorded response like HomeSummary rate", async () => {
    const r = await getRates("NGN", client(async () => reply(200, fixture)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.rate).toEqual({ usdcToLocal: 1364.74, source: "CoinGecko", at: new Date(1_800_000_000_000).toISOString() });
    expect(r.data.usdtToLocal).toBe(1364.37);
    expect(r.data.solToLocal).toBe(84914);
    expect(r.data.peg.usdc.status).toBe("on-peg");
    expect(r.data.source.endpoint).toBe("/simple/price");
  });

  it("works for USD, where local and USD are the same column", async () => {
    const r = await getRates("USD", client(async () => reply(200, fixture)));
    expect(r.ok && r.data.rate.usdcToLocal).toBe(0.999733);
  });

  it("returns a typed error, never a rate, when CoinGecko is down", async () => {
    const r = await getRates("GBP", client(async () => reply(500, "{}")));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("http");
  });

  it("returns an error with no API key", async () => {
    const r = await getRates("INR", createCoinGecko({ fetch: async () => reply(200, fixture), env: {} }));
    expect(r.ok).toBe(false);
  });
});

describe("pegCheck", () => {
  it("grades distance from 1 USD", () => {
    expect(pegCheck("USDC", 0.999733).status).toBe("on-peg");
    expect(pegCheck("USDT", 0.985).status).toBe("drifting");
    expect(pegCheck("USDC", 0.95).status).toBe("off-peg");
    expect(pegCheck("USDC", 0.95).line).toMatch(/under 1 US dollar/);
  });
});
