"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { QR } from "@/components/ui/QR";
import { Button } from "@/components/ui/Button";
import { Segmented } from "@/components/ui/Segmented";
import { Check, Copy, Send } from "@/components/ui/icons";
import { MY_HANDLE, MY_WALLET, USDC_MINT_DEVNET } from "@/lib/mock";

/* Receive USDC (Joshua, 6 Dec: "users can receive money from both invoices and address", then a
   redesign so cross-chain money doesn't need an invoice):
   - Pay link: permanent (pawket.app/pay/ada). Anyone opens it, picks their network, types an amount
     and pays from their wallet; USDC from any chain on Circle's CCTP V2 (Ethereum, Base, Arbitrum...)
     comes over with CCTP. The default, because it works from anywhere.
   - Address: the Solana wallet itself. A plain transfer must be USDC on Solana, but a sender on another
     chain can still reach it through any CCTP app with this address as the destination: payment links
     and invoices are a convenience, not a CCTP requirement (Joshua, 6 Dec).
   Invoices live on the Invoices page (Joshua, 6 Dec: not in Receive).
   Everything settles as USDC on Solana. Money from the pay link or the address has no invoice saying
   what it was, so Pawket asks ("Money arrived" on Activity) before splitting it.
   Opens from the + menu, the round button in the sidebar, or any #receive link. */
const EVENT = "pawket:receive";
export const openReceive = () => window.dispatchEvent(new Event(EVENT));

const noop = () => () => {};
/** "7xKp 3QvN fW2m ..." for reading; copying still gives the plain address */
const groups = (a: string) => a.match(/.{1,4}/g) ?? [a];

type Way = "link" | "address";

export function ReceiveSheet() {
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<Way>("link");
  const [copied, setCopied] = useState(false);
  const canShare = useSyncExternalStore(noop, () => typeof navigator.share === "function", () => false);
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => "https://pawket.app");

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

  const link = `${origin}/pay/${MY_HANDLE}`;
  // Solana Pay link for the address: wallets that scan it open a USDC payment to it
  const payUri = `solana:${MY_WALLET}?spl-token=${USDC_MINT_DEVNET}&label=Pawket`;
  const isLink = way === "link";
  const copyText = isLink ? link : MY_WALLET;

  return (
    <Sheet open={open} onClose={close} title="Receive USDC">
      <p className="-mt-1 mb-4 text-[14px] text-muted">From any supported network. It all lands in your wallet on Solana, as USDC.</p>

      <Segmented
        label="How to receive"
        value={way}
        onChange={(v) => {
          setWay(v);
          setCopied(false);
        }}
        options={[
          { value: "link", label: "Pay link" },
          { value: "address", label: "Wallet address" },
        ]}
      />

      <div className="mt-3 flex flex-col items-center gap-4 rounded-[24px] bg-sunken/70 p-4 sm:flex-row sm:items-center">
        <QR value={isLink ? link : payUri} size={132} label={isLink ? "QR code for your pay link" : "QR code for your wallet address"} />
        <div className="min-w-0 self-stretch sm:self-center">
          <p className="text-[13px] text-muted">{isLink ? "Your pay link" : "Your wallet address"}</p>
          {isLink ? (
            <p className="num mt-1 break-all text-[16px] font-semibold">{link.replace(/^https?:\/\//, "")}</p>
          ) : (
            <p className="num mt-1 flex flex-wrap gap-x-[0.5ch] text-[15px] font-semibold leading-relaxed tracking-[0.02em]">
              {groups(MY_WALLET).map((g, i) => (
                <span key={i}>{g}</span>
              ))}
            </p>
          )}
          <p className="mt-1 text-[12.5px] leading-snug text-muted">
            {isLink
              ? "Any amount, in USDC on Solana or on any chain that supports Circle’s CCTP V2, like Ethereum, Base or Arbitrum. It never changes, so put it in your bio or email."
              : "Takes USDC on Solana, and SOL too. From another chain, a plain transfer won’t arrive, but any app that uses Circle’s CCTP can send USDC here: they pick Solana and paste this address."}
          </p>
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <Button
          type="button"
          block
          icon={copied ? <Check size={16} /> : <Copy size={17} />}
          onClick={() => {
            navigator.clipboard?.writeText(copyText);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
        >
          {copied ? "Copied" : isLink ? "Copy link" : "Copy address"}
        </Button>
        {canShare && (
          <Button
            type="button"
            variant="tonal"
            icon={<Send size={17} />}
            onClick={() => navigator.share(isLink ? { title: "Pay me with Pawket", url: link } : { title: "My Pawket address", text: MY_WALLET }).catch(() => {})}
          >
            Share
          </Button>
        )}
      </div>


      <p className="mt-4 rounded-[18px] bg-amber-soft px-4 py-3 text-[13px] leading-snug text-on-amber-soft">
        <b className="font-semibold">Money without an invoice waits for you.</b> Pawket asks what it was (pay for work, your own money, a refund) before splitting it into
        your pockets.
      </p>
    </Sheet>
  );
}
