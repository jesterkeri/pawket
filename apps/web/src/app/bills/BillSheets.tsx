"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/bits";
import { CreditCard } from "@/components/ui/icons";
import { DatePicker, todayStr } from "@/components/ui/DatePicker";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { Soon } from "@/components/ui/Soon";
import { useMoney } from "@/components/ui/money";
import { isOn } from "@/lib/features";
import { billDate, currencySymbol, moneyShort } from "@/lib/format";
import { mockMarkBillPaid, mockSaveBill, type Bill, type BillInput, type CurrencyCode } from "@/lib/mock";
import { payBill, removeBill, storeBill } from "@/lib/services/bills";
import { StatusChip, dueLine } from "./BillsView";

const OFFLINE = "Pawket couldn’t be reached, so nothing changed. Check your connection and try again.";

/* -------------------------------------------------------------- detail */

function Line({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-4 py-2 [&+&]:border-t [&+&]:border-text/10">
      <span className="text-[14px] text-muted">{k}</span>
      <span className="text-right text-[14px] font-medium">{v}</span>
    </div>
  );
}

export function BillDetailSheet({
  bill,
  sample,
  onClose,
  onPaid,
  onEdit,
}: {
  bill: Bill | null;
  /** sample data (?state=): nothing is saved to the account */
  sample: boolean;
  onClose: () => void;
  onPaid: () => void;
  onEdit: (b: Bill) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const b = bill;
  const fmt = useMoney();
  // a reason shown for one bill is not left on the next
  const [seen, setSeen] = useState(b?.id);
  if (seen !== b?.id) {
    setSeen(b?.id);
    setErr(null);
  }

  const markPaid = async () => {
    if (!b) return;
    setBusy(true);
    setErr(null);
    const r = await (sample ? mockMarkBillPaid(b) : payBill(b.id, b.dueDate)).catch(() => ({ ok: false as const, reason: OFFLINE }));
    setBusy(false);
    if (r.ok) onPaid();
    else setErr(r.reason);
  };

  return (
    <Sheet open={!!b} onClose={onClose} title={b?.name ?? "Bill"}>
      {b && (
        <div>
          <div className="flex items-center gap-2">
            <StatusChip b={b} />
            <span className="text-[13px] text-muted">{dueLine(b, fmt)}</span>
          </div>

          <div className="mt-4 rounded-[20px] bg-sunken/70 px-4">
            <Line k="Amount" v={<span className="num">{fmt.price(b.amount, b.currency, true)}</span>} />
            <Line k="Repeats" v={b.repeat === "monthly" ? "Every month" : b.repeat === "yearly" ? "Every year" : "Once"} />
            <Line k="Next due" v={billDate(b.dueDate)} />
            {b.repeat === "yearly" && b.monthlyShareLocal != null && (
              <Line k="Set aside each month" v={<span className="num">{fmt.m(b.monthlyShareLocal)}</span>} />
            )}
            {b.savedLocal != null && <Line k="Saved so far" v={<span className="num">{fmt.m(b.savedLocal)}</span>} />}
            {b.status === "short" && b.shortByLocal != null && (
              <Line k="Still short" v={<span className="num text-error">{fmt.m(b.shortByLocal)}</span>} />
            )}
            {b.priceChange && (
              <Line
                k="Price change"
                v={
                  <span className="num">
                    {fmt.price(b.priceChange.from, b.currency)} to {fmt.price(b.priceChange.to, b.currency)}, since {billDate(b.priceChange.since)}
                  </span>
                }
              />
            )}
            <Line
              k="Pays with"
              v={
                b.payWithCard ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CreditCard size={16} /> Pawket card {!isOn("card") && <Soon />}
                  </span>
                ) : (
                  "You pay it yourself"
                )
              }
            />
          </div>

          {b.currency === "USD" && (
            <p className="mt-3 px-1 text-[12.5px] text-muted">Held in USDC, so the exchange rate can’t leave this short.</p>
          )}

          {err && (
            <div className="mt-4">
              <ErrorNote>{err}</ErrorNote>
            </div>
          )}

          <div className="mt-5 flex gap-2">
            <Button variant="tonal" onClick={() => onEdit(b)}>
              Edit
            </Button>
            <Button block onClick={markPaid} loading={busy} disabled={b.status === "paid"}>
              {b.status === "paid" ? "Paid" : "Mark as paid"}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/* ---------------------------------------------------------------- form */

type Draft = { name: string; kind: "bill" | "subscription"; amount: string; currency: CurrencyCode; repeat: Bill["repeat"]; dueDate: string; priority: "1" | "2"; card: boolean };

const fromBill = (b: Bill | null, currency: CurrencyCode): Draft =>
  b
    ? {
        name: b.name,
        kind: b.kind ?? "bill",
        amount: String(b.amount),
        currency: b.currency,
        repeat: b.repeat,
        dueDate: b.dueDate,
        priority: b.priority <= 1 ? "1" : "2",
        card: !!b.payWithCard,
      }
    : { name: "", kind: "bill", amount: "", currency, repeat: "monthly", dueDate: "", priority: "2", card: false };

export function BillFormSheet({
  open,
  bill,
  fail,
  sample,
  currency,
  onClose,
  onSaved,
}: {
  open: boolean;
  bill: Bill | null;
  fail?: boolean;
  /** sample data (?state=): nothing is saved to the account */
  sample: boolean;
  /** the account's own currency */
  currency: CurrencyCode;
  onClose: () => void;
  /** the bill was saved or removed */
  onSaved: () => void;
}) {
  const [d, setD] = useState<Draft>(() => fromBill(bill, currency));
  const [seen, setSeen] = useState<Bill | null | undefined>(undefined);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // reset the draft each time the sheet opens
  if (open && seen !== bill) {
    setSeen(bill);
    setD(fromBill(bill, currency));
    setErr(null);
    setRemoving(false);
  }
  if (!open && seen !== undefined) setSeen(undefined);
  // opened by ?add=1 before the account's currency was read
  const [was, setWas] = useState(currency);
  if (was !== currency) {
    setWas(currency);
    if (!bill) setD((x) => ({ ...x, currency }));
  }

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const amount = Number(d.amount.replace(/[^\d.]/g, ""));
  const ok = d.name.trim().length > 0 && amount > 0 && d.dueDate.length === 10;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setErr(null);
    const input: BillInput = {
      id: bill?.id,
      name: d.name.trim(),
      kind: d.kind,
      amount,
      currency: d.currency,
      repeat: d.repeat,
      dueDate: d.dueDate,
      priority: Number(d.priority),
      payWithCard: d.card,
    };
    const r = await (sample ? mockSaveBill(input, { fail }) : storeBill(input)).catch(() => ({ ok: false as const, reason: OFFLINE }));
    setBusy(false);
    if (r.ok) onSaved();
    else setErr(r.reason);
  };
  const remove = async () => {
    if (!bill) return;
    if (!removing) return setRemoving(true);
    setBusy(true);
    setErr(null);
    const r = await (sample ? Promise.resolve({ ok: true as const }) : removeBill(bill.id)).catch(() => ({ ok: false as const, reason: OFFLINE }));
    setBusy(false);
    if (r.ok) onSaved();
    else setErr(r.reason);
  };
  // dollars, the account's own currency, and the bill's when it is from before a change of country
  const currencies = [...new Set<CurrencyCode>([currency, "USD", d.currency])];

  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";
  const cardOn = isOn("card");

  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title={bill ? `Edit ${bill.name}` : "Add a bill"}>
      <form onSubmit={save} className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <div>
          <label htmlFor="bill-name" className={label}>
            Name
          </label>
          <input id="bill-name" value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="Rent, Internet, Figma" maxLength={40} className={field} />
        </div>

        <div>
          <span className={label}>What kind</span>
          <Segmented
            className="mt-2"
            label="What kind"
            value={d.kind}
            onChange={(v) => set("kind", v)}
            options={[
              { value: "bill", label: "Bill" },
              { value: "subscription", label: "Subscription" },
            ]}
          />
        </div>

        <div>
          <label htmlFor="bill-amount" className={label}>
            Amount
          </label>
          <div className="mt-2 flex gap-2">
            <div className="flex h-[52px] min-w-0 flex-1 items-center gap-1 rounded-full bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
              <span className="text-muted">{currencySymbol(d.currency)}</span>
              <input
                id="bill-amount"
                inputMode="decimal"
                value={d.amount}
                onChange={(e) => set("amount", e.target.value.replace(/[^\d.]/g, "").replace(/^(\d{0,12})\d*(\.\d{0,2})?.*$/, "$1$2"))}
                placeholder="0"
                className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
              />
            </div>
            {currencies.length > 1 && (
              <Segmented className="w-[132px] shrink-0" label="Currency" value={d.currency} onChange={(v) => set("currency", v)} options={currencies.map((c) => ({ value: c, label: currencySymbol(c) }))} />
            )}
          </div>
          {d.currency === "USD" && currency !== "USD" && <p className="mt-2 px-1 text-[12.5px] text-muted">Held in USDC, so the exchange rate can’t leave it short.</p>}
        </div>

        <div>
          <span className={label}>Repeats</span>
          <Segmented
            className="mt-2"
            label="Repeats"
            value={d.repeat}
            onChange={(v) => set("repeat", v)}
            options={[
              { value: "monthly", label: "Monthly" },
              { value: "yearly", label: "Yearly" },
              { value: "one-off", label: "Once" },
            ]}
          />
          {d.repeat === "yearly" && amount > 0 && (
            <p className="mt-2 px-1 text-[12.5px] text-muted">
              Pawket sets aside {moneyShort(Math.round((amount / 12) * 100) / 100, d.currency)} a month for it.
            </p>
          )}
        </div>

        <div>
          <label htmlFor="bill-due" className={label}>
            {d.repeat === "one-off" ? "Due on" : "Next due"}
          </label>
          <DatePicker id="bill-due" value={d.dueDate} onChange={(v) => set("dueDate", v)} min={todayStr()} />
        </div>

        <div>
          <span className={label}>Priority</span>
          <Segmented
            className="mt-2"
            label="Priority"
            tone="amber"
            value={d.priority}
            onChange={(v) => set("priority", v)}
            options={[
              { value: "1", label: "Fill first" },
              { value: "2", label: "Normal" },
            ]}
          />
        </div>

        <div className="flex items-center gap-3 rounded-[20px] bg-sunken/70 px-4 py-3">
          <CreditCard size={20} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium">Pay with the Pawket card</span>
            <span className="block text-[12.5px] text-muted">Pawket pays it on the day, from the Bills pocket.</span>
          </span>
          {cardOn ? (
            <button
              type="button"
              role="switch"
              aria-checked={d.card}
              onClick={() => set("card", !d.card)}
              className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors ${d.card ? "bg-ink" : "bg-border-strong"}`}
            >
              <span className={`absolute top-1 size-6 rounded-full bg-card transition-transform ${d.card ? "translate-x-[24px]" : "translate-x-1"}`} />
            </button>
          ) : (
            <Soon />
          )}
        </div>

        {err && <ErrorNote>{err}</ErrorNote>}

        {bill && (
          <button type="button" onClick={remove} disabled={busy} className="justify-self-start px-1 text-[13.5px] font-medium text-error underline underline-offset-2">
            {removing ? "Tap again to remove it" : "Remove this bill"}
          </button>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="tonal" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" block disabled={!ok} loading={busy}>
            {bill ? "Save changes" : "Add bill"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
