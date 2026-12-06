"use client";

import { useEffect, useId, useState } from "react";
import { SendFeature } from "@/components/features/SendFeature";
import { Button } from "@/components/ui/Button";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { ErrorNote } from "@/components/ui/bits";
import { Alert, ArrowUpRight, Check } from "@/components/ui/icons";
import { MoneyProvider } from "@/components/ui/money";
import { money, usdc } from "@/lib/format";
import { AFFORD_CONTEXT, CCTP_CHAINS, mockSendMoney, type CctpChain } from "@/lib/mock";

/* Send money (Joshua, 6 Dec: "add send payment to send money out"). Two ways:
   - To a wallet: USDC from the Spend pocket to a Solana address, or to another chain through Circle's
     CCTP (it's burned on Solana and minted on that chain as USDC). Review, then confirm with your passkey.
   - To a bank: the transfer at the live rate (locked: needs a licensed payout partner; SendFeature).
   Opens from the + menu, the Send tile in Home's services grid, or any #send link. */
const EVENT = "pawket:send";
export const openSend = () => window.dispatchEvent(new Event(EVENT));

type Chain = "Solana" | CctpChain;
type Stage = "form" | "review" | "sending" | "sent";

const RATE = AFFORD_CONTEXT.rate.usdcToLocal;
const SPEND_USDC = Math.round((AFFORD_CONTEXT.spend / RATE) * 100) / 100;
const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a);
const validFor = (chain: Chain, a: string) => (chain === "Solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) : /^0x[0-9a-fA-F]{40}$/.test(a));

export function SendSheet() {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<"wallet" | "bank">("wallet");
  const [chain, setChain] = useState<Chain>("Solana");
  const [more, setMore] = useState(false);
  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<Stage>("form");
  const [err, setErr] = useState<string | null>(null);
  const [txUrl, setTxUrl] = useState("");

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(EVENT, show);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (window.location.hash === "#send") setOpen(true);
    return () => window.removeEventListener(EVENT, show);
  }, []);

  const reset = () => {
    setStage("form");
    setAddress("");
    setAmount("");
    setErr(null);
  };
  const close = () => {
    if (stage === "sending") return;
    setOpen(false);
    if (window.location.hash === "#send") window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setTimeout(reset, 300);
  };

  const value = Number(amount) || 0;
  const addrOk = validFor(chain, address.trim());
  const tooMuch = value > SPEND_USDC;
  const ready = addrOk && value > 0 && !tooMuch;
  const cctp = chain !== "Solana";

  const send = async () => {
    setStage("sending");
    setErr(null);
    const r = await mockSendMoney({ address: address.trim(), chain }, value);
    if (!r.ok) {
      setErr(r.reason);
      setStage("review");
      return;
    }
    setTxUrl(r.txUrl);
    setStage("sent");
  };

  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";

  return (
    <MoneyProvider currency="NGN" rate={RATE}>
      <Sheet open={open} onClose={close} title={stage === "sent" ? "Sent" : "Send money"}>
        {stage === "sent" ? (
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
              <Button type="button" onClick={close}>
                Done
              </Button>
            </div>
          </div>
        ) : stage === "review" || stage === "sending" ? (
          <div className="grid gap-4">
            <p className="num text-[34px] font-light tracking-[-0.04em]">{usdc(value)}</p>
            <div className="rounded-[20px] bg-sunken/70 px-4">
              {[
                ["To", short(address.trim())],
                ["On", cctp ? `${chain}, by Circle’s CCTP` : "Solana"],
                ["Worth", money(value * RATE, "NGN")],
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
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
            <Segmented
              label="Send to"
              value={way}
              onChange={setWay}
              options={[
                { value: "wallet", label: "To a wallet" },
                { value: "bank", label: "To a bank" },
              ]}
            />

            {way === "bank" ? (
              <SendFeature />
            ) : (
              <>
                <div>
                  <span className={label}>Their network</span>
                  <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Their network">
                    {(["Solana", ...CCTP_CHAINS] as Chain[])
                      .filter((c, i) => i < 4 || more || c === chain)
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
                  {cctp && (
                    <p className="mt-2 px-1 text-[12.5px] leading-snug text-muted">
                      Circle’s CCTP burns the USDC on Solana and mints it on {chain}. It arrives as USDC in about 20 seconds.
                    </p>
                  )}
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
                    <p className="mt-2 px-1 text-[12.5px] text-error">That isn’t a {chain} address. {cctp ? "It should start with 0x." : "Check you copied all of it."}</p>
                  )}
                </div>
                <div>
                  <label htmlFor={`${uid}-amt`} className={label}>
                    Amount
                  </label>
                  <div className="mt-2 flex h-[52px] items-center gap-1 rounded-full bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
                    <span className="text-muted">$</span>
                    <input
                      id={`${uid}-amt`}
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, "").replace(/(\.\d{0,2}).*$/, "$1"))}
                      placeholder="0"
                      className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
                    />
                    <span className="text-[13px] text-muted">USDC</span>
                  </div>
                  <p className={`mt-2 px-1 text-[12.5px] ${tooMuch ? "text-error" : "text-muted"}`}>
                    {tooMuch
                      ? `More than your Spend pocket has (${usdc(SPEND_USDC)}).`
                      : `${value > 0 ? `About ${money(value * RATE, "NGN")}. ` : ""}From your Spend pocket: ${usdc(SPEND_USDC)} available.`}
                  </p>
                </div>
                <Button type="button" block disabled={!ready} onClick={() => setStage("review")}>
                  Review
                </Button>
              </>
            )}
          </div>
        )}
      </Sheet>
    </MoneyProvider>
  );
}
