import type { Bill, BillInput } from "@/lib/mock";
import { dbReason, fail, isIsoDate, isMoney, ok, session, type Result } from "./shared";

/** The stored fields of a Bill. Status, reserved and needed amounts and daysUntil are worked out elsewhere. */
export type StoredBill = Pick<Bill, "id" | "name" | "amount" | "currency" | "repeat" | "dueDate" | "priority"> & {
  kind: NonNullable<Bill["kind"]>;
  payWithCard: boolean;
  paidAt: string | null;
};

export type BillRow = {
  id: string; name: string; amount: number; currency: Bill["currency"]; repeat: Bill["repeat"];
  due_date: string; priority: number; kind: NonNullable<Bill["kind"]>; pay_with_card: boolean; paid_at: string | null;
};

export const billFromRow = (r: BillRow): StoredBill => ({
  id: r.id, name: r.name, amount: r.amount, currency: r.currency, repeat: r.repeat,
  dueDate: r.due_date, priority: r.priority, kind: r.kind, payWithCard: r.pay_with_card, paidAt: r.paid_at,
});

/** The due date after paying a repeating bill. One-off bills have none. */
export function nextDueDate(dueDate: string, repeat: Bill["repeat"]): string | null {
  if (repeat === "one-off") return null;
  const [y, m, d] = dueDate.split("-").map(Number);
  const months = repeat === "monthly" ? 1 : 12;
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export async function listBills(): Promise<Result<StoredBill[]>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("bills").select("*").order("priority").order("due_date");
  if (error) return fail(dbReason(error, "loaded"));
  return ok((data as BillRow[]).map(billFromRow));
}

/** Add a bill, or change one when `input.id` is given. */
export async function saveBill(input: BillInput): Promise<Result<StoredBill>> {
  if (!input.name.trim()) return fail("Give the bill a name.");
  if (!isMoney(input.amount)) return fail("Enter an amount of zero or more.");
  if (!isIsoDate(input.dueDate)) return fail("Choose a due date.");
  if (!Number.isInteger(input.priority) || input.priority < 1) return fail("Priority starts at 1.");
  const s = await session();
  if (!s.ok) return s;
  const row = {
    name: input.name.trim(), amount: input.amount, currency: input.currency, repeat: input.repeat,
    due_date: input.dueDate, priority: input.priority, kind: input.kind ?? "bill", pay_with_card: input.payWithCard ?? false,
  };
  const q = input.id
    ? s.data.db.from("bills").update(row).eq("id", input.id)
    : s.data.db.from("bills").insert({ ...row, user_id: s.data.userId });
  const { data, error } = await q.select("*").maybeSingle();
  if (error) return fail(dbReason(error, "saved"));
  if (!data) return fail("We couldn't find that bill.");
  return ok(billFromRow(data as BillRow));
}

/** Repeating bills move to their next due date. One-off bills are marked paid. Only while the bill is still due on
 *  `dueDate`, so paying the same one twice (a double tap, another tab) changes nothing more. */
export async function markBillPaid(id: string, dueDate: string): Promise<Result<StoredBill>> {
  const s = await session();
  if (!s.ok) return s;
  const found = await s.data.db.from("bills").select("*").eq("id", id).maybeSingle();
  if (found.error) return fail(dbReason(found.error, "loaded"));
  if (!found.data) return fail("We couldn't find that bill.");
  const bill = billFromRow(found.data as BillRow);
  if (bill.dueDate !== dueDate || bill.paidAt) return ok(bill);
  const next = nextDueDate(bill.dueDate, bill.repeat);
  const patch = next ? { due_date: next } : { paid_at: new Date().toISOString() };
  const { data, error } = await s.data.db.from("bills").update(patch).eq("id", id).eq("due_date", dueDate).select("*").maybeSingle();
  if (error) return fail(dbReason(error, "saved"));
  if (!data) return fail("That bill changed while you were paying it. Look at it again.");
  return ok(billFromRow(data as BillRow));
}

export async function deleteBill(id: string): Promise<Result<{ id: string }>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("bills").delete().eq("id", id).select("id");
  if (error) return fail(dbReason(error, "saved"));
  if (!data?.length) return fail("We couldn't find that bill.");
  return ok({ id });
}
