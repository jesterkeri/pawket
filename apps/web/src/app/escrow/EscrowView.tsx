"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Peek } from "@/components/brand/Peek";
import { CatTile } from "@/components/brand/TuxedoCat";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { Soon } from "@/components/ui/Soon";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Check, Lock, Plus } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { isOn } from "@/lib/features";
import { billDate, splitFigure, usdc } from "@/lib/format";
import { getEscrow, type Deal, type DealStatus, type EscrowPage, type HomeState } from "@/lib/mock";

/* Escrow (Joshua, 6 Dec): buying and selling between people, like Binance P2P, not invoices. The buyer
   pays into escrow and the money is locked by a program on Solana (not by Pawket, not by the seller);
   the seller hands over the item; the buyer confirms and the money is released to the seller. If the
   buyer goes quiet it's released a few days after delivery; if something's wrong either side can raise
   a problem before release. Locked for the hackathon: sample deals show the design, actions say Coming
   soon. The build agent keeps it locked (needs its own program review and a dispute design). */

const PLURAL = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const initials = (n: string) =>
  n
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** what a deal is waiting for, from your side */
function statusFor(d: Deal): { text: string; look: string; you: boolean } {
  const buying = d.role === "buying";
  const map: Record<DealStatus, { text: string; look: string; you: boolean }> = {
    awaiting_payment: buying
      ? { text: "Pay to lock it", look: "bg-amber-soft text-on-amber-soft", you: true }
      : { text: "Waiting for payment", look: "bg-sunken text-muted", you: false },
    locked: buying
      ? { text: "Money locked", look: "bg-[color-mix(in_srgb,var(--lavender)_40%,transparent)] text-text", you: false }
      : { text: "Hand it over", look: "bg-amber-soft text-on-amber-soft", you: true },
    delivered: buying
      ? { text: "Confirm you got it", look: "bg-amber-soft text-on-amber-soft", you: true }
      : { text: "Waiting for buyer", look: "bg-[color-mix(in_srgb,var(--lavender)_40%,transparent)] text-text", you: false },
    released: { text: buying ? "Done" : "Paid to you", look: "bg-[color-mix(in_srgb,var(--good)_14%,transparent)] text-good-text", you: false },
    disputed: { text: "In review", look: "bg-error-soft text-error", you: false },
    cancelled: { text: "Cancelled", look: "bg-sunken text-muted", you: false },
  };
  return map[d.status];
}

const STEPS = ["Deal agreed", "Money locked", "Item handed over", "Released to the seller"];
const stepOf = (s: DealStatus) => (s === "awaiting_payment" ? 1 : s === "locked" ? 2 : s === "delivered" || s === "disputed" ? 3 : s === "released" ? 4 : 0);

/* ------------------------------------------------------------------ hero */

function Hero({ deals }: { deals: Deal[] }) {
  const fmt = useMoney();
  const held = deals.filter((d) => d.status === "locked" || d.status === "delivered" || d.status === "disputed");
  const heldUsdc = held.reduce((a, d) => a + d.priceUsdc, 0);
  const heldLocal = held.reduce((a, d) => a + d.priceLocal, 0);
  const fig = splitFigure(fmt.value(heldLocal, heldUsdc));
  const active = deals.filter((d) => d.status !== "released" && d.status !== "cancelled");
  const yours = active.filter((d) => statusFor(d).you).length;
  const buying = active.filter((d) => d.role === "buying").length;
  const selling = active.filter((d) => d.role === "selling").length;
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Held in escrow">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-medium text-on-tux-muted">Held in escrow now</p>
        {!isOn("escrow") && <Soon dark />}
      </div>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {active.length === 0 ? "No deals in progress." : `${PLURAL(active.length, "deal")} in progress${yours ? `, ${yours} waiting on you` : ""}.`}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">You’re buying</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{PLURAL(buying, "deal")}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">You’re selling</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{PLURAL(selling, "deal")}</p>
        </div>
      </div>
      <div className="mt-5">
        <Button variant="amber" icon={<Plus size={20} />} disabled={!isOn("escrow")} onClick={() => window.dispatchEvent(new Event("pawket:new-deal"))}>
          Start a deal
        </Button>
      </div>
    </section>
  );
}

/* the steps of a deal, in order (a real sequence, so numbered) */
function HowItWorks() {
  const steps = [
    ["Agree on the deal", "The seller sets the item and price and sends the buyer a deal link."],
    ["The buyer pays", "The money is locked by a program on Solana. Not Pawket, not the seller, can touch it."],
    ["The seller hands it over", "In person or by delivery. The seller marks it as handed over."],
    ["The buyer confirms", "The money goes to the seller. If the buyer goes quiet, it’s released after the days you agreed."],
  ];
  return (
    <section aria-label="How a deal works" className="rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)]">
      <p className="text-[13px] font-semibold text-muted">How a deal works</p>
      <ol className="mt-3 grid gap-[3px]">
        {steps.map(([t, l], i) => (
          <li key={t} className={`flex gap-3 bg-sunken px-3.5 py-3 ${segRadius(i, steps.length)}`}>
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-card text-[13px] font-semibold shadow-[0_0_0_1px_var(--border)]">{i + 1}</span>
            <span className="min-w-0">
              <span className="block text-[14.5px] font-medium">{t}</span>
              <span className="block text-[13px] leading-snug text-muted">{l}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------------ lists */

function DealRow({ d, i, n, onOpen }: { d: Deal; i: number; n: number; onOpen: () => void }) {
  const fmt = useMoney();
  const st = statusFor(d);
  const done = d.status === "released" || d.status === "cancelled";
  return (
    <button type="button" onClick={onOpen} className={`state flex w-full items-center gap-3 bg-card px-3.5 py-3 text-left shadow-[0_0_0_1px_var(--border)] ${segRadius(i, n)}`}>
      <span
        aria-hidden
        className={`grid size-10 shrink-0 place-items-center rounded-[14px] text-[13px] font-semibold ${done ? "bg-sunken text-muted" : "bg-[color-mix(in_srgb,var(--lavender)_55%,var(--card))] text-on-lavender"}`}
      >
        {initials(d.other.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{d.item}</span>
        <span className="block truncate text-[13px] text-muted">
          {d.role === "buying" ? "Buying from" : "Selling to"} {d.other.name}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="num block text-[15px] font-semibold">{fmt.short(d.priceLocal, d.priceUsdc)}</span>
        <span className={`mt-0.5 inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${st.look}`}>{st.text}</span>
      </span>
    </button>
  );
}

function Section({ title, list, i, onOpen }: { title: string; list: Deal[]; i: number; onOpen: (d: Deal) => void }) {
  if (!list.length) return null;
  return (
    <section className="enter" style={{ "--i": i } as React.CSSProperties} aria-label={title}>
      <h2 className="mb-2.5 flex items-center gap-2 px-1 text-[22px] font-normal tracking-[-0.02em]">
        {title}
        <span className="grid h-6 min-w-6 place-items-center rounded-[8px] bg-sunken px-1.5 text-[12px] font-semibold tracking-normal text-muted">{list.length}</span>
      </h2>
      <div className="cascade grid grid-cols-[minmax(0,1fr)] gap-[3px]">
        {list.map((d, k) => (
          <DealRow key={d.id} d={d} i={k} n={list.length} onOpen={() => onOpen(d)} />
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ one deal */

function Line({ k, v, sub }: { k: string; v: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex min-h-[46px] items-center justify-between gap-4 py-2 [&+&]:border-t [&+&]:border-text/10">
      <span className="text-[14px] text-muted">{k}</span>
      <span className="text-right text-[14px] font-medium">
        {v}
        {sub && <span className="block text-[12.5px] font-normal text-muted">{sub}</span>}
      </span>
    </div>
  );
}

function DealSheet({ d, onClose }: { d: Deal | null; onClose: () => void }) {
  const fmt = useMoney();
  const locked = !isOn("escrow");
  const at = d ? stepOf(d.status) : 0;
  const buying = d?.role === "buying";
  const actions: { label: string; primary?: boolean; danger?: boolean }[] = !d
    ? []
    : d.status === "awaiting_payment"
      ? buying
        ? [{ label: `Pay ${usdc(d.priceUsdc)} into escrow`, primary: true }]
        : [{ label: "Share the deal link", primary: true }, { label: "Cancel the deal" }]
      : d.status === "locked"
        ? buying
          ? [{ label: "Report a problem", danger: true }]
          : [{ label: "Mark as handed over", primary: true }]
        : d.status === "delivered"
          ? buying
            ? [{ label: "I got it, release the money", primary: true }, { label: "Report a problem", danger: true }]
            : [{ label: "Remind the buyer" }]
          : [];
  return (
    <Sheet open={!!d} onClose={onClose} title={d?.item ?? "Deal"}>
      {d && (
        <div className="grid gap-4">
          <div>
            <p className="text-[13px] text-muted">
              {d.id}, {buying ? "buying from" : "selling to"} {d.other.name}
            </p>
            <p className="num mt-2 text-[34px] font-light tracking-[-0.04em]">{fmt.m(d.priceLocal, d.priceUsdc)}</p>
            <p className="num text-[14px] text-muted">{fmt.other(d.priceLocal, d.priceUsdc)}</p>
            {d.detail && <p className="mt-2 text-[14px]">{d.detail}</p>}
          </div>

          {/* where the deal is */}
          <ol className="grid gap-[3px]" aria-label="Deal progress">
            {STEPS.map((s, i) => {
              const n = i + 1;
              const done = n < at || d.status === "released";
              const now = n === at && d.status !== "released";
              return (
                <li key={s} className={`flex items-center gap-3 px-4 py-2.5 ${segRadius(i, STEPS.length)} ${now ? "bg-[color-mix(in_srgb,var(--lavender)_24%,var(--card))]" : "bg-sunken"}`}>
                  <span
                    className={`grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold ${
                      done ? "bg-good text-white" : now ? "fill-lavender" : "bg-card text-muted shadow-[0_0_0_1px_var(--border)]"
                    }`}
                  >
                    {done ? <Check size={13} /> : n}
                  </span>
                  <span className={`flex-1 text-[14px] ${done || now ? "font-medium" : "text-muted"}`}>{s}</span>
                  {now && d.status === "disputed" && <span className="text-[12px] font-semibold text-error">In review</span>}
                </li>
              );
            })}
          </ol>

          <div className="rounded-[20px] bg-sunken/70 px-4">
            {d.lockedAt && <Line k="Money locked" v={billDate(d.lockedAt.slice(0, 10))} sub={`By the escrow program ${d.vault}`} />}
            {d.deliveredAt && <Line k="Handed over" v={billDate(d.deliveredAt.slice(0, 10))} />}
            {d.releaseBy && <Line k="Released automatically" v={billDate(d.releaseBy)} sub="Unless the buyer reports a problem first" />}
            {d.releasedAt && <Line k="Released" v={billDate(d.releasedAt.slice(0, 10))} sub={d.role === "selling" ? "Split into your pockets" : "Paid to the seller"} />}
            {d.status === "disputed" && <Line k="Problem raised" v="A reviewer is checking" sub="Both sides’ photos and messages. The money stays locked." />}
            <Line k="Fee" v="Network fee covered by Pawket" />
          </div>

          {actions.length > 0 && (
            <div className="grid gap-2">
              {locked && (
                <p className="flex items-center gap-2 px-1 text-[13px] text-muted">
                  <Lock size={14} /> Escrow is coming soon, so these don’t work yet.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {actions.map((a) => (
                  <Button
                    key={a.label}
                    type="button"
                    variant={a.primary ? "primary" : "text"}
                    disabled={locked}
                    className={`${a.primary ? "flex-1" : ""} ${a.danger ? "text-error!" : ""}`}
                  >
                    {a.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ start a deal */

function StartSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const uid = useId();
  const [role, setRole] = useState<"selling" | "buying">("selling");
  const [days, setDays] = useState<"1" | "3" | "7">("3");
  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";
  return (
    <Sheet open={open} onClose={onClose} title="Start a deal">
      <div className="grid gap-5">
        <Segmented
          label="I'm"
          value={role}
          onChange={setRole}
          options={[
            { value: "selling", label: "I’m selling" },
            { value: "buying", label: "I’m buying" },
          ]}
        />
        <div>
          <label htmlFor={`${uid}-item`} className={label}>
            What’s being {role === "selling" ? "sold" : "bought"}
          </label>
          <input id={`${uid}-item`} placeholder="MacBook Air M2, 256GB" className={field} />
        </div>
        <div>
          <label htmlFor={`${uid}-price`} className={label}>
            Price
          </label>
          <input id={`${uid}-price`} inputMode="decimal" placeholder="$ 0" className={`num ${field}`} />
        </div>
        <div>
          <label htmlFor={`${uid}-who`} className={label}>
            The {role === "selling" ? "buyer" : "seller"}
          </label>
          <input id={`${uid}-who`} placeholder="Their Pawket pay link, or email" className={field} />
        </div>
        <div>
          <span className={label}>If the buyer goes quiet, release it after</span>
          <Segmented
            className="mt-2"
            label="Release after"
            value={days}
            onChange={setDays}
            options={[
              { value: "1", label: "1 day" },
              { value: "3", label: "3 days" },
              { value: "7", label: "7 days" },
            ]}
          />
        </div>
        <p className="flex items-center gap-2 px-1 text-[13px] text-muted">
          <Lock size={14} /> Escrow is coming soon. You’ll get a deal link to send the other person.
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="tonal" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" block disabled>
            Create the deal link
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your deals">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Checking your deals</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-40 rounded-full`} />
        <div className={`${b} h-[240px]`} />
      </div>
    </div>
  );
}

export function EscrowPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<EscrowPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Deal | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getEscrow({ state: demo ?? "ready" })
      .then((d) => {
        if (!live) return;
        setData(d);
        const hit = d.deals.find((x) => `#${x.id}` === window.location.hash);
        if (hit) setOpen(hit);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  useEffect(() => {
    const show = () => setStarting(true);
    window.addEventListener("pawket:new-deal", show);
    return () => window.removeEventListener("pawket:new-deal", show);
  }, []);

  const money = data ? { currency: data.currency, rate: data.rate.usdcToLocal } : { currency: "NGN" as const, rate: 1 };
  const deals = data?.deals ?? [];
  const active = deals.filter((d) => d.status !== "released" && d.status !== "cancelled").sort((a, b) => Number(statusFor(b).you) - Number(statusFor(a).you));
  const done = deals.filter((d) => d.status === "released" || d.status === "cancelled");

  return (
    <MoneyProvider {...money}>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
            <ErrorNote>{error} Any money in escrow is safe: this only affects what you see.</ErrorNote>
            <Button
              className="mt-4"
              onClick={() => {
                setError(null);
                setAttempt((a) => a + 1);
              }}
            >
              Try again
            </Button>
          </div>
        ) : !data ? (
          <Skeleton />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-6">
            <StickyColumn className="grid gap-4">
              <Peek mood="guarding" className="mt-14">
                <Hero deals={deals} />
              </Peek>
              <HowItWorks />
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-7">
              {!isOn("escrow") && (
                <p className="enter rounded-[20px] bg-[color-mix(in_srgb,var(--lavender)_30%,var(--card))] px-4 py-3 text-[14px] leading-relaxed" role="status">
                  <b className="font-semibold">Escrow is coming soon.</b> These are sample deals, to show how it will work.
                </p>
              )}
              {deals.length === 0 ? (
                <div className="card enter flex flex-col items-center gap-3 p-8 text-center">
                  <CatTile size={48} />
                  <p className="text-[17px] font-semibold">No deals yet</p>
                  <p className="max-w-[340px] text-[14px] text-muted">Selling something to someone you don’t know? Start a deal, and the money waits safely until they have it.</p>
                </div>
              ) : (
                <>
                  <Section title="In progress" list={active} i={1} onOpen={setOpen} />
                  <Section title="Done" list={done} i={2} onOpen={setOpen} />
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <DealSheet
        d={open}
        onClose={() => {
          setOpen(null);
          if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }}
      />
      <StartSheet open={starting} onClose={() => setStarting(false)} />
    </MoneyProvider>
  );
}
