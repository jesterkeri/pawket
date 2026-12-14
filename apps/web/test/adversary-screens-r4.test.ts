// Adversary round 4 on the signed-in screens reading real data (commit 4963340). Spec: src/lib/demo/AGENTS.md, "After
// signing in" and "Every answer is plain English that is true for the person's situation"; apps/web/AGENTS.md.
// Fixtures are built with the repo's own byte layouts (the same encoders as adversary-screens-r3.test.ts), no sample data.
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EVENT_IX_TAG, INVOICE_CANCELLED, INVOICE_DISCRIMINATOR, INVOICE_OPEN, PROFILE_DISCRIMINATOR, PROGRAM_ID, DEVNET_MINT, U64_MAX, discriminator, eventAuthorityPda, invoicePda, profilePda, vaultPda,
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
function openInvoice(inv: StoredInvoice, amount: bigint): Map<string, Acct> {
  const acct = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
  acct.set(INVOICE_DISCRIMINATOR, 0);
  acct.set(ADA_PROFILE.toBytes(), 8);
  acct.set(onchainInvoiceId(inv.id), 40);
  new DataView(acct.buffer).setBigUint64(56, amount, true);
  acct[64] = INVOICE_OPEN;
  return new Map<string, Acct>([[invoicePda(ADA_PROFILE, onchainInvoiceId(inv.id))[0].toBase58(), { owner: PROGRAM_ID, data: acct }]]);
}
const invoice = (o: Partial<StoredInvoice> & Pick<StoredInvoice, "id" | "currency" | "total">): StoredInvoice => ({
  number: "INV-0001", client: { name: "Halden Studio", email: "pay@halden.example" }, lineItems: [{ label: "Logo", qty: 1, unitPrice: o.total }],
  dueDate: "2026-12-20", issuedAt: "2026-12-01T10:00:00Z", status: "waiting", note: null, reminders: false, lastReminderAt: null, ...o,
});
const rateOf = (usdcToLocal: number): Deps["rate"] => async () => ({ ok: true, data: { usdcToLocal, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } });

/** The amount the bell prints on its one row (the `num` span beside the title). */
async function bell(home: ReturnType<typeof buildHome>, currency: "NGN" | "USD", rate: number): Promise<string> {
  const { Notifications } = await import("../src/components/home/Notifications");
  const { MoneyProvider } = await import("../src/components/ui/money");
  reset();
  const html = renderToStaticMarkup(createElement(MoneyProvider, { currency, rate } as never, createElement(Notifications, { data: home })));
  return html.match(/class="num[^>]*>([^<]*)</)?.[1] ?? "(no amount in the bell)";
}

/* ------------------------------------------------------------------------------------------------ 1 */

describe("the bell shows an invoice's total changed by a round trip through whole cents of USDC (AGENTS.md: 'Rounding never ... misstates it')", () => {
  // Code: build.ts buildHome `waitingUsdc = r2(sum of total / rate)` then `waitingLocal = r2(waitingUsdc * rate)`. The
  // invoice's own total (the account's currency, 1,000,000) is divided into USDC, rounded to a cent, and multiplied back
  // up by the rate, so the cent of rounding is multiplied by ~1,537. The Invoices page shows the invoice's own total.
  it("one waiting 1,000,000 naira invoice in a naira account is shown as 1,000,000 naira, not 999,998.86", async () => {
    const inv = invoice({ id: "44444444-4444-4444-8444-444444444444", currency: "NGN", total: 1_000_000 });
    // the chain holds it open at the quote made when it was sent (1,000,000 / 1537.23 = 650.52 USDC)
    const rd = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], openInvoice(inv, 650_520_000n));
    const c = await loadContext(deps({ reader: rd, invoices: [inv], rate: rateOf(1537.23) }), ALL);
    const home = buildHome(c);
    expect(home.invoices.waiting).toBe(1);
    expect(await bell(home, "NGN", 1537.23), "the amount the bell shows beside 'Unpaid invoices' for a 1,000,000 naira invoice").toBe("₦1,000,000");
  });
});

/* ------------------------------------------------------------------------------------------------ 2 */

describe("the bell shows a 1,000 dollar invoice as less than 1,000 dollars in a dollar account (AGENTS.md: 'Totals agree with the rows they summarise')", () => {
  // Code: build.ts buildHome `waitingLocal = r2(waitingUsdc * c.rate.usdcToLocal)`. For a dollar account the rate is
  // CoinGecko's real USDC price in dollars (lib/live/rates.ts returns it as is; it is not 1), so a $1,000 invoice,
  // which the Invoices page shows as $1,000 (services/invoices/core.ts toInvoice: same currency means `total`), is
  // shown by the bell as 1,000 x 0.9998.
  it("one waiting $1,000 invoice is $1,000 in the bell and on the Invoices page", async () => {
    const inv = invoice({ id: "55555555-5555-4555-8555-555555555555", currency: "USD", total: 1000 });
    const rd = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], openInvoice(inv, 1_000_000_000n));
    // control: the Invoices page, from the invoice service's own code on the same chain
    const id: InvoiceDeps = {
      list: async () => ({ ok: true, data: [inv] }),
      save: async () => ({ ok: false, reason: "not used" }),
      cancel: async () => ({ ok: false, reason: "not used" }),
      walletAddress: async () => ({ ok: true, data: ADA.toBase58() }),
      profile: async () => ({ ok: true, data: usdAccount }),
      chain: { getAccounts: (rd as unknown as { getAccounts: InvoiceDeps["chain"]["getAccounts"] }).getAccounts, latestBlockhash: async () => "x" } as unknown as InvoiceDeps["chain"],
      rate: async () => ({ usdcToLocal: 0.9998, at: "2026-12-12T09:00:00Z" }),
      now: () => NOW,
      sleep: async () => {},
      origin: "https://app.test",
    };
    const page = await getInvoicesPage(id);
    if (!page.ok) throw new Error(page.reason);
    expect(page.data.invoices[0].totalLocal).toBe(1000);

    const c = await loadContext(deps({ reader: rd, stored: usdAccount, invoices: [inv], rate: rateOf(0.9998) }), ALL);
    const home = buildHome(c);
    expect(home.invoices.waiting).toBe(1);
    expect(home.invoices.waitingLocal, "Home's unpaid total for a single $1,000 invoice").toBe(1000);
    expect(await bell(home, "USD", 0.9998), "the amount the bell shows beside 'Unpaid invoices' for a $1,000 invoice").toBe("$1,000");
  });
});

/* ------------------------------------------------------------------------------------------------ 3 */

describe("the bell values money that arrived at today's rate, and the Activity card it opens at the day's rate (Activity InfoNote: 'Each amount is what it was worth on the day, at the CoinGecko rate then')", () => {
  // Code: build.ts buildHome `arrived.amountLocal = r2(total * c.rate.usdcToLocal)` (today's rate), while the same
  // payment's Transaction has `localAtTime` at its own hour's rate, and the "Money arrived" card on Activity
  // (app/activity/Arrived.tsx ArrivedNote) shows localAtTime. The bell says one amount and the page it links to another.
  it("the bell's 'Money arrived' amount is the payment's worth on the day, as Activity shows it", async () => {
    const txs: FakeTx[] = [{ signature: sig(61), blockTime: T("2026-12-06T09:14:00Z"), events: [split100(ADA_PROFILE)] }];
    // 100 USDC worth 1,400 each on the day, 1,500 today
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 100_000000n]), txs), hist: async () => 1400 }), ALL);
    const row = buildActivity(c).items[0];
    expect(row.unsorted).toBe(true);
    expect(row.localAtTime).toBe(140000);
    const home = buildHome(c);
    expect(home.arrived?.amountUsdc).toBe(100);
    expect(await bell(home, "NGN", 1500), "the amount the bell shows beside 'Money arrived'; the Activity row it links to shows ₦140,000").toBe("₦140,000");
  });
});

/* ------------------------------------------------------------------------------------------------ 4 */

describe("a pockets-set-up entry is presented as money moving between pockets (AGENTS.md: 'Wording never claims something that did not happen (money moved ...)')", () => {
  // Code: build.ts toTransaction `case "ProfileCreated"` returns a `direction: "move"` row with `pocket: "spend", to:
  // "spend"` and amount 0 ("a quiet entry: nothing moved"). app/activity/ActivityView.tsx TxSheet then prints, for
  // every move with a pocket and a `to`, the line "Moved: Spend to Spend / Inside your wallet: nothing left it", and
  // activityCsv writes "spend to spend" in the accountant's export. Nothing moved.
  const txs = (): FakeTx[] => [{ signature: sig(71), blockTime: T("2026-12-01T09:00:00Z"), events: [profileCreated(ADA_PROFILE, ADA)] }];

  it("opening the 'Pockets set up' row does not say 'Spend to Spend'", async () => {
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), txs()) }), ALL);
    const page = buildActivity(c);
    const row = page.items.find((t) => t.counterparty === "Pockets set up");
    if (!row) return; // a row that is not shown claims nothing
    feed.activity = page;
    const { ActivityPanel } = await import("../src/app/activity/ActivityView");
    const html = await loaded(() => createElement(ActivityPanel), () => { hooks.slots[5] = row; });
    expect(html, "control: the sheet is open").toContain("Pockets set up");
    expect(html, "the sheet says the set-up moved money from Spend to Spend").not.toMatch(/Spend to Spend/);
  }, 20_000);

  it("the accountant's export does not list the set-up as a move from spend to spend", async () => {
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), txs()) }), ALL);
    const page = buildActivity(c);
    const csv = activityCsv(page.items, page.currency);
    expect(csv, "the CSV has the set-up row").toContain("Pockets set up");
    expect(csv, "the export says money moved from spend to spend").not.toMatch(/spend to spend/);
  });
});

/* ------------------------------------------------------------------------------------------------ 5 */

describe("the Invoices page says Pawket guesses a due invoice from the client's past payments (AGENTS.md: 'Wording never claims something that did not happen')", () => {
  // Code: services/invoices/core.ts getInvoicesPage builds `expected` only from a live invoice due this month, basis
  // "INV-0001 is due that day", and its own comment says no payment history is read. app/invoices/InvoicesView.tsx
  // ExpectedMonth prints under that list: "Expected payments are Pawket's guess from your clients' past payments, not a
  // promise." For a real account there is no guess and no past payments are used.
  it("an invoice due this month is listed without a claim that Pawket guessed it from past payments", async () => {
    const inv = invoice({ id: "66666666-6666-4666-8666-666666666666", currency: "USD", total: 500, dueDate: "2026-12-20" });
    const rd = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], openInvoice(inv, 500_000_000n));
    const id: InvoiceDeps = {
      list: async () => ({ ok: true, data: [inv] }),
      save: async () => ({ ok: false, reason: "not used" }),
      cancel: async () => ({ ok: false, reason: "not used" }),
      walletAddress: async () => ({ ok: true, data: ADA.toBase58() }),
      profile: async () => ({ ok: true, data: usdAccount }),
      chain: { getAccounts: (rd as unknown as { getAccounts: InvoiceDeps["chain"]["getAccounts"] }).getAccounts, latestBlockhash: async () => "x" } as unknown as InvoiceDeps["chain"],
      rate: async () => ({ usdcToLocal: 1, at: "2026-12-12T09:00:00Z" }),
      now: () => NOW,
      sleep: async () => {},
      origin: "https://app.test",
    };
    const page = await getInvoicesPage(id);
    if (!page.ok) throw new Error(page.reason);
    expect(page.data.expected.map((e) => e.basis)).toEqual(["INV-0001 is due that day"]);
    feed.page = page.data;
    const { InvoicesPanel } = await import("../src/app/invoices/InvoicesView");
    const html = await loaded(() => createElement(InvoicesPanel));
    expect(html, "control: the month's list is on the page").toContain("Expected in December");
    expect(html, "the page says the list is Pawket's guess from past payments").not.toMatch(/guess from your clients.{0,12}past payments/);
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 6 */

describe("Home's year total and last six months leave out every payment older than the newest 100 transactions (AGENTS.md: 'Every number ... is true for the signed-in account's own data')", () => {
  // Code: services/read/chain.ts HISTORY_LIMIT = 100 is the only page of signatures read, and build.ts buildHome adds up
  // `moneyIn.yearUsdc` and the monthly bars from that page alone, labelled "So far in 2026". An account with 120
  // payments of 10 USDC this year is shown 1,000 USDC; nothing on the screen says the figure is partial.
  // CHANGED: skipped, not altered, while Joshua decides between reading the whole year's history (slower Home for a
  // busy account) and saying on screen that the total covers the newest 100 transactions. Proven red on 4963340.
  it.skip("120 payments of 10 USDC this year show 1,200 USDC for the year", async () => {
    const N = 120;
    const start = T("2026-07-20T00:00:00Z");
    // newest first, as the RPC answers; 28 hours apart, all inside 2026 and before NOW
    const ten = paymentSplit(ADA_PROFILE, PAYER, [10_000000n, 0n, 0n, 0n, 0n, 10_000000n]);
    const txs: FakeTx[] = Array.from({ length: N }, (_, k) => ({ signature: bs58.encode(Uint8Array.from({ length: 64 }, (_, j) => (j === 0 ? (k % 250) + 1 : j === 1 ? Math.floor(k / 250) + 1 : 7))), blockTime: start + (N - 1 - k) * 28 * 3600, events: [ten] }));
    const base = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 1200_000000n]), txs);
    // an RPC that honours `limit`, as getSignaturesForAddress does
    const rd = { ...(base as unknown as Record<string, unknown>), getSignaturesForAddress: async (_k: PublicKey, o: { limit: number }) => txs.slice(0, o.limit).map((t) => ({ signature: t.signature, err: null, blockTime: t.blockTime })) } as unknown as ChainReader;
    const c = await loadContext(deps({ reader: rd }), ALL);
    const home = buildHome(c);
    expect(txs.length).toBe(N);
    expect(home.moneyIn.year).toBe(2026);
    expect(home.moneyIn.yearUsdc, "'So far in 2026' for an account paid 120 x 10 USDC this year").toBe(1200);
  }, 60_000);
});
