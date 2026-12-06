import Link from "next/link";
import { Wordmark } from "@/components/brand/TuxedoCat";
import { NetworkPill } from "@/components/ui/bits";
import { Activity, Calculator, Calendar, Flag, Home, Invoice, Plus, Settings, Tax } from "@/components/ui/icons";

export type NavKey = "home" | "agent" | "afford" | "invoices" | "bills" | "goals" | "activity" | "tax" | "settings";

/* Pawket has more sections than Caracal. Desktop lists them all; the phone tab bar keeps five
   (phone: true) and reaches the rest from Home and the + menu. Pockets have no page of their own
   (Joshua, 6 Dec): they live on Home and in the pages that use them (Activity, Tax, Invoices). */
export const NAV: { key: NavKey; label: string; href: string; Icon: typeof Home; phone: boolean }[] = [
  { key: "home", label: "Home", href: "/home", Icon: Home, phone: true },
  { key: "afford", label: "Can I afford this?", href: "/afford", Icon: Calculator, phone: false },
  { key: "invoices", label: "Invoices", href: "/invoices", Icon: Invoice, phone: true },
  { key: "bills", label: "Bills", href: "/bills", Icon: Calendar, phone: false },
  { key: "goals", label: "Goals", href: "/goals", Icon: Flag, phone: false },
  { key: "activity", label: "Activity", href: "/activity", Icon: Activity, phone: true },
  { key: "tax", label: "Tax", href: "/tax", Icon: Tax, phone: true },
  { key: "settings", label: "Settings", href: "/settings", Icon: Settings, phone: true },
];

/* Desktop sidebar: a dark panel in both modes.
   During setup no item is active and the items are locked (none of those pages can open yet). */
export function Sidebar({ active, locked = false, user }: { active?: NavKey; locked?: boolean; user?: { name: string; email: string } }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-[240px] shrink-0 flex-col bg-[#0b0b0c] px-4 py-6 text-on-tux lg:flex">
      <div className="px-2">
        <Wordmark size={34} tone="light" />
      </div>
      {!locked && (
        <Link
          href="/invoices/new"
          className="state mt-7 inline-flex h-12 items-center gap-2.5 self-start rounded-[18px] bg-white px-5 text-[14px] font-semibold text-[#0b0b0c] transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[26px]"
        >
          <Plus size={20} /> New invoice
        </Link>
      )}
      <nav className={`${locked ? "mt-9" : "mt-5"} flex flex-col gap-1`} aria-label="Main">
        {NAV.map(({ key, label, href, Icon }) => {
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
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto space-y-4 px-2">
        <NetworkPill dark long />
        {user && (
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/12 text-[14px] font-semibold">
              {user.name.split(" ").map((p) => p[0]).join("").slice(0, 2)}
            </span>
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
