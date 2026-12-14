"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { QR } from "@/components/ui/QR";
import { Sheet } from "@/components/ui/Sheet";
import { ErrorNote } from "@/components/ui/bits";
import { ArrowUpRight, Bell, Check, Copy, Send } from "@/components/ui/icons";
import { useMoney } from "@/components/ui/money";
import { billDate, clock, money, usdc } from "@/lib/format";
import { mockCancelInvoice, mockSaveInvoice, mockSendReminder, type Invoice } from "@/lib/mock";
import { cancelInvoice, saveInvoice } from "@/lib/services/invoices";
import { StatusPill } from "./parts";

const noop = () => () => {};
/** the app's own address, for pay links (the server render has none) */
export const useOrigin = () => useSyncExternalStore(noop, () => window.location.origin, () => "https://pawket.app");

/** Copies text and says so for a moment. */
export function CopyButton({ text, label, done = "Copied", variant = "tonal" }: { text: string; label: string; done?: string; variant?: "tonal" | "primary" }) {
  const [ok, setOk] = useState(false);
  return (
    <Button
      type="button"
      size="md"
      variant={variant}
      icon={ok ? <Check size={15} /> : <Copy size={16} />}
      onClick={() => {
        // "Copied" only once the browser has copied it (it may refuse, or have no clipboard off https)
        navigator.clipboard?.writeText(text).then(
          () => {
            setOk(true);
            setTimeout(() => setOk(false), 1600);
          },
          () => setOk(false),
        );
      }}
    >
      {ok ? done : label}
    </Button>
  );
}

function Line({ k, v, sub }: { k: ReactNode; v: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-4 py-2 [&+&]:border-t [&+&]:border-text/10">
      <span className="min-w-0 text-[14px] text-muted">{k}</span>
      <span className="shrink-0 text-right text-[14px] font-medium">
        {v}
        {sub && <span className="block text-[12.5px] font-normal text-muted">{sub}</span>}
      </span>
    </div>
  );
}

/** The pay link block: the link, Copy, Share, the Blink for X and the QR code. */
export function PayLink({ inv }: { inv: Invoice }) {
  const origin = useOrigin();
  const url = `${origin}${inv.payLink}`;
  const [qr, setQr] = useState(false);
  const canShare = useSyncExternalStore(noop, () => typeof navigator.share === "function", () => false);
  return (
    <div className="rounded-[20px] bg-sunken/70 p-4">
      <p className="text-[13px] font-medium text-muted">Pay link</p>
      <p className="num mt-1 break-all text-[15px] font-semibold">{url.replace(/^https?:\/\//, "")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <CopyButton text={url} label="Copy link" />
        {canShare && (
          <Button type="button" size="md" variant="tonal" icon={<Send size={16} />} onClick={() => navigator.share({ title: `Invoice ${inv.number ?? inv.id}`, url }).catch(() => {})}>
            Share
          </Button>
        )}
        <CopyButton text={inv.blinkUrl} label="Copy Blink for X" done="Blink copied" />
        <Button type="button" size="md" variant="text" aria-expanded={qr} onClick={() => setQr((q) => !q)}>
          {qr ? "Hide QR code" : "Show QR code"}
        </Button>
      </div>
      <div aria-hidden={!qr} className={`grid transition-[grid-template-rows] duration-300 ease-[var(--ease-standard)] ${qr ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="overflow-hidden">
          <div className="mt-4 flex items-center gap-4">
            <QR value={url} size={148} label={`QR code for ${inv.number ?? inv.id}`} />
            <p className="text-[13px] leading-snug text-muted">Your client scans it with their wallet app or phone camera to open the pay page.</p>
          </div>
        </div>
      </div>
      <p className="mt-3 text-[12.5px] leading-snug text-muted">Posted on X, the Blink shows a Pay button right in the post.</p>
    </div>
  );
}

/* One invoice: what it's for, where it stands, and what you can do next. */
/** `preview`: a ?state= preview, on sample data. Otherwise the account's own invoice: Pawket sends no reminders or email yet, so none is offered. */
export function InvoiceSheet({ inv, preview, fail, onClose, onChange }: { inv: Invoice | null; preview: boolean; fail: string | null; onClose: () => void; onChange: (i: Invoice) => void }) {
  const fmt = useMoney();
  const [busy, setBusy] = useState<"remind" | "cancel" | "send" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [seen, setSeen] = useState<string | null>(null);
  if ((inv?.id ?? null) !== seen) {
    setSeen(inv?.id ?? null);
    setErr(null);
    setConfirm(false);
  }

  const open = inv && (inv.status === "waiting" || inv.status === "overdue");
  const usd = inv?.currency === "USD";

  const remind = async () => {
    if (!inv) return;
    setBusy("remind");
    setErr(null);
    const r = await mockSendReminder(inv.id, { fail: fail === "remind" });
    setBusy(null);
    if (r.ok) onChange({ ...inv, lastReminderAt: r.at });
    else setErr(r.reason);
  };
  const cancel = async () => {
    if (!inv) return;
    setBusy("cancel");
    setErr(null);
    const r = preview ? await mockCancelInvoice(inv.id, { fail: fail === "cancel" }) : await cancelInvoice(inv.id);
    setBusy(null);
    setConfirm(false);
    if (r.ok) onChange({ ...inv, status: "cancelled" });
    else setErr(r.reason);
  };
  const send = async () => {
    if (!inv) return;
    setBusy("send");
    setErr(null);
    const r = preview ? await mockSaveInvoice({ ...inv, send: true }, { fail: fail === "send" }) : await saveInvoice({ ...inv, send: true });
    setBusy(null);
    if (r.ok) onChange(r.invoice);
    else setErr(r.reason);
  };

  return (
    <Sheet open={!!inv} onClose={() => !busy && onClose()} title={inv ? inv.client.name : "Invoice"}>
      {inv && (
        <div className="grid gap-4">
          <div>
            <p className="text-[13px] text-muted">
              {inv.number ?? inv.id}, {inv.status === "draft" ? "not sent yet" : inv.issuedAt ? `sent ${billDate(inv.issuedAt)}` : "never sent"}
            </p>
            <p className="num mt-2 text-[34px] font-light tracking-[-0.04em]">{usd ? money(inv.total, "USD") : fmt.m(inv.totalLocal, inv.quoteUsdc)}</p>
            <p className="num text-[14px] text-muted">
              {usd ? `${usdc(inv.quoteUsdc)}, about ${fmt.short(inv.totalLocal, inv.quoteUsdc)} today` : `About ${usdc(inv.quoteUsdc)} at today’s rate`}
            </p>
            <div className="mt-3">
              <StatusPill inv={inv} />
            </div>
          </div>

          <div className="rounded-[20px] bg-sunken/70 px-4">
            {inv.lineItems.map((l, i) => (
              <Line
                key={i}
                k={
                  <>
                    <span className="block text-text">{l.label}</span>
                    {l.qty > 1 && <span className="num block text-[12.5px]">{`${l.qty} × ${money(l.unitPrice, inv.currency)}`}</span>}
                  </>
                }
                v={<span className="num">{money(l.qty * l.unitPrice, inv.currency)}</span>}
              />
            ))}
            <Line k={<span className="font-semibold text-text">Total</span>} v={<span className="num text-[15px] font-semibold">{money(inv.total, inv.currency)}</span>} />
          </div>

          {inv.note && <p className="rounded-[20px] bg-sunken/70 px-4 py-3 text-[14px] leading-relaxed">“{inv.note}”</p>}

          {inv.status === "paid" && (
            <div className="rounded-[20px] bg-[color-mix(in_srgb,var(--good)_12%,transparent)] px-4 py-3.5">
              <p className="flex items-center gap-2 text-[15px] font-semibold text-good-text">
                <Check size={16} /> Paid {inv.paidAt && `${billDate(inv.paidAt.slice(0, 10))}, ${clock(inv.paidAt)}`}
              </p>
              <p className="num mt-1 text-[13.5px] text-muted">
                {usdc(inv.quoteUsdc)} arrived{inv.receivedLocal ? `, worth ${money(inv.receivedLocal, "NGN")} then` : ""}. Already split into your pockets.
              </p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                {inv.paymentId && (
                  <Link href={`/activity#${inv.paymentId}`} className="inline-flex items-center gap-1 text-[14px] font-semibold underline underline-offset-4">
                    See the payment <ArrowUpRight size={15} />
                  </Link>
                )}
                {/* the client's receipt, on the public pay page */}
                <Link href={inv.payLink} target="_blank" className="inline-flex items-center gap-1 text-[14px] font-semibold underline underline-offset-4">
                  Client’s receipt <ArrowUpRight size={15} />
                </Link>
              </div>
            </div>
          )}

          {inv.status === "cancelled" && <p className="rounded-[20px] bg-sunken/70 px-4 py-3 text-[14px] text-muted">Cancelled. The pay link no longer works.</p>}

          {open && (
            <>
              <PayLink inv={inv} />
              {preview && (
              <div className="rounded-[20px] bg-sunken/70 px-4">
                <Line
                  k="Reminders"
                  v={inv.reminders ? "On" : "Off"}
                  sub={inv.reminders ? "3 days before, on the day, 3 days after" : "Send one yourself when you need to"}
                />
                {inv.lastReminderAt && <Line k="Last reminder" v={billDate(inv.lastReminderAt.slice(0, 10))} sub={`To ${inv.client.email}`} />}
              </div>
              )}
            </>
          )}

          {err && <ErrorNote>{err}</ErrorNote>}

          {inv.status === "draft" && (
            <div className="flex gap-2">
              <Link
                href={`/invoices/new?draft=${inv.id}`}
                className="state inline-flex h-[52px] items-center rounded-[26px] bg-sunken px-5 text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
              >
                Edit draft
              </Link>
              <Button type="button" block icon={<Send size={18} />} loading={busy === "send"} onClick={send}>
                {preview ? `Send to ${inv.client.name}` : "Create the pay link"}
              </Button>
            </div>
          )}

          {open &&
            (confirm ? (
              <div className="rounded-[20px] bg-error-soft p-4">
                <p className="text-[14px] font-medium">Cancel {inv.number ?? inv.id}? The pay link stops working and {inv.client.name} can’t pay it.</p>
                <div className="mt-3 flex gap-2">
                  <Button type="button" size="md" variant="tonal" onClick={() => setConfirm(false)} disabled={busy === "cancel"}>
                    Keep it
                  </Button>
                  <Button type="button" size="md" loading={busy === "cancel"} onClick={cancel} className="bg-[var(--error)]! text-white!">
                    Cancel invoice
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {preview && (
                  <Button type="button" block icon={<Bell size={18} />} loading={busy === "remind"} onClick={remind} className="sm:flex-1">
                    Send a reminder now
                  </Button>
                )}
                <Button type="button" variant="text" onClick={() => setConfirm(true)} className="text-error!">
                  Cancel invoice
                </Button>
              </div>
            ))}
        </div>
      )}
    </Sheet>
  );
}
