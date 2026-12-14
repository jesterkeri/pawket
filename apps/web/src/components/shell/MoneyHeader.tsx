import Link from "next/link";

type Tab = "activity" | "book" | "bills" | "goals" | "yield" | "split";

/* soon: a preview of sample data, not switched on yet (its page says so at the top) */
const TABS: { key: Tab; label: string; href: string; title: string; line: string; soon?: true }[] = [
  { key: "activity", label: "Activity", href: "/activity", title: "Activity", line: "Every payment in and out, worth what it was on the day." },
  { key: "book", label: "Book", href: "/book", title: "Book", line: "What your Spend pocket went on this month, needs to treats.", soon: true },
  { key: "bills", label: "Bills", href: "/bills", title: "Bills", line: "Pawket sets money aside for these before anything reaches Spend.", soon: true },
  { key: "goals", label: "Goals", href: "/goals", title: "Goals", line: "What you’re saving for, in your own currency.", soon: true },
  { key: "yield", label: "Yield", href: "/yield", title: "Yield", line: "Let the USDC you’re saving earn while it waits.", soon: true },
  { key: "split", label: "Split", href: "/split", title: "Split", line: "How every payment is shared out across your pockets, and in what order." },
];

/* Activity, Bills and Goals: their own pages on desktop (sidebar), one Money tab on phones with
   this switcher at the top (Joshua, 6 Dec). The switcher spans the full width, six equal tabs, no side
   scroll (Joshua, 7 Dec); it reaches past the 52px the header keeps for the bell. */
export function MoneyHeader({ active }: { active: Tab }) {
  const t = TABS.find((x) => x.key === active)!;
  return (
    <header className="enter">
      <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">
        <span className="lg:hidden">Money</span>
        <span className="hidden lg:inline">{t.title}</span>
      </h1>
      <nav aria-label="Money" className="-mr-[52px] mt-4 grid grid-cols-6 gap-0.5 rounded-full bg-sunken p-1 lg:hidden">
        {TABS.map((x) => {
          const on = x.key === active;
          return (
            <Link
              key={x.key}
              href={x.href}
              aria-current={on ? "page" : undefined}
              className={`grid h-10 min-w-0 place-items-center whitespace-nowrap rounded-full px-0.5 text-[13px] font-medium min-[420px]:text-[14px] transition-[background-color,color,box-shadow] duration-200 ${
                on ? "fill-lavender font-medium" : "text-muted"
              }`}
            >
              <span>
                {x.label}
                {/* no room for the word on a phone: a dot, and the words for screen readers */}
                {x.soon && <span aria-hidden className="ml-0.5 inline-block size-1.5 rounded-full bg-current align-super opacity-45" />}
                {x.soon && <span className="sr-only">, Soon</span>}
              </span>
            </Link>
          );
        })}
      </nav>
      <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">{t.line}</p>
    </header>
  );
}
