import "server-only";
import { createCoinGecko, type CoinGecko, type CoinGeckoError, type Result, type Source } from "@pawket/coingecko";
import type { CurrencyCode, HomeSummary } from "@/lib/mock";

// Live rates from CoinGecko simple price. Never returns a made-up number: a failure is a typed result.

export type RateError = CoinGeckoError;

export type PegStatus = "on-peg" | "drifting" | "off-peg";
export type Peg = {
  /** Price of one coin in US dollars */
  usd: number;
  /** How far from 1 USD, in percent (positive = above) */
  offByPercent: number;
  status: PegStatus;
  line: string;
};

export type LiveRates = {
  currency: CurrencyCode;
  /** Same shape as HomeSummary["rate"]. `at` is when CoinGecko was asked. */
  rate: HomeSummary["rate"];
  usdtToLocal: number;
  solToLocal: number;
  solUsd: number;
  peg: { usdc: Peg; usdt: Peg };
  source: Source;
};

/** Within 0.5% of 1 USD is on peg. Beyond 2% is off peg. */
export const PEG_OK_PERCENT = 0.5;
export const PEG_OFF_PERCENT = 2;
/** The dollar-to-local rate implied by USDC, USDT and SOL must agree within 5%, or one of them is wrong. */
export const RATE_AGREEMENT = 0.05;

export function pegCheck(coin: "USDC" | "USDT", usd: number): Peg {
  const off = (usd - 1) * 100;
  const abs = Math.abs(off);
  // Compared in whole trillionths of a dollar, so floating-point noise (0.995 gives 0.50000000000000044%)
  // cannot move a price across a threshold, and anything a trillionth beyond it is beyond it.
  const units = Math.round(Math.abs(usd - 1) * 1e12);
  const limit = (percent: number) => Math.round(percent * 1e10);
  const status: PegStatus = units <= limit(PEG_OK_PERCENT) ? "on-peg" : units <= limit(PEG_OFF_PERCENT) ? "drifting" : "off-peg";
  const pct = `${abs.toFixed(2)}%`;
  const dir = off < 0 ? "under" : "over";
  const line =
    status === "on-peg"
      ? `${coin} is holding its value, ${pct} ${dir} 1 US dollar.`
      : `${coin} is ${pct} ${dir} 1 US dollar, so it has slipped off its peg.`;
  return { usd, offByPercent: off, status, line };
}

let shared: CoinGecko | undefined;
const defaultClient = () => (shared ??= createCoinGecko());

export async function getRates(currency: CurrencyCode, cg: CoinGecko = defaultClient()): Promise<Result<LiveRates>> {
  const vs = currency.toLowerCase();
  const r = await cg.simplePrice(["usd-coin", "tether", "solana"], vs === "usd" ? ["usd"] : [vs, "usd"]);
  if (!r.ok) return r;
  const p = r.data.value.prices;
  const usdc = p["usd-coin"]?.[vs];
  const usdt = p["tether"]?.[vs];
  const sol = p["solana"]?.[vs];
  const usdcUsd = p["usd-coin"]?.usd;
  const usdtUsd = p["tether"]?.usd;
  const solUsd = p["solana"]?.usd;
  if (
    usdc === undefined || usdt === undefined || sol === undefined ||
    usdcUsd === undefined || usdtUsd === undefined || solUsd === undefined
  ) {
    return { ok: false, error: { kind: "parse", message: "CoinGecko left out a price we asked for" } };
  }
  // A price of zero or less, or not a number, is not a rate: report it unavailable rather than show it.
  if (![usdc, usdt, sol, usdcUsd, usdtUsd, solUsd].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0)) {
    return { ok: false, error: { kind: "parse", message: "CoinGecko returned a price that cannot be right" } };
  }
  const implied = [usdc / usdcUsd, usdt / usdtUsd, sol / solUsd];
  if (!implied.every(Number.isFinite) || Math.max(...implied) / Math.min(...implied) > 1 + RATE_AGREEMENT) {
    return { ok: false, error: { kind: "parse", message: "CoinGecko's prices don't agree with each other" } };
  }
  return {
    ok: true,
    data: {
      currency,
      rate: { usdcToLocal: usdc, source: "CoinGecko", at: r.data.source.fetchedAt },
      usdtToLocal: usdt,
      solToLocal: sol,
      solUsd,
      peg: { usdc: pegCheck("USDC", usdcUsd), usdt: pegCheck("USDT", usdtUsd) },
      source: r.data.source,
    },
  };
}
