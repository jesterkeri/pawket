"use client";

import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Alert, Bell, Calendar, ChevronRight, Flag, Invoice, Spark } from "@/components/ui/icons";
import { Shape, type ShapeName } from "@/components/ui/Shape";
import { useMoney, type MoneyFmt } from "@/components/ui/money";
import { billDate } from "@/lib/format";
import type { HomeSummary } from "@/lib/mock";

type Item = { key: string; href: string; shape?: ShapeName; fill?: string; ink?: string; Icon?: typeof Bell; avatar?: boolean; title: string; meta?: string; line: ReactNode; value?: string };

/* Things that need a look (unpaid invoices, the next bill, rate alerts, the weekly digest) live behind
   a bell at the top of Home, so the page itself stays calm. */
/** The companion's welcome, the one item that holds for every account. */
const WELCOME: Item = {
  key: "pawket",
  href: "/invoices/new",
  avatar: true,
  title: "Pawket",
  line: `Send your first invoice, and when the money arrives I’ll show you where every dollar went.`,
};

/** The bell's items from the account's own summary (see Notifications). */
function itemsFor(d: HomeSummary, fmt: MoneyFmt): Item[] {
  // "Send your first invoice" only while it is true: nothing sent and nothing arrived yet
  const out: Item[] = d.invoices.waiting || d.recentActivity.length || d.arrived ? [] : [WELCOME];
  if (d.arrived) {
    out.push({
      key: "arrived",
      href: `/activity#${d.arrived.id}`,
      shape: "burst",
      fill: "var(--amber)",
      ink: "#0b0b0c",
      Icon: Spark,
      title: d.arrived.count > 1 ? `${d.arrived.count} payments arrived` : "Money arrived",
      line: "No invoice came with them. Tell Pawket what they were.",
      value: fmt.short(d.arrived.amountLocal, d.arrived.amountUsdc),
    });
  }
  if (d.invoices.waiting) {
    out.push({
      key: "inv",
      href: "/invoices",
      shape: "cookie",
      fill: "var(--lavender)",
      ink: "var(--on-lavender)",
      Icon: Invoice,
      title: "Unpaid invoices",
      line: (
        <>
          {d.invoices.waiting} waiting
          {d.invoices.overdue > 0 && <span className="font-medium text-error">, {d.invoices.overdue} overdue</span>}
        </>
      ),
      value: fmt.short(d.invoices.waitingLocal, d.invoices.waitingUsdc),
    });
  }
  if (d.nextBill) {
    const b = d.nextBill;
    out.push({
      key: "bill",
      href: "/bills",
      shape: "sunny",
      fill: "var(--sunken)",
      ink: "var(--text)",
      Icon: Calendar,
      title: `Next bill: ${b.name}`,
      line: (
        <>
          {billDate(b.dueDate)},{" "}
          <span className={`font-medium ${b.status === "short" ? "text-error" : "text-good-text"}`}>{b.status === "short" ? "short" : "covered"}</span>
        </>
      ),
      value: fmt.price(b.amount, b.currency),
    });
  }
  if (d.goalAlert) {
    out.push({ key: "goal", href: `/goals#${d.goalAlert.goalId}`, shape: "flower", fill: "var(--amber)", ink: "#0b0b0c", Icon: Flag, title: "Heads up", line: d.goalAlert.text });
  }
  if (d.walletFlags) {
    out.push({ key: "wallet", href: "/wallet", shape: "burst", fill: "var(--error)", ink: "#fff", Icon: Alert, title: "Check your wallet", line: d.walletFlags.line });
  }
  if (d.digest) {
    out.push({ key: "week", href: "/digest", shape: "clover", fill: "var(--sunken)", ink: "var(--text)", Icon: Spark, title: "Your week", line: d.digest.line });
  }
  return out;
}

/** `data` is the signed-in account's own summary, read from its account and wallet, or null (not read yet, not
 *  readable, or a ?state= preview): then the bell holds just the welcome, never a payment, invoice, bill or alert the
 *  person never had. Sample data is never passed here. */
export function Notifications({ data }: { data: HomeSummary | null }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();
  const fmt = useMoney();
  const items = data ? itemsFor(data, fmt) : [WELCOME];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        aria-label={items.length ? `Updates, ${items.length} new` : "Updates"}
        className="relative grid size-11 place-items-center rounded-full transition-transform duration-200 ease-[var(--spring-fast)] active:scale-90"
      >
        <Bell size={26} />
        {items.length > 0 && (
          <span className="absolute right-0.5 top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-ink px-1 text-[11px] font-bold leading-none text-on-ink">
            {items.length}
          </span>
        )}
      </button>

      <div
        id={id}
        role="dialog"
        aria-label="Updates"
        aria-hidden={!open}
        className={`absolute right-0 top-[52px] z-40 w-[min(380px,calc(100vw-32px))] origin-top-right rounded-[24px] bg-surface p-2 shadow-[0_0_0_1px_var(--border),var(--shadow-float)] transition-[opacity,scale,translate] ${
          open
            ? "scale-100 opacity-100 duration-[380ms] ease-[var(--spring-fast)]"
            : "pointer-events-none -translate-y-1.5 scale-[0.9] opacity-0 duration-150 ease-[var(--ease-standard)]"
        }`}
      >
        <p className="px-3 pb-2 pt-2 text-[13px] font-semibold text-muted">Updates</p>
        {items.length ? (
          <ul key={open ? "open" : "shut"} className={`grid gap-[3px] ${open ? "cascade" : ""}`}>
            {items.map((it, i) => (
              <li key={it.key}>
                <Link
                  href={it.href}
                  tabIndex={open ? 0 : -1}
                  className={`state flex items-center gap-3 bg-card px-3 py-3 shadow-[0_0_0_1px_var(--border)] ${i === 0 ? "rounded-t-[18px]" : "rounded-t-[6px]"} ${
                    i === items.length - 1 ? "rounded-b-[18px]" : "rounded-b-[6px]"
                  }`}
                >
                  {it.avatar ? (
                    <CatTile size={40} className="self-start" />
                  ) : (
                    it.shape &&
                    it.Icon && (
                      <Shape name={it.shape} fill={it.fill ?? "var(--sunken)"} className="size-10">
                        <span className="grid" style={{ color: it.ink }}>
                          <it.Icon size={18} />
                        </span>
                      </Shape>
                    )
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate text-[14.5px] font-semibold">{it.title}</span>
                      {it.meta && <span className="shrink-0 text-[12px] text-muted">{it.meta}</span>}
                    </span>
                    <span className="block text-[13px] leading-snug text-muted">{it.line}</span>
                  </span>
                  {it.value && <span className="num whitespace-nowrap text-[14px] font-semibold">{it.value}</span>}
                  <ChevronRight size={16} className="shrink-0 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {items.length ? (
          <CoinGeckoCredit className="px-3 pb-1 pt-2" />
        ) : (
          <div className="flex items-center gap-3 rounded-[18px] bg-card px-3 py-4 shadow-[0_0_0_1px_var(--border)]">
            <CatTile size={36} />
            <p className="text-[14px] text-muted">You&rsquo;re all caught up.</p>
          </div>
        )}
      </div>
    </div>
  );
}
