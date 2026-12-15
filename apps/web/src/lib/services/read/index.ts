import type { Twin } from "@/lib/afford/what-if";
import type { ActivityPage, BillsPage, GoalsPage, HomeSummary, MePage, SplitPage, TaxPage } from "@/lib/mock";
import type { Transaction } from "@/lib/mock";
import { loadActivity, loadBills, loadGoals, loadHome, loadMe, loadMoreActivity, loadSplit, loadTax, loadTwin, sortPayment, type ReadResult } from "./actions";

// Real versions of getHome, getSplit, getActivity, getTax, getMe and mockSortPayment (lib/mock), safe to import from a
// client component: the work runs in the server actions. A failure becomes an Error carrying the plain-English
// reason, as the screens expect.

function value<T>(r: ReadResult<T>): T {
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

export const getHome = async (): Promise<HomeSummary> => value(await loadHome());
export const getSplit = async (): Promise<SplitPage> => value(await loadSplit());
export const getActivity = async (month?: string): Promise<ActivityPage> => value(await loadActivity(month));
export const getMoreActivity = async (before: string): Promise<{ items: Transaction[]; next: string | null }> => value(await loadMoreActivity(before));
export const getTax = async (): Promise<TaxPage> => value(await loadTax());
export const getBills = async (): Promise<BillsPage> => value(await loadBills());
export const getGoals = async (): Promise<GoalsPage> => value(await loadGoals());
export const getTwin = async (): Promise<Twin> => value(await loadTwin());
export const getMe = async (): Promise<MePage> => value(await loadMe());
export { sortPayment };
