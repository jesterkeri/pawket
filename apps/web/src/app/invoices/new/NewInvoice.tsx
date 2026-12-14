"use client";

import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useSessionUser } from "@/lib/services/account";
import { Peek } from "@/components/brand/Peek";
import { Button } from "@/components/ui/Button";
import { DatePicker, todayStr } from "@/components/ui/DatePicker";
import { Segmented } from "@/components/ui/Segmented";
import { Soon } from "@/components/ui/Soon";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Close, Plus, Send } from "@/components/ui/icons";
import { MoneyProvider } from "@/components/ui/money";
import { isOn } from "@/lib/features";
import { billDate, currencyPlural, currencySymbol, money, usdc } from "@/lib/format";
import { AFFORD_CONTEXT, getInvoice as getSampleInvoice, mockSaveInvoice, type CurrencyCode, type Invoice, type InvoiceLine } from "@/lib/mock";
import { getInvoice, getInvoices, saveInvoice } from "@/lib/services/invoices";
import { PayLink } from "../InvoiceSheet";

type Row = { key: string; label: string; qty: string; price: string };
type Draft = {
  name: string;
  email: string;
  currency: CurrencyCode;
  rows: Row[];
  due: string;
  note: string;
  reminders: boolean;
};

let rowKey = 0;
const newRow = (r?: Partial<Row>): Row => ({
  key: `r${rowKey++}`,
  label: "",
  qty: "1",
  price: "",
  ...r,
});
const plusDays = (n: number) => {
  const d = new Date(`${todayStr()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const blank = (): Draft => ({
  name: "",
  email: "",
  currency: "USD",
  rows: [newRow()],
  due: plusDays(14),
  note: "",
  reminders: true,
});
const fromInvoice = (i: Invoice): Draft => ({
  name: i.client.name,
  email: i.client.email,
  currency: i.currency,
  rows: i.lineItems.map((l) => newRow({ label: l.label, qty: String(l.qty), price: String(l.unitPrice) })),
  due: i.dueDate,
  note: i.note ?? "",
  reminders: i.reminders,
});
const num = (s: string) => Number(s.replace(/[^\d.]/g, "")) || 0;
/** The sample account's rate and currency, for a ?state= preview only. */
const SAMPLE = { currency: "NGN" as CurrencyCode, rate: AFFORD_CONTEXT.rate.usdcToLocal };

/* New invoice (and editing a draft): the form on the left with Pawket writing it, and on wide screens
   a live preview of what the client will see. Creating it gives a pay link, a QR code and a Blink. */
export function NewInvoice() {
  const params = useSearchParams();
  const draftId = params.get("draft");
  // a ?state= preview uses sample data and saves nothing; otherwise the signed-in account's own
  const preview = !!params.get("state");
  const fail = params.get("fail") === "save";
  // the account's currency and today's rate (CoinGecko), for the second "Price it in" choice and the USDC estimate
  const [acct, setAcct] = useState<{ currency: CurrencyCode; rate: number } | null>(preview ? SAMPLE : null);
  const [d, setD] = useState<Draft>(blank);
  const [loading, setLoading] = useState(!!draftId);
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState<Invoice | null>(null);
  // the sender is the account Supabase confirms (blank until it answers)
  const user = useSessionUser()?.name ?? "";
  const uid = useId();

  useEffect(() => {
    if (preview) return;
    let live = true;
    getInvoices().then(
      (p) => live && setAcct({ currency: p.currency, rate: p.rate.usdcToLocal }),
      (e: Error) => live && setErr(e.message),
    );
    return () => {
      live = false;
    };
  }, [preview]);

  useEffect(() => {
    if (!draftId) return;
    let live = true;
    (preview ? getSampleInvoice(draftId) : getInvoice(draftId)).then(
      (i) => {
        if (!live) return;
        if (i) setD(fromInvoice(i));
        setLoading(false);
      },
      (e: Error) => {
        if (!live) return;
        setErr(e.message);
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [draftId, preview]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setRow = (key: string, patch: Partial<Row>) =>
    setD((x) => ({
      ...x,
      rows: x.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    }));
  const lines: InvoiceLine[] = d.rows
    .filter((r) => r.label.trim() && num(r.price) > 0)
    .map((r) => ({
      label: r.label.trim(),
      qty: Math.max(1, Math.round(num(r.qty) || 1)),
      unitPrice: num(r.price),
    }));
  const total = lines.reduce((a, l) => a + l.qty * l.unitPrice, 0);
  const rate = acct && d.currency === acct.currency ? acct.rate : null;
  const totalUsdc = d.currency === "USD" ? total : rate ? total / rate : null;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim());
  const problems = [
    !d.name.trim() && "Add who the invoice is for.",
    !emailOk && "Add their email, so the invoice says who it is for.",
    lines.length === 0 && "Add at least one item with a price.",
    !d.due && "Pick a due date.",
  ].filter(Boolean) as string[];

  const save = async (send: boolean) => {
    setTried(true);
    if (send && problems.length) return;
    if (!send && !d.name.trim()) return;
    setBusy(send ? "send" : "draft");
    setErr(null);
    const input = {
        id: draftId ?? undefined,
        client: { name: d.name.trim(), email: d.email.trim() },
        lineItems: lines,
        currency: d.currency,
        dueDate: d.due,
        note: d.note.trim() || undefined,
        // Pawket sends no reminders yet, so a real invoice never says it will
        reminders: preview && d.reminders,
        send,
    };
    const r = preview ? await mockSaveInvoice(input, { fail }) : await saveInvoice(input);
    setBusy(null);
    if (!r.ok) return setErr(r.reason);
    setDone(r.invoice);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const field = "h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";
  const sym = currencySymbol(d.currency);
  const local = acct && acct.currency !== "USD" ? acct.currency : null;
  const plural = local ? currencyPlural(local) : "";

  return (
    <MoneyProvider currency={acct?.currency ?? "USD"} rate={acct?.rate ?? 1}>
      {done ? (
        <Ready
          inv={done}
          preview={preview}
          onAnother={() => {
            setDone(null);
            setD(blank());
            setTried(false);
            window.history.replaceState(null, "", "/invoices/new");
          }}
        />
      ) : (
        <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
          <Peek mood="writing" className="mt-14">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save(true);
              }}
              aria-busy={loading}
              className={`card grid grid-cols-[minmax(0,1fr)] gap-6 p-5 lg:p-7 ${loading ? "pointer-events-none opacity-60" : ""}`}
            >
              <fieldset className="grid gap-4">
                <legend className="mb-3 text-[15px] font-semibold text-section">Who it’s for</legend>
                <div>
                  <label htmlFor={`${uid}-name`} className={label}>
                    Client or company
                  </label>
                  <input
                    id={`${uid}-name`}
                    value={d.name}
                    onChange={(e) => set("name", e.target.value)}
                    placeholder="Halden Studio"
                    maxLength={60}
                    autoComplete="organization"
                    className={`mt-2 ${field}`}
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-email`} className={label}>
                    Their email
                  </label>
                  <input
                    id={`${uid}-email`}
                    type="email"
                    value={d.email}
                    onChange={(e) => set("email", e.target.value)}
                    placeholder="accounts@haldenstudio.com"
                    autoComplete="email"
                    aria-invalid={tried && !emailOk}
                    className={`mt-2 ${field}`}
                  />
                </div>
              </fieldset>

              <fieldset className="grid gap-3">
                <legend className="mb-3 text-[15px] font-semibold text-section">What it’s for</legend>
                <div>
                  <span className={label}>Price it in</span>
                  <Segmented
                    className="mt-2"
                    label="Price it in"
                    value={d.currency}
                    onChange={(v) => set("currency", v)}
                    options={[{ value: "USD", label: "US dollars" }, ...(local ? [{ value: local, label: plural.charAt(0).toUpperCase() + plural.slice(1) }] : [])]}
                  />
                  <p className="mt-2 px-1 text-[12.5px] text-muted">
                    {d.currency === "USD"
                      ? "Your client pays the same amount in USDC, a digital dollar."
                      : "Your client pays this in USDC, at today’s rate when you send it."}
                  </p>
                  {d.currency !== "USD" && <CoinGeckoCredit className="mt-1 px-1" />}
                </div>
                <ul className="grid gap-2">
                  {d.rows.map((r, i) => (
                    <li
                      key={r.key}
                      className="enter grid grid-cols-[minmax(0,1fr)_64px_minmax(0,128px)_40px] items-center gap-2 max-sm:grid-cols-[64px_minmax(0,1fr)_40px]"
                    >
                      <input
                        aria-label={`Item ${i + 1}`}
                        value={r.label}
                        onChange={(e) => setRow(r.key, { label: e.target.value })}
                        placeholder={i === 0 ? "Brand refresh, phase 2" : "What you did"}
                        maxLength={80}
                        className={`${field} max-sm:col-span-3`}
                      />
                      <input
                        aria-label={`Item ${i + 1} quantity`}
                        inputMode="numeric"
                        value={r.qty}
                        onChange={(e) =>
                          setRow(r.key, {
                            qty: e.target.value.replace(/\D/g, ""),
                          })
                        }
                        className={`${field} num px-0 text-center`}
                      />
                      <span className="flex h-[52px] min-w-0 items-center gap-1 rounded-full bg-sunken px-4 focus-within:ring-2 focus-within:ring-ink">
                        <span className="text-muted">{sym}</span>
                        <input
                          aria-label={`Item ${i + 1} price`}
                          inputMode="decimal"
                          value={r.price}
                          onChange={(e) =>
                            setRow(r.key, {
                              price: e.target.value.replace(/[^\d.]/g, ""),
                            })
                          }
                          placeholder="0"
                          className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
                        />
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove item ${i + 1}`}
                        disabled={d.rows.length === 1}
                        onClick={() =>
                          set(
                            "rows",
                            d.rows.filter((x) => x.key !== r.key),
                          )
                        }
                        className="state grid size-10 place-items-center rounded-full text-muted disabled:opacity-30"
                      >
                        <Close size={18} />
                      </button>
                    </li>
                  ))}
                </ul>
                <div>
                  <Button
                    type="button"
                    size="md"
                    variant="tonal"
                    icon={<Plus size={18} />}
                    onClick={() => set("rows", [...d.rows, newRow()])}
                    disabled={d.rows.length >= 12}
                  >
                    Add an item
                  </Button>
                </div>
              </fieldset>

              <fieldset className="grid gap-4">
                <legend className="mb-3 text-[15px] font-semibold text-section">When and how</legend>
                <div>
                  <label htmlFor={`${uid}-due`} className={label}>
                    Due
                  </label>
                  <div className="mt-2">
                    <DatePicker id={`${uid}-due`} value={d.due} onChange={(v) => set("due", v)} min={todayStr()} />
                  </div>
                </div>
                <div>
                  <label htmlFor={`${uid}-note`} className={label}>
                    Note to your client <span className="font-normal">(optional)</span>
                  </label>
                  <textarea
                    id={`${uid}-note`}
                    value={d.note}
                    onChange={(e) => set("note", e.target.value)}
                    rows={2}
                    maxLength={240}
                    placeholder="Thanks for the smooth project."
                    className="mt-2 w-full resize-none rounded-[22px] bg-sunken px-5 py-3.5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink"
                  />
                </div>
                {/* reminders by email: a preview only, Pawket sends none yet */}
                {preview && (
                <div className="flex items-center gap-4 rounded-[22px] bg-sunken/70 px-4 py-3.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium">Remind them for me</span>
                    <span className="block text-[12.5px] text-muted">3 days before, on the day and 3 days after, by email</span>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={d.reminders}
                    aria-label="Remind them for me"
                    onClick={() => set("reminders", !d.reminders)}
                    className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 ${d.reminders ? "bg-ink" : "bg-border-strong"}`}
                  >
                    <span
                      className={`absolute left-0 top-1 size-6 rounded-full bg-card transition-[translate] duration-300 ease-[var(--spring-fast)] ${d.reminders ? "translate-x-[24px]" : "translate-x-1"}`}
                    />
                  </button>
                </div>
                )}
                {/* milestones: designed, locked for the hackathon (lib/features.ts) */}
                <div className="flex items-center gap-4 rounded-[22px] bg-sunken/40 px-4 py-3.5" aria-disabled={!isOn("milestones")}>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-[15px] font-medium">Split into milestones {!isOn("milestones") && <Soon />}</span>
                    <span className="block text-[12.5px] text-muted">
                      Your client funds each part up front, and it’s released to you as they approve the work.
                    </span>
                  </span>
                </div>
              </fieldset>

              <div className="flex flex-wrap items-end justify-between gap-3 rounded-[22px] bg-sunken/70 px-5 py-4">
                <span>
                  <span className="block text-[13px] font-medium text-muted">Total</span>
                  <span className="num block text-[28px] font-light tracking-[-0.03em]">{money(total, d.currency)}</span>
                </span>
                <span className="num pb-1 text-[13px] text-muted">{totalUsdc === null ? "" : d.currency === "USD" ? `${usdc(totalUsdc)} to you` : `About ${usdc(totalUsdc)} today`}</span>
              </div>

              {tried && problems.length > 0 && (
                <ul className="grid gap-1 rounded-[18px] bg-error-soft px-4 py-3 text-[14px] text-error" role="alert">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              {err && <ErrorNote>{err}</ErrorNote>}

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="tonal"
                  className="shrink-0 whitespace-nowrap"
                  loading={busy === "draft"}
                  disabled={!!busy || !d.name.trim()}
                  onClick={() => save(false)}
                >
                  Save draft
                </Button>
                <Button type="submit" block icon={<Send size={18} />} loading={busy === "send"} disabled={!!busy}>
                  {preview ? "Create and send" : "Create the pay link"}
                </Button>
              </div>
            </form>
          </Peek>

          <Preview d={d} lines={lines} total={total} totalUsdc={totalUsdc} from={user} />
        </div>
      )}
    </MoneyProvider>
  );
}

/* What the client will see on the pay page, as you type. */
function Preview({ d, lines, total, totalUsdc, from }: { d: Draft; lines: InvoiceLine[]; total: number; totalUsdc: number | null; from: string }) {
  return (
    <StickyColumn className="enter lg:mt-14" style={{ "--i": 2 } as React.CSSProperties}>
      <section aria-label="Preview">
        <p className="mb-2.5 px-1 text-[15px] font-semibold text-section">What {d.name.trim() || "your client"} sees</p>
        <div className="rounded-[28px] bg-white p-6 text-[#0b0b0c] shadow-[0_0_0_1px_rgb(0_0_0/0.06),var(--shadow-card)]">
          <p className="text-[13px] text-[#6b6b72]">Invoice from</p>
          <p className="text-[19px] font-semibold tracking-[-0.01em]">{from}</p>
          <p className="num mt-4 text-[38px] font-light leading-none tracking-[-0.04em]">{money(total, d.currency)}</p>
          <p className="mt-1.5 text-[13px] text-[#6b6b72]">Due {d.due ? billDate(d.due) : "on a date you pick"}</p>
          <ul className="mt-5 grid gap-2 border-t border-black/8 pt-4 text-[14px]">
            {(lines.length ? lines : [{ label: "Your first item", qty: 1, unitPrice: 0 }]).map((l, i) => (
              <li key={i} className={`flex justify-between gap-4 ${lines.length ? "" : "text-[#9a9aa2]"}`}>
                <span className="min-w-0">
                  {l.label}
                  {l.qty > 1 && <span className="num text-[#6b6b72]">{` × ${l.qty}`}</span>}
                </span>
                <span className="num shrink-0">{money(l.qty * l.unitPrice, d.currency)}</span>
              </li>
            ))}
          </ul>
          {d.note.trim() && <p className="mt-4 rounded-[16px] bg-[#f3f2f6] px-4 py-3 text-[13.5px] leading-relaxed">“{d.note.trim()}”</p>}
          <span aria-hidden className="mt-5 flex h-[52px] items-center justify-center rounded-[26px] bg-[#0b0b0c] text-[15px] font-medium text-white">
            Pay {money(total, d.currency)}
          </span>
          <p className="num mt-2.5 text-center text-[12.5px] text-[#6b6b72]">{totalUsdc === null ? "" : `${usdc(totalUsdc)}. `}Pay with USDC. Network fee covered.</p>
        </div>
      </section>
    </StickyColumn>
  );
}

/* Created: the link, QR and Blink to share, with Pawket cheering over it. */
function Ready({ inv, preview, onAnother }: { inv: Invoice; preview: boolean; onAnother: () => void }) {
  const sent = inv.status !== "draft";
  return (
    <div className="mx-auto mt-2 max-w-[620px]">
      <Peek mood={sent ? "hooray" : "happy"} className="mt-14">
        <section className="card p-6 lg:p-7" aria-live="polite">
          <p className="text-[13px] font-medium text-muted">{inv.number ?? inv.id}</p>
          <h2 className="mt-1 text-[26px] font-medium leading-tight tracking-[-0.02em]">{sent ? (preview ? `Sent to ${inv.client.name}` : `Ready for ${inv.client.name}`) : "Draft saved"}</h2>
          <p className="mt-2 text-[14.5px] text-muted">
            {sent
              ? preview
                ? `We emailed it to ${inv.client.email}. Share the link wherever you talk to them too.`
                : "Its pay link is live. Copy it and send it to them wherever you talk: Pawket doesn’t email it."
              : "It isn’t sent yet. Open it from Invoices when you’re ready."}
          </p>
          <p className="num mt-4 text-[34px] font-light tracking-[-0.04em]">{money(inv.total, inv.currency)}</p>
          <p className="text-[13px] text-muted">Due {billDate(inv.dueDate)}</p>
          {sent && (
            <div className="mt-5">
              <PayLink inv={inv} />
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-2">
            <Link
              href="/invoices"
              className="state inline-flex h-[52px] items-center rounded-[26px] fill-ink px-6 text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
            >
              See your invoices
            </Link>
            <Button type="button" variant="tonal" icon={<Plus size={18} />} onClick={onAnother}>
              New invoice
            </Button>
          </div>
        </section>
      </Peek>
    </div>
  );
}
