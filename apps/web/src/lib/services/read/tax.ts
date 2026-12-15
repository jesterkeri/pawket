import "server-only";
import { estimate, getRules } from "@pawket/tax";
import { ARRIVAL_INFO, TAX_NOT_INCLUDED, type IncomeType, type TaxPage } from "@/lib/mock";
import { CBN_RATES_PAGE_URL, quoteFor, type RateTable } from "@/lib/tax/cbn-rates";
import { currencyOf, transactions, usdc, type Context } from "./build";

// The Tax page from the account's own payments: what came into this wallet this year, never sample figures. Each payment
// for work is valued at the CBN's official rate for the Lagos day it arrived, and the tax is worked out by @pawket/tax.

const LAGOS_MS = 3_600_000;
const lagosDay = (ms: number) => new Date(ms + LAGOS_MS).toISOString().slice(0, 10);
const instant = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
const decimal = (base: bigint) => `${base / 1_000_000n}.${(base % 1_000_000n).toString().padStart(6, "0")}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

const COUNTED_AS = { work: "Invoices your clients paid, and payments you sorted as work", own: "Moved in from your own wallet. Not income.", refund: "Money coming back to you. Not income.", other: "Gifts and the like. Not counted here; ask an accountant if unsure." } as const;
const LABEL = { work: "Pay for work", own: "Your own money", refund: "Refunds", other: "Something else" } as const;

/** `official`: the CBN's rates and when they were read (unix ms), or null when they could not be read. */
export function buildTax(c: Context, official: { table: RateTable; at: number } | null): TaxPage {
  const nowMs = c.now.getTime();
  const year = Number(lagosDay(nowMs).slice(0, 4));
  const country = c.stored?.country ?? "OTHER";
  const profile = c.pockets?.profile;
  const pocket = { usdc: profile ? usdc(profile.balances[1]) : 0, percent: profile ? r2(profile.sharesBps[1] / 100) : 0 };
  const refused = (reason: string): TaxPage => ({ state: "refused", country, year, reason, pocket });

  if (country !== "NG" || currencyOf(c) !== "NGN") return refused("Pawket only knows Nigeria’s tax rules so far. We’d rather say nothing than guess another country’s tax.");
  const rules = getRules("NG", year);
  if (!rules) return refused(`Pawket doesn’t have Nigeria’s tax rules for ${year} yet.`);
  // part of the year's income would be missing from the figure
  if (c.historyNext) return refused("You’ve had more payments than Pawket can read in one go, so an estimate would leave some out.");

  const byId = new Map(transactions(c).map((t) => [t.id, t]));
  const types = new Map<IncomeType["kind"], { local: number; usdc: number; count: number }>();
  const add = (kind: IncomeType["kind"], local: number, dollars: number) => {
    const x = types.get(kind) ?? { local: 0, usdc: 0, count: 0 };
    types.set(kind, { local: x.local + local, usdc: x.usdc + dollars, count: x.count + 1 });
  };
  const unsorted = { count: 0, local: 0, usdc: 0 };
  const atMarketRate = { count: 0, local: 0 };
  const entries: Parameters<typeof estimate>[0]["entries"] = [];
  let incomeUsdc = 0;
  let newest = nowMs;
  for (const h of c.history) {
    const t = byId.get(`${h.signature}:${h.index}`);
    if (h.event.name !== "PaymentSplit" || !t) continue;
    const ms = h.blockTime * 1000;
    const day = lagosDay(ms);
    if (!day.startsWith(`${year}-`)) continue;
    const own = h.event.payer.toBase58() === profile?.owner.toBase58();
    const kind = own ? "own" : h.event.invoice ? "work" : t.sortedAs;
    if (!kind) {
      unsorted.count++;
      unsorted.local += t.localAtTime;
      unsorted.usdc += t.amountUsdc;
      continue;
    }
    if (!ARRIVAL_INFO[kind].income) {
      add(kind, t.localAtTime, t.amountUsdc);
      continue;
    }
    incomeUsdc += t.amountUsdc;
    newest = Math.max(newest, ms);
    const quote = official && quoteFor(official.table, day, instant(Math.min(official.at, nowMs)));
    if (!quote) {
      // no official rate for that day (a weekend, a holiday, not out yet): CoinGecko's naira rate stands in, and the page says so
      atMarketRate.count++;
      atMarketRate.local = r2(atMarketRate.local + t.localAtTime);
      continue;
    }
    entries.push({ id: t.id, accountId: "pockets", txHash: h.signature, transferIndex: h.index, occurredAt: instant(ms), direction: "in", kind: "income", asset: "USDC", amount: decimal(h.event.amount), fx: { statutory: quote, economic: null } });
  }

  // a block's clock can run ahead of this server's: the history is read up to its newest payment
  const asOf = instant(newest);
  const r = estimate({
    country: "NG",
    taxYear: year,
    asOf,
    entries,
    accounts: [{ id: "pockets", label: "Your pockets", lastSyncedAt: asOf, coverageFrom: `${year}-01-01T00:00:00+01:00`, gaps: [] }],
    profile: { incomeScope: atMarketRate.count ? { allIncomeInLinkedAccounts: false, otherIncomeNgn: atMarketRate.local.toFixed(2) } : { allIncomeInLinkedAccounts: true } },
  });
  if (r.status === "refused") {
    console.error("tax: the engine refused", r.reasons.slice(0, 3));
    return refused("Pawket couldn’t work out a figure it can stand behind from your payments.");
  }

  const incomeLocal = Number(r.grossIncomeNgn);
  const payments = entries.length + atMarketRate.count;
  if (payments) types.set("work", { local: incomeLocal, usdc: incomeUsdc, count: payments });
  const src = (s: { citation: string; url: string; verifiedOn: string }) => ({ title: s.citation, url: s.url, verifiedOn: s.verifiedOn });
  return {
    state: "estimate",
    live: true,
    country,
    year,
    currency: "NGN",
    rate: c.rate.usdcToLocal,
    months: [],
    incomeLocal,
    incomeUsdc: r2(incomeUsdc),
    payments,
    rentPaidLocal: 0,
    rentReliefLocal: 0,
    taxableLocal: Number(r.taxableIncomeNgn),
    bands: r.bands.map((b) => ({ from: Number(b.from), to: b.to === null ? null : Number(b.to), rate: Number(b.rate), taxedLocal: Number(b.taxableInBand), taxLocal: Number(b.taxInBand) })),
    totalLocal: Number(r.totalTaxNgn),
    effectiveRate: incomeLocal ? Number(r.totalTaxNgn) / incomeLocal : 0,
    setAsideLocal: r2(pocket.usdc * c.rate.usdcToLocal),
    setAsideUsdc: pocket.usdc,
    sharePercent: pocket.percent,
    earner: "self-employed",
    incomeTypes: (["work", "own", "refund", "other"] as const).flatMap((kind) => {
      const x = types.get(kind);
      return x ? [{ kind, label: LABEL[kind], local: r2(x.local), usdc: r2(x.usdc), count: x.count, counted: kind === "work", line: COUNTED_AS[kind] }] : [];
    }),
    unsorted: { count: unsorted.count, local: r2(unsorted.local), usdc: r2(unsorted.usdc) },
    accountant: null,
    remindInMarch: false,
    sources: { bands: src(rules.pit), rent: src(rules.rentRelief), income: src(rules.virtualAssetIncome), valuation: { title: "Central Bank of Nigeria, official exchange rates", url: CBN_RATES_PAGE_URL, verifiedOn: lagosDay(nowMs) }, stamp: src(rules.stampDuty) },
    notIncluded: [
      { title: "Income paid outside Pawket", reason: "Pawket only sees what came into your pockets. A salary or other pay adds to your tax." },
      { title: "Rent relief", reason: "20% of the rent you pay, up to ₦500,000, can come off your income. Pawket doesn’t know your rent yet, so your tax may be lower." },
      ...TAX_NOT_INCLUDED,
    ],
    asOf,
    ...(atMarketRate.count ? { atMarketRate } : {}),
  };
}
