"use server";
// Server side of the public pay page. It calls the pay API's own handlers in this process, so every call is counted against
// the same shared limits as a request to /api/pay/<id> (one GET per page view, one POST per payment attempt).
import { headers } from "next/headers";
import type { PublicInvoiceRecord } from "@/lib/data/invoices";
import { clientOf, defaultDeps, handleBuild, handleInfo, type PayDeps } from "@/lib/pay/handlers";
import type { PayLinkPage } from "@/lib/mock";
import { PAY_MESSAGES } from "./messages";
import { missingView, NO_RATE, viewFrom, type PublicInvoiceView } from "./core";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The caller's address headers, as the pay handlers read them. */
async function clientHeaders(): Promise<Headers> {
  const h = await headers();
  const out = new Headers();
  for (const k of ["x-real-ip", "x-forwarded-for"]) {
    const v = h.get(k);
    if (v) out.set(k, v);
  }
  return out;
}

/** The invoice a client opens from a pay link. Real: the database says who and what, the chain says if it is still open. */
export async function getPublicInvoice(id: string): Promise<PublicInvoiceView> {
  if (typeof id !== "string" || !UUID.test(id)) return missingView();
  let seen: PublicInvoiceRecord | null = null;
  const deps: PayDeps = {
    ...defaultDeps,
    lookup: async (i) => {
      const r = await defaultDeps.lookup(i);
      if (r.ok) seen = r.data;
      return r;
    },
  };
  const client = clientOf(new Request("https://pawket.invalid/", { headers: await clientHeaders() }));
  const res = await handleInfo("action", id, "https://pawket.invalid", deps, client);
  let body: { message?: unknown; description?: unknown } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = {};
  }
  return viewFrom(res.status, body, seen);
}

export type BuiltPayment = { ok: true; transaction: string } | { ok: false; reason: string };

/** The sponsor-signed transaction for `account` to pay invoice `id`, as the pay API hands it out; or the API's own reason why not. */
export async function buildPayment(id: string, account: string): Promise<BuiltPayment> {
  if (typeof id !== "string" || typeof account !== "string") return { ok: false, reason: PAY_MESSAGES.badTransaction };
  const req = new Request("https://pawket.invalid/", { method: "POST", headers: await clientHeaders(), body: JSON.stringify({ account }) });
  const res = await handleBuild("pay", id, req);
  let body: { transaction?: unknown; message?: unknown } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = {};
  }
  if (res.ok && typeof body.transaction === "string" && body.transaction) return { ok: true, transaction: body.transaction };
  return { ok: false, reason: typeof body.message === "string" && body.message ? body.message : PAY_MESSAGES.badTransaction };
}

/** The permanent pay link. Nothing stores handles yet (no table, no route), so every handle is "missing". */
export async function getPayLink(handle: string): Promise<PayLinkPage> {
  return { state: "missing", handle: typeof handle === "string" ? handle : "", from: { name: "", city: "", wallet: "" }, rate: NO_RATE };
}
