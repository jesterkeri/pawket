"use client";

import { useEffect, useId, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { Wordmark } from "@/components/brand/TuxedoCat";
import { NightSky } from "@/components/shell/NightSky";
import { WeatherSky } from "@/components/shell/WeatherSky";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { NetworkPill } from "@/components/ui/bits";
import { payQuotes, type PayLinkPage, type PublicInvoice } from "@/lib/mock";
import { getPayLink } from "@/lib/services/pay";
import { PayPanel, Receipt } from "./PayView";

/* A user's permanent pay link (pawket.app/pay/ada): anyone could send them any amount without waiting for an
   invoice. Not built yet: nothing stores handles, so the service answers "missing" and the page says the link
   doesn't work. The amount form below is kept for when handles exist. */

type Stage = { kind: "choose" } | { kind: "paying" } | { kind: "paid"; txUrl: string; paidAt: string; paidWith: string };

/** the pay panel and receipt work on an invoice; a pay link payment is one line for the typed amount */
function asInvoice(link: PayLinkPage, amount: number, note: string): PublicInvoice {
  return {
    state: "open",
    from: link.from,
    rate: link.rate,
    quotes: payQuotes(amount),
    invoice: {
      id: "Pay link",
      client: { name: "", email: "" },
      lineItems: [{ label: note.trim() || "Payment", qty: 1, unitPrice: amount }],
      currency: "USD",
      total: amount,
      totalLocal: amount * link.rate.usdcToLocal,
      quoteUsdc: amount,
      quoteExpiresAt: "",
      issuedAt: "",
      dueDate: "",
      status: "waiting",
      reminders: false,
      payLink: "",
      blinkUrl: "",
      qrData: "",
    },
  };
}

export function LinkView({ handle }: { handle: string }) {
  const [link, setLink] = useState<PayLinkPage | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "choose" });
  const uid = useId();

  useEffect(() => {
    let live = true;
    // a read that fails or never answers ends on the "doesn't work" card, never on the loading skeleton
    const missing: PayLinkPage = { state: "missing", handle, from: { name: "", city: "", wallet: "" }, rate: { usdcToLocal: 0, source: "CoinGecko", at: "" } };
    Promise.race([getPayLink(handle), new Promise<never>((_, no) => setTimeout(() => no(new Error("timed out")), 20_000))]).then(
      (l) => live && setLink(l),
      () => live && setLink(missing),
    );
    return () => {
      live = false;
    };
  }, [handle]);

  const value = Number(amount) || 0;
  const first = link?.from.name.split(" ")[0] ?? "";
  const locked = stage.kind !== "choose";

  return (
    <main className="wash relative min-h-dvh">
      <NightSky />
      <WeatherSky />
      <header className="mx-auto flex w-full max-w-[1100px] items-center justify-between px-4 pt-5 lg:px-10 lg:pt-7">
        <Wordmark size={32} />
        <NetworkPill long />
      </header>

      {!link ? (
        <div className="mx-auto grid w-full max-w-[1100px] gap-6 px-4 pb-16 lg:grid-cols-2 lg:px-10" aria-busy="true">
          <LoadingHero className="mt-14 h-[360px] rounded-[28px]">Opening the pay link</LoadingHero>
          <div className="shimmer mt-14 hidden h-[420px] rounded-[28px] lg:block" />
        </div>
      ) : link.state === "missing" ? (
        <div className="mx-auto w-full max-w-[520px] px-4 pb-16">
          <Peek mood="oops" className="mt-14">
            <section className="card p-6 lg:p-7">
              <h1 className="text-[24px] font-medium leading-tight tracking-[-0.02em]">This pay link doesn’t work</h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">Check that you copied the whole link, or ask the person who sent it for a new one.</p>
            </section>
          </Peek>
        </div>
      ) : (
        <div className="mx-auto grid w-full max-w-[1100px] grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start lg:px-10">
          <StickyColumn>
            <Peek mood={stage.kind === "paid" ? "hooray" : "stamping"} className="mt-14">
              <section className="hero rounded-[28px] p-6 lg:p-7" aria-label={`Pay ${link.from.name}`}>
                <div className="flex items-center gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-full fill-amber text-[15px] font-semibold">
                    {link.from.name
                      .split(" ")
                      .map((w) => Array.from(w)[0] ?? "")
                      .join("")
                      .slice(0, 2)}
                  </span>
                  <p className="min-w-0 text-[15px] leading-snug">
                    <span className="block font-semibold text-on-tux">
                      Pay {link.from.name}, {link.from.city}
                    </span>
                    <span className="block text-on-tux-muted">in USDC, from any supported network</span>
                  </p>
                </div>

                <label htmlFor={`${uid}-amt`} className="mt-6 block text-[13px] font-medium text-on-tux-muted">
                  Amount
                </label>
                <div className="mt-1 flex items-baseline gap-1">
                  <span className="text-[clamp(2.2rem,10vw,3rem)] font-light leading-none text-on-tux-muted">$</span>
                  <input
                    id={`${uid}-amt`}
                    inputMode="decimal"
                    autoFocus
                    disabled={locked}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, "").replace(/(\.\d{0,2}).*$/, "$1"))}
                    placeholder="0"
                    className="num w-full min-w-0 bg-transparent text-[clamp(2.4rem,11vw,3.4rem)] font-light leading-none tracking-[-0.05em] text-on-tux outline-none placeholder:text-white/30"
                  />
                </div>
                <p className="mt-2 text-[13px] text-on-tux-muted">
                  {value > 0 ? `${first} receives exactly ${value.toFixed(2)} USDC, whichever network you pay from.` : "Type how much you’re sending, in US dollars."}
                </p>

                <label htmlFor={`${uid}-note`} className="mt-5 block text-[13px] font-medium text-on-tux-muted">
                  What’s it for? <span className="font-normal">(optional)</span>
                </label>
                <input
                  id={`${uid}-note`}
                  value={note}
                  disabled={locked}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={80}
                  placeholder="Logo design, deposit, thank you"
                  className="frost mt-2 h-[52px] w-full rounded-full px-5 text-[15px] text-on-tux outline-none placeholder:text-white/45 focus:ring-2 focus:ring-white/60"
                />
                <p className="mt-2 text-[12.5px] text-on-tux-muted">{first} sees this with your payment.</p>
              </section>
            </Peek>
          </StickyColumn>

          <div className="min-w-0 lg:mt-14">
            {stage.kind === "paid" ? (
              <Receipt d={asInvoice(link, value, note)} already={false} txUrl={stage.txUrl} paidAt={stage.paidAt} paidWith={stage.paidWith} fromLink />
            ) : (
              <PayPanel
                d={asInvoice(link, value, note)}
                canPay={value > 0}
                paying={stage.kind === "paying"}
                onPaying={() => setStage({ kind: "paying" })}
                onBack={() => setStage({ kind: "choose" })}
                onPaid={(txUrl, paidAt, paidWith) => setStage({ kind: "paid", txUrl, paidAt, paidWith })}
              />
            )}
          </div>
        </div>
      )}
    </main>
  );
}
