"use client";

import { useEffect, useState } from "react";
import { Notifications } from "@/components/home/Notifications";
import { MoneyProvider } from "@/components/ui/money";
import { getHome, type HomeState, type HomeSummary } from "@/lib/mock";

/* The updates bell on every signed-in page, top right, level with the page title (Joshua, 6 Dec:
   "notification should show in all pages"). The updates load once and are kept while you move
   between pages. Home's ?state=new demo shows the empty bell. */
let cached: { state: HomeState; p: Promise<HomeSummary> } | null = null;
const load = (state: HomeState) => {
  if (!cached || cached.state !== state) cached = { state, p: getHome({ state }) };
  return cached.p;
};

export function PageBell() {
  const [data, setData] = useState<HomeSummary | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("state");
    let live = true;
    load(q === "new" ? "new" : "ready")
      .then((d) => live && setData(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!data) return <span className="block size-11" aria-hidden />;
  return (
    <MoneyProvider currency={data.profile.currency} rate={data.rate.usdcToLocal}>
      <Notifications data={data} />
    </MoneyProvider>
  );
}
