"use server";
// Server half of the invoice service: reads, and every write that is not a signature. The browser half is client.ts.
import type { Invoice, InvoiceInput, InvoicesPage } from "@/lib/mock";
import type { Result } from "@/lib/data/shared";
import { begin, finishCancel, finishSend, getInvoiceById, getInvoicesPage, prepareCancel, type Begin, type CancelPlan } from "./core";
import { realDeps } from "./deps";

/** The invoices page. Throws a plain-English message when it cannot be loaded (the screen shows it with Try again). */
export async function getInvoices(): Promise<InvoicesPage> {
  const r = await getInvoicesPage(await realDeps());
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

/** One invoice for the edit page, or null when there is none. Throws a plain-English message when it cannot be loaded. */
export async function getInvoice(id: string): Promise<Invoice | null> {
  const r = await getInvoiceById(await realDeps(), id);
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

export async function beginSave(input: InvoiceInput): Promise<Result<Begin>> {
  return begin(await realDeps(), input);
}
export async function completeSend(input: InvoiceInput & { id: string }): Promise<Result<Invoice>> {
  return finishSend(await realDeps(), input);
}
export async function beginCancel(id: string): Promise<Result<CancelPlan>> {
  return prepareCancel(await realDeps(), id);
}
export async function completeCancel(id: string): Promise<Result<{ id: string }>> {
  return finishCancel(await realDeps(), id);
}
