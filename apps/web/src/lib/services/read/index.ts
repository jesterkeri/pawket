import type { ActivityPage, HomeSummary, MePage, SplitPage } from "@/lib/mock";
import { loadActivity, loadHome, loadMe, loadSplit, sortPayment, type ReadResult } from "./actions";

// Real versions of getHome, getSplit, getActivity, getMe and mockSortPayment (lib/mock), safe to import from a
// client component: the work runs in the server actions. A failure becomes an Error carrying the plain-English
// reason, as the screens expect.

function value<T>(r: ReadResult<T>): T {
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

export const getHome = async (): Promise<HomeSummary> => value(await loadHome());
export const getSplit = async (): Promise<SplitPage> => value(await loadSplit());
export const getActivity = async (): Promise<ActivityPage> => value(await loadActivity());
export const getMe = async (): Promise<MePage> => value(await loadMe());
export { sortPayment };
