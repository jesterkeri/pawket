import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import { INVOICE_DISCRIMINATOR, invoicePda, PROGRAM_ID, profilePda } from "@pawket/pockets-client";
import type { StoredInvoice } from "@/lib/data/invoices";
import type { StoredProfile } from "@/lib/data/profile";
import type { InvoiceInput } from "@/lib/mock";
import { begin, finishCancel, finishSend, getInvoiceById, getInvoicesPage, prepareCancel, REASON, type Deps } from "@/lib/services/invoices/core";
import { onchainInvoiceId } from "@/lib/pay/invoice-id";

const owner = Keypair.generate().publicKey;
const profileAddr = profilePda(owner)[0];
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

type Chain = Map<string, { owner: PublicKey; data: Uint8Array }>;
function invoiceAccount(id: string, amount: bigint, status: number) {
  const b = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
  b.set(INVOICE_DISCRIMINATOR, 0);
  b.set(profileAddr.toBytes(), 8);
  b.set(onchainInvoiceId(id), 40);
  new DataView(b.buffer).setBigUint64(56, amount, true);
  b[64] = status;
  return { owner: PROGRAM_ID, data: b };
}
const putChain = (chain: Chain, id: string, amount: bigint, status = 0) => chain.set(invoicePda(profileAddr, onchainInvoiceId(id))[0].toBase58(), invoiceAccount(id, amount, status));

const profile: StoredProfile = { country: "NG", currency: "NGN", displayName: null, city: null, fundingOrder: [], splitShares: null, taxPercentOverride: null, earner: "freelancer", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: false } as unknown as StoredProfile;

const stored = (o: Partial<StoredInvoice> & { id: string }): StoredInvoice => ({
  number: "INV-0001", client: { name: "Halden", email: "a@b.co" }, lineItems: [{ label: "Work", qty: 1, unitPrice: 750 }], currency: "USD", total: 750,
  dueDate: "2026-12-15", issuedAt: null, status: "draft", note: null, reminders: true, lastReminderAt: null, ...o,
});

function world(opts: { rows?: StoredInvoice[]; wallet?: string | null; profileOnChain?: boolean; rate?: number | null; chainDown?: boolean } = {}) {
  const rows = opts.rows ?? [];
  const chain: Chain = new Map();
  if (opts.profileOnChain !== false) chain.set(profileAddr.toBase58(), { owner: PROGRAM_ID, data: new Uint8Array(8) });
  const calls = { saves: [] as InvoiceInput[], cancels: [] as string[] };
  let n = 100;
  const d: Deps = {
    async list() { return { ok: true, data: rows.map((r) => ({ ...r })) }; },
    async save(input) {
      calls.saves.push(input);
      if (input.id) {
        const r = rows.find((x) => x.id === input.id)!;
        Object.assign(r, { client: input.client, lineItems: input.lineItems, currency: input.currency, total: input.lineItems.reduce((s, l) => s + l.qty * l.unitPrice, 0), dueDate: input.dueDate, note: input.note ?? null, reminders: input.reminders });
        if (input.send && r.status === "draft") Object.assign(r, { status: "waiting", issuedAt: "2026-12-12T10:00:00Z" });
        return { ok: true, data: { ...r } };
      }
      const r = stored({ id: `aaaaaaaa-0000-4000-8000-${String(n++).padStart(12, "0")}`, client: input.client, lineItems: input.lineItems, currency: input.currency, total: input.lineItems.reduce((s, l) => s + l.qty * l.unitPrice, 0), dueDate: input.dueDate, note: input.note ?? null, status: input.send ? "waiting" : "draft" });
      rows.push(r);
      return { ok: true, data: { ...r } };
    },
    async cancel(id) { calls.cancels.push(id); rows.find((r) => r.id === id)!.status = "cancelled"; return { ok: true, data: { id } }; },
    async walletAddress() { return { ok: true, data: opts.wallet === undefined ? owner.toBase58() : opts.wallet }; },
    async profile() { return { ok: true, data: profile }; },
    chain: {
      async getAccounts(keys) {
        if (opts.chainDown) throw new Error("https://secret-rpc.example/key123 down");
        return keys.map((k) => chain.get(k.toBase58()) ?? null);
      },
      async latestBlockhash() { return "x"; },
    },
    async rate(c) { return c === "USD" ? { usdcToLocal: 1, at: "t" } : opts.rate === null ? null : { usdcToLocal: opts.rate ?? 1600, at: "2026-12-12T09:00:00Z" }; },
    now: () => new Date("2026-12-12T10:00:00Z"),
    sleep: async () => {},
    origin: "https://app.test",
  };
  return { d, rows, chain, calls };
}

const input = (o: Partial<InvoiceInput> = {}): InvoiceInput => ({
  client: { name: "Halden", email: "a@b.co" }, lineItems: [{ label: "Work", qty: 1, unitPrice: 750 }], currency: "USD", dueDate: "2026-12-15", reminders: true, send: true, ...o,
});
const ok = <T,>(r: { ok: boolean } & Record<string, unknown>): T => { expect(r.ok).toBe(true); return (r as unknown as { data: T }).data; };

describe("reading", () => {
  it("shows waiting, overdue, paid and cancelled from the chain, and a missing account as a draft", async () => {
    const w = world({ rows: [
      stored({ id: ID1, status: "waiting", issuedAt: "x" }),
      stored({ id: ID2, status: "waiting", issuedAt: "x", dueDate: "2026-12-01" }),
      stored({ id: "33333333-3333-4333-8333-333333333333", status: "waiting", issuedAt: "x" }),
      stored({ id: "44444444-4444-4444-8444-444444444444", status: "waiting", issuedAt: "x" }),
      stored({ id: "55555555-5555-4555-8555-555555555555", status: "waiting", issuedAt: "x" }),
    ] });
    putChain(w.chain, ID1, 750_000_000n);
    putChain(w.chain, ID2, 750_000_000n);
    putChain(w.chain, "33333333-3333-4333-8333-333333333333", 750_000_000n, 1);
    putChain(w.chain, "44444444-4444-4444-8444-444444444444", 750_000_000n, 2);
    const page = ok<Awaited<ReturnType<typeof getInvoicesPage>> extends infer R ? (R extends { ok: true; data: infer D } ? D : never) : never>(await getInvoicesPage(w.d));
    expect(page.invoices.map((i) => i.status)).toEqual(["waiting", "overdue", "paid", "cancelled", "draft"]);
    expect(page.invoices[0].payLink).toBe(`/pay/${ID1}`);
    expect(page.invoices[0].blinkUrl).toContain(`https://app.test/api/actions/pay/${ID1}`);
    expect(page.invoices[0].totalLocal).toBe(750 * 1600);
    expect(page.currency).toBe("NGN");
    // only real data: the live invoice due this month; never a made-up received or expected entry
    expect(page.expected.map((e) => [e.status, e.invoiceId])).toEqual([["invoiced", ID2], ["invoiced", ID1]]);
  });

  it("a chain read failure is an error that never shows the node address, not a guess", async () => {
    const w = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })], chainDown: true });
    const r = await getInvoicesPage(w.d);
    expect(r).toEqual({ ok: false, reason: REASON.chain });
  });

  it("no rate means an error, never a made-up number", async () => {
    const w = world({ rows: [stored({ id: ID1 })], rate: null });
    expect(await getInvoicesPage(w.d)).toEqual({ ok: false, reason: REASON.rates });
  });

  it("getInvoice finds one, or null", async () => {
    const w = world({ rows: [stored({ id: ID1 })] });
    expect(ok<{ id: string; status: string }>(await getInvoiceById(w.d, ID1)).status).toBe("draft");
    expect(ok(await getInvoiceById(w.d, ID2))).toBeNull();
  });

  it("a local-currency invoice on chain shows the chain's amount as what the client pays", async () => {
    const w = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x", currency: "NGN", total: 800000 })] });
    putChain(w.chain, ID1, 500_000_000n);
    const inv = ok<{ invoices: { quoteUsdc: number; totalLocal: number }[] }>(await getInvoicesPage(w.d)).invoices[0];
    expect(inv.quoteUsdc).toBe(500);
    expect(inv.totalLocal).toBe(800000);
  });
});

describe("send order", () => {
  it("a draft save never touches the chain or needs a wallet", async () => {
    const w = world({ wallet: null });
    const b = ok<{ kind: string }>(await begin(w.d, input({ send: false })));
    expect(b.kind).toBe("saved");
    expect(w.rows[0].status).toBe("draft");
  });

  it("send: saves a draft, plans open, and the row only becomes waiting after the chain shows it open", async () => {
    const w = world();
    const b = ok<{ kind: "sign"; plan: { id: string; op: string; amount: string; idBytes: number[] } }>(await begin(w.d, input()));
    expect(b.plan.op).toBe("open");
    expect(b.plan.amount).toBe("750000000");
    expect(w.rows[0].status).toBe("draft"); // not waiting yet
    expect(b.plan.idBytes).toEqual([...onchainInvoiceId(b.plan.id)]);
    // the owner never signed: finishing must refuse and leave the row a draft
    const early = await finishSend(w.d, { ...input(), id: b.plan.id });
    expect(early).toEqual({ ok: false, reason: REASON.unconfirmed });
    expect(w.rows[0].status).toBe("draft");
    // signed: now it goes live
    putChain(w.chain, b.plan.id, 750_000_000n);
    const done = ok<{ status: string; payLink: string }>(await finishSend(w.d, { ...input(), id: b.plan.id }));
    expect(done.status).toBe("waiting");
    expect(w.rows[0].status).toBe("waiting");
  });

  it("a crash after signing is healed by sending again: no second open, no twin draft", async () => {
    const w = world();
    const first = ok<{ plan: { id: string } }>(await begin(w.d, input()));
    putChain(w.chain, first.plan.id, 750_000_000n); // signed, then the browser died
    const again = ok<{ plan: { id: string; op: string } }>(await begin(w.d, input()));
    expect(w.rows).toHaveLength(1);
    expect(again.plan.id).toBe(first.plan.id);
    expect(again.plan.op).toBe("none");
  });

  it("a dollar invoice whose chain amount is wrong is not made waiting", async () => {
    const w = world({ rows: [stored({ id: ID1 })] });
    putChain(w.chain, ID1, 700_000_000n);
    const b = ok<{ plan: { op: string } }>(await begin(w.d, input({ id: ID1 })));
    expect(b.plan.op).toBe("reprice");
    expect(await finishSend(w.d, { ...input(), id: ID1 })).toEqual({ ok: false, reason: REASON.unconfirmed });
    expect(w.rows[0].status).toBe("draft");
  });

  it("editing a waiting invoice keeps it live even with send false, repricing the chain first", async () => {
    const w = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })] });
    putChain(w.chain, ID1, 750_000_000n);
    const b = ok<{ kind: string; plan: { op: string; amount: string } }>(await begin(w.d, input({ id: ID1, send: false, lineItems: [{ label: "Work", qty: 1, unitPrice: 800 }] })));
    expect(b.kind).toBe("sign");
    expect(b.plan.op).toBe("reprice");
    expect(b.plan.amount).toBe("800000000");
    expect(w.calls.saves).toHaveLength(0); // the row is not touched before the chain
  });

  it("a local-currency invoice is quoted at today's rate, to the cent", async () => {
    const w = world({ rate: 1600 });
    const b = ok<{ plan: { amount: string } }>(await begin(w.d, input({ currency: "NGN", lineItems: [{ label: "Work", qty: 1, unitPrice: 800000 }] })));
    expect(b.plan.amount).toBe("500000000");
  });

  it("refuses a paid or cancelled invoice, a zero total, a missing wallet or profile, and a dead rate", async () => {
    const paid = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })] });
    putChain(paid.chain, ID1, 750_000_000n, 1);
    expect(await begin(paid.d, input({ id: ID1 }))).toEqual({ ok: false, reason: REASON.paid });
    const cancelledChain = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })] });
    putChain(cancelledChain.chain, ID1, 750_000_000n, 2);
    expect(await begin(cancelledChain.d, input({ id: ID1 }))).toEqual({ ok: false, reason: REASON.cancelled });
    const cancelledRow = world({ rows: [stored({ id: ID1, status: "cancelled" })] });
    expect(await begin(cancelledRow.d, input({ id: ID1 }))).toEqual({ ok: false, reason: REASON.cancelled });
    expect(await begin(world().d, input({ lineItems: [{ label: "Free", qty: 1, unitPrice: 0 }] }))).toEqual({ ok: false, reason: REASON.zero });
    expect(await begin(world({ wallet: null }).d, input())).toEqual({ ok: false, reason: REASON.noWallet });
    expect(await begin(world({ profileOnChain: false }).d, input())).toEqual({ ok: false, reason: REASON.notSetUp });
    expect(await begin(world({ rate: null }).d, input({ currency: "NGN" }))).toEqual({ ok: false, reason: REASON.rates });
    expect(await begin(world().d, input({ id: ID2 }))).toEqual({ ok: false, reason: REASON.missing });
    expect(await begin(world().d, input({ client: { name: " ", email: "a@b.co" } }))).toEqual({ ok: false, reason: "Add the client's name." });
  });

  it("a chain outage on send is a plain reason and saves nothing", async () => {
    const w = world({ chainDown: true });
    expect(await begin(w.d, input())).toEqual({ ok: false, reason: REASON.chain });
    expect(w.rows).toHaveLength(0);
  });
});

describe("cancel order", () => {
  it("signs first; the row is cancelled only once the chain no longer has it open", async () => {
    const w = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })] });
    putChain(w.chain, ID1, 750_000_000n);
    const plan = ok<{ needsSignature: boolean; idBytes: number[] }>(await prepareCancel(w.d, ID1));
    expect(plan.needsSignature).toBe(true);
    // not signed yet: still open, so the row must stay waiting
    const early = await finishCancel(w.d, ID1);
    expect(early.ok).toBe(false);
    expect(w.rows[0].status).toBe("waiting");
    putChain(w.chain, ID1, 750_000_000n, 2);
    expect(await finishCancel(w.d, ID1)).toEqual({ ok: true, data: { id: ID1 } });
    expect(w.rows[0].status).toBe("cancelled");
  });

  it("a crash after the chain cancel is healed: nothing to sign, row follows", async () => {
    const w = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })] });
    putChain(w.chain, ID1, 750_000_000n, 2);
    expect(ok<{ needsSignature: boolean }>(await prepareCancel(w.d, ID1)).needsSignature).toBe(false);
    expect((await finishCancel(w.d, ID1)).ok).toBe(true);
  });

  it("a paid invoice cannot be cancelled, before or after signing", async () => {
    const w = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })] });
    putChain(w.chain, ID1, 750_000_000n, 1);
    expect((await prepareCancel(w.d, ID1)).ok).toBe(false);
    expect((await finishCancel(w.d, ID1)).ok).toBe(false);
    expect(w.rows[0].status).toBe("waiting");
  });

  it("a draft that never reached the chain is cancelled with no signature and no wallet", async () => {
    const w = world({ rows: [stored({ id: ID1 })], wallet: null });
    expect(ok<{ needsSignature: boolean }>(await prepareCancel(w.d, ID1)).needsSignature).toBe(false);
    expect((await finishCancel(w.d, ID1)).ok).toBe(true);
  });

  it("an unreadable chain never cancels the row", async () => {
    const w = world({ rows: [stored({ id: ID1, status: "waiting", issuedAt: "x" })], chainDown: true });
    expect(await finishCancel(w.d, ID1)).toEqual({ ok: false, reason: REASON.chain });
    expect(w.rows[0].status).toBe("waiting");
  });
});

describe("client half", () => {
  it("sendReminder refuses plainly", async () => {
    const { sendReminder } = await import("@/lib/services/invoices/client");
    const r = await sendReminder("x");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("—");
  });
});

void vi;
