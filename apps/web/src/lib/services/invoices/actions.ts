"use server";
// Server half of the invoice service: reads, and every write that is not a signature. The browser half is client.ts.
import type { Invoice, InvoiceInput, InvoicesPage } from "@/lib/mock";
import type { Result } from "@/lib/data/shared";
import { begin, finishCancel, finishSend, getInvoiceById, getInvoicesPage, prepareCancel, type Begin, type CancelPlan } from "./core";
import { realDeps } from "./deps";

// Reads return a result rather than throwing: Next hides the message of an error thrown out of a server action in
// production. ./index.ts turns a failure back into an Error carrying the plain-English reason, as the screens expect.

/** The invoices page, or the plain-English reason it cannot be loaded. */
export async function loadInvoices(): Promise<Result<InvoicesPage>> {
  return safely(async () => getInvoicesPage(await realDeps()));
}

/** One invoice for the edit page (null when there is none), or the plain-English reason it cannot be loaded. */
export async function loadInvoice(id: string): Promise<Result<Invoice | null>> {
  return safely(async () => getInvoiceById(await realDeps(), id));
}

/** An unexpected error is not passed on (its text can hold internals): a plain reason instead. */
async function safely<T>(f: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await f();
  } catch (e) {
    console.error("invoices: unexpected failure", e instanceof Error ? e.name : typeof e);
    return { ok: false, reason: "We couldn’t load your invoices just now." };
  }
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
