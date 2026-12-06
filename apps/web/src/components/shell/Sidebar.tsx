import Link from "next/link";
import { Wordmark } from "@/components/brand/TuxedoCat";
import { NetworkPill } from "@/components/ui/bits";
import { Home, Invoice, Pockets, Settings, Tax } from "@/components/ui/icons";

export type NavKey = "home" | "invoices" | "pockets" | "tax" | "settings";

export const NAV: { key: NavKey; label: string; href: string; Icon: typeof Home }[] = [
  { key: "home", label: "Home", href: "/home", Icon: Home },
  { key: "invoices", label: "Invoices", href: "/invoices", Icon: Invoice },
  { key: "pockets", label: "Pockets", href: "/pockets", Icon: Pockets },
  { key: "tax", label: "Tax", href: "/tax", Icon: Tax },
  { key: "settings", label: "Settings", href: "/settings", Icon: Settings },
];

/* Desktop sidebar: a dark panel in both modes (as in Caracal).
   Fix over Caracal: during setup no item is shown as active and the items are locked,
   because none of those pages can open until setup is done. */
export function Sidebar({ active, locked = false, user }: { active?: NavKey; locked?: boolean; user?: { name: string; email: string } }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-[240px] shrink-0 flex-col bg-[#0b0b0c] px-4 py-6 text-on-tux lg:flex">
      <div className="px-2">
        <Wordmark size={34} tone="light" />
      </div>
      <nav className="mt-9 flex flex-col gap-1" aria-label="Main">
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
