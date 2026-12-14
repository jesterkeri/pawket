"use server";
import { saveSortedAs } from "@/lib/data/activity-tags";
import { ARRIVAL_INFO, type ActivityPage, type ArrivalKind, type HomeSummary, type MePage, type SplitPage, type Transaction } from "@/lib/mock";
import { buildActivity, buildHome, buildMe, buildSplit } from "./build";
import { ChainReadError } from "./chain";
import { realDeps } from "./deps";
import { loadContext, ReadError, type Need } from "./load";
import type { Context } from "./build";

// Server side of the real getHome, getSplit, getActivity, getMe and mockSortPayment in lib/mock (./index.ts is the
// side screens import). Each returns a result instead of throwing, because Next hides the message of an error
// thrown out of a server action in production.

export type ReadResult<T> = { ok: true; data: T } | { ok: false; reason: string };

const READ_FAILED = "We couldn’t load this just now.";

async function read<T>(need: Need, build: (c: Context) => T): Promise<ReadResult<T>> {
  try {
    return { ok: true, data: build(await loadContext(realDeps(), need)) };
  } catch (e) {
    if (e instanceof ReadError || e instanceof ChainReadError) return { ok: false, reason: e.message };
    console.error("read: unexpected failure", e instanceof Error ? e.name : typeof e);
    return { ok: false, reason: READ_FAILED };
  }
}

export async function loadHome(): Promise<ReadResult<HomeSummary>> {
  return read({ user: true, history: true, tags: true, invoices: true, lookup: { max: 8, names: ["PaymentSplit", "Withdrawn"] } }, buildHome);
}

export async function loadSplit(): Promise<ReadResult<SplitPage>> {
  return read({ history: true, invoices: true, lookup: { max: 1, names: ["PaymentSplit"] } }, buildSplit);
}

export async function loadActivity(): Promise<ReadResult<ActivityPage>> {
  return read({ history: true, tags: true, invoices: true, lookup: { max: 40, names: ["PaymentSplit", "Withdrawn", "Moved", "GoalMoved"] } }, buildActivity);
}

export async function loadMe(): Promise<ReadResult<MePage>> {
  return read({ user: true, rate: false }, buildMe);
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
