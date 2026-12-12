"use server";
import { saveSortedAs } from "@/lib/data/activity-tags";
import { ARRIVAL_INFO, type ActivityPage, type ArrivalKind, type HomeSummary, type MePage, type SplitPage, type Transaction } from "@/lib/mock";
import { buildActivity, buildHome, buildMe, buildSplit } from "./build";
import { realDeps } from "./deps";
import { loadContext } from "./load";

// The real versions of getHome, getSplit, getActivity, getMe and mockSortPayment in lib/mock. Each throws an
// Error with a plain-English message when its data cannot be read, which the screens already show.

export async function getHome(): Promise<HomeSummary> {
  return buildHome(await loadContext(realDeps(), { user: true, history: true, tags: true, invoices: true, lookup: { max: 8, names: ["PaymentSplit", "Withdrawn"] } }));
}

export async function getSplit(): Promise<SplitPage> {
  return buildSplit(await loadContext(realDeps(), { history: true, invoices: true, lookup: { max: 1, names: ["PaymentSplit"] } }));
}

export async function getActivity(): Promise<ActivityPage> {
  return buildActivity(await loadContext(realDeps(), { history: true, tags: true, invoices: true, lookup: { max: 40, names: ["PaymentSplit", "Withdrawn", "Moved", "GoalMoved"] } }));
}

export async function getMe(): Promise<MePage> {
  return buildMe(await loadContext(realDeps(), { user: true }));
}

const SORT_FAILED = "We couldn’t sort it just now. The money is safe in your wallet.";
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

/** Stores how the user sorted a payment that came straight to the address (keyed by its transaction). */
export async function sortPayment(t: Transaction, kind: ArrivalKind): Promise<{ ok: true; tx: Transaction } | { ok: false; reason: string }> {
  const signature = typeof t?.id === "string" ? t.id.split(":")[0] : "";
  if (!SIGNATURE.test(signature) || typeof kind !== "string" || !Object.hasOwn(ARRIVAL_INFO, kind)) return { ok: false, reason: SORT_FAILED };
  const r = await saveSortedAs(signature, kind);
  if (!r.ok) return { ok: false, reason: r.reason };
  return { ok: true, tx: { ...t, unsorted: false, sortedAs: kind, detail: ARRIVAL_INFO[kind].label } };
}
