"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Peek } from "@/components/brand/Peek";
import { LinkView } from "./LinkView";
import { PayNetworkNote } from "./PayNetworkNote";
import { Wordmark } from "@/components/brand/TuxedoCat";
import { NightSky } from "@/components/shell/NightSky";
import { WeatherSky } from "@/components/shell/WeatherSky";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { Loader } from "@/components/ui/Loader";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { CheckCircle, ErrorNote, NetworkPill } from "@/components/ui/bits";
import { Alert, ArrowUpRight, Check, Download, Lock, Wallet } from "@/components/ui/icons";
import { billDate, money, splitFigure, usdc } from "@/lib/format";
import { CCTP_CHAINS, getPublicInvoice, mockPayInvoice, type CctpChain, type PayQuote, type PayToken, type PublicInvoice } from "@/lib/mock";

/* The public pay page (Joshua, 6 Dec, after studying Caracal's live pay links): Caracal's shipped page
   showed only an amount, so the client never knew who was asking or for what. This follows the richer
   Caracal mockup instead: who's asking and for what on the left, how to pay on the right, then the
   receipt. Clients pay with USDC, USDT or SOL on Solana, or USDC from another chain through Circle's
   CCTP; whatever they pay with, the freelancer receives exact USDC, split into their pockets in the
   same transaction. Every token is checked against CoinGecko first (token safety + scam-token flag). */

type Option = PayToken | "CCTP";
type Stage = { kind: "choose" } | { kind: "paying" } | { kind: "paid"; txUrl: string; paidAt: string; paidWith: string };

/** The network this page pays on: Pawket runs on devnet for now. */
const NETWORK: "devnet" | "mainnet" = "devnet";
const SOL_WALLETS = ["Phantom", "Solflare", "Backpack"];
const EVM_WALLETS = ["MetaMask", "Coinbase Wallet", "Rabby"];
const fmtToken = (q: PayQuote) => (q.token === "SOL" ? `${q.payAmount.toFixed(4)} SOL` : `${q.payAmount.toFixed(2)} ${q.token}`);
const lagos = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

export function PayView({ id }: { id: string }) {
  // invoice links look like INV-0013; anything else is someone's permanent pay link
  if (!/^INV-/i.test(id)) return <LinkView handle={id} />;
  return <InvoicePay id={id} />;
}

function InvoicePay({ id }: { id: string }) {
  const params = useSearchParams();
  const demo = params.get("state");
  const [d, setD] = useState<PublicInvoice | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "choose" });

  useEffect(() => {
    let live = true;
    getPublicInvoice(id, { state: demo ?? undefined }).then((x) => live && setD(x));
    return () => {
      live = false;
    };
  }, [id, demo]);

  const paid = stage.kind === "paid" || d?.state === "paid";
  const mood = !d ? "watching" : paid ? "hooray" : d.state === "open" ? "stamping" : "oops";

  return (
    <main className="wash relative min-h-dvh">
      <NightSky />
      <WeatherSky />
      <header className="mx-auto flex w-full max-w-[1100px] items-center justify-between px-4 pt-5 lg:px-10 lg:pt-7">
        <Wordmark size={32} />
        <NetworkPill long />
      </header>

      {!d ? (
        <div className="mx-auto grid w-full max-w-[1100px] gap-6 px-4 pb-16 lg:grid-cols-2 lg:px-10" aria-busy="true">
          <LoadingHero className="mt-14 h-[360px] rounded-[28px]">Opening the invoice</LoadingHero>
          <div className="shimmer mt-14 hidden h-[420px] rounded-[28px] lg:block" />
        </div>
      ) : d.state === "missing" || d.state === "cancelled" || !d.invoice ? (
        <div className="mx-auto w-full max-w-[520px] px-4 pb-16">
          <Peek mood={mood} className="mt-14">
            <section className="card p-6 lg:p-7" aria-live="polite">
              <h1 className="text-[24px] font-medium leading-tight tracking-[-0.02em]">
                {d.state === "cancelled" ? "This invoice was cancelled" : "This pay link doesn’t work"}
              </h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">
                {d.state === "cancelled"
                  ? `${d.from.name} cancelled it, so there’s nothing to pay. If that seems wrong, ask ${d.from.name.split(" ")[0]} for a new link.`
                  : "Check that you copied the whole link, or ask the person who sent it for a new one."}
              </p>
              <p className="mt-4 text-[13px] text-muted">Nothing was taken from your wallet.</p>
            </section>
          </Peek>
        </div>
      ) : (
        <div className="mx-auto grid w-full max-w-[1100px] grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start lg:px-10">
          <StickyColumn>
            <Peek mood={mood} className="mt-14">
              <InvoiceCard d={d} />
            </Peek>
          </StickyColumn>
          <div className="min-w-0 lg:mt-14">
            {paid ? (
              <Receipt
                d={d}
                already={stage.kind !== "paid"}
                txUrl={stage.kind === "paid" ? stage.txUrl : undefined}
                paidAt={stage.kind === "paid" ? stage.paidAt : (d.invoice.paidAt ?? "")}
                paidWith={stage.kind === "paid" ? stage.paidWith : usdc(d.invoice.quoteUsdc)}
              />
            ) : (
              <PayPanel
                d={d}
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

/* ------------------------------------------------------------- who and what */

function InvoiceCard({ d }: { d: PublicInvoice }) {
  const inv = d.invoice!;
  const usd = inv.currency === "USD";
  const fig = splitFigure(inv.total);
  const sym = usd ? "$" : "₦";
  const initials = d.from.name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="The invoice">
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full fill-amber text-[15px] font-semibold">{initials}</span>
        <p className="min-w-0 text-[15px] leading-snug">
          <span className="block font-semibold text-on-tux">
            {d.from.name}, {d.from.city}
          </span>
          <span className="block text-on-tux-muted">is asking you to pay</span>
        </p>
      </div>
      <p className="num mt-5 whitespace-nowrap text-[clamp(2.4rem,11vw,3.4rem)] font-light leading-none tracking-[-0.05em]">
        {sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13.5px] text-on-tux-muted">
        {usd ? `${usdc(inv.quoteUsdc)}. USDC is a digital US dollar, so this is ${money(inv.total, "USD")}.` : `About ${usdc(inv.quoteUsdc)} at today’s rate.`}
      </p>

      <dl className="frost mt-5 grid gap-2.5 rounded-[20px] p-4 text-[13.5px]">
        <Row k="For">
          <ul className="grid gap-1">
            {inv.lineItems.map((l, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span className="min-w-0">
                  {l.label}
                  {l.qty > 1 && <span className="num text-on-tux-muted">{` × ${l.qty}`}</span>}
                </span>
                <span className="num shrink-0">{money(l.qty * l.unitPrice, inv.currency)}</span>
              </li>
            ))}
          </ul>
        </Row>
        <Row k="Billed to">{inv.client.name}</Row>
        <Row k="Due">{billDate(inv.dueDate)}</Row>
        <Row k="Invoice">
          <span className="num">{inv.id}</span>
        </Row>
      </dl>
      {inv.note && <p className="mt-4 text-[14px] leading-relaxed text-on-tux-muted">“{inv.note}”</p>}
      {!usd && <p className="mt-3 text-[12px] text-on-tux-muted">Rate: Data by CoinGecko API</p>}
    </section>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_minmax(0,1fr)] gap-3">
      <dt className="text-on-tux-muted">{k}</dt>
      <dd className="font-medium text-on-tux">{children}</dd>
    </div>
  );
}

/* ------------------------------------------------------------- how to pay */

function TokenBadge({ t }: { t: Option }) {
  const look: Record<Option, string> = {
    USDC: "bg-[#2775ca] text-white",
    USDT: "bg-[#26a17b] text-white",
    SOL: "bg-[linear-gradient(135deg,#9945ff,#14f195)] text-white",
    CCTP: "bg-ink text-on-ink",
  };
  return (
    <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-[11px] font-bold ${look[t]}`}>
      {t === "CCTP" ? "⇄" : t === "SOL" ? "◎" : t === "USDC" ? "$" : "₮"}
    </span>
  );
}

export function PayPanel({
  d,
  paying,
  onPaying,
  onBack,
  onPaid,
  canPay = true,
}: {
  d: PublicInvoice;
  paying: boolean;
  onPaying: () => void;
  onBack: () => void;
  onPaid: (txUrl: string, paidAt: string, paidWith: string) => void;
  /** the pay link page: false until an amount is typed */
  canPay?: boolean;
}) {
  const params = useSearchParams();
  const inv = d.invoice!;
  const [opt, setOpt] = useState<Option>("USDC");
  const [chain, setChain] = useState<CctpChain>("Base");
  const [allChains, setAllChains] = useState(false);
  const [wallet, setWallet] = useState<{ name: string; address: string; evm: boolean } | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const evm = opt === "CCTP";
  const quote = d.quotes.find((q) => q.token === (evm ? "USDC" : opt))!;
  const payText = evm ? `${usdc(inv.quoteUsdc)} on ${chain}` : fmtToken(quote);
  // a connected wallet must match the kind of payment (Solana wallet vs EVM wallet for CCTP)
  const walletOk = wallet && wallet.evm === evm;
  const first = d.from.name.split(" ")[0];

  const options: { o: Option; title: string; line: string; chip: string; chipLook: string }[] = [
    { o: "USDC", title: "USDC on Solana", line: fmtToken(d.quotes[0]), chip: "Verified", chipLook: "bg-[color-mix(in_srgb,var(--good)_14%,transparent)] text-good-text" },
    { o: "USDT", title: "USDT on Solana", line: fmtToken(d.quotes[1]), chip: "Verified", chipLook: "bg-[color-mix(in_srgb,var(--good)_14%,transparent)] text-good-text" },
    { o: "SOL", title: "SOL", line: `${fmtToken(d.quotes[2])}, price fixed 10 min`, chip: "Price moves", chipLook: "bg-amber-soft text-on-amber-soft" },
    { o: "CCTP", title: "USDC on another chain", line: "Any chain on Circle’s CCTP V2", chip: "Via CCTP", chipLook: "bg-[color-mix(in_srgb,var(--lavender)_45%,transparent)] text-text" },
  ];

  const connect = (name: string) => {
    setConnecting(name);
    setTimeout(() => {
      setWallet({ name, evm: EVM_WALLETS.includes(name), address: EVM_WALLETS.includes(name) ? "0x7a3F...91cD" : "4Hk2...x9Pq" });
      setConnecting(null);
    }, 700);
  };

  const pay = async () => {
    setErr(null);
    setNote(null);
    onPaying();
    const r = await mockPayInvoice(inv.id, evm ? { cctp: chain } : (opt as PayToken), { fail: params.get("fail") === "pay", reject: params.get("reject") === "1" });
    if (r.ok) return onPaid(r.txUrl, r.paidAt, evm ? `${usdc(inv.quoteUsdc)} from ${chain}, by CCTP` : fmtToken(quote));
    onBack();
    if (r.cancelled) setNote(r.reason);
    else setErr(r.reason);
  };

  if (paying)
    return (
      <section className="card p-6 lg:p-7" aria-live="polite">
        <div className="flex items-center gap-3">
          <Loader size={40} />
          <h2 className="text-[22px] font-medium tracking-[-0.02em]">{evm ? `Approve it in ${wallet?.name}` : "Approve it in your wallet"}</h2>
        </div>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          Check that it says <b className="font-semibold text-text">{payText}</b> to {d.from.name}, then approve.
        </p>
        {evm && (
          <ol className="mt-4 grid gap-[3px]">
            {[`Approve in ${wallet?.name}`, `USDC is burned on ${chain}`, "Circle mints it on Solana, about 20 seconds", inv.id === "Pay link" ? `It lands in ${first}’s wallet` : `It lands in ${first}’s wallet, already split`].map((s, i) => (
              <li key={s} className={`flex items-center gap-3 bg-sunken px-4 py-2.5 text-[14px] ${segRadius(i, 4)}`}>
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-card text-[12px] font-semibold shadow-[0_0_0_1px_var(--border)]">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        )}
        <Button className="mt-5" variant="tonal" onClick={onBack}>
          Cancel
        </Button>
      </section>
    );

  return (
    <section className="card p-6 lg:p-7" aria-labelledby="pay-h">
      <h2 id="pay-h" className="text-[22px] font-medium tracking-[-0.02em]">
        How do you want to pay?
      </h2>
      <p className="mt-1 text-[14px] text-muted">
        {canPay ? `Whatever you pick, ${first} gets exactly ${usdc(inv.quoteUsdc)}.` : "Type an amount first, then pick how you’ll pay."}
      </p>

      <div role="radiogroup" aria-label="Pay with" className="mt-4 flex flex-col gap-[3px]">
        {options.map(({ o, title, line, chip, chipLook }, i) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={opt === o}
            onClick={() => setOpt(o)}
            className={`state flex items-center gap-3 px-3.5 py-3 text-left transition-colors ${segRadius(i, options.length)} ${
              opt === o ? "bg-[color-mix(in_srgb,var(--lavender)_24%,var(--card))]" : "bg-sunken"
            }`}
          >
            <TokenBadge t={o} />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">{title}</span>
              <span className="num block truncate text-[13px] text-muted">{canPay || o === "CCTP" ? line : o === "SOL" ? "Price fixed for 10 min" : "Solana network"}</span>
            </span>
            <span className={`hidden shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold sm:inline ${chipLook}`}>{chip}</span>
            <CheckCircle on={opt === o} />
          </button>
        ))}
      </div>

      {evm && (
        <div className="mt-3">
          <p className="px-1 text-[13px] font-medium text-muted">Your USDC is on</p>
          <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Chain">
            {CCTP_CHAINS.filter((c, i) => i < 6 || allChains || c === chain).map((c) => (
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
            {!allChains && (
              <button type="button" onClick={() => setAllChains(true)} className="state h-9 rounded-full px-3.5 text-[13px] font-medium text-text underline underline-offset-2">
                More chains
              </button>
            )}
          </div>
          <p className="mt-2 px-1 text-[12.5px] leading-snug text-muted">
            Circle’s CCTP burns your USDC on {chain} and mints the same amount on Solana. No bridge pool in between; it takes about 20 seconds. Any CCTP fee is added to what you pay, so {first} still gets exactly {usdc(inv.quoteUsdc)}.
          </p>
        </div>
      )}

      {/* token safety, CoinGecko-powered */}
      <div className={`mt-4 rounded-[18px] px-4 py-3 text-[13px] leading-snug ${quote.safety.verdict === "safe" || evm ? "bg-[color-mix(in_srgb,var(--good)_10%,transparent)]" : "bg-amber-soft text-on-amber-soft"}`}>
        <p className="flex items-center gap-2 font-semibold">
          {quote.safety.verdict === "safe" || evm ? <Check size={15} /> : <Alert size={16} />} Checked with CoinGecko
        </p>
        <ul className="mt-1 grid gap-0.5 pl-[23px]">
          {(evm ? ["Circle’s USDC on " + chain + ", the verified contract", "Minted as Circle’s USDC on Solana"] : quote.safety.reasons).map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </div>

      {walletOk && d.lookalike && !evm && (
        <div className="mt-3 rounded-[18px] bg-error-soft px-4 py-3 text-[13px] leading-snug text-error" role="alert">
          <p className="flex items-center gap-2 font-semibold">
            <Alert size={16} /> Your wallet holds a fake {d.lookalike.symbol}
          </p>
          <p className="mt-1">
            {d.lookalike.reason} ({d.lookalike.mint}) Pawket won’t take it, and you shouldn’t send it anywhere.
          </p>
        </div>
      )}

      {/* the wallet */}
      <div className="mt-5">
        {walletOk ? (
          <div className="flex items-center gap-3 rounded-[18px] bg-sunken px-4 py-3">
            <Wallet size={20} />
            <span className="min-w-0 flex-1 text-[14px]">
              Paying from <b className="num font-semibold">{wallet.address}</b> in {wallet.name}
            </span>
            <button type="button" onClick={() => setWallet(null)} className="text-[13px] font-medium underline underline-offset-2">
              Change
            </button>
          </div>
        ) : (
          <>
            <p className="px-1 text-[13px] font-medium text-muted">{evm ? `Connect a wallet that holds USDC on ${chain}` : "Connect a Solana wallet"}</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(evm ? EVM_WALLETS : SOL_WALLETS).map((w) => (
                <Button key={w} type="button" size="md" variant="tonal" loading={connecting === w} disabled={!!connecting} onClick={() => connect(w)} className="px-2">
                  {w}
                </Button>
              ))}
            </div>
          </>
        )}
      </div>

      {note && <p className="mt-4 rounded-[18px] bg-sunken px-4 py-3 text-[14px]">{note}</p>}
      {err && (
        <div className="mt-4">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}

      <Button className="mt-5" block disabled={!walletOk || !canPay} onClick={pay}>
        {canPay ? `Pay ${payText}` : "Pay"}
      </Button>
      <PayNetworkNote network={NETWORK} />

      <ul className="mt-4 grid gap-1.5 text-[12.5px] text-muted">
        <li className="flex items-center gap-2">
          <Lock size={13} /> Goes straight to {first}’s own wallet. Pawket never holds the money.
        </li>
        <li className="flex items-center gap-2">
          <Check size={13} /> {evm ? `Network fees covered by Pawket on Solana; ${chain} charges its own small gas fee.` : "Network fee covered by Pawket."}
        </li>
        <li className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-amber" /> Test payment on Solana devnet. Nothing real is charged.
        </li>
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------- the receipt */

export function Receipt({
  d,
  already,
  txUrl,
  paidAt,
  paidWith,
  fromLink = false,
}: {
  d: PublicInvoice;
  already: boolean;
  txUrl?: string;
  paidAt: string;
  paidWith: string;
  /** paid through the permanent pay link: it lands in the wallet and the owner sorts it */
  fromLink?: boolean;
}) {
  const inv = d.invoice!;
  const first = d.from.name.split(" ")[0];
  const url = txUrl ?? "https://explorer.solana.com/?cluster=devnet";
  return (
    <section className="card p-6 lg:p-7" aria-live="polite" aria-labelledby="paid-h">
      <span className="grid size-12 place-items-center rounded-full bg-good text-white">
        <Check size={24} />
      </span>
      <h2 id="paid-h" className="mt-4 text-[28px] font-medium tracking-[-0.03em]">
        {already ? "Already paid" : "Paid"}
      </h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">
        {already ? (
          <>This invoice is paid, so there’s nothing more to pay.</>
        ) : (
          <>
            <b className="num font-semibold text-text">{usdc(inv.quoteUsdc)}</b> reached {d.from.name}
            {paidAt ? ` on ${billDate(paidAt.slice(0, 10))} at ${lagos(paidAt)} in ${d.from.city}` : ""}.{" "}
            {fromLink ? `It’s in ${first}’s wallet now.` : `It was split into ${first}’s pockets in the same transaction.`}
          </>
        )}
      </p>

      <div className="mt-5 rounded-[20px] bg-sunken/70 px-4">
        {[
          [fromLink ? "Sent with" : "Invoice", fromLink ? "Pay link" : inv.id],
          ["For", inv.lineItems.map((l) => l.label).join(", ")],
          ["Paid with", paidWith],
          [`${first} received`, usdc(inv.quoteUsdc)],
          ["Network fee", "Covered by Pawket"],
        ].map(([k, v]) => (
          <div key={k} className="flex min-h-[46px] items-center justify-between gap-4 py-2 text-[14px] [&+&]:border-t [&+&]:border-text/10">
            <span className="text-muted">{k}</span>
            <span className="num text-right font-medium">{v}</span>
          </div>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Button icon={<Download size={17} />} onClick={() => window.print()}>
          Save receipt
        </Button>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="state inline-flex h-[52px] items-center gap-2 rounded-[26px] bg-sunken px-5 text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
        >
          Solana Explorer <ArrowUpRight size={16} />
        </a>
      </div>
      {!already && <p className="mt-4 text-[13px] text-muted">{first} will see it in Pawket in a few seconds.</p>}
    </section>
  );
}
