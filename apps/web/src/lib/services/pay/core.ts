// Pure helpers for the pay page: turning what the pay API says into the page's types. No network, no secrets.
import type { PublicInvoiceRecord } from "@/lib/data/invoices";
import type { PayQuote, PublicInvoice } from "@/lib/mock";
import { REASONS, recipientOf } from "@/lib/pay/build";

/** A page type plus a plain reason for the one case the type has no state for: the link may be fine but cannot be shown now. */
export type PublicInvoiceView = PublicInvoice & { problem?: string };

type Known = Exclude<PublicInvoiceRecord, { state: "missing" }>;

/** What the page has when a value has no real source. */
export const NO_RATE: PublicInvoice["rate"] = { usdcToLocal: 0, source: "CoinGecko", at: "" };
const NO_FROM = { name: "", city: "", wallet: "" };

/** The amount in the info answer's description ("Invoice INV-0042: 1,234.50 dollars, to ..."), as a number, or null. */
export function amountFromDescription(description: unknown): number | null {
  if (typeof description !== "string") return null;
  const m = /^[^:]{0,40}: ([0-9][0-9,]*\.[0-9]{2,6}) dollars, to /.exec(description);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const refusedQuote = (token: "USDT" | "SOL"): PayQuote => ({
  token,
  payAmount: 0,
  networkFee: 0,
  feeSponsored: true,
  freelancerReceivesUsdc: 0,
  safety: { verdict: "refused", reasons: [`Pawket can’t take ${token} for this invoice yet. It is paid in the dollars it is set up for.`] },
  expiresAt: "",
});

/** The quotes: only the invoice's own dollars can be paid, the rest are shown as refused. */
export function quotesFor(amount: number): PayQuote[] {
  return [
    {
      token: "USDC",
      payAmount: amount,
      networkFee: 0,
      feeSponsored: true,
      freelancerReceivesUsdc: amount,
      safety: { verdict: "safe", reasons: ["The dollars this invoice is set up to be paid in", "The exact amount is fixed by the invoice"] },
      expiresAt: "",
    },
    refusedQuote("USDT"),
    refusedQuote("SOL"),
  ];
}

/** The owner's lines as the page can show them: the database only checks the list is a list, so a line that is not a
 *  label with a number and a price is left out (the amount due comes from the chain, never from these lines). */
export function linesOf(items: unknown): NonNullable<PublicInvoice["invoice"]>["lineItems"] {
  if (!Array.isArray(items)) return [];
  // only the three fields the page shows: any other key on the stored line stays private
  return items
    .filter(
      (l): l is { label: string; qty: number; unitPrice: number } =>
        typeof l === "object" && l !== null && typeof l.label === "string" && Number.isFinite(l.qty) && Number.isFinite(l.unitPrice),
    )
    .map(({ label, qty, unitPrice }) => ({ label, qty, unitPrice }));
}

export function fromOf(rec: Known): PublicInvoice["from"] {
  // the owner's wallet stays private: the page never shows it, and the transaction the pay API builds already names it
  return { name: recipientOf(rec).replace(/[“”]/g, ""), city: rec.from.city?.trim() ?? "", wallet: "" };
}

export function invoiceFor(rec: Known, status: "waiting" | "paid" | "cancelled", amount: number | null): NonNullable<PublicInvoice["invoice"]> {
  const quote = amount ?? (rec.currency === "USD" ? rec.total : 0);
  return {
    // The real id: it is what the pay API takes. The number the owner sees is not unique across owners.
    id: rec.id,
    client: { name: rec.clientName, email: "" },
    lineItems: linesOf(rec.lineItems),
    currency: rec.currency,
    total: rec.total,
    totalLocal: rec.total,
    quoteUsdc: quote,
    quoteExpiresAt: "",
    issuedAt: rec.issuedAt ?? "",
    dueDate: rec.dueDate,
    status,
    ...(rec.note ? { note: rec.note } : {}),
    reminders: false,
    payLink: `/pay/${rec.id}`,
    blinkUrl: `/api/actions/pay/${rec.id}`,
    qrData: "",
  };
}

export const missingView = (problem?: string): PublicInvoiceView => ({ state: "missing", invoice: null, from: NO_FROM, quotes: [], rate: NO_RATE, ...(problem ? { problem } : {}) });

/** The page's view of an invoice from the info answer (status and body) and the database record the answer was built from. */
export function viewFrom(status: number, body: { message?: unknown; description?: unknown }, rec: PublicInvoiceRecord | null): PublicInvoiceView {
  const message = typeof body.message === "string" ? body.message : "";
  if (status === 404 || (rec && rec.state === "missing")) return missingView();
  if (!rec) return missingView(message || undefined);
  if (status === 200) {
    const amount = amountFromDescription(body.description);
    if (amount === null) return missingView(REASONS.updating);
    return { state: "open", invoice: invoiceFor(rec, "waiting", amount), from: fromOf(rec), quotes: quotesFor(amount), rate: NO_RATE };
  }
  if (message === REASONS.paid) return { state: "paid", invoice: invoiceFor(rec, "paid", null), from: fromOf(rec), quotes: [], rate: NO_RATE };
  if (message === REASONS.cancelled) return { state: "cancelled", invoice: invoiceFor(rec, "cancelled", null), from: fromOf(rec), quotes: [], rate: NO_RATE };
  return missingView(message || undefined);
}
