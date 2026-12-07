"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CardFeature } from "@/components/features/CardFeature";
import { DebtFeature } from "@/components/features/DebtFeature";
import { ReferFeature } from "@/components/features/ReferFeature";
import { openReceive } from "@/components/receive/ReceiveSheet";
import { Sheet } from "@/components/ui/Sheet";
import { Calculator, Calendar, CreditCard, Debt, Gift, Lock, Piggy, QrCode, Send, Shield, TrendUp, Wallet } from "@/components/ui/icons";
import { isOn, type FeatureKey } from "@/lib/features";

/* Services on Home, after OPay's grid (Joshua, 6 Dec): one row (more icons on wider screens), "send, receive, escrow and debts there
   with more at the end", given a premium finish. More opens every service. Each opens its own screen;
   locked features carry a small lock and open as Coming soon. */

type SheetKey = "debts" | "referrals" | "card";
type Tile = {
  key: string;
  label: string;
  Icon: (p: { size?: number }) => ReactNode;
  /** the icon well: an accent fill class, or a quiet tonal one */
  well: string;
  href?: string;
  run?: () => void;
  sheet?: SheetKey;
  feature?: FeatureKey;
};

const quiet = "svc-well";

const ALL: Record<string, Tile> = {
  send: { key: "send", label: "Send", Icon: Send, well: quiet, href: "/send" },
  receive: { key: "receive", label: "Receive", Icon: QrCode, well: quiet, run: openReceive },
  escrow: { key: "escrow", label: "Escrow", Icon: Shield, well: quiet, href: "/escrow", feature: "escrow" },
  debts: { key: "debts", label: "Debts", Icon: Debt, well: quiet, href: "/debts", feature: "debts" },
  bills: { key: "bills", label: "Bills", Icon: Calendar, well: quiet, href: "/bills" },
  savings: { key: "savings", label: "Savings", Icon: Piggy, well: quiet, href: "/goals" },
  yield: { key: "yield", label: "Yield", Icon: TrendUp, well: quiet, href: "/yield", feature: "yield" },
  referrals: { key: "referrals", label: "Referrals", Icon: Gift, well: quiet, sheet: "referrals", feature: "referrals" },
  afford: { key: "afford", label: "Afford it?", Icon: Calculator, well: quiet, href: "/afford" },
  card: { key: "card", label: "Card", Icon: CreditCard, well: quiet, sheet: "card", feature: "card" },
  wallet: { key: "wallet", label: "Your wallet", Icon: Wallet, well: quiet, href: "/wallet" }, // token check (Joshua, 7 Dec)
};
const ROW = ["send", "receive", "escrow", "debts", "savings", "yield", "bills"];
/* responsive to the card's own width: phones show 4 + More, wider cards up to 7 + More */
const SHOW = ["", "", "", "", "hidden @[26rem]:block", "hidden @[32rem]:block", "hidden @[38rem]:block"];
// "Can I afford this?" lives in the + menu and the sidebar, not here (Joshua, 7 Dec)
const MORE = ["send", "receive", "escrow", "debts", "bills", "savings", "yield", "referrals", "card", "wallet"];

const MoreIcon = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="currentColor">
    <circle cx="7.5" cy="7.5" r="2" />
    <circle cx="16.5" cy="7.5" r="2" />
    <circle cx="7.5" cy="16.5" r="2" />
    <circle cx="16.5" cy="16.5" r="2" />
  </svg>
);

function Face({ label, Icon, well, locked }: { label: string; Icon: Tile["Icon"]; well: string; locked?: boolean }) {
  return (
    <>
      <span
        className={`relative grid size-[50px] place-items-center rounded-[17px] transition-[border-radius,scale] duration-300 ease-[var(--spring-fast)] group-hover:rounded-[20px] group-active:scale-95 ${well}`}
      >
        <Icon size={21} />
        {locked && (
          <span className="svc-lock absolute -right-1.5 -top-1.5 grid size-[19px] place-items-center rounded-full" aria-hidden>
            <Lock size={10} />
          </span>
        )}
      </span>
      <span className="text-[12.5px] font-medium leading-tight">{label}</span>
      {locked && <span className="sr-only">, coming soon</span>}
    </>
  );
}

export function Services() {
  const [sheet, setSheet] = useState<SheetKey | "more" | null>(null);
  const cls = "group flex w-full flex-col items-center gap-2 rounded-[20px] px-1 py-2.5 text-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--svc-accent-lo)]";

  const tile = (k: string, inSheet = false) => {
    const t = ALL[k];
    const face = <Face label={t.label} Icon={t.Icon} well={t.well} locked={!!t.feature && !isOn(t.feature)} />;
    const done = () => inSheet && setSheet(null);
    return t.href ? (
      <Link href={t.href} className={cls} onClick={done}>
        {face}
      </Link>
    ) : (
      <button
        type="button"
        className={cls}
        onClick={() => {
          if (t.run) {
            setSheet(null);
            t.run();
          } else setSheet(t.sheet ?? null);
        }}
      >
        {face}
      </button>
    );
  };

  return (
    <section aria-label="Services" className="svc-card @container rounded-[26px] px-2 py-1.5">
      <ul className="grid grid-cols-5 @[26rem]:grid-cols-6 @[32rem]:grid-cols-7 @[38rem]:grid-cols-8">
        {ROW.map((k, i) => (
          <li key={k} className={SHOW[i]}>
            {tile(k)}
          </li>
        ))}
        <li>
          <button type="button" className={cls} onClick={() => setSheet("more")} aria-haspopup="dialog">
            <Face label="More" Icon={MoreIcon} well={quiet} />
          </button>
        </li>
      </ul>

      <Sheet open={sheet === "more"} onClose={() => setSheet(null)} title="All services">
        <ul className="grid grid-cols-4 gap-y-1 sm:grid-cols-5">
          {MORE.map((k) => (
            <li key={k}>{tile(k, true)}</li>
          ))}
        </ul>
      </Sheet>
      <Sheet open={sheet === "debts" || sheet === "referrals" || sheet === "card"} onClose={() => setSheet(null)} title={sheet === "debts" ? "Debts" : sheet === "card" ? "The Pawket card" : "Referrals"}>
        {sheet === "debts" ? <DebtFeature /> : sheet === "referrals" ? <ReferFeature /> : sheet === "card" ? <CardFeature /> : null}
      </Sheet>
    </section>
  );
}
