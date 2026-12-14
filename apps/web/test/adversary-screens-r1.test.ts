// Adversary round 1 on the signed-in screens reading real data (commit e79c9dd). Spec: src/lib/demo/AGENTS.md, "After
// signing in" and "Every answer is plain English that is true for the person's situation"; apps/web/AGENTS.md.
import { Keypair, PublicKey } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INVOICE_DISCRIMINATOR, invoicePda, PROGRAM_ID, profilePda } from "@pawket/pockets-client";
import type { StoredInvoice } from "@/lib/data/invoices";
import type { StoredProfile } from "@/lib/data/profile";
import type { ActivityPage, InvoicesPage } from "@/lib/mock";
import { onchainInvoiceId } from "@/lib/pay/invoice-id";
import { getInvoicesPage, type Deps } from "@/lib/services/invoices/core";

// The same tiny hook harness as adversary-signin-r4-home-swap.test.ts (there is no DOM here).
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, effects: [] as (() => unknown)[] }));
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
    useCallback: (fn: unknown) => fn,
    useRef: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = { current: init };
      return hooks.slots[i];
    },
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/invoices",
}));
vi.mock("@/components/ui/Sheet", () => ({
  // CHANGED harness: the title is drawn too, as the real Sheet does (the invoice sheet's title is the client's name)
  Sheet: ({ open, title, children }: { open: boolean; title?: string; children: unknown }) => (open ? [title, children] : null),
}));
// the note behind the (i) button, open: its words are what the person reads when they tap it
vi.mock("@/components/ui/InfoNote", () => ({
  InfoNote: ({ children }: { children: unknown }) => children,
}));
// the invoice service's browser half signs with the passkey wallet; these screens only read here
const feed = vi.hoisted(() => ({ page: null as unknown, activity: null as unknown }));
vi.mock("@/lib/services/invoices", () => ({
  getInvoices: async () => feed.page,
  getInvoice: async () => null,
  saveInvoice: async () => ({ ok: false, reason: "not used" }),
  cancelInvoice: async () => ({ ok: false, reason: "not used" }),
}));
vi.mock("@/lib/services/read", () => ({
  getActivity: async () => feed.activity,
  getHome: async () => ({}),
  getSplit: async () => ({}),
  getMe: async () => ({}),
  sortPayment: async () => ({ ok: false, reason: "not used" }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

function reset() {
  hooks.slots = [];
  hooks.at = 0;
  hooks.effects = [];
}

/** Renders a client screen, runs its effects, waits for the data, and renders it again. */
async function loaded(el: () => ReturnType<typeof createElement>, hash = ""): Promise<string> {
  reset();
  renderToStaticMarkup(el());
  vi.stubGlobal("window", { location: { hash, search: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
  for (const e of hooks.effects) {
    try {
      await e();
    } catch {}
  }
  await new Promise((r) => setTimeout(r, 300));
  hooks.at = 0;
  hooks.effects = [];
  return renderToStaticMarkup(el());
}

/* ------------------------------------------------------------ a real invoices page, from the service's own code */

const owner = Keypair.generate().publicKey;
const profileAddr = profilePda(owner)[0];
const ID = "11111111-1111-4111-8111-111111111111";

function openOnChain(amount: bigint): { owner: PublicKey; data: Uint8Array } {
  const b = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
  b.set(INVOICE_DISCRIMINATOR, 0);
  b.set(profileAddr.toBytes(), 8);
  b.set(onchainInvoiceId(ID), 40);
  new DataView(b.buffer).setBigUint64(56, amount, true);
  b[64] = 0; // open
  return { owner: PROGRAM_ID, data: b };
}

const profile = { country: "OTHER", currency: "USD", displayName: null, city: null, fundingOrder: [], splitShares: null, taxPercentOverride: null, earner: "freelancer", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: false } as unknown as StoredProfile;

// issued_at is a Postgres timestamptz column (supabase/migrations/20261207100000_pawket_tables.sql:88); PostgREST
// answers such a column as "2026-12-12T10:00:00.123456+00:00", which is what lib/data/invoices passes on as issuedAt.
const waiting: StoredInvoice = {
  id: ID, number: "INV-0007", client: { name: "Halden Studio", email: "pay@halden.example" }, lineItems: [{ label: "Logo", qty: 1, unitPrice: 750 }],
  currency: "USD", total: 750, dueDate: "2099-12-15", issuedAt: "2026-12-12T10:00:00.123456+00:00", status: "waiting", note: null, reminders: false, lastReminderAt: null,
};

async function realPage(): Promise<InvoicesPage> {
  const chain = new Map([[profileAddr.toBase58(), { owner: PROGRAM_ID, data: new Uint8Array(8) }], [invoicePda(profileAddr, onchainInvoiceId(ID))[0].toBase58(), openOnChain(750_000_000n)]]);
  const d: Deps = {
    list: async () => ({ ok: true, data: [{ ...waiting }] }),
    save: async () => ({ ok: false, reason: "not used" }),
    cancel: async () => ({ ok: false, reason: "not used" }),
    walletAddress: async () => ({ ok: true, data: owner.toBase58() }),
    profile: async () => ({ ok: true, data: profile }),
    chain: { getAccounts: async (keys: PublicKey[]) => keys.map((k) => chain.get(k.toBase58()) ?? null), latestBlockhash: async () => "x" } as unknown as Deps["chain"],
    rate: async () => ({ usdcToLocal: 1, at: "2026-12-12T09:00:00Z" }),
    now: () => new Date("2026-12-12T10:00:00Z"),
    sleep: async () => {},
    origin: "https://app.test",
  };
  const r = await getInvoicesPage(d);
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

describe("a sent invoice of the signed-in account opens (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; a failure leaves no way forward)", () => {
  it("tapping a waiting invoice from the real invoice service shows its sheet instead of throwing on its issue date", async () => {
    const page = await realPage();
    // control: the service's own answer is a live invoice. CHANGED: the fix is in the service, which now gives the day
    // the database's timestamp falls on (the Invoice type's issuedAt is YYYY-MM-DD), so the control checks that
    expect(page.invoices[0].status).toBe("waiting");
    expect(page.invoices[0].issuedAt).toBe("2026-12-12");
    const { InvoiceSheet } = await import("../src/app/invoices/InvoiceSheet");
    reset();
    let html = "";
    expect(() => {
      html = renderToStaticMarkup(createElement(InvoiceSheet, { inv: page.invoices[0], preview: false, fail: null, onClose: () => {}, onChange: () => {} }));
    }).not.toThrow();
    expect(html).toContain("Halden Studio");
  });
});

describe("the invoices page tells a signed-in account only ways to be paid that the pay route takes (AGENTS.md: 'plain English that is true for the person's situation'; src/lib/services/pay/core.ts quotesFor refuses USDT and SOL)", () => {
  it("the page for the account's own invoices does not say a client can pay in USDT or SOL", async () => {
    feed.page = await realPage();
    const { InvoicesPanel } = await import("../src/app/invoices/InvoicesView");
    const html = await loaded(() => createElement(InvoicesPanel));
    // control: the account's own invoice is on the page
    expect(html).toContain("Halden Studio");
    expect(html).toContain("USDC");
    expect(html.match(/.{60}(USDT|\bSOL\b).{20}/g) ?? [], "other tokens named as ways to pay").toEqual([]);
  }, 20_000);
});

describe("a payment's sheet shows the account's own currency (AGENTS.md: 'a currency or rate that is not theirs' is untrue)", () => {
  it("for a pounds account, Worth on the day and Worth today are not in naira", async () => {
    const sample = await (await import("../src/lib/mock")).getActivity({ state: "ready" });
    const tx = sample.items.find((t) => t.direction === "in" && !t.unsorted)!;
    const page: ActivityPage = { ...sample, currency: "GBP", rate: { ...sample.rate, usdcToLocal: 0.79 }, items: [{ ...tx, localAtTime: tx.amountUsdc * 0.78, rateAtTime: 0.78 }] };
    feed.activity = page;
    const { ActivityPanel } = await import("../src/app/activity/ActivityView");
    const html = await loaded(() => createElement(ActivityPanel), `#${tx.id}`);
    // control: the sheet for that payment is open, and the page knows the account's currency
    expect(html).toContain("Worth on the day");
    expect(html).toContain("£");
    const naira = html.match(/.{40}₦.{40}/g) ?? [];
    expect(naira, "naira in a pounds account's payment sheet").toEqual([]);
  }, 20_000);
});
