"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { QR } from "@/components/ui/QR";
import { Button } from "@/components/ui/Button";
import { Check, Copy, Send } from "@/components/ui/icons";
import { ErrorNote } from "@/components/ui/bits";
import { loadAccount } from "@/lib/services/account/actions";

/* Receive USDC (Joshua, 6 Dec: "users can receive money from both invoices and address", then a
   redesign so cross-chain money doesn't need an invoice):
   - Pay link: a permanent link per person is designed but not built (an invoice's own pay page is), so the
     sheet offers only the address until it is: never a made-up link.
   - Address: the Solana wallet itself. A plain transfer must be USDC on Solana, but a sender on another
     chain can still reach it through any CCTP app with this address as the destination: payment links
     and invoices are a convenience, not a CCTP requirement (Joshua, 6 Dec).
   Invoices live on the Invoices page (Joshua, 6 Dec: not in Receive).
   Everything settles as USDC on Solana. Money from the pay link or the address has no invoice saying
   what it was, so Pawket asks ("Money arrived" on Activity) before splitting it.
   Opens from the + menu, the round button in the sidebar, or any #receive link. */
/** Pawket's dollar on devnet: the test dollar, the mint the pockets program and the wallet check take as USDC there. */
const DOLLAR_MINT_DEVNET = "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z";
const EVENT = "pawket:receive";
export const openReceive = () => window.dispatchEvent(new Event(EVENT));

const noop = () => () => {};
/** "7xKp 3QvN fW2m ..." for reading; copying still gives the plain address */
const groups = (a: string) => a.match(/.{1,4}/g) ?? [a];

/** The signed-in account's wallet address: loading, its address, none yet, or why it could not be read. */
type Address = { state: "loading" } | { state: "ready"; address: string } | { state: "none" } | { state: "failed"; reason: string };
export function ReceiveSheet() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [wallet, setWallet] = useState<Address>({ state: "loading" });
  const canShare = useSyncExternalStore(noop, () => typeof navigator.share === "function", () => false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(EVENT, show);
    // a #receive link (from anywhere in the app) opens it on arrival
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (window.location.hash === "#receive") setOpen(true);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  // read on every opening, so a wallet made since the last one shows
  useEffect(() => {
    if (!open) return;
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWallet({ state: "loading" });
    loadAccount().then(
      (r) => live && setWallet(!r.ok ? { state: "failed", reason: r.reason } : r.data.address ? { state: "ready", address: r.data.address } : { state: "none" }),
      () => live && setWallet({ state: "failed", reason: "Pawket couldn't load your wallet address. Try again in a moment." }),
    );
    return () => {
      live = false;
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    if (window.location.hash === "#receive") window.history.replaceState(null, "", window.location.pathname + window.location.search);
  };

  const address = wallet.state === "ready" ? wallet.address : null;

  return (
    <Sheet open={open} onClose={close} title="Receive USDC">
      <p className="-mt-1 mb-4 text-[14px] text-muted">It all lands in your wallet on Solana, as USDC.</p>

      {wallet.state === "failed" && <ErrorNote>{wallet.reason}</ErrorNote>}
      {wallet.state === "none" && (
        <p className="rounded-[18px] bg-sunken/70 px-4 py-3 text-[14px] leading-snug">
          You don’t have a wallet yet. <a href="/setup" className="font-semibold underline underline-offset-2">Set one up</a> to receive money.
        </p>
      )}
      {(wallet.state === "loading" || address) && (
        <div className="mt-3 flex flex-col items-center gap-4 rounded-[24px] bg-sunken/70 p-4 sm:flex-row sm:items-center">
          {address ? (
            // Solana Pay link for the address: wallets that scan it open a USDC payment to it
            <QR value={`solana:${address}?spl-token=${DOLLAR_MINT_DEVNET}&label=Pawket`} size={132} label="QR code for your wallet address" />
          ) : (
            <div aria-hidden className="h-[132px] w-[132px] shrink-0 rounded-[16px] bg-sunken" />
          )}
          <div className="min-w-0 self-stretch sm:self-center">
            <p className="text-[13px] text-muted">Your wallet address</p>
            {address ? (
              <p className="num mt-1 flex flex-wrap gap-x-[0.5ch] text-[15px] font-semibold leading-relaxed tracking-[0.02em]">
                {groups(address).map((g, i) => (
                  <span key={i}>{g}</span>
                ))}
              </p>
            ) : (
              <p className="mt-1 text-[15px] text-muted" role="status">Loading your address…</p>
            )}
            <p className="mt-1 text-[12.5px] leading-snug text-muted">
              Takes USDC on Solana, and SOL too. From another chain, a plain transfer won’t arrive, but any app that uses Circle’s CCTP can send USDC here: they pick Solana and paste this address.
            </p>
          </div>
        </div>
      )}

      {address && (
        <div className="mt-3 flex gap-2">
          <Button
            type="button"
            block
            icon={copied ? <Check size={16} /> : <Copy size={17} />}
            onClick={() => {
              // "Copied" only once the browser has copied it (it may refuse, or have no clipboard off https)
              navigator.clipboard?.writeText(address).then(
                () => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                },
                () => setCopied(false),
              );
            }}
          >
            {copied ? "Copied" : "Copy address"}
          </Button>
          {canShare && (
            <Button type="button" variant="tonal" icon={<Send size={17} />} onClick={() => navigator.share({ title: "My Pawket address", text: address }).catch(() => {})}>
              Share
            </Button>
          )}
        </div>
      )}

      <p className="mt-4 rounded-[18px] bg-amber-soft px-4 py-3 text-[13px] leading-snug text-on-amber-soft">
        <b className="font-semibold">Money without an invoice waits for you.</b> Pawket asks what it was (pay for work, your own money, a refund) before splitting it into
        your pockets.
      </p>
    </Sheet>
  );
}
