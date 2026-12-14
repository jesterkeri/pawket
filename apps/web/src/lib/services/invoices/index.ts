// The real getInvoices, getInvoice, saveInvoice, cancelInvoice and sendReminder (lib/mock has the sample ones).
import type { Result } from "@/lib/data/shared";
import type { Invoice, InvoicesPage } from "@/lib/mock";
import { loadInvoice, loadInvoices } from "./actions";
export { cancelInvoice, saveInvoice, sendReminder } from "./client";

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

/** The invoices page. Throws a plain-English message when it cannot be loaded (the screen shows it with Try again). */
export const getInvoices = async (): Promise<InvoicesPage> => value(await loadInvoices());

/** One invoice for the edit page, or null when there is none. Throws a plain-English message when it cannot be loaded. */
export const getInvoice = async (id: string): Promise<Invoice | null> => value(await loadInvoice(id));
