import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createCoinGecko, parsePools, parseTokenInfo, type FetchLike } from "../src/index";
import { POOLS_EXAMPLE, TOKEN_INFO_EXAMPLE } from "./docs-examples";

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const KEY = "CG-test-secret-key-123";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const reply = (status: number, body: string, headers: Record<string, string> = {}) => ({
  status,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  text: async () => body,
});

function make(
  body: string | (() => ReturnType<typeof reply>),
  env: Record<string, string> = { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "demo" },
  clock = { t: 1_800_000_000_000 },
) {
  const f = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) =>
    typeof body === "string" ? reply(200, body) : body(),
  );
  const cg = createCoinGecko({ fetch: f as FetchLike, env, now: () => clock.t });
  return { cg, f, clock };
}

describe("parsing real recorded responses", () => {
  it("supported currencies", async () => {
    const { cg } = make(fx("supported_vs_currencies.json"));
    const r = await cg.supportedVsCurrencies();
    expect(r.ok && r.data.value).toContain("ngn");
    expect(r.ok && r.data.source.endpoint).toBe("/simple/supported_vs_currencies");
  });

  it("simple price for the four currencies", async () => {
    const { cg } = make(fx("simple_price.json"));
    const r = await cg.simplePrice(["usd-coin", "tether", "solana"], ["ngn", "inr", "gbp", "usd"]);
    expect(r.ok && r.data.value.prices.solana?.usd).toBe(62.2);
    expect(r.ok && r.data.value.prices["usd-coin"]?.ngn).toBe(1364.74);
    expect(r.ok && r.data.source.fetchedAt).toBe(new Date(1_800_000_000_000).toISOString());
  });

  it("a requested currency missing from the response is a parse error, not 0", async () => {
    const { cg } = make(fx("simple_price.json"));
    const r = await cg.simplePrice(["solana"], ["usd", "xyz"]);
    expect(!r.ok && r.error.kind).toBe("parse");
  });

  it("historical price picks the nearest hourly point", async () => {
    const { cg, f } = make(fx("market_chart_range.json"));
    const r = await cg.historicalPrice("solana", "usd", 1796428800000 + 60_000);
    expect(r.ok && r.data.value.pointAtMs).toBe(1796428800000);
    expect(r.ok && r.data.value.price).toBeCloseTo(57.5391, 3);
    expect(f.mock.calls[0]?.[0]).toContain("/coins/solana/market_chart/range?vs_currency=usd");
  });

  it("historical price fails when no point is within 2 hours", async () => {
    const { cg } = make(fx("market_chart_range.json"));
    const r = await cg.historicalPrice("solana", "usd", 1796428800000 + 20 * 3_600_000 * 4);
    expect(!r.ok && r.error.kind).toBe("parse");
  });
});

describe("parsing docs examples (onchain needs a key, see fixtures/README.md)", () => {
  it("token info keeps the security fields", () => {
    const t = parseTokenInfo(TOKEN_INFO_EXAMPLE);
    expect(t).toMatchObject({ symbol: "WOJAK", decimals: 6, mintAuthority: "no", freezeAuthority: "no" });
  });

  it("token info without a security field is an error", () => {
    const bad = structuredClone(TOKEN_INFO_EXAMPLE) as any;
    delete bad.data.attributes.freeze_authority;
    expect(() => parseTokenInfo(bad)).toThrow(/freeze_authority/);
  });

  it("pools: liquidity in USD as a number", () => {
    expect(parsePools(POOLS_EXAMPLE)[0]).toMatchObject({
      name: "USDC / USDT",
      dex: "uniswap-v4-ethereum",
      liquidityUsd: 545933958.0815,
      volume24hUsd: 65665560.4792908,
    });
  });

  it("pools: malformed liquidity is an error", () => {
    const bad = structuredClone(POOLS_EXAMPLE) as any;
    bad.data[0].attributes.reserve_in_usd = "abc";
    expect(() => parsePools(bad)).toThrow(/reserve_in_usd/);
  });

  it("calls the solana onchain paths", async () => {
    const { cg, f } = make(JSON.stringify(TOKEN_INFO_EXAMPLE));
    // ask for the token the docs example describes: info for any other address is refused
    const asked = TOKEN_INFO_EXAMPLE.data.attributes.address;
    const r = await cg.solanaTokenInfo(asked);
    expect(r.ok).toBe(true);
    expect(f.mock.calls[0]?.[0]).toBe(`https://api.coingecko.com/api/v3/onchain/networks/solana/tokens/${asked}/info`);
  });
});

describe("plans and auth", () => {
  it("demo uses the demo base URL and header", async () => {
    const { cg, f } = make(fx("supported_vs_currencies.json"));
    await cg.supportedVsCurrencies();
    expect(f.mock.calls[0]?.[0]).toMatch(/^https:\/\/api\.coingecko\.com\/api\/v3\//);
    expect(f.mock.calls[0]?.[1].headers["x-cg-demo-api-key"]).toBe(KEY);
    expect(f.mock.calls[0]?.[0]).not.toContain(KEY);
  });

  it("pro uses the pro base URL and header", async () => {
    const { cg, f } = make(fx("supported_vs_currencies.json"), { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "pro" });
    await cg.supportedVsCurrencies();
    expect(f.mock.calls[0]?.[0]).toMatch(/^https:\/\/pro-api\.coingecko\.com\/api\/v3\//);
    expect(f.mock.calls[0]?.[1].headers["x-cg-pro-api-key"]).toBe(KEY);
  });

  it("missing key or bad plan is a config error and sends nothing", async () => {
    const a = make("[]", { COINGECKO_PLAN: "demo" });
    const b = make("[]", { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "free" });
    expect((await a.cg.supportedVsCurrencies()).ok).toBe(false);
    const rb = await b.cg.supportedVsCurrencies();
    expect(!rb.ok && rb.error.kind).toBe("config");
    expect(a.f).not.toHaveBeenCalled();
    expect(b.f).not.toHaveBeenCalled();
  });

  it("rejects an address that could change the path", async () => {
    const { cg, f } = make("{}");
    const r = await cg.solanaTokenInfo("../../x?y=1");
    expect(!r.ok && r.error.kind).toBe("config");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("errors", () => {
  it("real 429 body becomes rate_limited, with retry-after", async () => {
    const { cg } = make(() => reply(429, fx("rate_limit_429.json"), { "retry-after": "12" }));
    const r = await cg.simplePrice(["solana"], ["usd"]);
    expect(r).toMatchObject({ ok: false, error: { kind: "rate_limited", status: 429, retryAfterSec: 12 } });
  });

  it("HTTP 500 and non-JSON are typed errors", async () => {
    expect((await make(() => reply(500, "boom")).cg.supportedVsCurrencies())).toMatchObject({
      ok: false,
      error: { kind: "http", status: 500 },
    });
    expect((await make(() => reply(200, "<html>")).cg.supportedVsCurrencies())).toMatchObject({
      ok: false,
      error: { kind: "parse" },
    });
  });

  it("the key never appears in an error, even if fetch throws it", async () => {
    const throwing = createCoinGecko({
      fetch: async (url) => {
        throw new Error(`connect failed ${url} key=${KEY}`);
      },
      env: { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "pro" },
    });
    const r = await throwing.simplePrice(["solana"], ["usd"]);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(JSON.stringify(r)).not.toContain("pro-api");

    const echo = make(() => reply(401, `bad key ${KEY}`));
    const r2 = await echo.cg.supportedVsCurrencies();
    expect(JSON.stringify(r2)).not.toContain(KEY);
  });

  it("the key is not in a successful result either", async () => {
    const { cg } = make(fx("simple_price.json"));
    const r = await cg.simplePrice(["solana"], ["usd"]);
    expect(JSON.stringify(r)).not.toContain(KEY);
  });
});

describe("cache and dedupe", () => {
  it("serves from cache within the ttl and refetches after", async () => {
    const { cg, f, clock } = make(fx("simple_price.json"));
    await cg.simplePrice(["solana"], ["usd"], { ttlMs: 1000 });
    clock.t += 999;
    await cg.simplePrice(["solana"], ["usd"], { ttlMs: 1000 });
    expect(f).toHaveBeenCalledTimes(1);
    clock.t += 2;
    const r = await cg.simplePrice(["solana"], ["usd"], { ttlMs: 1000 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(r.ok && r.data.source.fetchedAt).toBe(new Date(clock.t).toISOString());
  });

  it("different queries do not share a cache entry", async () => {
    const { cg, f } = make(fx("simple_price.json"));
    await cg.simplePrice(["solana"], ["usd"]);
    await cg.simplePrice(["tether"], ["usd"]);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("concurrent identical requests make one fetch", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const f = vi.fn(async () => {
      await gate;
      return reply(200, fx("simple_price.json"));
    });
    const cg = createCoinGecko({ fetch: f as FetchLike, env: { COINGECKO_API_KEY: KEY, COINGECKO_PLAN: "demo" } });
    const all = Promise.all([1, 2, 3].map(() => cg.simplePrice(["solana"], ["usd"], { ttlMs: 0 })));
    release();
    const out = await all;
    expect(f).toHaveBeenCalledTimes(1);
    expect(out.every((r) => r.ok)).toBe(true);
  });

  it("errors are not cached", async () => {
    let n = 0;
    const { cg, f } = make(() => (n++ === 0 ? reply(429, "{}") : reply(200, fx("simple_price.json"))));
    expect((await cg.simplePrice(["solana"], ["usd"])).ok).toBe(false);
    expect((await cg.simplePrice(["solana"], ["usd"])).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
  });
});
