import type { CurrencyCode, InvoiceInput, InvoiceLine } from "@/lib/mock";
import { supabaseServer } from "@/lib/supabase/server";
import { dbReason, fail, isIsoDate, ok, session, type Result } from "./shared";

/** Paid and overdue are worked out from the chain and the due date, so only these three are stored. */
export type StoredInvoiceStatus = "draft" | "waiting" | "cancelled";

/** The stored fields of an Invoice. Quote, pay link and paid details are derived elsewhere. */
export type StoredInvoice = {
  /** A uuid: its 16 bytes are the on-chain invoice id (see invoiceIdBytes). */
  id: string;
  /** For example INV-0013, assigned by the database. */
  number: string;
  client: { name: string; email: string };
  lineItems: InvoiceLine[];
  currency: CurrencyCode;
  total: number;
  dueDate: string;
  issuedAt: string | null;
  status: StoredInvoiceStatus;
  note: string | null;
  reminders: boolean;
  lastReminderAt: string | null;
};

export type InvoiceRow = {
  id: string; number: string; client_name: string; client_email: string; line_items: InvoiceLine[];
  currency: CurrencyCode; total: number; due_date: string; issued_at: string | null;
  status: StoredInvoiceStatus; note: string | null; reminders: boolean; last_reminder_at: string | null;
};

export const invoiceFromRow = (r: InvoiceRow): StoredInvoice => ({
  id: r.id, number: r.number, client: { name: r.client_name, email: r.client_email }, lineItems: r.line_items,
  currency: r.currency, total: r.total, dueDate: r.due_date, issuedAt: r.issued_at, status: r.status,
  note: r.note, reminders: r.reminders, lastReminderAt: r.last_reminder_at,
});

/** The invoice's uuid as the 16 bytes the chain program uses. */
export function invoiceIdBytes(id: string): Uint8Array {
  const hex = id.replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error("An invoice id is 16 bytes, written as a uuid.");
  return Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));
}

/** Sum of quantity times unit price, to the cent. */
export const invoiceTotal = (lines: InvoiceLine[]): number => Math.round(lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0) * 100) / 100;

const looksLikeEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

export async function listInvoices(): Promise<Result<StoredInvoice[]>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("invoices").select("*").order("created_at", { ascending: false });
  if (error) return fail(dbReason(error, "loaded"));
  return ok((data as InvoiceRow[]).map(invoiceFromRow));
}

export async function getInvoiceById(id: string): Promise<Result<StoredInvoice | null>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("invoices").select("*").eq("id", id).maybeSingle();
  if (error) return fail(dbReason(error, "loaded"));
  return ok(data ? invoiceFromRow(data as InvoiceRow) : null);
}

/**
 * Create an invoice, or change a draft or waiting one when `input.id` is given.
 * `send` false keeps it a draft; true makes it waiting. The total is worked out here from the lines.
 */
export async function saveInvoice(input: InvoiceInput): Promise<Result<StoredInvoice>> {
  if (!input.client.name.trim()) return fail("Add the client's name.");
  if (!looksLikeEmail(input.client.email.trim())) return fail("That email doesn't look right.");
  if (input.lineItems.length === 0) return fail("Add at least one line to the invoice.");
  if (input.lineItems.some((l) => !l.label.trim() || !(l.qty > 0) || !(l.unitPrice >= 0) || !Number.isFinite(l.qty * l.unitPrice))) return fail("Each line needs a name, a quantity above zero and a price of zero or more.");
  if (!isIsoDate(input.dueDate)) return fail("Choose a due date.");
  const s = await session();
  if (!s.ok) return s;
  const row = {
    client_name: input.client.name.trim(), client_email: input.client.email.trim(), line_items: input.lineItems,
    currency: input.currency, total: invoiceTotal(input.lineItems), due_date: input.dueDate,
    note: input.note?.trim() || null, reminders: input.reminders,
  };
  const { db, userId } = s.data;
  if (!input.id) {
    const status = input.send ? "waiting" : "draft";
    // number is assigned by a database trigger; the placeholder is replaced.
    const { data, error } = await db.from("invoices").insert({ ...row, number: "INV-0000", status, issued_at: input.send ? new Date().toISOString() : null, user_id: userId }).select("*").single();
    if (error) return fail(dbReason(error, "saved"));
    return ok(invoiceFromRow(data as InvoiceRow));
  }
  const current = await db.from("invoices").select("status, issued_at").eq("id", input.id).maybeSingle();
  if (current.error) return fail(dbReason(current.error, "loaded"));
  if (!current.data) return fail("We couldn't find that invoice.");
  if (current.data.status === "cancelled") return fail("A cancelled invoice can't be changed.");
  const sending = input.send && current.data.status === "draft";
  const patch = sending ? { ...row, status: "waiting", issued_at: new Date().toISOString() } : row;
  const { data, error } = await db.from("invoices").update(patch).eq("id", input.id).neq("status", "cancelled").select("*").maybeSingle();
  if (error) return fail(dbReason(error, "saved"));
  if (!data) return fail("We couldn't find that invoice.");
  return ok(invoiceFromRow(data as InvoiceRow));
}

/** Record that a reminder went out now. Sending the email itself is the caller's job. */
export async function recordReminderSent(id: string): Promise<Result<{ at: string }>> {
  const s = await session();
  if (!s.ok) return s;
  const at = new Date().toISOString();
  const { data, error } = await s.data.db.from("invoices").update({ last_reminder_at: at }).eq("id", id).eq("status", "waiting").select("id");
  if (error) return fail(dbReason(error, "saved"));
  if (!data?.length) return fail("Only an invoice that's waiting for payment can get a reminder.");
  return ok({ at });
}

export async function cancelInvoice(id: string): Promise<Result<{ id: string }>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("invoices").update({ status: "cancelled" }).eq("id", id).neq("status", "cancelled").select("id");
  if (error) return fail(dbReason(error, "saved"));
  if (!data?.length) return fail("We couldn't find an open invoice to cancel.");
  return ok({ id });
}

/** What the public pay page may know. No client email, no user id. */
export type PublicInvoiceRecord =
  | { state: "missing" }
  | {
      state: "open" | "cancelled";
      id: string;
      number: string;
      clientName: string;
      lineItems: InvoiceLine[];
      currency: CurrencyCode;
      total: number;
      dueDate: string;
      issuedAt: string | null;
      note: string | null;
      from: { name: string | null; city: string | null; wallet: string | null };
    };

export type PublicInvoiceRow = {
  id: string; number: string; client_name: string; line_items: InvoiceLine[]; currency: CurrencyCode; total: number;
  due_date: string; issued_at: string | null; note: string | null; status: "waiting" | "cancelled";
  from_name: string | null; from_city: string | null; from_wallet: string | null;
};

export const publicInvoiceFromRow = (r: PublicInvoiceRow): PublicInvoiceRecord => ({
  state: r.status === "cancelled" ? "cancelled" : "open",
  id: r.id, number: r.number, clientName: r.client_name, lineItems: r.line_items, currency: r.currency, total: r.total,
  dueDate: r.due_date, issuedAt: r.issued_at, note: r.note,
  from: { name: r.from_name, city: r.from_city, wallet: r.from_wallet },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * For the pay page, with no account: calls the public_invoice database function, which returns
 * one invoice by id and nothing else. An id that does not exist, or is still a draft, is "missing".
 * Whether it has been paid is on chain: the caller checks.
 */
export async function getPublicInvoiceRecord(id: string): Promise<Result<PublicInvoiceRecord>> {
  if (!UUID.test(id)) return ok({ state: "missing" });
  try {
    const db = await supabaseServer();
    const { data, error } = await db.rpc("public_invoice", { p_id: id });
    if (error) return fail(dbReason(error, "loaded"));
    const row = (data as PublicInvoiceRow[] | null)?.[0];
    return ok(row ? publicInvoiceFromRow(row) : { state: "missing" });
  } catch {
    return fail("Pawket can't reach its data service right now. Try again in a moment.");
  }
}
