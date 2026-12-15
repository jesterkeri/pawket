// Adversary round 3 on the live Tax page (c0d6bd9). Each test states what must be true and fails on the defect.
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
// the (i) bubble only exists while open: show its text, as a person who taps it reads it
vi.mock("@/components/ui/InfoNote", () => ({ InfoNote: ({ children }: { children: unknown }) => children }));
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


const { TaxPanel } = await import("../src/app/tax/TaxView");
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
async function drawn(page: TaxPage, usd: boolean) {
  hooks.slots = [];
  hooks.effects = [];
  hooks.page = page;
  hooks.usd = usd;
  const draw = (el: ReactElement) => { hooks.at = 0; return renderToStaticMarkup(el); };
  draw(createElement(TaxPanel));
  hooks.effects.splice(0).forEach((fn) => { try { fn(); } catch { /* a drawing component needs a real window */ } });
  await new Promise((r) => setTimeout(r, 0));
  return draw(createElement(TaxPanel));
}
const at = "2026-12-14T10:00:00Z";


const nowPct = (usd: number, base: number) => (usd / base) * 100;

describe("Tax page, round 3: sentences for one payment", () => {
  beforeEach(() => { hooks.slots = []; });

  it("one payment waiting to be sorted is called 'it', not 'them' (spec 7: grammatical for one payment)", async () => {
    const t = est(buildTax(account([{ at, usdc: 50 }]), official));
    const page = text(await drawn(t, false));
    expect(page).toContain("1 payment to sort");
    // the card says "Not counted until you say what they were" and "No invoice came with them" for ONE payment
    expect(page).not.toMatch(/1 payment to sort[^.]*\bthey\b/);
    expect(page).not.toContain("came with them");
    expect(page).not.toMatch(/Say what they were/);
  });

  it("two payments waiting keep the plural (so a fix does not break the plural case)", async () => {
    const t = est(buildTax(account([{ at, usdc: 50 }, { at, usdc: 60 }]), official));
    const page = text(await drawn(t, false));
    expect(page).toContain("2 payments to sort");
    expect(page).toMatch(/what they were/);
  });

  it("the note about the estimate does not say it counts 'everything you were paid' while the page lists money it does not count", async () => {
    // $10 of work, $20 of own money, $50 still to sort: the page itself says the last two are not counted
    const t = est(buildTax(account([{ at, usdc: 10, as: "work" }, { at, usdc: 20, from: OWNER }, { at, usdc: 50 }]), official));
    const page = text(await drawn(t, false));
    expect(page).toMatch(/Not counted/);
    expect(page).not.toContain("counts everything you were paid this year");
  });
});

describe("Tax page, round 3: the USD switch", () => {
  beforeEach(() => { hooks.slots = []; });

  it("on USD, the 'You' row of 'Earn more' does not show a naira-derived percentage that the dollars on the page contradict", async () => {
    // $1,000 at the CBN's 1397.5317 is N1,397,531.70 and N89,629.76 of tax: 6.4% in naira. The hero's own
    // dollars (tax at today's 1500 on $1,000) are $59.75, which is 5.98%. The hero already drops its percentage for this reason.
    const t = est(buildTax(account([{ at, usdc: 1000, invoice: true }]), official));
    const page = text(await drawn(t, true));
    expect(page).toMatch(/Likely tax for 2026, so far \$59 \.75/);
    const you = /You, ₦[\d.,]+m? ([\d.]+)%/.exec(page);
    if (you) expect(Math.abs(Number(you[1]) - nowPct(59.75, 1000))).toBeLessThan(0.1);
  });

  it("on USD, 'Your tax works out near N%' is not a naira percentage the dollars contradict", async () => {
    // a 5% Tax share is short of the estimate in both currencies
    const base = account([{ at, usdc: 1000, invoice: true }]);
    const pockets = { ...base.pockets!, profile: { ...base.pockets!.profile, sharesBps: [3000, 500, 1000, 1000] } } as Context["pockets"];
    const t = est(buildTax({ ...base, pockets }, official));
    const page = text(await drawn(t, true));
    const near = /works out near (\d+)%/.exec(page);
    expect(near).not.toBeNull();
    // in dollars the tax is 5.975% of the income, so "near 6%" at most
    expect(Number(near![1])).toBeLessThanOrEqual(Math.ceil(nowPct(59.75, 1000)));
  });
});

describe("Tax page, round 3: attacks that held (kept as regression)", () => {
  beforeEach(() => { hooks.slots = []; });

  it("Lagos new year: 23:00:00Z on 31 Dec is already this year, 22:59:59Z is last year", () => {
    const tb = parseNfemTable([{ ratedate: "January-01-2026", weightedAvgRate: "1500.5" }, { ratedate: "December-31-2025", weightedAvgRate: "1111" }]);
    const t = est(buildTax(account([{ at: "2025-12-31T23:00:00Z", usdc: 10, invoice: true }, { at: "2025-12-31T22:59:59Z", usdc: 10, invoice: true }], { now: new Date("2026-12-31T21:00:00Z") }), { table: tb, at: Date.parse("2026-12-31T20:00:00Z") }));
    expect([t.payments, t.incomeLocal]).toEqual([1, 15005]);
  });

  it("every band edge is taxed to the kobo, as an independent calculation says", () => {
    const B: [number, number, bigint][] = [[0, 800000, 0n], [800000, 3000000, 15n], [3000000, 12000000, 18n], [12000000, 25000000, 21n], [25000000, 50000000, 23n], [50000000, Infinity, 25n]];
    for (const k of [80000001n, 80000000n, 300000000n, 300000001n, 1200000000n, 2500000000n, 5000000000n, 5000000001n, 10000000000n]) {
      const usd = Number(k) / 100;
      const t = est(buildTax(account([{ at: "2026-12-15T10:00:00Z", usdc: 0, base: BigInt(Math.round(usd * 1e6)), invoice: true }], { rate: { usdcToLocal: 1, source: "CoinGecko", at: "" }, rateAt: () => 1 }), null));
      let tax = 0n;
      for (const [f, to, r] of B) {
        const lo = BigInt(f) * 100n;
        const hi = to === Infinity ? k : BigInt(to) * 100n;
        tax += (k > lo ? (k < hi ? k : hi) - lo : 0n) * r;
      }
      expect(Math.abs(Number(tax) / 10_000 - t.totalLocal)).toBeLessThan(0.0051);
    }
  });

  it("no junk text (NaN, undefined, 1 payments, negative zero) on random accounts, in both currencies", async () => {
    let seed = 777;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const days = ["2026-12-14", "2026-12-11", "2026-12-10", "2026-12-12", "2026-12-15", "2026-06-03", "2026-01-01", "2025-12-31"];
    const bad: string[] = [];
    for (let n = 0; n < 60; n++) {
      const pays: Pay[] = Array.from({ length: Math.floor(rnd() * 6) }, () => ({
        at: `${days[Math.floor(rnd() * days.length)]}T${String(Math.floor(rnd() * 24)).padStart(2, "0")}:10:00Z`,
        base: BigInt(Math.floor(rnd() * (rnd() < 0.3 ? 4_000_000_000 : 400_000_000))) + 1_000_000n,
        usdc: 0,
        invoice: rnd() < 0.5,
        as: rnd() < 0.5 ? (["work", "own", "refund", "other"] as const)[Math.floor(rnd() * 4)] : undefined,
        from: rnd() < 0.15 ? OWNER : undefined,
      }));
      const t = buildTax(account(pays), rnd() < 0.2 ? null : official);
      for (const usd of [false, true]) {
        const m = text(await drawn(t, usd)).match(/NaN|undefined|Infinity|\b1 payments\b|\b0 payment\b|-0\b|₦-|\$-/);
        if (m) bad.push(`${usd} ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
