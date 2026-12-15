// Adversary round 5 on the signed-in screens reading real data (commit e038945). Spec: src/lib/demo/AGENTS.md, "After
// signing in" and "Every answer is plain English that is true for the person's situation"; apps/web/AGENTS.md.
// Fixtures are built with the repo's own byte layouts (the same encoders as adversary-screens-r3.test.ts), no sample data.
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EVENT_IX_TAG, INVOICE_CANCELLED, INVOICE_DISCRIMINATOR, INVOICE_OPEN, INVOICE_PAID, PROFILE_DISCRIMINATOR, PROGRAM_ID, DEVNET_MINT, U64_MAX, discriminator, eventAuthorityPda, invoicePda, profilePda, vaultPda,
} from "@pawket/pockets-client";
import type { StoredInvoice } from "@/lib/data/invoices";
import type { StoredProfile } from "@/lib/data/profile";
import { onchainInvoiceId } from "@/lib/pay/invoice-id";
import { activityCsv } from "@/lib/mock";
import { buildActivity, buildHome } from "@/lib/services/read/build";
import type { ChainReader } from "@/lib/services/read/chain";
import { loadContext, type Deps } from "@/lib/services/read/load";
import { getInvoicesPage, type Deps as InvoiceDeps } from "@/lib/services/invoices/core";

// The same tiny hook harness as adversary-screens-r2.test.ts (there is no DOM here).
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
vi.mock("@/lib/data/activity-tags", () => ({ saveSortedAs: async () => ({ ok: false, reason: "not used" }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

function reset() {
  hooks.slots = [];
  hooks.at = 0;
  hooks.effects = [];
}

/** Renders a client screen, runs its effects, waits for the data, and renders it again. `after` may set state slots first. */
async function loaded(el: () => ReturnType<typeof createElement>, after?: () => void): Promise<string> {
  reset();
  renderToStaticMarkup(el());
  vi.stubGlobal("window", { location: { hash: "", search: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
  for (const e of hooks.effects) {
    try {
      await e();
    } catch {}
  }
  await new Promise((r) => setTimeout(r, 300));
  after?.();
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

type Acct = { owner: PublicKey; data: Uint8Array };
/** `extra` answers for other accounts by address (an invoice account). */
function reader(owner: PublicKey, data: Uint8Array | null, txs: FakeTx[], extra: Map<string, Acct> = new Map()): ChainReader {
  const [pk] = profilePda(owner);
  const [authority] = eventAuthorityPda();
  const one = (k: PublicKey): Acct | null => (k.equals(pk) ? (data ? { data, owner: PROGRAM_ID } : null) : (extra.get(k.toBase58()) ?? null));
  const r = {
    getAccountInfo: async (k: PublicKey) => one(k),
    getAccounts: async (ks: PublicKey[]) => ks.map(one),
    getMultipleAccountsInfo: async (ks: PublicKey[]) => ks.map(one),
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    getSignaturesForAddress: async () => txs.map((t) => ({ signature: t.signature, err: null, blockTime: t.blockTime })),
    getTransaction: async (s: string) => {
      const t = txs.find((x) => x.signature === s)!;
      return {
        blockTime: t.blockTime,
        transaction: { message: { getAccountKeys: () => ({ keySegments: () => [[owner, pk, PROGRAM_ID, authority]] }) } },
        meta: { err: null, loadedAddresses: undefined, innerInstructions: [{ index: 0, instructions: t.events.map((e) => ({ programIdIndex: 2, accounts: [3], data: bs58.encode(e) })) }] },
      } as never;
    },
  };
  return r as unknown as ChainReader;
}

const ADA = Keypair.generate().publicKey;
const PAYER = Keypair.generate().publicKey;
const [ADA_PROFILE] = profilePda(ADA);
const NOW = new Date("2026-12-12T10:00:00Z");

const stored: StoredProfile = {
  country: "NG", currency: "NGN", displayName: "Ada Okafor", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null,
  taxPercentOverride: null, earner: "unsure", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: true,
};
const usdAccount: StoredProfile = { ...stored, country: "OTHER", currency: "USD" };

function deps(o: { reader: ChainReader; stored?: StoredProfile; invoices?: StoredInvoice[]; rate?: Deps["rate"]; hist?: Deps["historicalRate"] }): Deps {
  return {
    reader: o.reader,
    now: () => NOW,
    wallet: async () => ({ ok: true, data: ADA.toBase58() }),
    profile: async () => ({ ok: true, data: o.stored ?? stored }),
    tags: async () => ({ ok: true, data: [] }),
    invoices: async () => ({ ok: true, data: o.invoices ?? [] }),
    user: async () => ({ ok: true, data: { name: "Ada Okafor", email: "ada@example.com", createdAt: "2026-10-02T08:00:00Z" } }),
    rate: o.rate ?? (async () => ({ ok: true, data: { usdcToLocal: 1500, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } })),
    historicalRate: o.hist ?? (async () => 1400),
  };
}
const ALL = { user: true, history: true, tags: true, invoices: true, lookup: { max: 40, names: ["PaymentSplit", "Withdrawn", "Moved", "GoalMoved"] } };
const split100 = (p: PublicKey) => paymentSplit(p, PAYER, [100_000000n, 0n, 0n, 0n, 0n, 100_000000n]);


const profileCreated = (profile: PublicKey, owner: PublicKey) =>
  event("ProfileCreated", cat(profile.toBytes(), owner.toBytes(), DEVNET_MINT.toBytes(), ...[4000, 1500, 1000, 500].map(u16), Uint8Array.from([0, 1, 2, 3])));

/** An invoice account the chain holds open at `amount` base units, under ADA's profile. */
function openInvoice(inv: StoredInvoice, amount: bigint, status: number = INVOICE_OPEN): Map<string, Acct> {
  const acct = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
  acct.set(INVOICE_DISCRIMINATOR, 0);
  acct.set(ADA_PROFILE.toBytes(), 8);
  acct.set(onchainInvoiceId(inv.id), 40);
  new DataView(acct.buffer).setBigUint64(56, amount, true);
  acct[64] = status;
  return new Map<string, Acct>([[invoicePda(ADA_PROFILE, onchainInvoiceId(inv.id))[0].toBase58(), { owner: PROGRAM_ID, data: acct }]]);
}
const invoice = (o: Partial<StoredInvoice> & Pick<StoredInvoice, "id" | "currency" | "total">): StoredInvoice => ({
  number: "INV-0001", client: { name: "Halden Studio", email: "pay@halden.example" }, lineItems: [{ label: "Logo", qty: 1, unitPrice: o.total }],
  dueDate: "2026-12-20", issuedAt: "2026-12-01T10:00:00Z", status: "waiting", note: null, reminders: false, lastReminderAt: null, ...o,
});
const rateOf = (usdcToLocal: number): Deps["rate"] => async () => ({ ok: true, data: { usdcToLocal, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } });

const gbpAccount: StoredProfile = { ...stored, country: "GB", currency: "GBP" };
const HOME_NEED = { user: true, history: true, tags: true, invoices: true, lookup: { max: 8, names: ["PaymentSplit", "Withdrawn"] } };

/** The Invoices page, from the invoice service's own code on the same fake chain. `rates` is per currency. */
async function invoicesFrom(rd: ChainReader, profile: StoredProfile, list: StoredInvoice[], rates: Record<string, number>) {
  const id: InvoiceDeps = {
    list: async () => ({ ok: true, data: list }),
    save: async () => ({ ok: false, reason: "not used" }),
    cancel: async () => ({ ok: false, reason: "not used" }),
    walletAddress: async () => ({ ok: true, data: ADA.toBase58() }),
    profile: async () => ({ ok: true, data: profile }),
    chain: { getAccounts: (rd as unknown as { getAccounts: InvoiceDeps["chain"]["getAccounts"] }).getAccounts, latestBlockhash: async () => "x" } as unknown as InvoiceDeps["chain"],
    rate: async (cur) => ({ usdcToLocal: rates[cur], at: "2026-12-12T09:00:00Z" }),
    now: () => NOW,
    sleep: async () => {},
    origin: "https://app.test",
  };
  const page = await getInvoicesPage(id);
  if (!page.ok) throw new Error(page.reason);
  return page.data;
}

/* ------------------------------------------------------------------------------------------------ 1 */

describe("the invoice list prints an invoice priced in naira with the pound sign when the account is now in pounds (spec: 'including invoices issued in a currency other than the account's current one')", () => {
  // Code: app/invoices/InvoicesView.tsx InvoiceRow prints `fmt.price(inv.total, inv.currency)`. components/ui/money.tsx
  // `price` keeps only dollar prices in dollars and, for any other currency, calls moneyShort(amount, <the account's
  // currency>). An invoice of 1,500,000 naira in an account that changed country to the UK is therefore listed as
  // "£1,500,000", a number and a symbol the person never wrote. (The sheet's own lines use the invoice's currency.)
  it("a waiting 1,500,000 naira invoice is listed as naira, not pounds", async () => {
    const inv = invoice({ id: "77777777-7777-4777-8777-777777777777", currency: "NGN", total: 1_500_000 });
    // opened on chain at 1,500,000 / 1540 = 974.03 USDC
    const rd = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], openInvoice(inv, 974_030_000n));
    const page = await invoicesFrom(rd, gbpAccount, [inv], { GBP: 0.74, NGN: 1540 });
    expect(page.currency).toBe("GBP");
    expect(page.invoices[0].currency).toBe("NGN");
    feed.page = page;
    const { InvoicesPanel } = await import("../src/app/invoices/InvoicesView");
    const html = await loaded(() => createElement(InvoicesPanel));
    expect(html, "control: the invoice is on the page").toContain("Halden Studio");
    expect(html, "the list says the naira invoice is worth £1,500,000").not.toContain("£1,500,000");
    expect(html, "the list shows the invoice's own 1,500,000 naira").toContain("₦1,500,000");
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 2 */

describe("Home's unpaid total in USDC is not what the Invoices page says clients will pay (spec: 'the same item shows the same value everywhere')", () => {
  // Code: build.ts buildHome `toUsdc = i.total / c.rate.usdcToLocal` (today's rate). For a waiting invoice the Invoices
  // page (services/invoices/core.ts toInvoice) shows `quoteUsdc` = the amount the chain holds open, fixed when the
  // invoice was sent, and that is what the client pays. When the rate has moved since, the bell (in its USD view, and
  // Home's `waitingUsdc`) says one figure and the Invoices page another.
  it("a 1,500,000 naira invoice sent at 1,500 (1,000 USDC on chain), with the rate now 1,600, is 1,000 USDC on Home too", async () => {
    const inv = invoice({ id: "88888888-8888-4888-8888-888888888888", currency: "NGN", total: 1_500_000 });
    const rd = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], openInvoice(inv, 1_000_000_000n));
    const page = await invoicesFrom(rd, stored, [inv], { NGN: 1600 });
    expect(page.invoices[0].quoteUsdc, "control: the Invoices page shows what the client pays").toBe(1000);
    const c = await loadContext(deps({ reader: rd, invoices: [inv], rate: rateOf(1600) }), HOME_NEED);
    const home = buildHome(c);
    expect(home.invoices.waiting).toBe(1);
    expect(home.invoices.waitingUsdc, "Home's unpaid total in USDC for the same single invoice").toBe(1000);
  });
});

/* ------------------------------------------------------------------------------------------------ 3 */

describe("the invoices page says every invoice is paid when one was cancelled (spec: 'Wording never claims something that did not happen ... paid')", () => {
  // Code: app/invoices/InvoicesView.tsx `idle(all)`: with nothing waiting and no drafts, `all.some(paid)` answers "Nothing
  // waiting. Every invoice is paid." A cancelled invoice is not paid, so an account with one paid and one cancelled
  // invoice is told something untrue.
  it("one paid and one cancelled invoice is not told 'Every invoice is paid'", async () => {
    const paid = invoice({ id: "99999999-9999-4999-8999-999999999999", number: "INV-0001", currency: "USD", total: 400 });
    const cancelled = invoice({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", number: "INV-0002", currency: "USD", total: 300, status: "cancelled", client: { name: "Brindle Co", email: "pay@brindle.example" } });
    const rd = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], openInvoice(paid, 400_000_000n, INVOICE_PAID));
    const page = await invoicesFrom(rd, usdAccount, [paid, cancelled], { USD: 1 });
    expect(page.invoices.map((i) => i.status).sort()).toEqual(["cancelled", "paid"]);
    feed.page = page;
    const { InvoicesPanel } = await import("../src/app/invoices/InvoicesView");
    const html = await loaded(() => createElement(InvoicesPanel));
    expect(html, "control: the cancelled invoice is on the page").toContain("Brindle Co");
    expect(html, "the header says every invoice is paid though INV-0002 was cancelled").not.toMatch(/Every invoice is paid/i);
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 4 */

describe("Home's 'Money in' this month is at today's rate while the rows it adds up are at their day's (Home InfoNote: 'Each amount uses the CoinGecko rate on the day it moved')", () => {
  // Code: build.ts buildHome `thisMonthLocal = r2(thisMonth * c.rate.usdcToLocal)`; the Received rows on the same page
  // and Activity's "Came in" use each payment's `localAtTime`. 100 USDC that was 1,400 per USDC on the day and 1,500
  // today is "₦140,000" on its row and "₦150,000" in Money in, on the same screen.
  it("one payment this month: Money in 'This month' equals the payment's row", async () => {
    const txs: FakeTx[] = [{ signature: sig(81), blockTime: T("2026-12-06T09:14:00Z"), events: [split100(ADA_PROFILE)] }];
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 100_000000n]), txs), hist: async () => 1400 }), HOME_NEED);
    const home = buildHome(c);
    expect(home.recentActivity[0].localAtTime, "control: the Received row").toBe(140000);
    expect(home.moneyIn.thisMonthUsdc).toBe(100);
    expect(home.moneyIn.thisMonthLocal, "'This month' in Money in, for the one payment the row above shows as ₦140,000").toBe(140000);
  });
});

/* ------------------------------------------------------------------------------------------------ 5 */

describe("Activity says money from the person's own wallet came from an address Pawket doesn't know (spec: 'Wording never ... denies something that did')", () => {
  // Code: build.ts toTransaction names a payment whose payer is the profile's owner "Your own wallet", yet
  // app/activity/Arrived.tsx ArrivedNote prints, for every payment that is not through the pay link, "from an address
  // Pawket doesn't know". The row's own name for the payer and the note above it disagree.
  it("a payment sent from the account's own wallet is not 'from an address Pawket doesn't know'", async () => {
    const own = paymentSplit(ADA_PROFILE, ADA, [100_000000n, 0n, 0n, 0n, 0n, 100_000000n]);
    const txs: FakeTx[] = [{ signature: sig(82), blockTime: T("2026-12-06T09:14:00Z"), events: [own] }];
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 100_000000n]), txs) }), ALL);
    const page = buildActivity(c);
    expect(page.items[0].counterparty, "control: the row names the payer").toBe("Your own wallet");
    // CHANGED (15 Dec): setup puts the sign-up test dollars into Spend, so the owner's own deposit is never left to sort
    expect(page.items[0].unsorted).toBeUndefined();
    expect(page.items[0].detail).toBe("Moved into your pockets");
    feed.activity = page;
    const { ActivityPanel } = await import("../src/app/activity/ActivityView");
    const html = await loaded(() => createElement(ActivityPanel));
    expect(html, "control: the payment is on the page").toContain("Your own wallet");
    expect(html, "nothing is left to sort").not.toContain("Money arrived");
    expect(html, "the card says Pawket does not know the address, which is the person's own wallet").not.toMatch(/an address Pawket doesn.t know/);
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 6 */

describe("the accountant's export gives a rate that does not multiply out to the value it lists (spec: 'Rounding never ... misstates it')", () => {
  // Code: lib/mock/index.ts activityCsv writes `t.rateAtTime.toFixed(2)`. For a pounds account the rate is 0.7412 per USDC:
  // 100 USDC is listed at 74.12 pounds with a rate of "0.74", and 100 x 0.74 is 74.00.
  it("USDC x rate equals the value then, to the penny", async () => {
    const txs: FakeTx[] = [{ signature: sig(83), blockTime: T("2026-12-06T09:14:00Z"), events: [split100(ADA_PROFILE)] }];
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 100_000000n]), txs), stored: gbpAccount, rate: rateOf(0.7412), hist: async () => 0.7412 }), ALL);
    const page = buildActivity(c);
    const csv = activityCsv(page.items, page.currency);
    const cells = csv.split("\n")[1].match(/"((?:[^"]|"")*)"/g)!.map((s) => s.slice(1, -1));
    const [usdcCell, valueCell, rateCell] = [cells[4], cells[5], cells[6]];
    expect(Number(valueCell), "control: the value then").toBe(74.12);
    expect(Math.abs(Number(usdcCell) * Number(rateCell) - Number(valueCell)), `the row lists ${usdcCell} USDC at a rate of ${rateCell} worth ${valueCell}`).toBeLessThan(0.005);
  });
});
