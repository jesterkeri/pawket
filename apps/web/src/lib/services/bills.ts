"use server";
import { deleteBill, markBillPaid, saveBill } from "@/lib/data/bills";
import type { BillInput } from "@/lib/mock";

// Saving, paying and removing a bill in the signed-in account. The screen reads the page again after each: one bill's
// change moves what the Bills pocket covers of the others.

export type BillResult = { ok: true } | { ok: false; reason: string };

const FAILED: BillResult = { ok: false, reason: "We couldn’t change your bills just now. Try again in a moment." };
const run = async (f: () => Promise<{ ok: true } | { ok: false; reason: string }>): Promise<BillResult> => {
  try {
    const r = await f();
    return r.ok ? { ok: true } : { ok: false, reason: r.reason };
  } catch {
    // a malformed request (these are public endpoints), or the data service gone mid-way
    return FAILED;
  }
};

export async function storeBill(input: BillInput): Promise<BillResult> {
  return run(() => saveBill(input));
}
/** `dueDate` is the one on screen: a second tap, or another tab, never moves the bill on twice. */
export async function payBill(id: string, dueDate: string): Promise<BillResult> {
  return run(() => markBillPaid(id, dueDate));
}
export async function removeBill(id: string): Promise<BillResult> {
  return run(() => deleteBill(id));
}
