"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Shape } from "@/components/ui/Shape";
import { Sheet } from "@/components/ui/Sheet";
import { QR } from "@/components/ui/QR";
import { Button } from "@/components/ui/Button";
import { Check, ChevronRight, Copy, Invoice, Send } from "@/components/ui/icons";
import { MY_WALLET, USDC_MINT_DEVNET } from "@/lib/mock";

/* Receive money (Joshua, 6 Dec: "users can receive money from both invoices and address"). Two ways in,
   after Caracal's Receive sheet: an invoice (a pay link for an exact amount, split when it's paid) or
   the wallet address itself. Money sent straight to the address isn't split until the user says what
   it was ("Money arrived" on Activity), because it doesn't come with an invoice saying what it's for.
   The address takes USDC on Solana only; USDC from other chains (Ethereum, Base, Arbitrum...) comes in
   through an invoice's pay link, which uses Circle's CCTP (Joshua, 6 Dec: "we're using cctp").
   Opens from the + menu, the round button in the sidebar, or any #receive link. */
const EVENT = "pawket:receive";
export const openReceive = () => window.dispatchEvent(new Event(EVENT));

const noop = () => () => {};
/** "7xKp 3QvN fW2m ..." for reading; copying still gives the plain address */
const groups = (a: string) => a.match(/.{1,4}/g) ?? [a];

export function ReceiveSheet() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const canShare = useSyncExternalStore(noop, () => typeof navigator.share === "function", () => false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(EVENT, show);
    // a #receive link (from anywhere in the app) opens it on arrival
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (window.location.hash === "#receive") setOpen(true);
    return () => window.removeEventListener(EVENT, show);
  }, []);

  const close = () => {
    setOpen(false);
    if (window.location.hash === "#receive") window.history.replaceState(null, "", window.location.pathname + window.location.search);
  };

  // Solana Pay link: wallets that scan it open a USDC payment to this address
  const payUri = `solana:${MY_WALLET}?spl-token=${USDC_MINT_DEVNET}&label=Pawket`;

  return (
    <Sheet open={open} onClose={close} title="Receive money">
      <Link
        href="/invoices/new"
        onClick={close}
        className="state flex items-center gap-4 rounded-[24px] bg-[color-mix(in_srgb,var(--lavender)_32%,var(--card))] p-4 shadow-[0_0_0_1px_var(--border)]"
      >
        <Shape name="cookie" fill="var(--lavender)" className="size-11 shrink-0">
          <span className="grid text-on-lavender">
            <Invoice size={20} />
          </span>
        </Shape>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold">Send an invoice</span>
          <span className="block text-[13px] leading-snug text-muted">A pay link for an exact amount. When it’s paid, it’s split into your pockets.</span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-muted" />
      </Link>

      <p className="my-4 text-center text-[13px] text-muted">or share your address</p>

      <div className="flex flex-col items-center gap-4 rounded-[24px] bg-sunken/70 p-4 sm:flex-row sm:items-center">
        <QR value={payUri} size={132} label="QR code for your wallet address" />
        <div className="min-w-0 self-stretch sm:self-center">
          <p className="text-[13px] text-muted">Your wallet address</p>
          <p className="num mt-1 flex flex-wrap gap-x-[0.5ch] text-[15px] font-semibold leading-relaxed tracking-[0.02em]">
            {groups(MY_WALLET).map((g, i) => (
              <span key={i}>{g}</span>
            ))}
          </p>
          <p className="mt-1 text-[12.5px] text-muted">Solana devnet. Scanning the code opens a USDC payment in most wallets.</p>
        </div>
      </div>

      <div className="mt-4 flex gap-2">
        <Button
          type="button"
          block
          icon={copied ? <Check size={16} /> : <Copy size={17} />}
          onClick={() => {
            navigator.clipboard?.writeText(MY_WALLET);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
        >
          {copied ? "Copied" : "Copy address"}
        </Button>
        {canShare && (
          <Button type="button" variant="tonal" icon={<Send size={17} />} onClick={() => navigator.share({ title: "My Pawket address", text: MY_WALLET }).catch(() => {})}>
            Share
          </Button>
        )}
      </div>

      <div className="mt-4 grid gap-1.5 rounded-[18px] bg-amber-soft px-4 py-3 text-[13px] leading-snug text-on-amber-soft">
        <p>
          <b className="font-semibold">This address takes USDC on Solana only.</b> Since money sent here doesn’t come with an invoice, Pawket asks you what it was
          before splitting it into your pockets.
        </p>
        <p>
          <b className="font-semibold">Paid from Ethereum, Base or another chain?</b> Send them an invoice instead: its pay link moves USDC over from their chain with
          Circle’s CCTP.
        </p>
      </div>
    </Sheet>
  );
}
