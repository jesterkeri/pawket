"use client";

import { todayStr } from "@/components/ui/DatePicker";
import { Check } from "@/components/ui/icons";
import { billDate } from "@/lib/format";
import type { Invoice } from "@/lib/mock";

/* Small pieces shared by the Invoices list, the invoice sheet and New invoice. */

const DAY = 86400000;
const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY;
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** "Mon 15 Dec" without the weekday: "15 Dec" */
export const shortDay = (iso: string) => billDate(iso).replace(/^\S+ /, "");

/** Where an invoice stands, in words: "Due in 9 days", "6 days late", "Paid 6 Dec" */
export function statusText(inv: Invoice) {
  if (inv.status === "paid") return inv.paidAt ? `Paid ${shortDay(inv.paidAt.slice(0, 10))}` : "Paid";
  if (inv.status === "draft") return "Draft, not sent";
  if (inv.status === "cancelled") return "Cancelled";
  const d = dayNum(inv.dueDate) - dayNum(todayStr());
  if (inv.status === "overdue" || d < 0) return `${plural(Math.max(1, -d), "day")} late`;
  return d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due in ${plural(d, "day")}`;
}

export function StatusPill({ inv }: { inv: Invoice }) {
  const t = statusText(inv);
  const look =
    inv.status === "paid"
      ? "bg-[color-mix(in_srgb,var(--good)_14%,transparent)] text-good-text"
      : inv.status === "overdue"
        ? "bg-error-soft text-error"
        : inv.status === "waiting"
          ? "bg-[color-mix(in_srgb,var(--lavender)_40%,transparent)] text-text"
          : "bg-sunken text-muted";
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${look}`}>
      {inv.status === "paid" && <Check size={12} />}
      {t}
    </span>
  );
}

export const initials = (n: string) =>
  n
    .replace(/[^A-Za-z &]/g, "")
    .split(/\s+/)
    .filter((w) => w && w !== "&")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

export function ClientMark({ name, muted = false }: { name: string; muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid size-10 shrink-0 place-items-center rounded-[14px] text-[13px] font-semibold ${muted ? "bg-sunken text-muted" : "bg-[color-mix(in_srgb,var(--lavender)_55%,var(--card))] text-on-lavender"}`}
    >
      {initials(name)}
    </span>
  );
}

