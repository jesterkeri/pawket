// The invoice service's logic, with every outside thing (database, chain, rates, wallet) passed in, so tests
// can fake them. actions.ts wires the real ones; client.ts is the browser half that signs.
//
// ORDER OF WRITES (the reason this file exists in this shape). An invoice is payable only when BOTH the database
// says "waiting" AND the chain account is open. The pay routes refuse unless both agree, so every crash point below
// leaves an invoice that is simply not payable yet, never one that looks payable and is not:
//
//   send:   1. keep a draft row (or leave a waiting one as it is)   2. owner signs open_invoice / set_invoice_amount
//           3. read the chain, and only if the account is open at the right amount, mark the row "waiting".
//           A crash after 2: chain open, row still draft. The public pay page says "missing" for a draft, so nobody
//           can pay it through Pawket; sending again finds the open account, skips step 2 and does step 3.
//   cancel: 1. owner signs cancel_invoice   2. read the chain, and only if it is cancelled, mark the row cancelled.
//           A crash after 1: chain cancelled, row waiting. The pay routes read the chain and refuse; the list shows it
//           cancelled (the chain wins); cancelling again finds it done and does step 2.
//   The row is never "cancelled" while the chain account is open (someone could still pay it straight on chain),
//   and never "waiting" while the chain has no open account.
import { PublicKey } from "@solana/web3.js";
import { decodeInvoice, INVOICE_CANCELLED, INVOICE_OPEN, INVOICE_PAID, invoicePda, PROGRAM_ID, profilePda } from "@pawket/pockets-client";
import type { CurrencyCode, ExpectedPayment, Invoice, InvoiceInput, InvoicesPage } from "@/lib/mock";
import type { ChainReader } from "@/lib/pay/chain";
import { onchainInvoiceId } from "@/lib/pay/invoice-id";
import type { StoredInvoice } from "@/lib/data/invoices";
import type { StoredProfile } from "@/lib/data/profile";
import type { Result } from "@/lib/data/shared";

export type Rate = { usdcToLocal: number; at: string };

export type Deps = {
  list(): Promise<Result<StoredInvoice[]>>;
  /** lib/data/invoices saveInvoice: validates; send true makes the row waiting. */
  save(input: InvoiceInput): Promise<Result<StoredInvoice>>;
  /** lib/data/invoices cancelInvoice. */
  cancel(id: string): Promise<Result<{ id: string }>>;
  walletAddress(): Promise<Result<string | null>>;
  profile(): Promise<Result<StoredProfile | null>>;
  chain: ChainReader;
  /** The price of one USDC in `currency`, or null when it cannot be had right now. */
  rate(currency: CurrencyCode): Promise<Rate | null>;
  now(): Date;
  sleep(ms: number): Promise<void>;
  /** The app's own address, for the Blink link. */
  origin: string;
};

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

export const REASON = {
  chain: "We couldn't check the network right now. Try again in a moment.",
  rates: "We couldn't get today's exchange rate. Try again in a moment.",
  noWallet: "Create your wallet first, then you can send invoices.",
  notSetUp: "Your Pawket account isn't ready to take payments yet. Finish setting up your wallet first.",
  paid: "This invoice has already been paid, so it can't be changed.",
  cancelled: "This invoice was cancelled, so it can't be changed.",
  missing: "We couldn't find that invoice.",
  zero: "An invoice needs a total above zero.",
  unconfirmed: "We couldn't confirm it on the network yet. Try again in a moment. Nothing is charged twice.",
  profile: "Finish setting up your profile first.",
} as const;

/* ------------------------------------------------------------------ chain */

export type ChainState = { kind: "none" } | { kind: "open" | "paid" | "cancelled"; amount: bigint };

class ChainUnreadable extends Error {}

/** What the chain says about each invoice id, in one read. Anything it cannot read in full is an error, never "none". */
export async function readInvoices(chain: ChainReader, owner: PublicKey, ids: string[]): Promise<{ profileExists: boolean; states: Map<string, ChainState> }> {
  const profile = profilePda(owner)[0];
  const addrs = ids.map((id) => invoicePda(profile, onchainInvoiceId(id))[0]);
  const accts = await chain.getAccounts([profile, ...addrs]);
  const states = new Map<string, ChainState>();
  ids.forEach((id, i) => {
    const a = accts[i + 1];
    if (!a) return void states.set(id, { kind: "none" });
    if (!a.owner.equals(PROGRAM_ID)) throw new ChainUnreadable();
    const inv = decodeInvoice(a.data);
    const kind = inv.status === INVOICE_OPEN ? "open" : inv.status === INVOICE_PAID ? "paid" : inv.status === INVOICE_CANCELLED ? "cancelled" : null;
    if (!kind || !inv.profile.equals(profile)) throw new ChainUnreadable();
    states.set(id, { kind, amount: inv.amount });
  });
  const p = accts[0];
  return { profileExists: !!p && p.owner.equals(PROGRAM_ID), states };
}

/** Runs a chain read; any failure becomes the plain reason (an RPC error can carry the node's address, so it is never passed on). */
async function guard<T>(f: () => Promise<T>): Promise<T | Fail> {
  try {
    return await f();
  } catch {
    return fail(REASON.chain);
  }
}
const failed = (x: unknown): x is Fail => !!x && typeof x === "object" && (x as Fail).ok === false && typeof (x as Fail).reason === "string";

/* ------------------------------------------------------------------ money */

/** USD invoices are paid 1:1. Others are priced at today's rate, to the cent, and that quote is what goes on chain. */
export async function quoteBase(d: Deps, currency: CurrencyCode, total: number): Promise<Result<bigint>> {
  let usdc = total;
  if (currency !== "USD") {
    const r = await d.rate(currency);
    if (!r) return fail(REASON.rates);
    usdc = total / r.usdcToLocal;
  }
  const c = Math.round(usdc * 100);
  if (!Number.isSafeInteger(c) || c <= 0) return fail(REASON.zero);
  return { ok: true, data: BigInt(c) * 10_000n };
}

const sum = (lines: InvoiceInput["lineItems"]) => Math.round(lines.reduce((s, l) => s + l.qty * l.unitPrice, 0) * 100) / 100;

function check(input: InvoiceInput): string | null {
  if (!input.client.name.trim()) return "Add the client's name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.client.email.trim())) return "That email doesn't look right.";
  if (input.lineItems.length === 0) return "Add at least one line to the invoice.";
  if (input.lineItems.some((l) => !l.label.trim() || !(l.qty > 0) || !(l.unitPrice >= 0) || !Number.isFinite(l.qty * l.unitPrice))) return "Each line needs a name, a quantity above zero and a price of zero or more.";
  if (typeof input.dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) || Number.isNaN(Date.parse(input.dueDate))) return "Choose a due date.";
  return null;
}

/** Only the fields the service uses: the sheet passes a whole Invoice, with extras, as the input. */
const clean = (i: InvoiceInput): InvoiceInput => ({
  id: i.id,
  client: { name: String(i.client?.name ?? ""), email: String(i.client?.email ?? "") },
  lineItems: (i.lineItems ?? []).map((l) => ({ label: l.label, qty: l.qty, unitPrice: l.unitPrice })),
  currency: i.currency,
  dueDate: i.dueDate,
  note: i.note,
  reminders: !!i.reminders,
  send: !!i.send,
});

/* ------------------------------------------------------------------ reading */

const today = (d: Deps) => d.now().toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

type Ctx = { profile: StoredProfile; rates: Map<CurrencyCode, Rate>; rate: Rate; chain: Map<string, ChainState> };

function toInvoice(d: Deps, s: StoredInvoice, c: Ctx): Invoice {
  const st = c.chain.get(s.id) ?? { kind: "none" as const };
  let status: Invoice["status"];
  if (s.status === "cancelled") status = "cancelled";
  else if (s.status === "draft") status = "draft";
  else if (st.kind === "paid") status = "paid";
  else if (st.kind === "cancelled") status = "cancelled";
  // Marked waiting but no open account on chain: it is not live, so it is shown as a draft to be sent again.
  else if (st.kind === "none") status = "draft";
  else status = s.dueDate < today(d) ? "overdue" : "waiting";

  // The chain's amount is what the client really pays once the invoice is on chain; before that, today's quote.
  let quoteUsdc: number;
  if (st.kind !== "none" && s.status === "waiting") quoteUsdc = Number(st.amount) / 1e6;
  else if (s.currency === "USD") quoteUsdc = s.total;
  else {
    const r = c.rates.get(s.currency);
    quoteUsdc = r ? r2(s.total / r.usdcToLocal) : 0;
  }
  const local = s.currency === c.profile.currency ? s.total : r2(quoteUsdc * c.rate.usdcToLocal);
  return {
    id: s.id,
    number: s.number,
    client: s.client,
    lineItems: s.lineItems,
    currency: s.currency,
    total: s.total,
    totalLocal: local,
    quoteUsdc,
    // No expiry exists: the quote is the on-chain amount. Empty, as the pay page's own copy of this type does.
    quoteExpiresAt: "",
    // the database keeps a timestamp; the screens show the day
    issuedAt: s.issuedAt ? s.issuedAt.slice(0, 10) : "",
    dueDate: s.dueDate,
    status,
    ...(s.note ? { note: s.note } : {}),
    reminders: s.reminders,
    ...(s.lastReminderAt ? { lastReminderAt: s.lastReminderAt } : {}),
    payLink: `/pay/${s.id}`,
    blinkUrl: `https://dial.to/?action=solana-action:${d.origin}/api/actions/pay/${s.id}&cluster=devnet`,
    qrData: `/pay/${s.id}`,
  };
}

async function context(d: Deps, stored: StoredInvoice[]): Promise<Result<Ctx>> {
  const p = await d.profile();
  if (!p.ok) return p;
  if (!p.data) return fail(REASON.profile);
  const rates = new Map<CurrencyCode, Rate>();
  for (const cur of new Set<CurrencyCode>([p.data.currency, ...stored.map((s) => s.currency)])) {
    if (cur === "USD" && cur !== p.data.currency) continue;
    const r = await d.rate(cur);
    // A rate for the user's own currency, or for an invoice priced in another one, is never made up.
    if (!r) return fail(REASON.rates);
    rates.set(cur, r);
  }
  const live = stored.filter((s) => s.status === "waiting");
  let chain = new Map<string, ChainState>();
  if (live.length) {
    const w = await d.walletAddress();
    if (!w.ok) return w;
    if (!w.data) return fail(REASON.noWallet);
    const read = await guard(() => readInvoices(d.chain, new PublicKey(w.data!), live.map((s) => s.id)));
    if (failed(read)) return read;
    chain = read.states;
  }
  return { ok: true, data: { profile: p.data, rates, rate: rates.get(p.data.currency)!, chain } };
}

export async function getInvoicesPage(d: Deps): Promise<Result<InvoicesPage>> {
  const l = await d.list();
  if (!l.ok) return l;
  const c = await context(d, l.data);
  if (!c.ok) return c;
  const invoices = l.data.map((s) => toInvoice(d, s, c.data));
  const month = today(d).slice(0, 7);
  // Only what real data supports: a live invoice due this month. "Received" needs the paid date and "expected" needs
  // a payment history; neither exists yet, so those are never invented.
  const expected: ExpectedPayment[] = invoices
    .filter((i) => (i.status === "waiting" || i.status === "overdue") && i.dueDate.startsWith(month))
    .map((i) => {
      const s = l.data.find((x) => x.id === i.id)!;
      return { id: `exp_${i.id}`, client: i.client.name, day: i.dueDate, amountUsdc: i.quoteUsdc, amountLocal: i.totalLocal, status: "invoiced" as const, basis: `${s.number} is due that day`, invoiceId: i.id };
    })
    .sort((a, b) => a.day.localeCompare(b.day));
  return { ok: true, data: { currency: c.data.profile.currency, rate: { usdcToLocal: c.data.rate.usdcToLocal, source: "CoinGecko", at: c.data.rate.at }, invoices, month, expected } };
}

export async function getInvoiceById(d: Deps, id: string): Promise<Result<Invoice | null>> {
  const l = await d.list();
  if (!l.ok) return l;
  const one = l.data.filter((s) => s.id === id);
  if (!one.length) return { ok: true, data: null };
  const c = await context(d, one);
  if (!c.ok) return c;
  return { ok: true, data: toInvoice(d, one[0], c.data) };
}

/* ------------------------------------------------------------------ send */

/** `idBytes` is the on-chain id (onchainInvoiceId), worked out here so the browser never has its own copy of the mapping. */
export type SendPlan = { id: string; idBytes: number[]; owner: string; amount: string; op: "open" | "reprice" | "none" };
/** What the browser does next: nothing (a draft was saved), or sign what the plan says. */
export type Begin = { kind: "saved"; invoice: Invoice } | { kind: "sign"; plan: SendPlan };

async function ownerOf(d: Deps): Promise<Result<string>> {
  const w = await d.walletAddress();
  if (!w.ok) return w;
  return w.data ? { ok: true, data: w.data } : fail(REASON.noWallet);
}

const same = (a: StoredInvoice, i: InvoiceInput) =>
  a.client.name === i.client.name.trim() && a.client.email === i.client.email.trim() && a.currency === i.currency && a.dueDate === i.dueDate &&
  (a.note ?? "") === (i.note?.trim() ?? "") && a.reminders === i.reminders && JSON.stringify(a.lineItems) === JSON.stringify(i.lineItems);

async function shown(d: Deps, id: string, what: "invoice" | "draft"): Promise<Result<Invoice>> {
  const s = await getInvoiceById(d, id);
  if (!s.ok || !s.data) return fail(`Your ${what} was saved, but we couldn't load it just now. Refresh the page to see it.`);
  return { ok: true, data: s.data };
}

/**
 * Step 1 of every save. A draft stays a draft (no chain). A send, or an edit of an invoice that is already live,
 * keeps its row as it is and returns what the owner must sign. Writes nothing to the chain.
 */
export async function begin(d: Deps, raw: InvoiceInput): Promise<Result<Begin>> {
  const input = clean(raw);
  const bad = check(input);
  if (bad) return fail(bad);
  const l = await d.list();
  if (!l.ok) return l;
  let row = input.id ? l.data.find((s) => s.id === input.id) : undefined;
  if (input.id && !row) return fail(REASON.missing);
  if (row?.status === "cancelled") return fail(REASON.cancelled);

  // An edit of an invoice that is already waiting stays live: its chain amount has to follow.
  const sending = input.send || row?.status === "waiting";
  if (!sending) {
    const saved = await d.save({ ...input, send: false });
    if (!saved.ok) return saved;
    const s = await shown(d, saved.data.id, "draft");
    return s.ok ? { ok: true, data: { kind: "saved", invoice: s.data } } : s;
  }

  const o = await ownerOf(d);
  if (!o.ok) return o;
  // A send that failed after its draft was saved leaves a draft with these same details: reuse it, never a twin.
  if (!row) row = l.data.find((s) => s.status === "draft" && same(s, input));
  const amount = await quoteBase(d, input.currency, sum(input.lineItems));
  if (!amount.ok) return amount;

  const read = await guard(() => readInvoices(d.chain, new PublicKey(o.data), row ? [row.id] : []));
  if (failed(read)) return read;
  if (!read.profileExists) return fail(REASON.notSetUp);
  const state = (row && read.states.get(row.id)) || { kind: "none" as const };
  if (state.kind === "paid") return fail(REASON.paid);
  if (state.kind === "cancelled") return fail(REASON.cancelled);

  let id = row?.id;
  // A new or draft invoice is saved as a draft first (so it has its id). A waiting one is left alone until the chain is done.
  if (!row || row.status === "draft") {
    const saved = await d.save({ ...input, id, send: false });
    if (!saved.ok) return saved;
    id = saved.data.id;
  }
  const op = state.kind === "none" ? "open" : state.amount !== amount.data ? "reprice" : "none";
  return { ok: true, data: { kind: "sign", plan: { id: id!, idBytes: [...onchainInvoiceId(id!)], owner: o.data, amount: amount.data.toString(), op } } };
}

/** Step 3 of send: the chain must show the invoice open at the right amount, and only then the row becomes waiting. */
export async function finishSend(d: Deps, raw: InvoiceInput & { id: string }): Promise<Result<Invoice>> {
  const input = clean(raw);
  const bad = check(input);
  if (bad) return fail(bad);
  if (!input.id) return fail(REASON.missing);
  const o = await ownerOf(d);
  if (!o.ok) return o;
  const want = await quoteBase(d, input.currency, sum(input.lineItems));
  if (!want.ok) return want;
  for (let tries = 0; ; tries++) {
    const read = await guard(() => readInvoices(d.chain, new PublicKey(o.data), [input.id!]));
    if (failed(read)) return read;
    const st = read.states.get(input.id!) ?? { kind: "none" as const };
    if (st.kind === "paid") return fail(REASON.paid);
    if (st.kind === "cancelled") return fail(REASON.cancelled);
    // A dollar invoice must match to the cent. A local-currency one was priced at the rate when it was opened, and
    // the chain's amount stands.
    if (st.kind === "open" && (input.currency !== "USD" || st.amount === want.data)) break;
    if (tries >= 3) return fail(REASON.unconfirmed);
    await d.sleep(1500);
  }
  const saved = await d.save({ ...input, send: true });
  if (!saved.ok) return saved;
  return shown(d, saved.data.id, "invoice");
}

/* ------------------------------------------------------------------ cancel */

export type CancelPlan = { owner: string; idBytes: number[]; needsSignature: boolean };

export async function prepareCancel(d: Deps, id: string): Promise<Result<CancelPlan>> {
  const l = await d.list();
  if (!l.ok) return l;
  const row = l.data.find((s) => s.id === id);
  if (!row) return fail(REASON.missing);
  const o = await ownerOf(d);
  // A draft that was never on chain needs no wallet and no signature.
  if (!o.ok) return row.status === "draft" ? { ok: true, data: { owner: "", idBytes: [], needsSignature: false } } : o;
  const read = await guard(() => readInvoices(d.chain, new PublicKey(o.data), [id]));
  if (failed(read)) return read;
  const st = read.states.get(id)!;
  if (st.kind === "paid") return fail("This invoice has already been paid, so it can't be cancelled.");
  return { ok: true, data: { owner: o.data, idBytes: [...onchainInvoiceId(id)], needsSignature: st.kind === "open" } };
}

/** The row is cancelled only once the chain no longer has it open (or never had it). */
export async function finishCancel(d: Deps, id: string): Promise<Result<{ id: string }>> {
  const l = await d.list();
  if (!l.ok) return l;
  const row = l.data.find((s) => s.id === id);
  if (!row) return fail(REASON.missing);
  if (row.status === "cancelled") return { ok: true, data: { id } };
  const o = await ownerOf(d);
  if (!o.ok) return row.status === "draft" ? d.cancel(id) : o;
  for (let tries = 0; ; tries++) {
    const read = await guard(() => readInvoices(d.chain, new PublicKey(o.data), [id]));
    if (failed(read)) return read;
    const st = read.states.get(id)!;
    if (st.kind === "paid") return fail("This invoice was paid before it could be cancelled.");
    if (st.kind !== "open") break;
    if (tries >= 3) return fail("We couldn't confirm the cancellation yet. The pay link may still work. Try again in a moment.");
    await d.sleep(1500);
  }
  return d.cancel(id);
}
