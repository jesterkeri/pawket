import "server-only";
import type { ActivityTag } from "@/lib/data/activity-tags";
import type { StoredInvoice } from "@/lib/data/invoices";
import type { StoredProfile } from "@/lib/data/profile";
import type { Result } from "@/lib/data/shared";
import type { CurrencyCode } from "@/lib/mock";
import { readHistory, readOpenInvoices, readPockets, type ChainReader, type HistoryItem, type PocketsRead } from "./chain";
import type { Context, Rate } from "./build";

// Gathers what a screen needs from its real sources. Every source is passed in (see deps.ts for the real
// ones), so tests give it fakes. A source that fails ends the load with its own plain-English reason.

export type AuthUser = { name: string | null; email: string; createdAt: string | null };

export type Deps = {
  reader: ChainReader;
  now: () => Date;
  wallet: () => Promise<Result<string | null>>;
  profile: () => Promise<Result<StoredProfile | null>>;
  tags: () => Promise<Result<ActivityTag[]>>;
  invoices: () => Promise<Result<StoredInvoice[]>>;
  user: () => Promise<Result<AuthUser>>;
  /** Today's USDC price in a currency, or a reason it is not available. */
  rate: (currency: CurrencyCode) => Promise<Result<Rate>>;
  /** USDC price in a currency at a time (unix milliseconds), or null when CoinGecko has none. Never throws. */
  historicalRate: (currency: CurrencyCode, atMs: number) => Promise<number | null>;
};

export type Need = {
  user?: boolean;
  history?: boolean;
  tags?: boolean;
  invoices?: boolean;
  /** false: the screen shows no amounts, so today's rate is not asked for (a CoinGecko outage does not close it) */
  rate?: false;
  /** Look up the price at the time of up to `max` of the newest events with these names. */
  lookup?: { max: number; names: readonly string[] };
};

/** A source's own plain-English reason, safe to show; any other error is a bug and is not shown. */
export class ReadError extends Error {}

const unwrap = <T>(r: Result<T>): T => {
  if (!r.ok) throw new ReadError(r.reason);
  return r.data;
};

const HOUR = 3600;
const UNUSED_RATE: Rate = { usdcToLocal: 0, source: "CoinGecko", at: "" };

export async function loadContext(d: Deps, need: Need): Promise<Context> {
  const [wallet, stored] = await Promise.all([d.wallet().then(unwrap), d.profile().then(unwrap)]);
  const currency: CurrencyCode = stored?.currency ?? "USD";
  const [rate, user, tags, invoices, pockets] = await Promise.all([
    need.rate === false ? Promise.resolve(UNUSED_RATE) : d.rate(currency).then(unwrap),
    need.user ? d.user().then(unwrap) : Promise.resolve({ name: null, email: "", createdAt: null } as AuthUser),
    need.tags ? d.tags().then(unwrap) : Promise.resolve([] as ActivityTag[]),
    need.invoices ? d.invoices().then(unwrap) : Promise.resolve([] as StoredInvoice[]),
    // no wallet yet means no pockets: a real state, not an error
    wallet ? readPockets(d.reader, wallet) : Promise.resolve(null as PocketsRead | null),
  ]);
  // a row marked waiting counts as waiting only while the chain still has it open (no pockets: nothing is open)
  const marked = invoices.filter((i) => i.status === "waiting").map((i) => i.id);
  const openInvoices = pockets && marked.length ? await readOpenInvoices(d.reader, pockets.profileKey, marked) : new Set<string>();
  // a waiting invoice priced in a currency the account no longer uses (it changed country) is valued at today's rate
  const rates = new Map<CurrencyCode, number>();
  const others = [...new Set(invoices.filter((i) => openInvoices.has(i.id)).map((i) => i.currency))].filter((x) => x !== "USD" && x !== currency);
  for (const [cur, r] of await Promise.all(others.map(async (cur) => [cur, unwrap(await d.rate(cur))] as const))) rates.set(cur, r.usdcToLocal);
  const history: HistoryItem[] = need.history && pockets ? await readHistory(d.reader, pockets.profileKey) : [];

  const prices = new Map<number, number>();
  if (need.lookup) {
    const names = new Set(need.lookup.names);
    const hours = [...new Set(history.filter((h) => names.has(h.event.name)).map((h) => Math.round(h.blockTime / HOUR)))].slice(0, need.lookup.max);
    for (let i = 0; i < hours.length; i += 4) {
      await Promise.all(
        hours.slice(i, i + 4).map(async (hr) => {
          const p = await d.historicalRate(currency, hr * HOUR * 1000);
          if (p !== null && Number.isFinite(p) && p > 0) prices.set(hr, p);
        }),
      );
    }
  }
  return {
    now: d.now(),
    user,
    stored,
    wallet,
    pockets,
    history,
    tags,
    invoices,
    openInvoices,
    rate,
    rates,
    rateAt: (sec) => prices.get(Math.round(sec / HOUR)) ?? null,
  };
}
