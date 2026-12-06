"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { mockSession, type SessionUser } from "@/lib/mock";
import { NightSky } from "./NightSky";
import { WeatherSky } from "./WeatherSky";
import { Sidebar, type NavKey } from "./Sidebar";
import { TabBar } from "./TabBar";

const noop = () => () => {};
const FALLBACK: SessionUser = { name: "Ada Okafor", email: "ada.okafor@gmail.com" };
let cached: SessionUser | null = null;
const readUser = () => (cached ??= mockSession.get());

/* Signed-in pages: the page wash, the desktop sidebar and the phone tab bar around the page. */
export function AppShell({ active, children }: { active: NavKey; children: ReactNode }) {
  const user = useSyncExternalStore(noop, readUser, () => FALLBACK);
  return (
    <div className="wash flex min-h-dvh">
      <NightSky />
      <WeatherSky />
      <Sidebar active={active} user={user} />
      <div className="min-w-0 flex-1 pb-28 lg:pb-12">{children}</div>
      <TabBar active={active} />
    </div>
  );
}
