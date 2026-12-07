"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

type Tab = "activity" | "book" | "bills" | "goals" | "yield" | "split";

const TABS: { key: Tab; label: string; href: string; title: string; line: string }[] = [
  { key: "activity", label: "Activity", href: "/activity", title: "Activity", line: "Every payment in and out, worth what it was on the day." },
  { key: "book", label: "Book", href: "/book", title: "Book", line: "What your Spend pocket went on this month, needs to treats." },
  { key: "bills", label: "Bills", href: "/bills", title: "Bills", line: "Pawket sets money aside for these before anything reaches Spend." },
  { key: "goals", label: "Goals", href: "/goals", title: "Goals", line: "What you’re saving for, in your own currency." },
  { key: "yield", label: "Yield", href: "/yield", title: "Yield", line: "Let the USDC you’re saving earn while it waits." },
  { key: "split", label: "Split", href: "/split", title: "Split", line: "How every payment is shared out across your pockets, and in what order." },
];

/* Activity, Bills and Goals: their own pages on desktop (sidebar), one Money tab on phones with
   this switcher at the top (Joshua, 6 Dec). */
export function MoneyHeader({ active }: { active: Tab }) {
  const t = TABS.find((x) => x.key === active)!;
  // six tabs on a phone scroll sideways: bring the current one into view
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && nav.current) nav.current.scrollLeft = el.offsetLeft - nav.current.clientWidth / 2 + el.clientWidth / 2;
  }, []);
  return (
    <header className="enter">
      <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">
        <span className="lg:hidden">Money</span>
        <span className="hidden lg:inline">{t.title}</span>
      </h1>
      <nav ref={nav} aria-label="Money" className="mt-4 flex gap-1 overflow-x-auto [scrollbar-width:none] rounded-full bg-sunken p-1 lg:hidden">
        {TABS.map((x) => {
          const on = x.key === active;
          return (
            <Link
              key={x.key}
              href={x.href}
              aria-current={on ? "page" : undefined}
              className={`grid h-10 flex-1 shrink-0 place-items-center whitespace-nowrap rounded-full px-3 text-[14px] font-medium transition-[background-color,color,box-shadow] duration-200 ${
                on ? "fill-lavender font-medium" : "text-muted"
              }`}
            >
              {x.label}
            </Link>
          );
        })}
      </nav>
      <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">{t.line}</p>
    </header>
  );
}
