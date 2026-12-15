// The Central Bank of Nigeria's official naira rate, read from the CBN's own published data (from Pawket).
// Source: the NFEM table on https://www.cbn.gov.ng/rates/ExchRateByCurrency.html, which the page loads as JSON, one row
// per business day. The page calls the weighted average "the official exchange rate for the day", so that is the rate
// used, in naira per US dollar. The endpoint is undocumented, so anything unexpected refuses instead of guessing.
// A day with no row (weekend, public holiday, not published yet) has no rate; a neighbouring day's is never used.
import "server-only";
import type { FxQuote } from "@pawket/tax";

export const CBN_NFEM_DATA_URL = "https://www.cbn.gov.ng/api/GetAllNFEM_Rates";
/** The page a person can open to see the same table. It is the quote's sourceUrl. */
export const CBN_RATES_PAGE_URL = "https://www.cbn.gov.ng/rates/ExchRateByCurrency.html";
export const CBN_PROVIDER = "CBN";

/** Why: the page falls back to CoinGecko's rate without it, so it is not worth a long wait (it answered in 2 s). */
const FETCH_TIMEOUT_MS = 8_000;
/** Why: the list changes once a business day. */
const KEEP_MS = 10 * 60_000;

/** The rate source could not be read, or answered with something that cannot be trusted. */
export class RateSourceError extends Error {}

export type RateTable = {
  /** YYYY-MM-DD to the NFEM weighted average rate (naira per US dollar, exactly as CBN wrote it). */
  byDate: Map<string, string>;
  /** Dates with no single readable rate: listed twice with different rates, or with an unreadable rate. */
  conflicting: Set<string>;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "November-26-2026" to "2026-11-26", or null when it is not a real date in that form. */
function parseCbnDate(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const m = /^([A-Za-z]+)-(\d{2})-(\d{4})$/.exec(s);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]!) + 1;
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${m[3]}-${String(month).padStart(2, "0")}-${m[2]}`;
}

/** A positive plain decimal with at most 6 decimal places (the tax engine's limit). */
const RATE_FORMAT = /^(?!0+(\.0+)?$)\d{1,9}(\.\d{1,6})?$/;

/** A RATE_FORMAT decimal in one written form: no leading zeros before the point, no trailing zeros after it. */
function sameDecimal(rate: string): string {
  const [whole, frac = ""] = rate.split(".");
  const w = whole!.replace(/^0+(?=\d)/, "");
  const f = frac.replace(/0+$/, "");
  return f === "" ? w : `${w}.${f}`;
}

/**
 * Reads CBN's NFEM list. Refuses the whole list when it is not a list of rows
 * with a readable date: a change of format must not turn into rates. A row
 * whose rate cannot be read leaves just that day without a rate.
 */
export function parseNfemTable(json: unknown): RateTable {
  if (!Array.isArray(json) || json.length === 0) throw new RateSourceError("The CBN rate list was not a list of rates.");
  const byDate = new Map<string, string>();
  const conflicting = new Set<string>();
  for (const row of json as unknown[]) {
    if (typeof row !== "object" || row === null) throw new RateSourceError("The CBN rate list has a row that is not an object.");
    const { ratedate, weightedAvgRate } = row as Record<string, unknown>;
    const date = parseCbnDate(ratedate);
    if (date === null) throw new RateSourceError("The CBN rate list has a row with a date Pawket cannot read.");
    if (typeof weightedAvgRate !== "string" || !RATE_FORMAT.test(weightedAvgRate)) {
      conflicting.add(date);
      continue;
    }
    const seen = byDate.get(date);
    // The same rate written two ways ("1500.5", "1500.50") is one rate (adversary t10); only different numbers conflict.
    if (seen === undefined) byDate.set(date, weightedAvgRate);
    else if (sameDecimal(seen) !== sameDecimal(weightedAvgRate)) conflicting.add(date);
  }
  return { byDate, conflicting };
}

export type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

/** Downloads and reads the CBN list. Throws RateSourceError when that cannot be done. */
export async function fetchNfemTable(fetchFn: FetchLike = fetch as FetchLike): Promise<RateTable> {
  let text: string;
  try {
    const res = await fetchFn(CBN_NFEM_DATA_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: "application/json" } });
    if (!res.ok) throw new RateSourceError(`The CBN rate list answered with status ${res.status}.`);
    if (!(res.headers.get("content-type") ?? "").includes("json")) throw new RateSourceError("The CBN rate list did not answer with JSON.");
    text = await res.text();
  } catch (e) {
    if (e instanceof RateSourceError) throw e;
    throw new RateSourceError("Pawket could not reach the CBN rate list.");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new RateSourceError("The CBN rate list could not be read.");
  }
  return parseNfemTable(json);
}

/** The official USD/NGN quote for one Lagos calendar day, or null when the CBN has no single readable rate for it. */
export function quoteFor(table: RateTable, date: string, retrievedAt: string): FxQuote | null {
  const rate = table.conflicting.has(date) ? undefined : table.byDate.get(date);
  return rate === undefined ? null : { provider: CBN_PROVIDER, base: "USD", quote: "NGN", date, ngnPerUnit: rate, sourceUrl: CBN_RATES_PAGE_URL, retrievedAt };
}

let kept: { table: RateTable; at: number } | null = null;

/** The list, kept for a few minutes, and when it was read. Null when the CBN cannot be read now. */
export async function officialRates(): Promise<{ table: RateTable; at: number } | null> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept;
  try {
    const table = await fetchNfemTable();
    return (kept = { table, at: Date.now() });
  } catch (e) {
    console.error("tax: no official naira rates", e instanceof Error ? e.message : typeof e);
    return null;
  }
}
