"use client";

import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Peek } from "@/components/brand/Peek";
import { LinkView } from "./LinkView";
import { PayNetworkNote } from "./PayNetworkNote";
import { Wordmark } from "@/components/brand/TuxedoCat";
import { NightSky } from "@/components/shell/NightSky";
import { WeatherSky } from "@/components/shell/WeatherSky";
import { Button } from "@/components/ui/Button";
import { Loader } from "@/components/ui/Loader";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote, NetworkPill } from "@/components/ui/bits";
import { Alert, ArrowUpRight, Check, Download, Lock, Wallet } from "@/components/ui/icons";
import { billDate, currencySymbol, initials, money, splitFigure } from "@/lib/format";
import { getPublicInvoice as sampleInvoice, mockPayInvoice, type PublicInvoice } from "@/lib/mock";
import { connectPayerWallet, disconnectPayerWallet, getPublicInvoice, listPayerWallets, payInvoice, requestTestDollars, type PublicInvoiceView } from "@/lib/services/pay";
import { onWalletsChanged } from "@/lib/services/pay/wallets";
import { PAY_MESSAGES } from "@/lib/services/pay/messages";

/* The public pay page a client opens from an invoice's link (no sign-in). Who is asking and for what on the
   left, how to pay on the right, then the receipt. The client pays the invoice's own dollars (USDC on Solana)
   from their own browser wallet; the money is split into the owner's pockets in the same transaction, and
   Pawket's sponsor pays the network fee. On the test network a client can ask for this invoice's amount in
   test dollars first. Sample invoices (INV-...) are a preview on sample data: ?state=paid | cancelled |
   missing | scam, ?fail=pay, ?reject=1. */

type Stage = { kind: "choose" } | { kind: "paying" } | { kind: "paid"; txUrl: string; paidAt: string; paidWith: string };

/** The network this page pays on: Pawket runs on devnet for now. */
const NETWORK: "devnet" | "mainnet" = "devnet";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAMPLE = /^INV-/i;
/** The amount the wallet takes, to the last of USDC's six digits (never rounded to cents: 1.999999 is not 2.00). */
const exact = (n: number) => `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`;
/** When it was paid, in the payer's own time (the page cannot know the owner's time zone from their city). */
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** Longer than the server may take (its routes stop at 60 s), so an answer it sends in time is never dropped here. */
const READ_INVOICE_MS = 62_000;
/** The invoice, or a rejection once the read has taken longer than READ_INVOICE_MS. */
const readInvoice = (id: string) =>
  Promise.race([getPublicInvoice(id), new Promise<never>((_, no) => setTimeout(() => no(new Error("timed out")), READ_INVOICE_MS))]);
const unreachable = (): PublicInvoiceView => ({
  state: "missing",
  invoice: null,
  from: { name: "", city: "", wallet: "" },
  quotes: [],
  rate: { usdcToLocal: 0, source: "CoinGecko", at: "" },
  problem: "We couldn’t reach Pawket to open this invoice. Reload the page to try again.",
});

export function PayView({ id }: { id: string }) {
  // a real invoice's link carries its id; a sample invoice's number opens the preview; anything else is a permanent pay link
  if (!UUID.test(id) && !SAMPLE.test(id)) return <LinkView handle={id} />;
  return <InvoicePay id={id} />;
}

function InvoicePay({ id }: { id: string }) {
  const params = useSearchParams();
  const demo = params.get("state");
  const preview = SAMPLE.test(id);
  const [d, setD] = useState<PublicInvoiceView | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "choose" });

  useEffect(() => {
    let live = true;
    // a read that never answers ends on the "couldn't reach Pawket" card, never on the loading skeleton for ever
    (preview ? sampleInvoice(id, { state: demo ?? undefined }) : readInvoice(id)).then(
      (x) => live && setD(x),
      () => live && setD(unreachable()),
    );
    return () => {
      live = false;
    };
  }, [id, demo, preview]);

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
      {preview && (
        <p role="note" className="mx-auto mt-4 w-[calc(100%-2rem)] max-w-[1068px] rounded-[18px] bg-amber-soft px-4 py-3 text-[14px] leading-snug text-on-amber-soft">
          <b className="font-semibold">Sample invoice.</b> This is a preview on sample data: the people, wallets and payment here are made up, and nothing reaches the network.
        </p>
      )}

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
                {d.state === "cancelled" ? "This invoice was cancelled" : d.problem ? "This invoice can’t be opened right now" : "This pay link doesn’t work"}
              </h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">
                {d.state === "cancelled"
                  ? `${d.from.name} cancelled it, so there’s nothing to pay. If that seems wrong, ask ${d.from.name.split(" ")[0]} for a new link.`
                  : (d.problem ?? "Check that you copied the whole link, or ask the person who sent it for a new one.")}
              </p>
              <p className="mt-4 text-[13px] text-muted">If you already approved a payment, check your wallet before paying again.</p>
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
                paidWith={stage.kind === "paid" ? stage.paidWith : exact(d.invoice.quoteUsdc)}
              />
            ) : (
              <PayPanel
                d={d}
                preview={preview}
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
  const sym = currencySymbol(inv.currency);
  const shortName = initials(d.from.name);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="The invoice">
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full fill-amber text-[15px] font-semibold">{shortName}</span>
        <p className="min-w-0 text-[15px] leading-snug">
          <span className="block font-semibold text-on-tux">{d.from.city ? <>{d.from.name}, {d.from.city}</> : d.from.name}</span>
          <span className="block text-on-tux-muted">is asking you to pay</span>
        </p>
      </div>
      <p className="num mt-5 whitespace-nowrap text-[clamp(2.4rem,11vw,3.4rem)] font-light leading-none tracking-[-0.05em]">
        {sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13.5px] text-on-tux-muted">
        {usd
          ? `${exact(inv.quoteUsdc)}. USDC is a digital US dollar, so this is ${money(inv.total, "USD")}.`
          : inv.quoteUsdc > 0
            ? `You pay ${exact(inv.quoteUsdc)}, the amount set on this invoice.`
            : "Paid in USDC, a digital US dollar."}
      </p>
      {!usd && <CoinGeckoCredit label="Converted with prices from" ink="text-on-tux-muted" className="mt-1" />}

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

/** The preview's stand-in wallets (sample invoices only). */
const SAMPLE_WALLETS = ["Phantom", "Solflare", "Backpack"];

export function PayPanel({
  d,
  paying,
  onPaying,
  onBack,
  onPaid,
  canPay = true,
  preview = false,
}: {
  d: PublicInvoice;
  paying: boolean;
  onPaying: () => void;
  onBack: () => void;
  onPaid: (txUrl: string, paidAt: string, paidWith: string) => void;
  /** the pay link page: false until an amount is typed */
  canPay?: boolean;
  /** a sample invoice: stand-in wallets and a pretend payment, nothing reaches the network */
  preview?: boolean;
}) {
  const params = useSearchParams();
  const inv = d.invoice!;
  const [wallets, setWallets] = useState<string[] | null>(null);
  const [wallet, setWallet] = useState<{ name: string; address: string } | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [funding, setFunding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const look = () => setWallets(preview ? SAMPLE_WALLETS : listPayerWallets());
    // a wallet extension can announce itself any time after the page loads (a slow start): look again whenever one does
    const t = [setTimeout(look, 0), setTimeout(look, 800), setTimeout(look, 2500)];
    const off = preview ? () => {} : onWalletsChanged(look);
    return () => (t.forEach(clearTimeout), off());
  }, [preview]);

  const quote = d.quotes.find((q) => q.token === "USDC");
  const payText = exact(inv.quoteUsdc);
  const first = d.from.name.split(" ")[0];
  // test dollars cover one open invoice priced in US dollars (not a pay link)
  const fundable = inv.currency === "USD" && inv.id !== "Pay link";

  const connect = async (name: string) => {
    setErr(null);
    setNote(null);
    setConnecting(name);
    if (preview) {
      setTimeout(() => {
        setWallet({ name, address: "4Hk2...x9Pq" });
        setConnecting(null);
      }, 700);
      return;
    }
    const r = await connectPayerWallet(name);
    setConnecting(null);
    if (r.ok) setWallet(r.wallet);
    else if (r.cancelled) setNote(r.reason);
    else setErr(r.reason);
  };

  const change = () => {
    if (!preview) disconnectPayerWallet();
    setWallet(null);
    setErr(null);
    setNote(null);
  };

  const fund = async () => {
    if (!wallet) return;
    setErr(null);
    setNote(null);
    setFunding(true);
    const r = preview ? ({ ok: true } as const) : await requestTestDollars(inv.id, wallet.address);
    setFunding(false);
    if (r.ok) setNote(`${payText} in test dollars is in your wallet now. You can pay.`);
    else setErr(r.reason);
  };

  const pay = async () => {
    setErr(null);
    setNote(null);
    onPaying();
    const r = preview
      ? await mockPayInvoice(inv.id, "USDC", { fail: params.get("fail") === "pay", reject: params.get("reject") === "1" })
      : await payInvoice(inv.id, "USDC", inv.quoteUsdc);
    if (r.ok) return onPaid(r.txUrl, r.paidAt, `${payText} on Solana`);
    onBack();
    if (r.cancelled) setNote(r.reason);
    else setErr(r.reason);
  };

  if (paying)
    return (
      <section className="card p-6 lg:p-7" aria-live="polite">
        <div className="flex items-center gap-3">
          <Loader size={40} />
          <h2 className="text-[22px] font-medium tracking-[-0.02em]">Approve it in {wallet?.name ?? "your wallet"}</h2>
        </div>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          Check that it says <b className="font-semibold text-text">{payText}</b> to {d.from.name}, then approve. This page updates once the network confirms it.
        </p>
        {preview && (
          <Button className="mt-5" variant="tonal" onClick={onBack}>
            Cancel
          </Button>
        )}
      </section>
    );

  return (
    <section className="card p-6 lg:p-7" aria-labelledby="pay-h">
      <h2 id="pay-h" className="text-[22px] font-medium tracking-[-0.02em]">
        Pay with USDC on Solana
      </h2>
      <p className="mt-1 text-[14px] text-muted">{canPay ? `${first} gets exactly ${payText}.` : "Type an amount first, then pay."}</p>

      <div className="mt-4 flex items-center gap-3 rounded-[18px] bg-sunken px-3.5 py-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-[#2775ca] text-[11px] font-bold text-white">
          $
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">USDC on Solana</span>
          <span className="num block truncate text-[13px] text-muted">{canPay ? payText : "Solana network"}</span>
        </span>
      </div>

      {quote && (
        <div className="mt-4 rounded-[18px] bg-[color-mix(in_srgb,var(--good)_10%,transparent)] px-4 py-3 text-[13px] leading-snug">
          <p className="flex items-center gap-2 font-semibold">
            <Check size={15} /> Checked by Pawket
          </p>
          <ul className="mt-1 grid gap-0.5 pl-[23px]">
            {quote.safety.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {wallet && d.lookalike && (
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
        {wallet ? (
          <div className="flex items-center gap-3 rounded-[18px] bg-sunken px-4 py-3">
            <Wallet size={20} />
            <span className="min-w-0 flex-1 text-[14px]">
              Paying from <b className="num font-semibold">{short(wallet.address)}</b> in {wallet.name}
            </span>
            {/* not while test dollars for this wallet are on their way: the answer is about this wallet */}
            <button type="button" onClick={change} disabled={funding} className="text-[13px] font-medium underline underline-offset-2 disabled:opacity-50">
              Change
            </button>
          </div>
        ) : wallets && wallets.length === 0 ? (
          <p className="rounded-[18px] bg-sunken px-4 py-3 text-[14px] leading-snug">{PAY_MESSAGES.noWalletInstalled}</p>
        ) : (
          <>
            <p className="px-1 text-[13px] font-medium text-muted">Connect a Solana wallet</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(wallets ?? []).map((w) => (
                <Button key={w} type="button" size="md" variant="tonal" loading={connecting === w} disabled={!!connecting} onClick={() => connect(w)} className="px-2">
                  {w}
                </Button>
              ))}
            </div>
          </>
        )}
      </div>

      {wallet && fundable && NETWORK === "devnet" && (
        <div className="mt-3">
          <Button type="button" variant="tonal" block loading={funding} disabled={funding} onClick={fund}>
            Get test dollars for this invoice
          </Button>
          <p className="mt-1.5 px-1 text-[12.5px] text-muted">Test network only. Pawket sends this invoice’s amount to your wallet, once.</p>
        </div>
      )}

      {note && <p className="mt-4 rounded-[18px] bg-sunken px-4 py-3 text-[14px]">{note}</p>}
      {err && (
        <div className="mt-4">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}

      <Button className="mt-5" block disabled={!wallet || !canPay || funding} onClick={pay}>
        {canPay ? `Pay ${payText}` : "Pay"}
      </Button>
      <PayNetworkNote network={NETWORK} />

      <ul className="mt-4 grid gap-1.5 text-[12.5px] text-muted">
        <li className="flex items-center gap-2">
          <Lock size={13} /> Goes straight into {first}’s pockets on Solana.
        </li>
        <li className="flex items-center gap-2">
          <Check size={13} /> Network fee covered by Pawket.
        </li>
        <li className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-amber" /> Test payment on Solana devnet. Nothing real is charged.
        </li>
      </ul>
    </section>
  );
}

const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}...${a.slice(-4)}` : a);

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
            <b className="num font-semibold text-text">{exact(inv.quoteUsdc)}</b> reached {d.from.name}
            {paidAt ? ` on ${when(paidAt)}, your time` : ""}.{" "}
            {fromLink ? `It’s in ${first}’s wallet now.` : `It was split into ${first}’s pockets in the same transaction.`}
          </>
        )}
      </p>

      <div className="mt-5 rounded-[20px] bg-sunken/70 px-4">
        {[
          [fromLink ? "Sent with" : "Invoice", fromLink ? "Pay link" : inv.id],
          ["For", inv.lineItems.map((l) => l.label).join(", ")],
          // an invoice already paid: the amount it was paid with is not read here, so it is not stated
          ...(!already && inv.quoteUsdc > 0
            ? [
                ["Paid with", paidWith],
                [`${first} received`, exact(inv.quoteUsdc)],
              ]
            : []),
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
