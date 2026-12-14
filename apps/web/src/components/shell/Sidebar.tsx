"use client";

import Link from "next/link";
import { PetAvatar } from "@/components/brand/PetAvatar";
import { Wordmark } from "@/components/brand/TuxedoCat";
import { NetworkPill } from "@/components/ui/bits";
import { Activity, Calculator, Calendar, Flag, Home, Invoice, Person, Plus, Pockets, QrCode, Spark, Tax } from "@/components/ui/icons";
import { openReceive } from "@/components/receive/ReceiveSheet";

export type NavKey = "home" | "agent" | "afford" | "invoices" | "bills" | "goals" | "activity" | "tax" | "me" | "escrow" | "yield" | "split" | "send" | "digest" | "book" | "wallet" | "debts" | "card";

/* Where an item shows: "both", "desktop" (sidebar only) or "phone" (tab bar only).
   Desktop lists every section. Phones keep five tabs: Bills, Goals and Activity sit under one
   Money tab (Joshua, 6 Dec), switched with the tabs at the top of those pages.
   Pockets have no page of their own: they live on Home and in the pages that use them. */
/** soon: the screen is a preview of sample data, not switched on yet (it says so at its top) */
export type NavItem = { key: NavKey | "money"; label: string; href: string; Icon: typeof Home; where: "both" | "desktop" | "phone"; soon?: true };
export const NAV: NavItem[] = [
  { key: "home", label: "Home", href: "/home", Icon: Home, where: "both" },
  { key: "afford", label: "Can I afford this?", href: "/afford", Icon: Calculator, where: "desktop", soon: true },
  { key: "invoices", label: "Invoices", href: "/invoices", Icon: Invoice, where: "both" },
  { key: "bills", label: "Bills", href: "/bills", Icon: Calendar, where: "desktop", soon: true },
  { key: "goals", label: "Goals", href: "/goals", Icon: Flag, where: "desktop", soon: true },
  { key: "activity", label: "Activity", href: "/activity", Icon: Activity, where: "desktop" },
  { key: "book", label: "Book", href: "/book", Icon: Invoice, where: "desktop", soon: true },
  { key: "digest", label: "Your week", href: "/digest", Icon: Spark, where: "desktop", soon: true },
  // Yield: in the services row's More sheet, not the sidebar (Joshua, 7 Dec)
  { key: "split", label: "Split", href: "/split", Icon: Pockets, where: "desktop" },
  // opens Activity, the first Money tab
  { key: "money", label: "Money", href: "/activity", Icon: Activity, where: "phone" },
  { key: "tax", label: "Tax", href: "/tax", Icon: Tax, where: "both", soon: true },
  // Me = profile and settings in one place (Joshua, 6 Dec: "profile = settings")
  { key: "me", label: "Me", href: "/me", Icon: Person, where: "both" },
];

/** The phone tab that holds a page (Bills, Goals and Activity live under Money). */
export const phoneTabFor = (k?: NavKey) => (k === "wallet" ? "me" : k === "bills" || k === "goals" || k === "activity" || k === "yield" || k === "split" || k === "digest" || k === "book" ? "money" : k);

/* Desktop sidebar: a dark panel in both modes.
   During setup no item is active and the items are locked (none of those pages can open yet). */
export function Sidebar({ active, locked = false, user }: { active?: NavKey; locked?: boolean; user?: { name: string; email: string } }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-[240px] shrink-0 flex-col bg-[#0b0b0c] px-4 py-6 text-on-tux lg:flex">
      <div className="px-2">
        <Wordmark size={34} tone="light" />
      </div>
      {!locked && (
        <div className="mt-7 flex items-center gap-2">
          <Link
            href="/invoices/new"
            className="state inline-flex h-12 items-center gap-2 whitespace-nowrap rounded-[18px] bg-white px-4 text-[14px] font-semibold text-[#0b0b0c] transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[26px]"
          >
            <Plus size={20} /> New invoice
          </Link>
          {/* receive to your address, or by invoice */}
          <button
            type="button"
            onClick={openReceive}
            aria-label="Receive money"
            title="Receive money"
            className="state grid size-12 place-items-center rounded-full bg-white/12 text-on-tux transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
          >
            <QrCode size={20} />
          </button>
        </div>
      )}
      <nav className={`${locked ? "mt-9" : "mt-5"} flex flex-col gap-1`} aria-label="Main">
        {NAV.filter((n) => n.where !== "phone").map(({ key, label, href, Icon, soon }) => {
          const on = key === active && !locked;
          const cls = `flex h-11 items-center gap-3 rounded-full px-4 text-[14px] font-medium transition-colors ${
            on ? "bg-white/12 text-on-tux" : locked ? "text-white/32" : "text-white/70 hover:bg-white/6 hover:text-on-tux"
          }`;
          return locked ? (
            <span key={key} className={cls} aria-disabled title="Finish setup to open">
              <Icon /> {label}
            </span>
          ) : (
            <Link key={key} href={href} className={cls} aria-current={on ? "page" : undefined}>
              <Icon /> {label}
              {soon && <span className="ml-auto text-[11px] font-semibold uppercase tracking-[0.04em] text-white/45">Soon</span>}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto space-y-4 px-2">
        <NetworkPill dark long />
        {user && (
          <div className="flex items-center gap-3">
            {/* your Pawket is your avatar */}
            <PetAvatar size={40} className="bg-white/12" />
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-semibold">{user.name}</span>
              <span className="block truncate text-[12px] text-on-tux-muted">{user.email}</span>
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
