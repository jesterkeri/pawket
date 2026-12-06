"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { Soon } from "@/components/ui/Soon";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { WaitDialog } from "@/components/ui/WaitDialog";
import { ErrorNote } from "@/components/ui/bits";
import { Alert, ArrowUpRight, Check } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { isOn } from "@/lib/features";
import { billDate, splitFigure, usdc } from "@/lib/format";
import { CCTP_CHAINS, getSendPage, mockSendMoney, type CctpChain, type HomeState, type SendPage, type SendRecent } from "@/lib/mock";

/* Send money (Joshua, 6 Dec: "add send payment to send money out", "Build a Send page", then "all sending
   and loading screens should be on a drop down just like caracal" and "check out the cashout feature in
   caracal, some of its features belong in send"). Two ways:
   - To a wallet: USDC from the Spend pocket to a Solana address, or to another chain through Circle's
     CCTP. Review, then the passkey and the sending wait in a centred dialog; the result shows in the
     main card, with a tracker and an optional "What was it for?" tag.
   - To a bank: naira at the live rate through a licensed payout partner (Caracal's cash out: limits,
     quote with stamp duty, the partner holds the bank details and checks ID). Locked for the hackathon.
   Only Spend can go out from here: Bills, Tax, Goals and Buffer stay where they are. */

type Chain = "Solana" | CctpChain;
type Stage = "form" | "review" | "sent";
type Result = { amountUsdc: number; address: string; chain: Chain; txUrl: string };

const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a);
const validFor = (chain: Chain, a: string) => (chain === "Solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) : /^0x[0-9a-fA-F]{40}$/.test(a));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TAGS = ["Family", "Rent", "Food", "Transport", "Shopping", "Business", "Other"];

function Hero({ d, result }: { d: SendPage; result: Result | null }) {
  const fmt = useMoney();
  if (result) {
    const fig = splitFigure(fmt.value(result.amountUsdc * d.rate, result.amountUsdc));
    return (
      <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Sent" aria-live="polite">
        <p className="text-[15px] font-medium text-on-tux-muted">On its way</p>
        <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
          {fmt.sym}
          {fig.whole}
          <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
        </p>
        <p className="mt-2 text-[13px] text-on-tux-muted">
          {usdc(result.amountUsdc)} to <span className="num">{short(result.address)}</span> on {result.chain}. It came out of your Spend pocket.
        </p>
      </section>
    );
  }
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

/* where the money is: each step done, in progress or waiting (CCTP has one more step) */
function Tracker({ r }: { r: Result }) {
  const cctp = r.chain !== "Solana";
  const [minted, setMinted] = useState(!cctp);
  useEffect(() => {
    if (minted) return;
    const t = setTimeout(() => setMinted(true), 3200); // mock: CCTP lands in about 20 seconds
    return () => clearTimeout(t);
  }, [minted]);
  const steps: { h: string; p: string; done: boolean }[] = cctp
    ? [
        { h: "Left your Spend pocket", p: "Signed with your passkey", done: true },
        { h: "Burned on Solana", p: "Circle’s CCTP takes it off Solana", done: true },
        { h: `Minted on ${r.chain}`, p: minted ? `In their ${r.chain} wallet as USDC` : "Usually about 20 seconds", done: minted },
      ]
    : [
        { h: "Left your Spend pocket", p: "Signed with your passkey", done: true },
        { h: "In their wallet", p: "Solana settles in seconds", done: true },
      ];
  return (
    <ol className="grid gap-[3px]">
      {steps.map((s, i) => {
        const now = !s.done && steps.slice(0, i).every((x) => x.done);
        return (
          <li key={s.h} className={`flex items-center gap-3 bg-sunken/70 px-4 py-3 ${segRadius(i, steps.length)}`}>
            <span className={`grid size-7 shrink-0 place-items-center rounded-full ${s.done ? "bg-good text-white" : "shadow-[inset_0_0_0_1.5px_var(--border-strong)]"}`}>
              {s.done ? <Check size={14} /> : now ? <span className="size-2 animate-pulse rounded-full bg-text" /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-medium">{s.h}</span>
              <span className="block text-[12.5px] text-muted">{s.p}</span>
            </span>
            <span className="text-[12px] font-medium text-muted">{s.done ? "Done" : now ? "In progress" : "Waiting"}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Sent({ r, onAgain }: { r: Result; onAgain: () => void }) {
  const [tag, setTag] = useState<string | null>(null);
  return (
    <div className="grid gap-5">
      <Tracker r={r} />
      <div>
        <p className="text-[15px] font-semibold">What was it for?</p>
        <p className="mt-0.5 text-[13px] text-muted">Optional. It helps you see where your money goes in Activity. Only you see it.</p>
        <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="What was it for?">
          {TAGS.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={tag === t}
              onClick={() => setTag(t)}
              className={`state h-9 rounded-full px-3.5 text-[13px] font-medium ${tag === t ? "fill-lavender" : "bg-sunken text-muted"}`}
            >
              {t}
            </button>
          ))}
        </div>
        {tag && (
          <p className="mt-2 px-1 text-[13px] font-medium" role="status">
            Saved as {tag}.{" "}
            <Link href="/activity" className="underline underline-offset-2">
              See it in Activity
            </Link>
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <a
          href={r.txUrl}
          target="_blank"
          rel="noreferrer"
          className="state inline-flex h-[52px] items-center gap-2 rounded-[26px] bg-sunken px-5 text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
        >
          Solana Explorer <ArrowUpRight size={16} />
        </a>
        <Button type="button" onClick={onAgain}>
          Send more
        </Button>
      </div>
    </div>
  );
}

function WalletForm({
  d,
  fail,
  cancelDemo,
  pick,
  result,
  onSent,
  onAgain,
}: {
  d: SendPage;
  fail: boolean;
  cancelDemo: boolean;
  pick: { r: SendRecent; n: number } | null;
  result: Result | null;
  onSent: (r: Result, recent: SendRecent) => void;
  onAgain: () => void;
}) {
  const uid = useId();
  const fmt = useMoney();
  const amt = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const [chain, setChain] = useState<Chain>("Solana");
  const [more, setMore] = useState(false);
  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<Stage>("form");
  const [dialog, setDialog] = useState<null | "passkey" | "sending">(null);
  const [err, setErr] = useState<string | null>(null);
  const [notSent, setNotSent] = useState(false);
  const [seen, setSeen] = useState(0);

  // "Send again" from the list fills in who and where, then waits for an amount
  if (pick && pick.n !== seen) {
    setSeen(pick.n);
    setChain(pick.r.chain);
    setAddress(pick.r.address);
    setAmount("");
    setStage("form");
    setErr(null);
    setNotSent(false);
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
    setErr(null);
    setNotSent(false);
    cancelled.current = false;
    setDialog("passkey");
    await wait(1600); // mock: the device's passkey prompt
    if (cancelled.current) return;
    if (cancelDemo) {
      setDialog(null);
      setNotSent(true);
      return;
    }
    setDialog("sending");
    const r = await mockSendMoney({ address: address.trim(), chain }, value, { fail });
    setDialog(null);
    if (!r.ok) {
      setErr(r.reason);
      return;
    }
    setStage("sent");
    const name = pick?.r.address === address.trim() ? pick.r.name : short(address.trim());
    onSent({ amountUsdc: value, address: address.trim(), chain, txUrl: r.txUrl }, { id: `snd_${Date.now()}`, name, address: address.trim(), chain, amountUsdc: value, at: r.at });
  };
  const again = () => {
    setStage("form");
    setAddress("");
    setAmount("");
    setErr(null);
    setNotSent(false);
    onAgain();
  };

  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";

  if (stage === "sent" && result) return <Sent r={result} onAgain={again} />;

  if (stage === "review")
    return (
      <div className="grid gap-4">
        <WaitDialog
          open={dialog === "passkey"}
          title="Waiting for your passkey"
          onCancel={() => {
            cancelled.current = true;
            setDialog(null);
            setNotSent(true);
          }}
        >
          Use your fingerprint or face on this device to send <b className="num font-semibold text-text">{usdc(value)}</b> from your Spend pocket.
        </WaitDialog>
        <WaitDialog open={dialog === "sending"} title={cctp ? `Sending to ${chain}` : "Sending"}>
          {cctp ? "Burning your USDC on Solana so Circle’s CCTP can mint it there. Keep this page open." : "Putting it on Solana. This takes a few seconds."}
        </WaitDialog>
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
        {notSent ? (
          <p className="flex gap-2 rounded-[18px] bg-sunken px-4 py-3 text-[13px] leading-snug" role="status">
            <Alert size={16} className="mt-px shrink-0" /> Nothing was sent. Your passkey wasn’t used, so your {usdc(value)} is still in your Spend pocket.
          </p>
        ) : (
          <p className="flex gap-2 rounded-[18px] bg-amber-soft px-4 py-3 text-[13px] leading-snug text-on-amber-soft">
            <Alert size={16} className="mt-px shrink-0" /> Check the address. Money sent to the wrong address can’t be brought back.
          </p>
        )}
        {err && <ErrorNote>{err}</ErrorNote>}
        <div className="flex gap-2">
          <Button type="button" variant="tonal" onClick={() => setStage("form")} disabled={!!dialog}>
            Back
          </Button>
          <Button type="button" block disabled={!!dialog} onClick={send}>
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
          {tooMuch ? `More than your Spend pocket has (${usdc(d.spendUsdc)}).` : `${value > 0 ? `About ${fmt.m(local, value)}. ` : ""}${usdc(d.spendUsdc)} free to send.`}
        </p>
      </div>
      <Button type="button" block disabled={!ready} onClick={() => setStage("review")}>
        Review
      </Button>
    </div>
  );
}

/* To a bank (after Caracal's cash out): naira at the live rate through a licensed payout partner.
   Locked for the hackathon: the form and the quote work, the partner step is switched off. */
const STAMP = 0.015;
const PARTNER = { min: 1, max: 1000, bank: "GTBank ••4521" };
const STAMP_SRC = "https://www.pwc.com/ng/en/assets/pdf/tax-alert-taxing-the-intangible.pdf";

function BankForm({ d }: { d: SendPage }) {
  const uid = useId();
  const fmt = useMoney();
  const on = isOn("transfer");
  const [unit, setUnit] = useState<"local" | "usdc">("local");
  const [amount, setAmount] = useState("");
  const raw = Number(amount) || 0;
  const v = unit === "usdc" ? raw : raw / d.rate; // USDC leaving Spend
  const local = v * d.rate;
  const duty = local * STAMP;
  const tooSmall = v > 0 && v < PARTNER.min;
  const tooBig = v > PARTNER.max;
  const tooMuch = v > d.spendUsdc;
  const ok = v > 0 && !tooSmall && !tooBig && !tooMuch;
  const ngn = (n: number) => `${fmt.sym}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <section aria-label="Send to a bank" className="rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-6">
      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted">To a bank account {!on && <Soon />}</p>
      <p className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.01em]">Send in naira, at the live rate</p>

      <div className="mt-4">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={`${uid}-amt`} className="text-[13px] font-medium text-muted">
            Amount
          </label>
          <Segmented
            label="Type the amount in"
            value={unit}
            onChange={(u) => {
              setUnit(u);
              setAmount("");
            }}
            options={[
              { value: "local", label: "Naira" },
              { value: "usdc", label: "USDC" },
            ]}
            className="w-[160px] text-[13px]"
          />
        </div>
        <div className="mt-2 flex h-[52px] items-center gap-1 rounded-full bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
          <span className="text-muted">{unit === "usdc" ? "$" : fmt.sym}</span>
          <input
            id={`${uid}-amt`}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, "").replace(/(\.\d{0,2}).*$/, "$1"))}
            placeholder="0"
            className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
          <span className="text-[13px] text-muted">{unit === "usdc" ? "USDC" : "NGN"}</span>
        </div>
        <p className={`mt-2 px-1 text-[12.5px] ${tooSmall || tooBig || tooMuch ? "text-error" : "text-muted"}`}>
          {tooMuch
            ? `More than your Spend pocket has (${usdc(d.spendUsdc)}).`
            : tooSmall || tooBig
              ? `The partner takes ${PARTNER.min} to ${PARTNER.max.toLocaleString("en-US")} USDC per send (about ${ngn(PARTNER.min * d.rate)} to ${ngn(PARTNER.max * d.rate)}).`
              : `From your Spend pocket: ${usdc(d.spendUsdc)} free to send.`}
        </p>
      </div>

      {/* the quote */}
      <div className="mt-4 rounded-[20px] bg-sunken/70 px-4">
        {[
          { k: "From your Spend pocket", sub: "Leaves as USDC", v: usdc(ok ? v : 0) },
          { k: "Rate", sub: "Live from CoinGecko. The partner sets the final rate", v: `${ngn(d.rate)} per USDC` },
          { k: "Partner fee", sub: "The partner shows it before you confirm", v: "On their page" },
          {
            k: "Stamp duty, 1.5%",
            sub: (
              <>
                Reported to apply when USDC becomes naira. The partner takes it.{" "}
                <a href={STAMP_SRC} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                  Source
                </a>
              </>
            ),
            v: `−${ngn(ok ? duty : 0)}`,
          },
        ].map((r) => (
          <div key={r.k} className="flex min-h-[52px] items-center justify-between gap-4 py-2.5 text-[14px] [&+&]:border-t [&+&]:border-text/10">
            <span className="min-w-0">
              <span className="block">{r.k}</span>
              <span className="block text-[12px] leading-snug text-muted">{r.sub}</span>
            </span>
            <span className="num shrink-0 text-right font-medium">{r.v}</span>
          </div>
        ))}
        <div className="flex min-h-[56px] items-center justify-between gap-4 border-t border-text/10 py-2.5">
          <span>
            <span className="block text-[15px] font-semibold">You get about</span>
            <span className="block text-[12px] text-muted">To {PARTNER.bank}, the account the partner holds for you</span>
          </span>
          <span className="num text-[17px] font-semibold">{ngn(ok ? local - duty : 0)}</span>
        </div>
      </div>

      <Button type="button" block className="mt-4" disabled={!on || !ok}>
        Continue to the partner
      </Button>
      <p className="mt-2 px-1 text-center text-[12.5px] text-muted">You check the exact amount on the partner’s page before anything is sent.</p>

      <ul className="mt-4 grid gap-2 border-t border-text/10 pt-4 text-[13px] leading-snug text-muted">
        <li>A licensed partner changes your USDC to naira and pays your bank. Pawket never holds the money.</li>
        <li>The partner checks your ID once (your BVN) and keeps your bank details. You add or change them on their page.</li>
        <li>Partners usually pay within minutes. Once sent it can’t be cancelled; if the partner can’t pay, it sends the USDC back to your Spend pocket.</li>
      </ul>
    </section>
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
  const cancelDemo = params.get("passkey") === "cancel";
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<SendPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [way, setWay] = useState<"wallet" | "bank">("wallet");
  const [pick, setPick] = useState<{ r: SendRecent; n: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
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
              <Peek mood={result ? "hooray" : "sending"} className="mt-14">
                <Hero d={data} result={result} />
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
                {!result && (
                  <Segmented
                    label="Send to"
                    value={way}
                    onChange={setWay}
                    options={[
                      { value: "wallet", label: "To a wallet" },
                      { value: "bank", label: "To a bank" },
                    ]}
                  />
                )}
                <div className={result ? "" : "mt-3"}>
                  {way === "bank" && !result ? (
                    <BankForm d={data} />
                  ) : (
                    <div className="rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-6">
                      <WalletForm
                        d={data}
                        fail={fail}
                        cancelDemo={cancelDemo}
                        pick={pick}
                        result={result}
                        onAgain={() => setResult(null)}
                        onSent={(r, rec) => {
                          setResult(r);
                          setData({
                            ...data,
                            spendUsdc: Math.max(0, data.spendUsdc - r.amountUsdc),
                            spendLocal: Math.max(0, data.spendLocal - r.amountUsdc * data.rate),
                            sentThisMonthUsdc: data.sentThisMonthUsdc + r.amountUsdc,
                            sendsThisMonth: data.sendsThisMonth + 1,
                            recent: [rec, ...data.recent.filter((x) => x.address !== rec.address)].slice(0, 5),
                          });
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      />
                    </div>
                  )}
                </div>
              </section>
              {way === "wallet" && !result && (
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
