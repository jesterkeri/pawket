// The server side of the wired pay page: what the page is told about an invoice, and the transaction request.
// Fake: the pay handlers' answers (their own tests cover them against the real program), and the request headers.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  info: null as null | ((kind: string, id: string, origin: string, deps: { lookup: (id: string) => Promise<unknown> }, client: string | null) => Promise<Response>),
  build: null as null | ((kind: string, id: string, req: Request) => Promise<Response>),
  calls: { info: 0, build: 0 },
  record: null as unknown,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "198.51.100.7", cookie: "secret=1" }) }));
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));
vi.mock("../src/lib/pay/handlers", async (orig) => {
  const real = await orig<typeof import("../src/lib/pay/handlers")>();
  return {
    ...real,
    defaultDeps: { ...real.defaultDeps, lookup: async () => ({ ok: true, data: h.record }) },
    handleInfo: (...a: Parameters<NonNullable<typeof h.info>>) => (h.calls.info++, h.info!(...a)),
    handleBuild: (...a: Parameters<NonNullable<typeof h.build>>) => (h.calls.build++, h.build!(...a)),
  };
});

import { amountFromDescription, viewFrom } from "../src/lib/services/pay/core";
import { buildPayment, getPayLink, getPublicInvoice } from "../src/lib/services/pay/actions";
import { dollars, invoiceTitle, REASONS } from "../src/lib/pay/build";

const ID = "0b9c8f3e-5a6d-4a41-9d7e-2f1c3b4a5d60";
const record = {
  state: "open" as const, id: ID, number: "INV-0042", clientName: "Halden Studio", lineItems: [{ label: "Logo", qty: 1, unitPrice: 1234.5 }], currency: "USD" as const,
  total: 1234.5, dueDate: "2026-12-20", issuedAt: "2026-12-06", note: null, from: { name: "Ada Okafor", city: "Lagos", wallet: "7xKpAbCdEfGhJkLmNpQrStUvWxYz1234567890abcdef" },
};
const json = (status: number, body: unknown) => Response.json(body, { status });
const description = `${invoiceTitle("INV-0042").replace("Pay invoice", "Invoice")}: ${dollars(1_234_500_000n)} dollars, to Ada Okafor. You pay in dollars.`;

beforeEach(() => {
  h.calls.info = 0;
  h.calls.build = 0;
  h.record = record;
});

describe("the amount", () => {
  it("is read from the exact text the pay API writes", () => {
    expect(amountFromDescription(description)).toBe(1234.5);
    expect(amountFromDescription(`Invoice: ${dollars(1_999_999n)} dollars, to X.`)).toBe(1.999999);
    expect(amountFromDescription(`Invoice: ${dollars(100_000_000n)} dollars, to “Bob: the 3rd”.`)).toBe(100);
  });
  it("is null for anything else", () => {
    expect(amountFromDescription(undefined)).toBeNull();
    expect(amountFromDescription("Invoice: 0.00 dollars, to X")).toBeNull();
    expect(amountFromDescription("hello")).toBeNull();
  });
});

describe("getPublicInvoice", () => {
  it("open: the real invoice, with only USDC payable", async () => {
    h.info = async (_k, _i, _o, deps) => (await deps.lookup(ID), json(200, { type: "action", description }));
    const v = await getPublicInvoice(ID);
    expect(v.state).toBe("open");
    expect(v.invoice).toMatchObject({ id: ID, quoteUsdc: 1234.5, total: 1234.5, status: "waiting", client: { name: "Halden Studio", email: "" } });
    expect(v.from).toMatchObject({ name: "Ada Okafor", city: "Lagos" });
    expect(v.quotes.map((q) => [q.token, q.safety.verdict])).toEqual([["USDC", "safe"], ["USDT", "refused"], ["SOL", "refused"]]);
    expect(h.calls.info).toBe(1); // one counted GET per page view
  });
  it("passes the caller's address to the shared limits, and no other header", async () => {
    let client: string | null = "";
    h.info = async (_k, _i, _o, deps, c) => ((client = c), await deps.lookup(ID), json(200, { description }));
    await getPublicInvoice(ID);
    expect(client).toBe("198.51.100.7");
  });
  it.each([
    [REASONS.paid, "paid"],
    [REASONS.cancelled, "cancelled"],
  ])("%s is the %s state", async (message, state) => {
    h.info = async (_k, _i, _o, deps) => (await deps.lookup(ID), json(409, { message }));
    const v = await getPublicInvoice(ID);
    expect(v.state).toBe(state);
    expect(v.invoice?.status).toBe(state === "paid" ? "paid" : "cancelled");
    expect(v.quotes).toEqual([]);
  });
  it("an unknown or badly formed id is missing, and the API is not asked for a bad id", async () => {
    expect((await getPublicInvoice("INV-0013")).state).toBe("missing");
    expect(h.calls.info).toBe(0);
    h.info = async () => json(404, { message: REASONS.missing });
    expect((await getPublicInvoice(ID)).state).toBe("missing");
  });
  it("a refusal that is not about the invoice keeps its own plain reason", async () => {
    h.info = async () => json(429, { message: REASONS.tooBusy });
    const v = await getPublicInvoice(ID);
    expect(v.state).toBe("missing");
    expect(v.problem).toBe(REASONS.tooBusy);
  });
  it("an answer without a readable amount is never shown as payable", () => {
    const v = viewFrom(200, { description: "garbled" }, record);
    expect(v.state).toBe("missing");
    expect(v.problem).toBe(REASONS.updating);
  });
  it("a wallet-less owner shows the shortened address, never an empty name", () => {
    const v = viewFrom(200, { description }, { ...record, from: { name: null, city: null, wallet: record.from.wallet } });
    expect(v.from.name).toBe("7xKp…cdef");
    expect(v.from.city).toBe("");
  });
});

describe("buildPayment", () => {
  it("hands the API's transaction through unchanged", async () => {
    let body = "";
    h.build = async (_k, _i, req) => ((body = await req.text()), json(200, { transaction: "AAEC", message: "m" }));
    expect(await buildPayment(ID, "Payer1111")).toEqual({ ok: true, transaction: "AAEC" });
    expect(JSON.parse(body)).toEqual({ account: "Payer1111" });
  });
  it("says the API's own reason when it refuses", async () => {
    h.build = async () => json(409, { message: REASONS.paid });
    expect(await buildPayment(ID, "Payer1111")).toEqual({ ok: false, reason: REASONS.paid });
  });
  it("gives a plain reason when the answer is not json", async () => {
    h.build = async () => new Response("boom", { status: 502 });
    const r = await buildPayment(ID, "Payer1111");
    expect(r.ok).toBe(false);
  });
});

describe("getPayLink", () => {
  it("has nothing behind it yet: always missing, never a made-up person", async () => {
    const l = await getPayLink("ada");
    expect(l).toMatchObject({ state: "missing", handle: "ada", from: { name: "", city: "", wallet: "" } });
  });
});
