"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { SendFeature } from "@/components/features/SendFeature";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Alert, ArrowUpRight, Check } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { billDate, splitFigure, usdc } from "@/lib/format";
import { CCTP_CHAINS, getSendPage, mockSendMoney, type CctpChain, type HomeState, type SendPage, type SendRecent } from "@/lib/mock";

/* Send money (Joshua, 6 Dec: "add send payment to send money out", then "Build a Send page"). Two ways:
   - To a wallet: USDC from the Spend pocket to a Solana address, or to another chain through Circle's
     CCTP (burned on Solana, minted there as USDC). Review, then confirm with your passkey.
   - To a bank: the transfer at the live rate (locked: needs a licensed payout partner; SendFeature).
   Only Spend can go out from here: Bills, Tax, Goals and Buffer stay where they are. */

type Chain = "Solana" | CctpChain;
type Stage = "form" | "review" | "sending" | "sent";

const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a);
const validFor = (chain: Chain, a: string) => (chain === "Solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) : /^0x[0-9a-fA-F]{40}$/.test(a));

function Hero({ d }: { d: SendPage }) {
  const fmt = useMoney();
  const fig = splitFigure(fmt.value(d.spendLocal, d.spendUsdc));
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Free to send">
      <p className="text-[15px] font-medium text-on-tux-muted">Free to send</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {d.spendUsdc > 0 ? "In your Spend pocket. Bills, Tax, Goals and Buffer stay where they are." : "Your Spend pocket is empty. It fills from your next payment."}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Sent this month</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(d.sentThisMonthUsdc * d.rate, d.sentThisMonthUsdc)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Sends</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{d.sendsThisMonth}</p>
        </div>
      </div>
    </section>
  );
}

function WalletForm({ d, fail, pick, onSent }: { d: SendPage; fail: boolean; pick: { r: SendRecent; n: number } | null; onSent: (r: SendRecent) => void }) {
  const uid = useId();
  const fmt = useMoney();
  const amt = useRef<HTMLInputElement>(null);
  const [chain, setChain] = useState<Chain>("Solana");
  const [more, setMore] = useState(false);
  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<Stage>("form");
  const [err, setErr] = useState<string | null>(null);
  const [txUrl, setTxUrl] = useState("");
  const [seen, setSeen] = useState(0);

  // "Send again" from the list fills in who and where, then waits for an amount
  if (pick && pick.n !== seen) {
    setSeen(pick.n);
    setChain(pick.r.chain);
    setAddress(pick.r.address);
    setAmount("");
    setStage("form");
    setErr(null);
  }
  useEffect(() => {
    if (pick) amt.current?.focus({ preventScroll: true });
  }, [pick]);

  const value = Number(amount) || 0;
  const addrOk = validFor(chain, address.trim());
  const tooMuch = value > d.spendUsdc;
  const ready = addrOk && value > 0 && !tooMuch;
  const cctp = chain !== "Solana";
  const local = value * d.rate;

  const send = async () => {
    setStage("sending");
    setErr(null);
    const r = await mockSendMoney({ address: address.trim(), chain }, value, { fail });
    if (!r.ok) {
      setErr(r.reason);
      setStage("review");
      return;
    }
    setTxUrl(r.txUrl);
    setStage("sent");
    onSent({ id: `snd_${Date.now()}`, name: pick?.r.address === address.trim() ? pick.r.name : short(address.trim()), address: address.trim(), chain, amountUsdc: value, at: r.at });
  };
  const again = () => {
    setStage("form");
    setAddress("");
    setAmount("");
    setErr(null);
  };

  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";

  if (stage === "sent")
    return (
      <div className="grid gap-4" aria-live="polite">
        <span className="grid size-12 place-items-center rounded-full bg-good text-white">
          <Check size={24} />
        </span>
        <p className="text-[15px] leading-relaxed text-muted">
          <b className="num font-semibold text-text">{usdc(value)}</b> is on its way to <span className="num">{short(address.trim())}</span> on {chain}.
          {cctp ? " CCTP takes about 20 seconds to land it there." : ""} It came out of your Spend pocket.
        </p>
        <div className="flex flex-wrap gap-2">
          <a
            href={txUrl}
            target="_blank"
            rel="noreferrer"
            className="state inline-flex h-[52px] items-center gap-2 rounded-[26px] bg-sunken px-5 text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
          >
            Solana Explorer <ArrowUpRight size={16} />
          </a>
          <Button type="button" onClick={again}>
            Send more
          </Button>
        </div>
      </div>
    );

  if (stage === "review" || stage === "sending")
    return (
      <div className="grid gap-4">
        <p className="num text-[34px] font-light tracking-[-0.04em]">{usdc(value)}</p>
        <div className="rounded-[20px] bg-sunken/70 px-4">
          {[
            ["To", short(address.trim())],
            ["On", cctp ? `${chain}, by Circle’s CCTP` : "Solana"],
            ["Worth", fmt.m(local, value)],
            ["From", "Your Spend pocket"],
            ["Network fee", cctp ? "Covered on Solana; any CCTP fee comes off the amount" : "Covered by Pawket"],
          ].map(([k, v]) => (
            <div key={k} className="flex min-h-[46px] items-center justify-between gap-4 py-2 text-[14px] [&+&]:border-t [&+&]:border-text/10">
              <span className="text-muted">{k}</span>
              <span className="num text-right font-medium">{v}</span>
            </div>
          ))}
        </div>
        <p className="flex gap-2 rounded-[18px] bg-amber-soft px-4 py-3 text-[13px] leading-snug text-on-amber-soft">
          <Alert size={16} className="mt-px shrink-0" /> Check the address. Money sent to the wrong address can’t be brought back.
        </p>
        {err && <ErrorNote>{err}</ErrorNote>}
        <div className="flex gap-2">
          <Button type="button" variant="tonal" onClick={() => setStage("form")} disabled={stage === "sending"}>
            Back
          </Button>
          <Button type="button" block loading={stage === "sending"} onClick={send}>
            Confirm with your passkey
          </Button>
        </div>
      </div>
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div>
        <span className={label}>Their network</span>
        <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Their network">
          {(["Solana", ...CCTP_CHAINS] as Chain[])
            .filter((c, i) => i < 5 || more || c === chain)
            .map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={chain === c}
                onClick={() => setChain(c)}
                className={`state h-9 rounded-full px-3.5 text-[13px] font-medium ${chain === c ? "fill-lavender" : "bg-sunken text-muted"}`}
              >
                {c}
              </button>
            ))}
          {!more && (
            <button type="button" onClick={() => setMore(true)} className="state h-9 rounded-full px-3.5 text-[13px] font-medium underline underline-offset-2">
              More chains
            </button>
          )}
        </div>
        {cctp && <p className="mt-2 px-1 text-[12.5px] leading-snug text-muted">Circle’s CCTP burns the USDC on Solana and mints it on {chain}. It arrives as USDC in about 20 seconds.</p>}
      </div>
      <div>
        <label htmlFor={`${uid}-to`} className={label}>
          Their {chain} address
        </label>
        <input
          id={`${uid}-to`}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder={cctp ? "0x..." : "Their Solana wallet address"}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={address.length > 0 && !addrOk}
          className={`num ${field}`}
        />
        {address.length > 6 && !addrOk && (
          <p className="mt-2 px-1 text-[12.5px] text-error">
            That isn’t a {chain} address. {cctp ? "It should start with 0x." : "Check you copied all of it."}
          </p>
        )}
      </div>
      <div>
        <label htmlFor={`${uid}-amt`} className={label}>
          Amount
        </label>
        <div className="mt-2 flex h-[52px] items-center gap-1 rounded-full bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
          <span className="text-muted">$</span>
          <input
            ref={amt}
            id={`${uid}-amt`}
            inputMode="decimal"
            value={amount}
            disabled={d.spendUsdc <= 0}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, "").replace(/(\.\d{0,2}).*$/, "$1"))}
            placeholder="0"
            className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
          <span className="text-[13px] text-muted">USDC</span>
        </div>
        <p className={`mt-2 px-1 text-[12.5px] ${tooMuch ? "text-error" : "text-muted"}`}>
          {tooMuch
            ? `More than your Spend pocket has (${usdc(d.spendUsdc)}).`
            : `${value > 0 ? `About ${fmt.m(local, value)}. ` : ""}${usdc(d.spendUsdc)} free to send.`}
        </p>
      </div>
      <Button type="button" block disabled={!ready} onClick={() => setStage("review")}>
        Review
      </Button>
    </div>
  );
}

function Recent({ list, onPick }: { list: SendRecent[]; onPick: (r: SendRecent) => void }) {
  const fmt = useMoney();
  if (!list.length) return null;
  return (
    <section className="enter" style={{ "--i": 2 } as React.CSSProperties} aria-label="Send again">
      <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">Send again</h2>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
        {list.map((r, i) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onPick(r)}
            className={`state flex items-center gap-3 bg-card px-4 py-3.5 text-left shadow-[0_0_0_1px_var(--border)] ${segRadius(i, list.length)}`}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-sunken text-[14px] font-semibold">{r.name.slice(0, 1)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{r.name}</span>
              <span className="num block truncate text-[12.5px] text-muted">
                {short(r.address)} on {r.chain}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="num block text-[14px] font-semibold">{fmt.short(r.amountUsdc * fmt.rate, r.amountUsdc)}</span>
              <span className="block text-[12px] text-muted">{billDate(r.at.slice(0, 10))}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="mt-2 px-1 text-[12.5px] text-muted">Tap one to fill in who and where. You choose the amount.</p>
    </section>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading">
      <LoadingHero className="mt-14 h-[300px] rounded-[28px]">Opening your Spend pocket</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-12 rounded-full`} />
        <div className={`${b} h-[360px]`} />
      </div>
    </div>
  );
}

export function SendPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fail = params.get("fail") === "send";
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<SendPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [way, setWay] = useState<"wallet" | "bank">("wallet");
  const [pick, setPick] = useState<{ r: SendRecent; n: number } | null>(null);
  const form = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getSendPage({ state: demo ?? "ready" })
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const money = data ? { currency: data.currency, rate: data.rate } : { currency: "NGN" as const, rate: 1 };

  return (
    <MoneyProvider {...money}>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
            <ErrorNote>{error} Your money is safe: this only affects what you see.</ErrorNote>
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
              <Peek mood="sending" className="mt-14">
                <Hero d={data} />
              </Peek>
              <InfoNote label="How sending works">
                <span className="grid gap-2">
                  <span className="block">Only your Spend pocket can be sent from here. Bills, Tax, Goals and Buffer stay where they are.</span>
                  <span className="block">On Solana it lands in seconds and Pawket covers the network fee. To another chain, Circle’s CCTP burns the USDC on Solana and mints the same amount there.</span>
                  <span className="block">You confirm every send with your passkey. Pawket never holds your money.</span>
                </span>
              </InfoNote>
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-7">
              <section ref={form} className="enter scroll-mt-24" style={{ "--i": 1 } as React.CSSProperties} aria-label="Send">
                <Segmented
                  label="Send to"
                  value={way}
                  onChange={setWay}
                  options={[
                    { value: "wallet", label: "To a wallet" },
                    { value: "bank", label: "To a bank" },
                  ]}
                />
                <div className="mt-3">
                  {way === "bank" ? (
                    <SendFeature />
                  ) : (
                    <div className="rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-6">
                      <WalletForm d={data} fail={fail} pick={pick} onSent={(r) => setData({ ...data, spendUsdc: Math.max(0, data.spendUsdc - r.amountUsdc), spendLocal: Math.max(0, data.spendLocal - r.amountUsdc * data.rate), sentThisMonthUsdc: data.sentThisMonthUsdc + r.amountUsdc, sendsThisMonth: data.sendsThisMonth + 1, recent: [r, ...data.recent.filter((x) => x.address !== r.address)].slice(0, 5) })} />
                    </div>
                  )}
                </div>
              </section>
              {way === "wallet" && (
                <Recent
                  list={data.recent}
                  onPick={(r) => {
                    setPick({ r, n: (pick?.n ?? 0) + 1 });
                    form.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </MoneyProvider>
  );
}
