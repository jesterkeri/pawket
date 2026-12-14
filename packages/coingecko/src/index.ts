// Server-side CoinGecko client. Never import this into browser code: it reads
// the API key from the environment.
//
// Docs followed (read 2026-12-07):
//   https://docs.coingecko.com/reference/authentication       (pro)
//   https://docs.coingecko.com/demo/reference/authentication  (demo)
// demo: https://api.coingecko.com/api/v3        header x-cg-demo-api-key
// pro:  https://pro-api.coingecko.com/api/v3    header x-cg-pro-api-key
// Onchain endpoints use the same base URL and key, with /onchain in the path.

export type ErrorKind = "config" | "rate_limited" | "http" | "network" | "parse";

export interface CoinGeckoError {
  kind: ErrorKind;
  message: string;
  status?: number;
  retryAfterSec?: number;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: CoinGeckoError };

/** Names the endpoint and the time the data was fetched. */
export interface Source {
  provider: "coingecko";
  endpoint: string;
  fetchedAt: string;
}

export interface Sourced<T> {
  value: T;
  source: Source;
}

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal; redirect?: "error" },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface ClientOptions {
  fetch?: FetchLike;
  /** Defaults to process.env. Only COINGECKO_API_KEY and COINGECKO_PLAN are read. */
  env?: Record<string, string | undefined>;
  now?: () => number;
}

/** Default cache lifetimes in milliseconds. Every call can override with `ttlMs`. */
export const TTL = {
  price: 30_000,
  currencies: 24 * 3_600_000,
  history: 24 * 3_600_000,
  tokenInfo: 3_600_000,
  pools: 300_000,
  listing: 3_600_000,
} as const;

interface CallOpts {
  ttlMs?: number;
}

const BASES = {
  demo: { url: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key" },
  pro: { url: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key" },
} as const;

const fail = (kind: ErrorKind, message: string, extra: Partial<CoinGeckoError> = {}): Result<never> => ({
  ok: false,
  error: { kind, message, ...extra },
});

// ---- validation helpers: a missing or malformed field is an error, never 0 ----

class ParseError extends Error {}

const obj = (v: unknown, where: string): Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ParseError(`${where}: expected object`);
  return v as Record<string, unknown>;
};
const arr = (v: unknown, where: string): unknown[] => {
  if (!Array.isArray(v)) throw new ParseError(`${where}: expected array`);
  return v;
};
const str = (v: unknown, where: string): string => {
  if (typeof v !== "string" || v === "") throw new ParseError(`${where}: expected non-empty string`);
  return v;
};
const num = (v: unknown, where: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ParseError(`${where}: expected finite number`);
  return v;
};
/** CoinGecko onchain sends numbers as strings. Null is allowed only where the docs say nullable. */
const numStr = (v: unknown, where: string): number => {
  if (typeof v !== "string" || v.trim() === "") throw new ParseError(`${where}: expected numeric string`);
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ParseError(`${where}: expected numeric string`);
  return n;
};
const numStrOrNull = (v: unknown, where: string): number | null => (v === null ? null : numStr(v, where));
const strOrNull = (v: unknown, where: string): string | null => (v === null ? null : str(v, where));
/** A text field a token creator may leave blank: "" or null reads as "". Anything else must be a string. */
const text = (v: unknown, where: string): string => {
  if (v === null || v === undefined) return "";
  if (typeof v !== "string") throw new ParseError(`${where}: expected string`);
  return v;
};

// ---- output types ----

export interface Prices {
  /** prices[coinId][currency] */
  prices: Record<string, Record<string, number>>;
}

export interface HistoricalPrice {
  coinId: string;
  currency: string;
  price: number;
  requestedAtMs: number;
  /** Timestamp of the data point actually used. */
  pointAtMs: number;
}

export interface TokenInfo {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  coingeckoCoinId: string | null;
  /** Solana mint authority. "no" means renounced; otherwise the authority address. */
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** Docs type: boolean or string (for example "unknown"). */
  isHoneypot: boolean | string | null;
  gtScore: number | null;
  gtVerified: boolean | null;
}

/** A CoinGecko coin page found by a token address. */
export interface Listing {
  coinId: string;
  /** The Solana mint CoinGecko records for that coin, exactly as CoinGecko writes it; null if none. */
  solanaAddress: string | null;
  /** The coin's name and symbol on that page, as CoinGecko writes them; null when absent or not text. */
  name: string | null;
  symbol: string | null;
}

export interface Pool {
  address: string;
  name: string;
  dex: string | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
}

// ---- parsers (exported for tests) ----

export function parseSupportedCurrencies(json: unknown): string[] {
  return arr(json, "supported_vs_currencies").map((v, i) => str(v, `supported_vs_currencies[${i}]`));
}

export function parseSimplePrice(json: unknown, ids: string[], currencies: string[]): Prices {
  const root = obj(json, "simple/price");
  const prices: Record<string, Record<string, number>> = {};
  for (const id of ids) {
    const row = obj(root[id], `simple/price.${id}`);
    prices[id] = {};
    for (const c of currencies) prices[id][c] = positive(row[c], `simple/price.${id}.${c}`);
  }
  return { prices };
}

/** A price: a finite number above zero. Zero or less is not a price, so it is a parse error. */
function positive(v: unknown, where: string): number {
  const n = num(v, where);
  if (!(n > 0)) throw new ParseError(`${where}: not a positive price`);
  return n;
}

/** Picks the point closest to atMs. Rejects a gap above maxGapMs. */
export function parseMarketChartRange(
  json: unknown,
  atMs: number,
  maxGapMs: number,
): { price: number; pointAtMs: number } {
  const points = arr(obj(json, "market_chart/range").prices, "market_chart/range.prices");
  if (points.length === 0) throw new ParseError("market_chart/range.prices: no data points");
  let best: { price: number; pointAtMs: number } | null = null;
  points.forEach((p, i) => {
    const pair = arr(p, `prices[${i}]`);
    const t = num(pair[0], `prices[${i}][0]`);
    const price = positive(pair[1], `prices[${i}][1]`);
    if (best === null || Math.abs(t - atMs) < Math.abs(best.pointAtMs - atMs)) best = { price, pointAtMs: t };
  });
  const b = best as { price: number; pointAtMs: number } | null;
  if (b === null || Math.abs(b.pointAtMs - atMs) > maxGapMs) {
    throw new ParseError("market_chart/range: no data point near the requested time");
  }
  return b;
}

export function parseTokenInfo(json: unknown): TokenInfo {
  const a = obj(obj(obj(json, "token info").data, "data").attributes, "data.attributes");
  // The security fields must be present (null is allowed, absence is not).
  for (const k of ["mint_authority", "freeze_authority"]) {
    if (!(k in a)) throw new ParseError(`data.attributes.${k}: missing`);
  }
  const honey = a.is_honeypot;
  if (honey !== undefined && honey !== null && typeof honey !== "boolean" && typeof honey !== "string") {
    throw new ParseError("data.attributes.is_honeypot: expected boolean or string");
  }
  const gt = a.gt_score;
  if (gt !== undefined && gt !== null) num(gt, "data.attributes.gt_score");
  const ver = a.gt_verified;
  if (ver !== undefined && ver !== null && typeof ver !== "boolean") {
    throw new ParseError("data.attributes.gt_verified: expected boolean");
  }
  const cg = a.coingecko_coin_id;
  return {
    address: str(a.address, "data.attributes.address"),
    // Blank names are allowed: a creator may leave them empty, and refusing the answer would lose its honeypot flag.
    name: text(a.name, "data.attributes.name"),
    symbol: text(a.symbol, "data.attributes.symbol"),
    decimals: num(a.decimals, "data.attributes.decimals"),
    coingeckoCoinId: cg === undefined ? null : strOrNull(cg, "data.attributes.coingecko_coin_id"),
    mintAuthority: strOrNull(a.mint_authority, "data.attributes.mint_authority"),
    freezeAuthority: strOrNull(a.freeze_authority, "data.attributes.freeze_authority"),
    isHoneypot: (honey ?? null) as boolean | string | null,
    gtScore: (gt ?? null) as number | null,
    gtVerified: (ver ?? null) as boolean | null,
  };
}

export function parseListing(json: unknown): Listing {
  const o = obj(json, "listing");
  const p = o.platforms == null ? {} : obj(o.platforms, "listing.platforms");
  const sol = Object.prototype.hasOwnProperty.call(p, "solana") ? p.solana : undefined;
  const text = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
  return { coinId: str(o.id, "listing.id"), solanaAddress: text(sol), name: text(o.name), symbol: text(o.symbol) };
}

export function parsePools(json: unknown): Pool[] {
  const data = arr(obj(json, "pools").data, "pools.data");
  return data.map((item, i) => {
    const w = `pools.data[${i}]`;
    const o = obj(item, w);
    const a = obj(o.attributes, `${w}.attributes`);
    const vol = obj(a.volume_usd, `${w}.attributes.volume_usd`);
    let dex: string | null = null;
    if (o.relationships !== undefined) {
      const d = obj(o.relationships, `${w}.relationships`).dex;
      if (d !== undefined) dex = str(obj(obj(d, `${w}.dex`).data, `${w}.dex.data`).id, `${w}.dex.data.id`);
    }
    return {
      address: str(a.address, `${w}.attributes.address`),
      name: str(a.name, `${w}.attributes.name`),
      dex,
      // reserve_in_usd and volume_usd are documented as nullable strings.
      liquidityUsd: numStrOrNull(a.reserve_in_usd, `${w}.attributes.reserve_in_usd`),
      volume24hUsd: numStrOrNull(vol.h24, `${w}.attributes.volume_usd.h24`),
    };
  });
}

// ---- client ----

/** A call that has not fully answered by then fails as a network error, so no caller hangs. */
export const REQUEST_TIMEOUT_MS = 8_000;

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Ids and currencies: letters, digits, _ and -, with single dots between parts, so ".." can never climb the path. */
const SAFE_ID = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

export function createCoinGecko(options: ClientOptions = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const doFetch: FetchLike | undefined =
    options.fetch ?? (typeof fetch === "function" ? (fetch as unknown as FetchLike) : undefined);

  const cache = new Map<string, { expires: number; value: Result<unknown> }>();
  const inflight = new Map<string, Promise<Result<unknown>>>();

  const apiKey = env.COINGECKO_API_KEY;
  const plan = env.COINGECKO_PLAN;

  /** Scrub the key out of any text before it can reach an error. */
  const scrub = (s: string) => (apiKey ? s.split(apiKey).join("[redacted]") : s);

  async function request(path: string, ttlMs: number): Promise<Result<{ json: unknown; fetchedAt: string }>> {
    if (!apiKey) return fail("config", "COINGECKO_API_KEY is not set");
    if (plan !== "demo" && plan !== "pro") return fail("config", 'COINGECKO_PLAN must be "demo" or "pro"');
    if (!doFetch) return fail("config", "no fetch available");
    const base = BASES[plan];
    // The key is sent only in the header, so the cache key and URL never contain it.
    const key = `${plan}:${path}`;

    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.value as Result<{ json: unknown; fetchedAt: string }>;

    const pending = inflight.get(key);
    if (pending) return pending as Promise<Result<{ json: unknown; fetchedAt: string }>>;

    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<Result<never>>((resolve) => {
      timer = setTimeout(() => {
        abort.abort();
        resolve(fail("network", `CoinGecko did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds on ${path.split("?")[0]}`));
      }, REQUEST_TIMEOUT_MS);
    });
    const attempt = (async (): Promise<Result<{ json: unknown; fetchedAt: string }>> => {
      let res;
      try {
        res = await doFetch(base.url + path, {
          headers: { accept: "application/json", [base.header]: apiKey },
          signal: abort.signal,
          // fetch keeps custom headers across redirects, so never follow one: the key goes only to CoinGecko.
          redirect: "error",
        });
      } catch (e) {
        const name = e instanceof Error ? e.name : "Error";
        return fail("network", scrub(`request failed (${name}) for ${path.split("?")[0]}`));
      }
      const endpoint = path.split("?")[0] as string;
      if (typeof res?.status !== "number") return fail("http", `CoinGecko gave no status on ${endpoint}`);
      if (res.status === 429) {
        let ra = NaN;
        try {
          ra = Number(res.headers.get("retry-after"));
        } catch {
          // no usable retry-after
        }
        return fail("rate_limited", `CoinGecko rate limit hit on ${endpoint}`, {
          status: 429,
          ...(Number.isFinite(ra) && ra > 0 ? { retryAfterSec: ra } : {}),
        });
      }
      if (res.status < 200 || res.status >= 300) {
        return fail("http", `CoinGecko answered HTTP ${res.status} on ${endpoint}`, { status: res.status });
      }
      let json: unknown;
      try {
        json = JSON.parse(await res.text());
      } catch {
        return fail("parse", `response from ${endpoint} is not JSON`);
      }
      return { ok: true, data: { json, fetchedAt: new Date(now()).toISOString() } };
    })();
    const run = Promise.race([attempt, timedOut]).finally(() => clearTimeout(timer));

    inflight.set(key, run);
    try {
      const out = await run;
      // Only successes are cached. Errors are retried on the next call.
      if (out.ok && ttlMs > 0) cache.set(key, { expires: now() + ttlMs, value: out });
      return out;
    } finally {
      inflight.delete(key);
    }
  }

  async function call<T>(
    path: string,
    ttlMs: number,
    parse: (json: unknown) => T,
  ): Promise<Result<Sourced<T>>> {
    const r = await request(path, ttlMs);
    if (!r.ok) return r;
    try {
      return {
        ok: true,
        data: {
          value: parse(r.data.json),
          source: { provider: "coingecko", endpoint: path.split("?")[0] as string, fetchedAt: r.data.fetchedAt },
        },
      };
    } catch (e) {
      if (e instanceof ParseError) return fail("parse", e.message);
      throw e;
    }
  }

  const badInput = (what: string) => fail("config", `invalid ${what}`);

  return {
    /** GET /simple/supported_vs_currencies */
    supportedVsCurrencies(o: CallOpts = {}) {
      return call("/simple/supported_vs_currencies", o.ttlMs ?? TTL.currencies, parseSupportedCurrencies);
    },

    /** GET /simple/price. Live price, no historical value. */
    async simplePrice(ids: string[], currencies: string[], o: CallOpts = {}) {
      if (ids.length === 0 || !ids.every((s) => SAFE_ID.test(s))) return badInput("coin ids");
      if (currencies.length === 0 || !currencies.every((s) => SAFE_ID.test(s))) return badInput("currencies");
      const q = `ids=${ids.join(",")}&vs_currencies=${currencies.join(",")}`;
      return call(`/simple/price?${q}`, o.ttlMs ?? TTL.price, (j) => parseSimplePrice(j, ids, currencies));
    },

    /**
     * Price of a coin at a time, from GET /coins/{id}/market_chart/range.
     * Docs: https://docs.coingecko.com/reference/coins-id-market-chart-range
     * We ask for a 24 hour window centred on the time (a 1 day range). Per the
     * docs that gives HOURLY points, or 5-minute points only when the window
     * ends at the current time. The nearest point is used, and the call fails
     * if none is within 2 hours, so the price is hourly granularity at best.
     * On the Basic plan, history is limited to the past 2 years (docs).
     * Data can be revised for up to 2 days after the date.
     */
    async historicalPrice(coinId: string, currency: string, atMs: number, o: CallOpts = {}) {
      if (!SAFE_ID.test(coinId)) return badInput("coin id");
      if (!SAFE_ID.test(currency)) return badInput("currency");
      if (!Number.isFinite(atMs)) return badInput("time");
      // Unix seconds. Rounded so near-identical requests share a cache entry.
      const hour = 3_600_000;
      const centre = Math.round(atMs / hour) * hour;
      const from = Math.floor((centre - 12 * hour) / 1000);
      const to = Math.floor((centre + 12 * hour) / 1000);
      const path = `/coins/${coinId}/market_chart/range?vs_currency=${currency}&from=${from}&to=${to}`;
      return call(path, o.ttlMs ?? TTL.history, (j): HistoricalPrice => {
        const p = parseMarketChartRange(j, atMs, 2 * hour);
        return { coinId, currency, price: p.price, requestedAtMs: atMs, pointAtMs: p.pointAtMs };
      });
    },

    /** GET /onchain/networks/solana/tokens/{address}/info */
    async solanaTokenInfo(address: string, o: CallOpts = {}) {
      if (!SOLANA_ADDRESS.test(address)) return badInput("Solana address");
      return call(`/onchain/networks/solana/tokens/${address}/info`, o.ttlMs ?? TTL.tokenInfo, (j) => {
        const info = parseTokenInfo(j);
        if (info.address !== address) throw new ParseError("data.attributes.address: not the token asked for");
        return info;
      });
    },

    /** GET /coins/solana/contract/{address}: the CoinGecko coin listed under this Solana mint, if any (404 when none). */
    async solanaListing(address: string, o: CallOpts = {}) {
      if (!SOLANA_ADDRESS.test(address)) return badInput("Solana address");
      return call(`/coins/solana/contract/${address}`, o.ttlMs ?? TTL.listing, parseListing);
    },

    /** GET /onchain/networks/solana/tokens/{address}/pools (up to 20, ranked by CoinGecko). */
    async solanaTopPools(address: string, o: CallOpts = {}) {
      if (!SOLANA_ADDRESS.test(address)) return badInput("Solana address");
      return call(
        `/onchain/networks/solana/tokens/${address}/pools?include=dex`,
        o.ttlMs ?? TTL.pools,
        parsePools,
      );
    },
  };
}

export type CoinGecko = ReturnType<typeof createCoinGecko>;
