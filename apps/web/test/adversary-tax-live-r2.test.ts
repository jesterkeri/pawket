// Adversary round 2 on the live Tax page (da240be). Each test states what must be true and fails on the defect.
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

describe("Tax page, round 2", () => {
  beforeEach(() => { hooks.slots = []; });

  it("on USD, the Tax pocket shows the exact dollars it holds (1.875 is $1.88, as Home shows it), not a kobo round trip", async () => {
    // a $12.50 invoice with a 15% Tax share leaves 1.875 USDC in the Tax pocket
    const base = account([{ at, usdc: 12.5, invoice: true }]);
    const pockets = { ...base.pockets!, profile: { ...base.pockets!.profile, balances: [0n, 1_875_000n, 0n, 0n, 0n] } } as Context["pockets"];
    const t = est(buildTax({ ...base, pockets, rate: { usdcToLocal: 1456.23, source: "CoinGecko", at: NOW.toISOString() } }, official));
    const page = text(await drawn(t, true));
    expect(page).toMatch(/In your Tax pocket \$1\.88 /);
  });

  it("a refusal never says 'the rules shown' or values anything at the CBN rate: it shows no rules and no income", async () => {
    for (const s of [{ ...stored, country: "GB" as const, currency: "GBP" as const }, { ...stored, country: "OTHER" as const, currency: "USD" as const }]) {
      const page = text(await drawn(buildTax(account([{ at, usdc: 100, invoice: true }], { stored: s }), official), false));
      expect(page).toContain("Pawket can’t estimate this one");
      expect(page).not.toContain("An estimate from the rules shown");
      expect(page).not.toContain("official CBN rate");
    }
  });

  it("a large income: the 'You' bar in 'Earn more, owe a bigger share' never runs past its track", async () => {
    const t = est(buildTax(account([{ at, usdc: 400_000, invoice: true }]), official));
    const html = await drawn(t, false);
    const widths = [...html.matchAll(/style="width:([\d.]+)%"/g)].map((m) => Number(m[1]));
    expect(widths.length).toBeGreaterThan(0);
    expect(Math.max(...widths)).toBeLessThanOrEqual(100);
  });
});
