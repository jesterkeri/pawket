"use client";

import { useEffect, useState } from "react";
import { Notifications } from "@/components/home/Notifications";
import { MoneyProvider } from "@/components/ui/money";
import type { HomeSummary } from "@/lib/mock";
import { accountId } from "@/lib/services/account/actions";
import { getHome } from "@/lib/services/read";

/* The updates bell on every signed-in page, top right, level with the page title (Joshua, 6 Dec:
   "notification should show in all pages"). It tells the signed-in account's own updates, read from its
   account and wallet; until they are read, or when they can't be, or on a ?state= preview, it holds only
   Pawket's welcome. */

/** One account's read, kept for a minute while you move between pages. Never shown to another account. */
let cached: { id: string; at: number; p: Promise<HomeSummary> } | null = null;
const FRESH_MS = 60_000;

export async function ownHome(): Promise<HomeSummary | null> {
  const a = await accountId();
  if (!("id" in a) || !a.id) return null;
  if (!cached || cached.id !== a.id || Date.now() - cached.at > FRESH_MS) cached = { id: a.id, at: Date.now(), p: getHome() };
  const mine = cached;
  try {
    const home = await mine.p;
    // the read answers for whoever is signed in when it runs: keep it only if that is still this account
    const b = await accountId();
    if ("id" in b && b.id === a.id) return home;
  } catch {}
  if (cached === mine) cached = null;
  return null;
}

export function PageBell() {
  const [data, setData] = useState<HomeSummary | null>(null);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("state")) return;
    let live = true;
    ownHome().then(
      (d) => live && setData(d),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return (
    <MoneyProvider currency={data?.profile.currency ?? "USD"} rate={data?.rate.usdcToLocal ?? 1}>
      <Notifications data={data} />
    </MoneyProvider>
  );
}
