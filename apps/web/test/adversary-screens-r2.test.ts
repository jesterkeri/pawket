// Adversary round 2 on the signed-in screens reading real data (commit f5ada1f). Spec: src/lib/demo/AGENTS.md, "After
// signing in" and "Every answer is plain English that is true for the person's situation"; apps/web/AGENTS.md.
// Fixtures are built with the repo's own byte layouts (the same encoders as services-read.test.ts), no sample data.
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EVENT_IX_TAG, INVOICE_DISCRIMINATOR, INVOICE_OPEN, PROFILE_DISCRIMINATOR, PROGRAM_ID, DEVNET_MINT, U64_MAX, discriminator, eventAuthorityPda, invoicePda, profilePda, vaultPda } from "@pawket/pockets-client";
import { onchainInvoiceId } from "@/lib/pay/invoice-id";
import type { StoredInvoice } from "@/lib/data/invoices";
import type { StoredProfile } from "@/lib/data/profile";
import { activityCsv, type InvoicesPage } from "@/lib/mock";
import { buildActivity, buildHome } from "@/lib/services/read/build";
import type { ChainReader } from "@/lib/services/read/chain";
import { loadContext, type Deps } from "@/lib/services/read/load";
import { getInvoicesPage, type Deps as InvoiceDeps } from "@/lib/services/invoices/core";

// The same tiny hook harness as adversary-screens-r1.test.ts (there is no DOM here).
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
  usePathname: () => "/activity",
}));
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title?: string; children: unknown }) => (open ? [title, children] : null),
}));
vi.mock("@/components/ui/InfoNote", () => ({
  InfoNote: ({ children }: { children: unknown }) => children,
}));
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

const realDepsHolder = vi.hoisted(() => ({ deps: null as unknown }));
vi.mock("@/lib/services/read/deps", () => ({ realDeps: () => realDepsHolder.deps }));
vi.mock("@/lib/data/activity-tags", () => ({ saveSortedAs: async () => ({ ok: false, reason: "not used" }) }));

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

/* ---------------------------------------------------- a fake chain with the real byte layouts */

const u64 = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
const u16 = (n: number) => Uint8Array.from([n & 255, n >> 8]);
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));

function profileData(owner: PublicKey, balances: bigint[]): Uint8Array {
  const [pk] = profilePda(owner);
  const [vault] = vaultPda(pk);
  return cat(
    PROFILE_DISCRIMINATOR,
    owner.toBytes(),
    DEVNET_MINT.toBytes(),
    vault.toBytes(),
    ...[4000, 1500, 1000, 500].map(u16),
    Uint8Array.from([0, 1, 2, 3]),
    ...[U64_MAX, U64_MAX, U64_MAX, U64_MAX].map(u64),
    ...balances.map(u64),
    u32(0),
    u32(0),
    Uint8Array.from([255, 255]),
  );
}
const event = (name: string, body: Uint8Array) => cat(EVENT_IX_TAG, discriminator(`event:${name}`), body);
const paymentSplit = (profile: PublicKey, payer: PublicKey, a: bigint[]) =>
  event("PaymentSplit", cat(profile.toBytes(), Uint8Array.from([0]), payer.toBytes(), ...a.map(u64), u32(0)));
const withdrawn = (profile: PublicKey, pocket: number, to: PublicKey, amount: bigint) =>
  event("Withdrawn", cat(profile.toBytes(), Uint8Array.from([pocket]), to.toBytes(), u64(amount)));

type FakeTx = { signature: string; blockTime: number; events: Uint8Array[] };
const sig = (n: number) => bs58.encode(new Uint8Array(64).fill(n));
const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);

// CHANGED: `extra` answers other accounts by address (an open invoice), since Home now reads each waiting invoice on chain
function reader(owner: PublicKey, data: Uint8Array | null, txs: FakeTx[], extra: Map<string, Uint8Array> = new Map()): ChainReader {
  const [pk] = profilePda(owner);
  const [authority] = eventAuthorityPda();
  return {
    getAccountInfo: async (k: PublicKey) => {
      const x = extra.get(k.toBase58());
      return x ? { data: x, owner: PROGRAM_ID } : data ? { data, owner: PROGRAM_ID } : null;
    },
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    getSignaturesForAddress: async () => txs.map((t) => ({ signature: t.signature, err: null, blockTime: t.blockTime })),
    getTransaction: async (s) => {
      const t = txs.find((x) => x.signature === s)!;
      return {
        blockTime: t.blockTime,
        transaction: { message: { getAccountKeys: () => ({ keySegments: () => [[owner, pk, PROGRAM_ID, authority]] }) } },
        meta: { err: null, loadedAddresses: undefined, innerInstructions: [{ index: 0, instructions: t.events.map((e) => ({ programIdIndex: 2, accounts: [3], data: bs58.encode(e) })) }] },
      } as never;
    },
  };
}

const ADA = Keypair.generate().publicKey;
const PAYER = Keypair.generate().publicKey;
const [ADA_PROFILE] = profilePda(ADA);
const NOW = new Date("2026-12-12T10:00:00Z");

const stored: StoredProfile = {
  country: "NG", currency: "NGN", displayName: "Ada Okafor", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null,
  taxPercentOverride: null, earner: "unsure", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: true,
};

function deps(o: { reader: ChainReader; stored?: StoredProfile; invoices?: StoredInvoice[]; rate?: Deps["rate"]; hist?: number | null }): Deps {
  return {
    reader: o.reader,
    now: () => NOW,
    wallet: async () => ({ ok: true, data: ADA.toBase58() }),
    profile: async () => ({ ok: true, data: o.stored ?? stored }),
    tags: async () => ({ ok: true, data: [] }),
    invoices: async () => ({ ok: true, data: o.invoices ?? [] }),
    user: async () => ({ ok: true, data: { name: "Ada Okafor", email: "ada@example.com", createdAt: "2026-10-02T08:00:00Z" } }),
    rate: o.rate ?? (async () => ({ ok: true, data: { usdcToLocal: 1500, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } })),
    historicalRate: async () => (o.hist === undefined ? 1400 : o.hist),
  };
}
const ALL = { user: true, history: true, tags: true, invoices: true, lookup: { max: 40, names: ["PaymentSplit", "Withdrawn", "Moved", "GoalMoved"] } };

/* ------------------------------------------------------------------------------------------------ 1 */

describe("Activity says money that the chain already put in the pockets is not in them (AGENTS.md: 'Every answer is plain English that is true for the person's situation')", () => {
  // Code: build.ts toTransaction marks every PaymentSplit with no invoice `unsorted`, and Activity's ArrivedNote
  // (app/activity/Arrived.tsx) tells the person "It's in your wallet, not in your pockets yet." A PaymentSplit event is
  // the pockets program having already shared that payment into the pockets (the event carries each pocket's part),
  // and Home's Spend balance, read from the same chain profile, already counts it.
  it("a payment already in the Spend pocket is not described as 'not in your pockets yet'", async () => {
    const txs: FakeTx[] = [{ signature: sig(11), blockTime: T("2026-12-06T09:14:00Z"), events: [paymentSplit(ADA_PROFILE, PAYER, [100_000000n, 0n, 0n, 0n, 0n, 100_000000n])] }];
    // the vault profile says Spend holds exactly that payment
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 100_000000n]), txs) }), ALL);
    // control: Home's own numbers count the payment as money in the pockets, and Activity shows it as money arrived
    expect(buildHome(c).availableUsdc).toBe(100);
    feed.activity = buildActivity(c);
    const { ActivityPanel } = await import("../src/app/activity/ActivityView");
    const html = await loaded(() => createElement(ActivityPanel));
    expect(html).toContain("Money arrived");
    expect(html, "Activity tells the person their money is not in the pockets that Home counts it in").not.toMatch(/not in your pockets yet/i);
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 2 */

const profileUsd = { country: "OTHER", currency: "USD", displayName: null, city: null, fundingOrder: [], splitShares: null, taxPercentOverride: null, earner: "freelancer", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: false } as unknown as StoredProfile;
const draft: StoredInvoice = {
  id: "11111111-1111-4111-8111-111111111111", number: "INV-0001", client: { name: "Halden Studio", email: "pay@halden.example" }, lineItems: [{ label: "Logo", qty: 1, unitPrice: 750 }],
  currency: "USD", total: 750, dueDate: "2099-12-15", issuedAt: null, status: "draft", note: null, reminders: false, lastReminderAt: null,
};
async function invoicesPage(list: StoredInvoice[]): Promise<InvoicesPage> {
  const d: InvoiceDeps = {
    list: async () => ({ ok: true, data: list }),
    save: async () => ({ ok: false, reason: "not used" }),
    cancel: async () => ({ ok: false, reason: "not used" }),
    walletAddress: async () => ({ ok: true, data: ADA.toBase58() }),
    profile: async () => ({ ok: true, data: profileUsd }),
    chain: { getAccounts: async (keys: PublicKey[]) => keys.map(() => null), latestBlockhash: async () => "x" } as unknown as InvoiceDeps["chain"],
    rate: async () => ({ usdcToLocal: 1, at: "2026-12-12T09:00:00Z" }),
    now: () => NOW,
    sleep: async () => {},
    origin: "https://app.test",
  };
  const r = await getInvoicesPage(d);
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

describe("the invoices page says every invoice is paid when none is (AGENTS.md: 'told something untrue: ... an invoice state')", () => {
  // Code: app/invoices/InvoicesView.tsx Hero, `open.length === 0 ? "Nothing waiting. Every invoice is paid."`. `open` is
  // only the waiting and overdue invoices, so an account whose only invoice is an unsent draft is told it is paid.
  it("an account with one unsent draft is not told 'Every invoice is paid'", async () => {
    const page = await invoicesPage([draft]);
    expect(page.invoices.map((i) => i.status)).toEqual(["draft"]);
    feed.page = page;
    const { InvoicesPanel } = await import("../src/app/invoices/InvoicesView");
    const html = await loaded(() => createElement(InvoicesPanel));
    // control: the draft is on the page
    expect(html).toContain("Halden Studio");
    expect(html).not.toMatch(/Every invoice is paid/i);
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 3 */

describe("Home's unpaid invoice total leaves out an invoice priced in another currency (AGENTS.md: 'a money amount ... that is not theirs')", () => {
  // Code: build.ts buildHome `toUsdc` returns 0 for an invoice whose currency is neither USD nor the account's current
  // currency. Me's country change (storeCountry) changes the currency, so an account that sent an invoice in naira and
  // then changed to the UK has a waiting invoice the Invoices page prices (it fetches that currency's rate) and Home
  // and the bell count as "1 waiting" worth nothing.
  it("one waiting 1,500,000 naira invoice, account now in pounds: Home counts the invoice and does not value it at nothing", async () => {
    const gbp: StoredProfile = { ...stored, country: "GB", currency: "GBP" };
    const ngnInvoice: StoredInvoice = { ...draft, id: "22222222-2222-4222-8222-222222222222", number: "INV-0002", currency: "NGN", total: 1_500_000, lineItems: [{ label: "Brand", qty: 1, unitPrice: 1_500_000 }], status: "waiting", issuedAt: "2026-12-01T10:00:00Z", dueDate: "2027-01-15" };
    const rate: Deps["rate"] = async (cur) =>
      cur === "GBP" ? { ok: true, data: { usdcToLocal: 0.8, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } }
      : cur === "NGN" ? { ok: true, data: { usdcToLocal: 1500, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } }
      : { ok: false, reason: "no rate" };
    // CHANGED (setup only): the account has a pockets profile and the invoice is open on chain. With no profile no
    // invoice can be open on chain (the invoice list shows such a row as a draft), so Home rightly no longer counts it.
    const acct = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
    acct.set(INVOICE_DISCRIMINATOR, 0);
    acct.set(ADA_PROFILE.toBytes(), 8);
    acct.set(onchainInvoiceId(ngnInvoice.id), 40);
    new DataView(acct.buffer).setBigUint64(56, 1_000_000_000n, true);
    acct[64] = INVOICE_OPEN;
    const extra = new Map([[invoicePda(ADA_PROFILE, onchainInvoiceId(ngnInvoice.id))[0].toBase58(), acct]]);
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], extra), stored: gbp, invoices: [ngnInvoice], rate }), ALL);
    const h = buildHome(c);
    // control: the invoice is counted as waiting (and the account's rate is the pound's)
    expect(h.invoices.waiting).toBe(1);
    expect(h.rate.usdcToLocal).toBe(0.8);
    // 1,500,000 naira at 1,500 naira per USDC is 1,000 USDC
    expect(h.invoices.waitingUsdc, "Home and the bell say 1 unpaid invoice worth nothing").toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------------------------------------ 4 */

describe("Activity's export tells an accountant a payment's value 'then' when it is today's (AGENTS.md: 'a currency or rate that is not theirs'; 'a date')", () => {
  // Code: build.ts toTransaction sets `rateIsToday` when CoinGecko has no price for the hour and uses today's rate as
  // `rateAtTime` / `localAtTime`. The screens say so (TxSheet "Worth today ... has no price for that day"), but
  // lib/mock activityCsv writes it under "Value then (GBP)" and "Rate (GBP per USDC)" with source CoinGecko, nothing says
  // it is not the rate of the day.
  it("a row priced at today's rate is marked as such in the CSV", async () => {
    const txs: FakeTx[] = [{ signature: sig(12), blockTime: T("2026-11-20T09:00:00Z"), events: [paymentSplit(ADA_PROFILE, PAYER, [100_000000n, 0n, 0n, 0n, 0n, 100_000000n])] }];
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 100_000000n]), txs), hist: null }), ALL);
    const items = buildActivity(c).items;
    // control: the payment is there, with today's rate (1500) flagged by the service
    const pay = items.find((t) => t.direction === "in")!;
    expect(pay.rateIsToday).toBe(true);
    expect(pay.rateAtTime).toBe(1500);
    const csv = activityCsv(items, "NGN");
    const row = csv.split("\n").find((l) => l.includes(sig(12)))!;
    expect(row, "the export row for a payment with no price for its day does not say its rate is today's").toMatch(/today/i);
  });
});

/* ------------------------------------------------------------------------------------------------ 5 */

describe("Me cannot be opened while CoinGecko is down, though it shows no rate (AGENTS.md: a real screen is not 'left stuck ... when one source (database, chain read, CoinGecko) fails')", () => {
  // Code: services/read/actions.ts loadMe reads `{ user: true }`, but load.ts loadContext always asks for today's rate
  // and unwraps it, so a rate failure ends Me's load with "We couldn't get today's exchange rate". MeView never reads
  // `data.rate`: Me shows the name, email, wallet, country and sign out, which need no rate. The person cannot change
  // their country while CoinGecko is down.
  it("loadMe still answers with the account when only the rate source fails", async () => {
    realDepsHolder.deps = deps({ reader: reader(ADA, null, []), rate: async () => ({ ok: false, reason: "We couldn’t get today’s exchange rate just now." }) });
    const { loadMe } = await import("../src/lib/services/read/actions");
    const r = await loadMe();
    expect(r, "Me is closed by a CoinGecko outage").toMatchObject({ ok: true, data: { user: { email: "ada@example.com" }, wallet: ADA.toBase58() } });
  });
});

/* ------------------------------------------------------------------------------------------------ 6 */

describe("Home's card says nothing has arrived when everything that arrived was spent (AGENTS.md: 'plain English that is true for the person's situation')", () => {
  it("an account that received 100 USDC and sent 100 USDC out is not told 'Nothing has arrived yet'", async () => {
    const txs: FakeTx[] = [
      { signature: sig(31), blockTime: T("2026-12-10T12:00:00Z"), events: [withdrawn(ADA_PROFILE, 4, PAYER, 100_000000n)] },
      { signature: sig(32), blockTime: T("2026-12-06T09:14:00Z"), events: [paymentSplit(ADA_PROFILE, PAYER, [100_000000n, 0n, 0n, 0n, 0n, 100_000000n])] },
    ];
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), txs) }), ALL);
    const home = buildHome(c);
    expect(home.availableUsdc).toBe(0);
    expect(home.moneyIn.thisMonthUsdc).toBe(100); // CHANGED: the year total was removed (Joshua, 14 Dec); same control, this month
    const { Hero } = await import("../src/components/home/Hero");
    reset();
    const html = renderToStaticMarkup(createElement(Hero, { data: home }));
    expect(html).toContain("Available to spend");
    expect(html).not.toMatch(/Nothing has arrived yet/);
    expect(html).not.toMatch(/first payment fills/);
  });
});
