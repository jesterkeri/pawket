"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { mockSession, type SessionUser } from "@/lib/mock";
import { NightSky } from "./NightSky";
import { PageBell } from "./PageBell";
import { ReceiveSheet } from "@/components/receive/ReceiveSheet";
import { SendSheet } from "@/components/send/SendSheet";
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
      <div className="app-content relative min-w-0 flex-1 pb-28 lg:pb-12">
        {/* the updates bell, top right on every page, level with the title */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30">
          <div className="mx-auto flex w-full max-w-[1180px] justify-end px-2 pt-[34px] lg:px-8 lg:pt-[42px]">
            <div className="pointer-events-auto">
              <PageBell />
            </div>
          </div>
        </div>
        {children}
      </div>
      <TabBar active={active} />
      <ReceiveSheet />
      <SendSheet />
    </div>
  );
}
