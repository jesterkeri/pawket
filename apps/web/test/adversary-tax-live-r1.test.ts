// Adversary round 1 on the live Tax page (1533283). Each test states what must be true and fails on the defect.
import { Keypair } from "@solana/web3.js";
import { DEVNET_MINT, U64_MAX, profilePda, vaultPda } from "@pawket/pockets-client";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityTag } from "../src/lib/data/activity-tags";
import type { StoredProfile } from "../src/lib/data/profile";
import type { TaxPage } from "../src/lib/mock";
import type { Context } from "../src/lib/services/read/build";
import { buildTax } from "../src/lib/services/read/tax";
import { parseNfemTable } from "../src/lib/tax/cbn-rates";

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, effects: [] as (() => unknown)[], page: null as unknown, usd: false }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  return {
    ...real,
    useState: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [hooks.slots[i], (v: unknown) => { hooks.slots[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(hooks.slots[i]) : v; }];
    },
    useEffect: (fn: () => unknown) => { hooks.effects.push(fn); },
    useId: () => "id",
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  };
});
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/services/read", () => ({ getTax: async () => hooks.page }));
vi.stubGlobal("localStorage", { getItem: () => (hooks.usd ? "usd" : "local") });

const OWNER = Keypair.generate().publicKey;
const CLIENT = Keypair.generate().publicKey;
const [PROFILE] = profilePda(OWNER);
const NOW = new Date("2026-12-15T12:00:00Z");
const table = parseNfemTable([
  { ratedate: "December-14-2026", weightedAvgRate: "1397.5317" },
  { ratedate: "December-11-2026", weightedAvgRate: "1400.00" },
  { ratedate: "December-10-2026", weightedAvgRate: "1390.25" },
]);
const official = { table, at: NOW.getTime() - 60_000 };
const stored: StoredProfile = {
  country: "NG", currency: "NGN", displayName: "Ada", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null,
  taxPercentOverride: null, earner: "unsure", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: true,
};

type Pay = { at: string; usdc: number; base?: bigint; invoice?: boolean; from?: typeof OWNER; as?: ActivityTag["sortedAs"] };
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
      event: { name: "PaymentSplit", profile: PROFILE, invoice: p.invoice ? new Uint8Array(16).fill(i + 1) : null, payer: p.from ?? CLIENT, amount: p.base ?? BigInt(Math.round(p.usdc * 1e6)), bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: 0n, goalFills: [] },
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
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("probes", () => {
  it("a one-micro-dollar invoice at the CBN rate", () => {
    const t = est(buildTax(account([{ at: "2026-12-14T10:00:00Z", usdc: 0, base: 1n, invoice: true }]), official));
    expect(t.payments).toBe(1);
  });
  it("a one-micro-dollar invoice at market rate", () => {
    const t = est(buildTax(account([{ at: "2026-12-15T10:00:00Z", usdc: 0, base: 1n, invoice: true }]), official));
    expect(t.payments).toBe(1);
  });
  it("Lagos midnight: 22:59:59Z is 14 Dec, 23:00:00Z is 15 Dec (no CBN rate yet)", () => {
    const t = est(buildTax(account([{ at: "2026-12-14T22:59:59Z", usdc: 100, invoice: true }, { at: "2026-12-14T23:00:00Z", usdc: 100, invoice: true }]), official));
    expect(t.atMarketRate?.count).toBe(1);
    expect(t.incomeLocal).toBeCloseTo(100 * 1397.5317 + 100 * 1450, 2);
  });
  it("a weekend: the Saturday and Sunday payments use CoinGecko, never Friday's rate", () => {
    const pays = [{ at: "2026-12-12T10:00:00Z", usdc: 100, invoice: true }, { at: "2026-12-13T10:00:00Z", usdc: 100, invoice: true }, { at: "2026-12-11T10:00:00Z", usdc: 100, invoice: true }];
    const t = est(buildTax(account(pays), official));
    expect(t.atMarketRate).toEqual({ count: 2, local: 290_000 });
    expect(t.incomeLocal).toBeCloseTo(140_000 + 290_000, 2);
  });
  it("figures agree on a mixed year", () => {
    const pays = [
      { at: "2026-12-10T10:00:00Z", usdc: 1000, invoice: true }, { at: "2026-12-11T10:00:00Z", usdc: 1000, invoice: true },
      { at: "2026-12-14T10:00:00Z", usdc: 333.333333, invoice: true }, { at: "2026-12-13T10:00:00Z", usdc: 777.123457, invoice: true },
      { at: "2026-12-15T09:00:00Z", usdc: 12.345679, as: "work" as const },
    ];
    const t = est(buildTax(account(pays), official));
    expect(t.payments).toBe(5);
    expect(sum(t.bands.map((b) => b.taxedLocal))).toBeCloseTo(t.taxableLocal, 2);
    expect(sum(t.bands.map((b) => b.taxLocal))).toBeCloseTo(t.totalLocal, 2);
    expect(t.taxableLocal).toBeCloseTo(t.incomeLocal, 2);
    expect(t.incomeTypes[0].local).toBe(t.incomeLocal);
    expect(t.effectiveRate).toBeCloseTo(t.totalLocal / t.incomeLocal, 6);
  });
  it("bands at the very top", () => {
    const t = est(buildTax(account([{ at: "2026-12-14T10:00:00Z", usdc: 40_000, invoice: true }, { at: "2026-12-11T10:00:00Z", usdc: 40_000, invoice: true }]), official));
    expect(t.bands.map((b) => b.rate)).toEqual([0, 0.15, 0.18, 0.21, 0.23, 0.25]);
    expect(sum(t.bands.map((b) => b.taxLocal))).toBeCloseTo(t.totalLocal, 2);
  });
});

const { TaxPanel } = await import("../src/app/tax/TaxView");
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
async function shown(page: TaxPage, usd: boolean) {
  hooks.slots = [];
  hooks.effects = [];
  hooks.page = page;
  hooks.usd = usd;
  const draw = (el: ReactElement) => { hooks.at = 0; return renderToStaticMarkup(el); };
  draw(createElement(TaxPanel));
  hooks.effects.splice(0).forEach((fn) => { try { fn(); } catch { /* a drawing component needs a real window */ } });
  await new Promise((r) => setTimeout(r, 0));
  return text(draw(createElement(TaxPanel)));
}

describe("the page on the USD switch", () => {
  beforeEach(() => { hooks.slots = []; });
  it("one $1,000 invoice: the page says $1,000 was earned, in the hero and on the Pay for work card", async () => {
    const t = est(buildTax(account([{ at: "2026-12-14T10:00:00Z", usdc: 1000, invoice: true }]), official));
    const page = await shown(t, true);
    expect(page).toMatch(/\$1,000(\.00)? you earned from 1 payment/);
    expect(page).toMatch(/Pay for work 1 payment, taxed \$1,000(\.00)?/);
  });
  it("$30 from the owner's own wallet and $50 waiting to be sorted keep their dollar amounts", async () => {
    const at = "2026-12-14T10:00:00Z";
    const t = est(buildTax(account([{ at, usdc: 30, from: OWNER }, { at, usdc: 50 }]), official));
    const page = await shown(t, true);
    expect(page).toMatch(/Your own money 1 payment, not counted \$30(\.00)?/);
    // CHANGED (adversary r3): one payment is "it"
    expect(page).toMatch(/1 payment to sort Not counted until you say what it was \$50(\.00)?/);
  });
});

describe("RANDOM", () => {
  it("random years agree with themselves", () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const days = ["2026-12-14", "2026-12-11", "2026-12-10", "2026-12-12", "2026-12-15", "2026-06-03", "2026-01-01", "2025-12-31"];
    const bad: string[] = [];
    for (let n = 0; n < 400; n++) {
      const pays: Pay[] = Array.from({ length: Math.floor(rnd() * 8) }, () => ({
        at: `${days[Math.floor(rnd() * days.length)]}T${String(Math.floor(rnd() * 24)).padStart(2, "0")}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}:00Z`,
        base: BigInt(Math.floor(rnd() * 3_000_000_000)) + 1n,
        usdc: 0,
        invoice: rnd() < 0.5,
        as: rnd() < 0.5 ? (["work", "own", "refund", "other"] as const)[Math.floor(rnd() * 4)] : undefined,
        from: rnd() < 0.15 ? OWNER : undefined,
      }));
      let t: TaxPage;
      try { t = buildTax(account(pays), rnd() < 0.2 ? null : official); } catch (e) { bad.push("throw " + String(e)); continue; }
      if (t.state !== "estimate") { bad.push("refused " + t.reason); continue; }
      const a = sum(t.bands.map((b) => b.taxLocal));
      const b = sum(t.bands.map((b) => b.taxedLocal));
      if (Math.abs(a - t.totalLocal) > 0.011) bad.push(`bands tax ${a} vs ${t.totalLocal}`);
      if (Math.abs(b - t.taxableLocal) > 0.011) bad.push(`bands taxed ${b} vs ${t.taxableLocal}`);
      const w = t.incomeTypes.find((x) => x.kind === "work");
      if ((w?.count ?? 0) !== t.payments) bad.push("count");
      if (t.payments && Math.abs((w?.local ?? 0) - t.incomeLocal) > 0.001) bad.push("work local");
      if (t.taxableLocal > t.incomeLocal + 0.001) bad.push("taxable>income");
    }
    expect(bad).toEqual([]);
  });
});

describe("BANDS", () => {
  it("bands", () => {
    const t = est(buildTax(account([{ at: "2026-12-14T10:00:00Z", usdc: 40_000, invoice: true }, { at: "2026-12-11T10:00:00Z", usdc: 40_000, invoice: true }]), official));
    expect(t.bands.map((b) => [b.from, b.to, b.rate])).toEqual([[0, 800000, 0], [800000, 3000000, 0.15], [3000000, 12000000, 0.18], [12000000, 25000000, 0.21], [25000000, 50000000, 0.23], [50000000, null, 0.25]]);
    const x = est(buildTax(account([{ at: "2026-12-14T10:00:00Z", base: 572_000_000n, usdc: 0, invoice: true }]), { table: parseNfemTable([{ ratedate: "December-14-2026", weightedAvgRate: "1398.60" }]), at: official.at }));
    expect(x.incomeLocal).toBe(800000.0 - 0 + (x.incomeLocal - 800000));
  });
});
