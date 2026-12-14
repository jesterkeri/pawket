"use client";

import { useState } from "react";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { CheckCircle, ErrorNote } from "@/components/ui/bits";
import { useMoney } from "@/components/ui/money";
import { billDate, clock } from "@/lib/format";
import { ARRIVAL_INFO, mockSortPayment, type ArrivalKind, type Transaction } from "@/lib/mock";

/** Already split into the pockets on arrival (the pockets program's own payment), so sorting it only labels it. */
export const inPockets = (t: Transaction) => !!t.split && Object.keys(t.split).length > 0;
import { sortPayment } from "@/lib/services/read";

/* Money arrived (Joshua, 6 Dec: "ask what it is"). Money sent straight to the wallet address doesn't
   come with an invoice saying what it's for, so Pawket doesn't split it until the user says what it
   was: payment for work is split like an invoice and counts as income; their own money, a refund or
   anything else goes to Spend and isn't counted as income. After Caracal's planned ARRIVAL_FLOW. */

const when = (iso: string) => `${billDate(iso.slice(0, 10)) === billDate(new Date().toISOString().slice(0, 10)) ? "today" : billDate(iso.slice(0, 10))} at ${clock(iso)}`;

export function ArrivedNote({ items, onSort }: { items: Transaction[]; onSort: (t: Transaction) => void }) {
  const fmt = useMoney();
  if (!items.length) return null;
  return (
    <div className="enter grid gap-2" style={{ "--i": 1 } as React.CSSProperties}>
      {items.map((t) => (
        <div key={t.id} className="rounded-[20px] bg-amber-soft p-4 text-on-amber-soft" role="status">
          <p className="text-[14px] leading-relaxed">
            <b className="font-semibold">Money arrived: {fmt.m(t.localAtTime, t.amountUsdc)}</b>{" "}
            {t.via === "link" ? `through your pay link, from ${t.fromChain ?? "Solana"}` : t.counterparty === "Your own wallet" ? "from your own wallet" : "from an address Pawket doesn’t know"}, {when(t.at)}.
            {t.payerNote && <> They wrote “{t.payerNote}”.</>}{" "}
            {/* money the pockets program received is split on arrival; only money sent straight to the wallet waits */}
            {inPockets(t) ? "It’s already split into your pockets. Tell Pawket what it was, so your income is right." : "It’s in your wallet, not in your pockets yet."}
          </p>
          <div className="mt-3">
            <Button size="md" onClick={() => onSort(t)}>
              What is it?
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

const KINDS: ArrivalKind[] = ["work", "own", "refund", "other"];

export function SortSheet({ t, preview, fail, onClose, onSorted }: { t: Transaction | null; preview: boolean; fail: boolean; onClose: () => void; onSorted: (t: Transaction) => void }) {
  const fmt = useMoney();
  const [kind, setKind] = useState<ArrivalKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  if ((t?.id ?? null) !== seen) {
    setSeen(t?.id ?? null);
    setKind(null);
    setErr(null);
  }

  const save = async () => {
    if (!t || !kind) return;
    setBusy(true);
    setErr(null);
    const r = preview ? await mockSortPayment(t, kind, { fail }) : await sortPayment(t, kind);
    setBusy(false);
    if (r.ok) onSorted(r.tx);
    else setErr(r.reason);
  };

  return (
    <Sheet open={!!t} onClose={() => !busy && onClose()} title="What was this money?">
      {t && (
        <div className="grid gap-4">
          <div>
            <p className="num text-[30px] font-light tracking-[-0.04em]">{fmt.m(t.localAtTime, t.amountUsdc)}</p>
            <p className="num text-[13.5px] text-muted">
              {fmt.other(t.localAtTime, t.amountUsdc)}, from {t.wallet}
              {t.fromChain ? ` on ${t.fromChain}` : ""}, {when(t.at)}
            </p>
            {t.payerNote && <p className="mt-2 rounded-[16px] bg-sunken/70 px-4 py-2.5 text-[14px]">They wrote “{t.payerNote}”</p>}
          </div>
          <div role="radiogroup" aria-label="What it was" className="flex flex-col gap-[3px]">
            {KINDS.map((k, i) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={`state flex items-center gap-3 px-4 py-3 text-left transition-colors ${segRadius(i, KINDS.length)} ${
                  kind === k ? "bg-[color-mix(in_srgb,var(--lavender)_24%,var(--card))]" : "bg-sunken"
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium">{ARRIVAL_INFO[k].label}</span>
                  <span className="block text-[13px] leading-snug text-muted">
                    {inPockets(t) ? (ARRIVAL_INFO[k].income ? "Counted as income." : "Not counted as income.") : ARRIVAL_INFO[k].line}
                  </span>
                </span>
                <CheckCircle on={kind === k} />
              </button>
            ))}
          </div>
          <p className="px-1 text-[12.5px] text-muted">You can change this later from the payment in Activity.</p>
          {err && <ErrorNote>{err}</ErrorNote>}
          <div className="flex gap-2">
            <Button type="button" variant="tonal" onClick={onClose} disabled={busy}>
              Not now
            </Button>
            <Button type="button" block disabled={!kind} loading={busy} onClick={save}>
              {kind === "work" && !inPockets(t) ? "Split it" : "Sort it"}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
