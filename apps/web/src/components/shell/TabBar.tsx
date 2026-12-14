"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Calculator, Calendar, Flag, Invoice, Plus, QrCode, Send } from "@/components/ui/icons";
import { openReceive } from "@/components/receive/ReceiveSheet";
import { NAV, phoneTabFor, type NavKey } from "./Sidebar";

const ACTIONS = [
  { label: "Send money", href: "/send", Icon: Send, soon: true },
  { label: "Receive money", href: "#receive", Icon: QrCode },
  { label: "New invoice", href: "/invoices/new", Icon: Invoice },
  { label: "Add a bill", href: "/bills?add=1", Icon: Calendar, soon: true },
  { label: "Add a goal", href: "/goals?add=1", Icon: Flag, soon: true },
  { label: "Can I afford this?", href: "/afford", Icon: Calculator, soon: true },
];

/* Phones only: Caracal's floating tab bar (icons, the current one with its label) and, apart from it,
   a + button that opens the quick actions. */
export function TabBar({ active }: { active: NavKey }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="lg:hidden">
      {/* scrim */}
      <button
        aria-hidden={!open}
        tabIndex={-1}
        onClick={() => setOpen(false)}
        className={`fixed inset-0 z-30 bg-black/30 backdrop-blur-[2px] transition-opacity duration-200 ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />

      <div className="fixed inset-x-0 bottom-0 z-40 flex items-end justify-between gap-2 px-3 pb-[max(16px,env(safe-area-inset-bottom))]">
        <nav aria-label="Main" className="glass flex h-[58px] items-center gap-0.5 rounded-full p-[5px] shadow-[var(--shadow-float)]">
          {NAV.filter((n) => n.where !== "desktop").map(({ key, label, href, Icon, soon }) => {
            const on = key === phoneTabFor(active);
            return (
              <Link
                key={key}
                href={href}
                aria-label={soon ? `${label}, Soon` : label}
                aria-current={on ? "page" : undefined}
                className={`state relative flex h-12 items-center justify-center gap-1.5 rounded-full transition-[background-color,padding] duration-300 ease-[var(--spring-fast)] ${
                  on ? "bg-ink px-3.5 text-on-ink" : "w-10 text-muted"
                }`}
              >
                <Icon size={21} />
                {on && <span className="text-[14px] font-semibold">{label}</span>}
                {soon && !on && <span aria-hidden className="absolute right-1.5 top-2 size-1.5 rounded-full bg-current opacity-45" />}
              </Link>
            );
          })}
        </nav>

        <div className="relative">
          <ul
            role="menu"
            aria-label="Quick actions"
            aria-hidden={!open}
            className={`absolute bottom-[70px] right-0 flex flex-col items-end gap-2 ${open ? "" : "pointer-events-none"}`}
          >
            {ACTIONS.map(({ label, href, Icon, soon }, i) => (
              <li
                key={href}
                role="none"
                className="transition-[opacity,transform] duration-300 ease-[var(--spring-fast)]"
                style={{
                  opacity: open ? 1 : 0,
                  transform: open ? "none" : "translateY(10px) scale(0.96)",
                  transitionDelay: open ? `${(ACTIONS.length - 1 - i) * 30}ms` : "0ms",
                }}
              >
                <Link
                  role="menuitem"
                  href={href}
                  tabIndex={open ? 0 : -1}
                  onClick={(e) => {
                    if (href !== "#receive") return;
                    e.preventDefault();
                    setOpen(false);
                    openReceive();
                  }}
                  className="state flex h-12 items-center gap-2.5 whitespace-nowrap rounded-full bg-card pl-4 pr-5 text-[15px] font-medium shadow-[var(--shadow-float)]"
                >
                  <Icon size={20} /> {label}
                  {soon && <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-muted">Soon</span>}
                </Link>
              </li>
            ))}
          </ul>
          <button
            type="button"
            aria-label={open ? "Close quick actions" : "Quick actions"}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className={`state grid size-[58px] place-items-center fill-amber transition-[border-radius] duration-300 ease-[var(--spring-fast)] ${
              open ? "rounded-[29px]" : "rounded-[18px]"
            }`}
          >
            <Plus size={26} className={`transition-[rotate] duration-[420ms] ease-[var(--spring-default)] ${open ? "rotate-[135deg]" : ""}`} />
          </button>
        </div>
      </div>
    </div>
  );
}
