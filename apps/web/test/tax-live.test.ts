// The Tax page's real figures: only what this account was paid this year, at the CBN's rate for the day, never sample data.
import { Keypair } from "@solana/web3.js";
import { DEVNET_MINT, U64_MAX, profilePda, vaultPda } from "@pawket/pockets-client";
import { describe, expect, it } from "vitest";
import type { ActivityTag } from "../src/lib/data/activity-tags";
import type { StoredProfile } from "../src/lib/data/profile";
import type { TaxPage } from "../src/lib/mock";
import type { Context } from "../src/lib/services/read/build";
import { buildTax } from "../src/lib/services/read/tax";
import { fetchNfemTable, parseNfemTable, quoteFor, RateSourceError } from "../src/lib/tax/cbn-rates";

const OWNER = Keypair.generate().publicKey;
const CLIENT = Keypair.generate().publicKey;
const [PROFILE] = profilePda(OWNER);
const NOW = new Date("2026-12-15T12:00:00Z");
const table = parseNfemTable([
  { ratedate: "December-14-2026", weightedAvgRate: "1397.5317" },
  { ratedate: "December-11-2026", weightedAvgRate: "1400.00" },
]);
const official = { table, at: NOW.getTime() - 60_000 };
const stored: StoredProfile = {
  country: "NG", currency: "NGN", displayName: "Ada", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null,
  taxPercentOverride: null, earner: "unsure", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: true,
};

type Pay = { at: string; usdc: number; invoice?: boolean; from?: typeof OWNER; as?: ActivityTag["sortedAs"] };
function account(pays: Pay[], o: Partial<Context> = {}): Context {
  return {
    now: NOW,
    user: { name: null, email: "", createdAt: null },
    stored,
    wallet: OWNER.toBase58(),
    pockets: {
      profileKey: PROFILE,
      vaultKey: vaultPda(PROFILE)[0],
      vaultBase: 0n,
      profile: { owner: OWNER, mint: DEVNET_MINT, vault: vaultPda(PROFILE)[0], sharesBps: [3000, 1500, 1000, 1000], order: [0, 1, 2, 3], targets: [U64_MAX, U64_MAX, U64_MAX, U64_MAX], balances: [0n, 20_000_000n, 0n, 0n, 0n], goals: [] } as never,
    },
    history: pays.map((p, i) => ({
      signature: `sig${i}`,
      blockTime: Date.parse(p.at) / 1000,
      index: 0,
      event: { name: "PaymentSplit", profile: PROFILE, invoice: p.invoice ? new Uint8Array(16).fill(i + 1) : null, payer: p.from ?? CLIENT, amount: BigInt(Math.round(p.usdc * 1e6)), bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: 0n, goalFills: [] },
    })),
    historyNext: null,
    tags: pays.flatMap((p, i) => (p.as ? [{ signature: `sig${i}`, sortedAs: p.as } as ActivityTag] : [])),
    invoices: [],
    openInvoices: new Map(),
    rate: { usdcToLocal: 1500, source: "CoinGecko", at: NOW.toISOString() },
    rateAt: () => 1450,
    ...o,
  };
}
const est = (p: TaxPage) => {
  if (p.state !== "estimate") throw new Error(`refused: ${p.reason}`);
  return p;
};

describe("buildTax", () => {
  it("a new account has no income and no tax, never the sample figures", () => {
    const t = est(buildTax(account([]), official));
    expect([t.incomeLocal, t.payments, t.totalLocal, t.effectiveRate, t.incomeTypes, t.unsorted.count]).toEqual([0, 0, 0, 0, [], 0]);
    expect([t.live, t.accountant, t.rate]).toEqual([true, null, 1500]);
  });
  it("a $1,000 invoice at the CBN's rate that day: the first ₦800,000 is free, then 15%", () => {
    const t = est(buildTax(account([{ at: "2026-12-14T10:00:00Z", usdc: 1000, invoice: true }]), official));
    expect(t.incomeLocal).toBe(1_397_531.7);
    expect(t.totalLocal).toBeCloseTo((1_397_531.7 - 800_000) * 0.15, 1);
    expect(t.atMarketRate).toBeUndefined();
    // the money in the Tax pocket now, and the share of each payment that goes there
    expect([t.setAsideLocal, t.sharePercent]).toEqual([30_000, 15]);
  });
  it("a payment with no CBN rate yet counts at CoinGecko's rate, and says so", () => {
    const pays = [{ at: "2026-12-14T10:00:00Z", usdc: 600, invoice: true }, { at: "2026-12-15T11:00:00Z", usdc: 400, invoice: true }];
    const t = est(buildTax(account(pays), official));
    expect(t.atMarketRate).toEqual({ count: 1, local: 580_000 });
    expect(t.incomeLocal).toBeCloseTo(600 * 1397.5317 + 580_000, 2);
    expect(t.payments).toBe(2);
    expect(t.bands.reduce((a, b) => a + b.taxedLocal, 0)).toBeCloseTo(t.taxableLocal, 1);
    // the CBN cannot be read at all: every payment does
    expect(est(buildTax(account(pays), null)).incomeLocal).toBe(1_450_000);
  });
  it("counts only pay: own money, refunds and gifts are listed but not taxed, unsorted money waits", () => {
    const at = "2026-12-14T10:00:00Z";
    const t = est(buildTax(account([
      { at, usdc: 10, as: "work" }, { at, usdc: 20, from: OWNER }, { at, usdc: 30, as: "refund" }, { at, usdc: 40, as: "other" }, { at, usdc: 50 },
    ]), official));
    expect(t.incomeUsdc).toBe(10);
    expect(t.payments).toBe(1);
    expect(t.incomeTypes.map((x) => [x.kind, x.count, x.counted])).toEqual([["work", 1, true], ["own", 1, false], ["refund", 1, false], ["other", 1, false]]);
    // CHANGED (adversary r1): the exact dollars travel with the naira, for the USD switch
    expect(t.unsorted).toEqual({ count: 1, local: 72_500, usdc: 50 });
  });
  it("the year is the Lagos one: 23:30 UTC on 31 December is already next year", () => {
    const t = est(buildTax(account([{ at: "2025-12-31T23:30:00Z", usdc: 5, invoice: true }, { at: "2025-12-31T22:30:00Z", usdc: 7, invoice: true }]), official));
    expect(t.incomeUsdc).toBe(5);
  });
  it("refuses, with the Tax pocket still shown, for another country, a year with no rules and a history it could not finish", () => {
    const pocket = { usdc: 20, percent: 15 };
    expect(buildTax(account([], { stored: { ...stored, country: "GB", currency: "GBP" } }), null)).toMatchObject({ state: "refused", country: "GB", pocket });
    expect(buildTax(account([], { now: new Date("2027-01-02T00:00:00Z") }), null)).toMatchObject({ state: "refused", year: 2027, pocket });
    expect(buildTax(account([], { historyNext: "sig" }), official)).toMatchObject({ state: "refused", pocket });
  });
  it("no pockets yet is an empty page, not an error", () => {
    expect(est(buildTax(account([], { wallet: null, pockets: null }), official)).setAsideLocal).toBe(0);
  });
});

describe("the CBN's list", () => {
  it("a day listed twice with different rates, unreadable, or absent has no rate", () => {
    const t = parseNfemTable([
      { ratedate: "December-10-2026", weightedAvgRate: "1400" }, { ratedate: "December-10-2026", weightedAvgRate: "1401" },
      { ratedate: "December-09-2026", weightedAvgRate: "n/a" }, { ratedate: "December-08-2026", weightedAvgRate: "1399.5" },
    ]);
    expect(["2026-12-10", "2026-12-09", "2026-12-07"].map((d) => quoteFor(t, d, "2026-12-15T12:00:00Z"))).toEqual([null, null, null]);
    expect(quoteFor(t, "2026-12-08", "2026-12-15T12:00:00Z")?.ngnPerUnit).toBe("1399.5");
  });
  it("anything that is not the list is refused, never turned into rates", async () => {
    for (const bad of [{}, [], [{ ratedate: "14/12/2026", weightedAvgRate: "1" }], [null]]) expect(() => parseNfemTable(bad)).toThrow(RateSourceError);
    const html = async () => new Response("<html>blocked</html>", { headers: { "content-type": "text/html" } });
    await expect(fetchNfemTable(html)).rejects.toThrow(RateSourceError);
    await expect(fetchNfemTable(async () => { throw new Error("down"); })).rejects.toThrow("could not reach the CBN");
  });
});
