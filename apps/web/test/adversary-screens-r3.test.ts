// Adversary round 3 on the signed-in screens reading real data (commit ca6a791). Spec: src/lib/demo/AGENTS.md, "After
// signing in" and "Every answer is plain English that is true for the person's situation"; apps/web/AGENTS.md.
// Fixtures are built with the repo's own byte layouts (the same encoders as adversary-screens-r2.test.ts), no sample data.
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

/* ------------------------------------------------------------------------------------------------ 1 */

describe("a payment's sheet says money the pockets already hold is not in them (AGENTS.md: 'Every answer is plain English that is true for the person's situation')", () => {
  // Code: app/activity/ActivityView.tsx TxSheet, `t.unsorted` block: "Not in your pockets yet. It came straight to your
  // address without an invoice, so Pawket waits for you to say what it was." build.ts marks every PaymentSplit with no
  // invoice `unsorted`, but a PaymentSplit is the pockets program having already shared the payment (the event carries
  // each pocket's part, and the same sheet lists them under "Where it went"). Round 2 fixed the same sentence in Arrived.tsx
  // (the bell card and the sort sheet) and left this copy of it in the sheet a row opens.
  it("tapping an unsorted payment that is already in Spend does not say it is not in the pockets", async () => {
    const txs: FakeTx[] = [{ signature: sig(11), blockTime: T("2026-12-06T09:14:00Z"), events: [split100(ADA_PROFILE)] }];
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 100_000000n]), txs) }), ALL);
    // control: the chain profile counts it in Spend, and the transaction carries the pockets' parts
    expect(buildHome(c).availableUsdc).toBe(100);
    const page = buildActivity(c);
    expect(page.items[0].unsorted).toBe(true);
    expect(page.items[0].split).toEqual({ spend: 100 });
    feed.activity = page;
    const { ActivityPanel } = await import("../src/app/activity/ActivityView");
    // the person taps the row: ActivityPanel's `open` state (its 6th useState: attempt, data, error, dir, pocket, open)
    const html = await loaded(() => createElement(ActivityPanel), () => { hooks.slots[5] = page.items[0]; });
    // control: the sheet is open, and it lists where the money went
    expect(html).toContain("Where it went");
    expect(html, "the sheet says the payment is not in the pockets that it lists the money as sitting in").not.toMatch(/not in your pockets yet/i);
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 2 */

describe("Home's Received tab says nothing was received when the account was paid (AGENTS.md: 'Wording never claims ... or denies something that did [happen]')", () => {
  // Code: build.ts buildHome `recentActivity: money_.slice(0, 5)` takes the five newest money events of either
  // direction, and components/home/RecentActivity.tsx opens on the "Received" tab, which says "Nothing received yet.
  // Payments from your clients show up here." when none of those five is a payment. An account paid 100 USDC and then
  // sending five withdrawals is told it has received nothing.
  it("an account that was paid and then sent five times is not told 'Nothing received yet'", async () => {
    const txs: FakeTx[] = [
      ...[1, 2, 3, 4, 5].map((n) => ({ signature: sig(40 + n), blockTime: T(`2026-12-10T1${n}:00:00Z`), events: [withdrawn(ADA_PROFILE, 4, PAYER, 10_000000n)] })),
      { signature: sig(40), blockTime: T("2026-12-06T09:14:00Z"), events: [split100(ADA_PROFILE)] },
    ];
    // newest first, as the RPC answers
    txs.sort((a, b) => b.blockTime - a.blockTime);
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 50_000000n]), txs) }), ALL);
    const home = buildHome(c);
    // control: the payment is in this month's money in, so the account did receive money
    // CHANGED: the year total was removed (Joshua, 14 Dec); same control, this month
    expect(home.moneyIn.thisMonthUsdc).toBe(100);
    const { RecentActivity } = await import("../src/components/home/RecentActivity");
    reset();
    const html = renderToStaticMarkup(createElement(RecentActivity, { items: home.recentActivity, currency: "NGN" }));
    expect(html).toContain("Recent activity");
    expect(html, "Home tells an account that was paid that nothing was received").not.toMatch(/Nothing received yet/);
  }, 20_000);
});

/* ------------------------------------------------------------------------------------------------ 3 */

describe("the bell rounds an invoice total to a whole unit (AGENTS.md: 'Rounding never ... misstates it')", () => {
  // Code: components/home/Notifications.tsx `value: fmt.short(Math.round(d.invoices.waitingLocal))`. fmt.short already
  // shows two decimals when there are any (lib/format.ts moneyShort), so the Math.round only changes the figure: one
  // waiting $750.50 invoice is shown to the person as $751, and one waiting $0.40 invoice as $0.
  it("one waiting 750.50 dollar invoice shows as $750.50, not $751", async () => {
    const inv: StoredInvoice = {
      id: "11111111-1111-4111-8111-111111111111", number: "INV-0001", client: { name: "Halden Studio", email: "pay@halden.example" }, lineItems: [{ label: "Logo", qty: 1, unitPrice: 750.5 }],
      currency: "USD", total: 750.5, dueDate: "2099-12-15", issuedAt: "2026-12-01T10:00:00Z", status: "waiting", note: null, reminders: false, lastReminderAt: null,
    };
    // CHANGED (setup only): the account has a pockets profile and the invoice is open on chain. The adversary's setup had
    // no profile, where no invoice can be open on chain (the invoice list shows such a row as a draft), so Home now
    // rightly counts it as not waiting; the rounding under test needs an invoice that really is waiting.
    const acct = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
    acct.set(INVOICE_DISCRIMINATOR, 0);
    acct.set(ADA_PROFILE.toBytes(), 8);
    acct.set(onchainInvoiceId(inv.id), 40);
    new DataView(acct.buffer).setBigUint64(56, 750_500_000n, true);
    acct[64] = INVOICE_OPEN;
    const extra = new Map<string, Acct>([[invoicePda(ADA_PROFILE, onchainInvoiceId(inv.id))[0].toBase58(), { owner: PROGRAM_ID, data: acct }]]);
    const rate: Deps["rate"] = async () => ({ ok: true, data: { usdcToLocal: 1, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } });
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], extra), stored: usdAccount, invoices: [inv], rate }), ALL);
    const home = buildHome(c);
    // control: Home counts the one invoice at exactly 750.5
    expect(home.invoices.waiting).toBe(1);
    expect(home.invoices.waitingLocal).toBe(750.5);
    const { Notifications } = await import("../src/components/home/Notifications");
    const { MoneyProvider } = await import("../src/components/ui/money");
    reset();
    const html = renderToStaticMarkup(createElement(MoneyProvider, { currency: "USD", rate: 1 } as never /* CHANGED: type only, children come as the argument below */, createElement(Notifications, { data: home })));
    expect(html).toContain("Unpaid invoices");
    expect(html, "the bell shows the unpaid total rounded to a whole dollar").toContain("$750.50");
  });
});

/* ------------------------------------------------------------------------------------------------ 4 */

describe("Home and the bell count an invoice as waiting that the chain says is cancelled (src/lib/services/invoices/core.ts header: 'A crash after 1: chain cancelled, row waiting ... the list shows it cancelled (the chain wins)')", () => {
  // Code: build.ts buildHome counts `c.invoices` whose database status is "waiting" and that have no PaymentSplit in the
  // newest 100 transactions. It never reads the invoice's chain account. A row left "waiting" after cancel_invoice
  // succeeded (the documented crash point) is shown "cancelled" on Invoices and cannot be paid, but Home says "1 waiting"
  // with its amount as money to expect, and the bell says "Unpaid invoices".
  it("a waiting row whose chain account is cancelled is not counted as an unpaid invoice", async () => {
    const ID = "33333333-3333-4333-8333-333333333333";
    const inv: StoredInvoice = {
      id: ID, number: "INV-0003", client: { name: "Halden Studio", email: "pay@halden.example" }, lineItems: [{ label: "Logo", qty: 1, unitPrice: 750 }],
      currency: "USD", total: 750, dueDate: "2099-12-15", issuedAt: "2026-12-01T10:00:00Z", status: "waiting", note: null, reminders: false, lastReminderAt: null,
    };
    const acct = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
    acct.set(INVOICE_DISCRIMINATOR, 0);
    acct.set(ADA_PROFILE.toBytes(), 8);
    acct.set(onchainInvoiceId(ID), 40);
    new DataView(acct.buffer).setBigUint64(56, 750_000_000n, true);
    acct[64] = INVOICE_CANCELLED;
    const extra = new Map<string, Acct>([[invoicePda(ADA_PROFILE, onchainInvoiceId(ID))[0].toBase58(), { owner: PROGRAM_ID, data: acct }]]);
    const rd = reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 0n]), [], extra);

    // control: the Invoices page, from the invoice service's own code on the same chain, says cancelled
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
    expect(page.data.invoices.map((i) => i.status)).toEqual(["cancelled"]);

    const rate: Deps["rate"] = async () => ({ ok: true, data: { usdcToLocal: 1, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" } });
    const c = await loadContext(deps({ reader: rd, stored: usdAccount, invoices: [inv], rate }), ALL);
    const home = buildHome(c);
    expect(home.invoices.waiting, "Home counts a cancelled invoice as waiting").toBe(0);
    expect(home.invoices.waitingUsdc, "Home expects money from a cancelled invoice").toBe(0);
  });
});

/* ------------------------------------------------------------------------------------------------ 5 */

describe("Activity's month summary prices the month at today's rate while every row is priced at its day's (Activity InfoNote: 'Each amount is what it was worth on the day, at the CoinGecko rate then')", () => {
  // Code: build.ts buildActivity `inLocal: r2(inU * rate)` with rate = today's, but each item's `localAtTime` uses the
  // rate of its own hour. Two 100 USDC payments priced at 1,400 each are two rows of 140,000, under a "Came in" of 300,000.
  it("'Came in' this month equals the sum of the month's rows in the account's currency", async () => {
    const txs: FakeTx[] = [
      { signature: sig(52), blockTime: T("2026-12-04T09:00:00Z"), events: [split100(ADA_PROFILE)] },
      { signature: sig(51), blockTime: T("2026-12-03T09:00:00Z"), events: [split100(ADA_PROFILE)] },
    ];
    const c = await loadContext(deps({ reader: reader(ADA, profileData(ADA, [0n, 0n, 0n, 0n, 200_000000n]), txs), hist: async () => 1400 }), ALL);
    const page = buildActivity(c);
    const rows = page.items.filter((t) => t.direction === "in");
    expect(rows.map((t) => t.localAtTime)).toEqual([140000, 140000]);
    expect(page.month.inUsdc).toBe(200);
    expect(page.month.inLocal, "the summary's 'Came in' is not the sum of the rows below it").toBe(280000);
  });
});
