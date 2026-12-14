"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { segRadius } from "@/components/pockets/OrderList";
import { LOOK } from "@/components/pockets/look";
import { Button } from "@/components/ui/Button";
import { CardStack } from "@/components/ui/CardStack";
import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Alert, Check, Shield } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { billDate, clock } from "@/lib/format";
import { getWallet as getSampleWallet, mockHideToken, type HomeState, type TokenStatus, type WalletPage, type WalletToken } from "@/lib/mock";
import { getWallet, hideToken, unhideTokens } from "@/lib/services/wallet";

/* Your wallet (FRONTEND_SCOPE "Token safety + scam-token flag": the wallet notice). Anyone can send a
   token to any wallet, and fake tokens are how drainers find people: a fake USDC, or a token whose name
   is a link to a site that asks you to sign. Every token here is checked: the verified mint, and on mainnet a
   CoinGecko listing and trading (CoinGecko has no devnet data). Pawket never offers to sell or swap a flagged token; the one safe action is
   to hide it. */

const STATUS: Record<TokenStatus, { label: string; short: string; chip: string }> = {
  verified: { label: "Verified", short: "Verified", chip: "bg-[color-mix(in_srgb,var(--good)_16%,transparent)] text-good-text" },
  known: { label: "Known", short: "Known", chip: "bg-sunken text-muted" },
  unknown: { label: "Don’t recognise", short: "Unknown", chip: "bg-amber-soft text-on-amber-soft" },
  scam: { label: "Looks like a scam", short: "Scam", chip: "bg-error-soft text-error" },
};

function Hero({ d, flagged, onHideAll, busy }: { d: WalletPage; flagged: WalletToken[]; onHideAll: () => void; busy: boolean }) {
  const scams = flagged.filter((t) => t.status === "scam").length;
  const unchecked = flagged.length - scams;
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Wallet check" aria-live="polite">
      <p className="text-[15px] font-medium text-on-tux-muted">Checked today at {clock(d.checkedAt)}</p>
      <p className="mt-3 text-[clamp(2rem,9vw,2.6rem)] font-light leading-[1.05] tracking-[-0.04em]">
        {flagged.length ? `${flagged.length} ${flagged.length === 1 ? "token" : "tokens"} to leave alone` : "Nothing flagged"}
      </p>
      <p className="mt-2 text-[13.5px] leading-snug text-on-tux-muted">
        {flagged.length
          ? // a scam is said to be one; an unknown token is only one Pawket could not check, never called a drainer
            [
              scams ? `${scams === 1 ? "One looks" : `${scams} look`} like a scam: don’t open ${scams === 1 ? "its" : "their"} links or try to sell or swap ${scams === 1 ? "it" : "them"}, since that’s how scam tokens empty wallets.` : "",
              unchecked ? `${unchecked === 1 ? "One" : unchecked} Pawket couldn’t check, so ${unchecked === 1 ? "it isn’t" : "they aren’t"} known to be safe or a scam. Be careful with ${unchecked === 1 ? "it" : "them"}.` : "",
              flagged.length === 1 ? "Hiding it is safe." : "Hiding them is safe.",
            ]
              .filter(Boolean)
              .join(" ")
          : // only the tokens shown (hidden ones are left out), and passing the checks is not a promise of safety
            "No token shown here looks like a scam to Pawket’s checks. That isn’t a promise a token is safe."}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Tokens checked</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{d.tokens.length}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Look like scams</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{scams}</p>
        </div>
      </div>
      {flagged.length > 0 && (
        <div className="mt-5">
          <Button variant="amber" icon={<Shield size={18} />} loading={busy} onClick={onHideAll}>
            Hide {flagged.length === 1 ? "it" : `all ${flagged.length}`}
          </Button>
        </div>
      )}
    </section>
  );
}

function TokenRow({ t, i, n, onHide }: { t: WalletToken; i: number; n: number; onHide?: () => void }) {
  const fmt = useMoney();
  const s = STATUS[t.status];
  const bad = t.status === "scam" || t.status === "unknown";
  return (
    <li className={`bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${segRadius(i, n)}`}>
      <div className="flex items-center gap-3">
        <span
          className={`grid size-10 shrink-0 place-items-center rounded-full text-[12px] font-bold ${
            t.status === "scam" ? "bg-error text-white" : t.status === "unknown" ? "bg-amber text-on-amber" : "bg-sunken text-text"
          }`}
          aria-hidden
        >
          {bad ? <Alert size={17} /> : t.symbol.slice(0, 4)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 break-all text-[15px] font-semibold">{t.symbol}</span>
            <span className={`rounded-full px-2 py-px text-[11.5px] font-semibold ${s.chip}`}>{s.label}</span>
          </span>
          {/* a scam token's name can be a link: show it as plain text, never as a link */}
          <span className="block break-words text-[12.5px] text-muted">{t.name}</span>
        </span>
        <span className="num shrink-0 text-right">
          <span className="block text-[14.5px] font-semibold">{t.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
          <span className="block text-[12px] text-muted">{t.valueLocal != null ? fmt.short(t.valueLocal) : "No price"}</span>
        </span>
      </div>
      {(t.status === "verified" || t.status === "known") && t.line && <p className="mt-2 text-[12.5px] leading-snug text-muted">{t.line}</p>}
      {t.reasons && bad && (
        <ul className="mt-2 grid gap-1 text-[12.5px] leading-snug text-muted">
          {t.reasons.map((r) => (
            <li key={r} className="flex gap-2">
              <span className="mt-[7px] size-1 shrink-0 rounded-full bg-current" aria-hidden />
              {r}
            </li>
          ))}
        </ul>
      )}
      {onHide && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-[12px] text-muted">{t.arrived ? `Arrived ${billDate(t.arrived)}` : ""}</span>
          <button type="button" onClick={onHide} className="state h-9 rounded-full bg-ink px-4 text-[13px] font-medium text-on-ink">
            Hide it
          </button>
        </div>
      )}
    </li>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Checking your wallet">
      <LoadingHero className="mt-14 h-[300px] rounded-[28px]">Checking your wallet</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-[200px]`} />
        <div className={`${b} h-[160px]`} />
      </div>
    </div>
  );
}

export function WalletPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<WalletPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    // the real check of the signed-in account's wallet; sample data only on an explicit preview link (?state=)
    (demo ? getSampleWallet({ state: demo }) : getWallet())
      .then((d) => {
        if (!live) return;
        setData(d);
        setHidden(d.hidden ?? []);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  // with no rate no token carries a local value, so the 1 is never applied to one
  const money = data ? { currency: data.currency, rate: data.rate ?? 1 } : { currency: "NGN" as const, rate: 1 };
  const shown = data?.tokens.filter((t) => !hidden.includes(t.id)) ?? [];
  const flagged = shown.filter((t) => t.status === "scam" || t.status === "unknown");
  // passed the checks, which is not a promise that a token is safe ("known" is not an endorsement)
  const fine = shown.filter((t) => t.status === "verified" || t.status === "known");

  const hide = async (ids: string[]) => {
    setBusy(true);
    try {
      await Promise.all(ids.map((id) => (demo ? mockHideToken(id) : hideToken(id))));
      // a second press before the first save returns hides it once, not twice
      setHidden((h) => [...new Set([...h, ...ids])]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Pawket couldn’t hide that token. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // shown again for good, not only on this screen
  const showAgain = async () => {
    setBusy(true);
    try {
      if (!demo) await unhideTokens(hidden);
      setHidden([]);
      // tokens hidden before this visit are not on the page: check the wallet again to show them
      if (!demo) setAttempt((a) => a + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Pawket couldn’t show those tokens again. Try again.");
    } finally {
      setBusy(false);
    }
  };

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
              <Peek mood={flagged.length ? "testing" : "happy"} className="mt-14">
                <Hero d={data} flagged={flagged} busy={busy} onHideAll={() => hide(flagged.map((t) => t.id))} />
              </Peek>
              <InfoNote label="How tokens are checked">
                <span className="grid gap-2">
                  <span className="block">Anyone can send a token to any wallet, without asking. Most are harmless junk; some are bait.</span>
                  <span className="block">Pawket checks each one: is it the verified mint, and on the main network, does CoinGecko list it and does anyone trade it (CoinGecko is asked about 25 tokens a check at most; any past that stay unchecked). CoinGecko has no test-network data, so on the test network no other token can show as known. A copy of USDC from a different mint is worth nothing.</span>
                  <span className="block">Hiding a token only removes it from your view. Nothing is signed or sent, and your money isn’t touched.</span>
                </span>
              </InfoNote>
              <CoinGeckoCredit label="Token and price data by" className="px-1" />
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-7">
              {flagged.length > 0 && (
                <section className="enter" style={{ "--i": 1 } as React.CSSProperties} aria-label="Leave these alone">
                  <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">Leave these alone</h2>
                  <CardStack
                    label="Tokens to leave alone"
                    items={flagged.map((t, i) => ({
                      key: t.id,
                      look: { ...[LOOK.bills, LOOK.tax, LOOK.goals, LOOK.spend][i % 4], Icon: Alert },
                      title: t.symbol,
                      line: t.line,
                      aside: STATUS[t.status].short,
                      children: (
                        <div>
                          {/* a scam token's name can be a link: plain text, never a link */}
                          <p className="text-[13px] opacity-80">Its name: “{t.name}”</p>
                          {t.reasons && (
                            <ul className="mt-2 grid gap-1 text-[13px] leading-snug">
                              {t.reasons.map((r) => (
                                <li key={r} className="flex gap-2">
                                  <span className="mt-[8px] size-1 shrink-0 rounded-full bg-current" aria-hidden />
                                  {r}
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="mt-3 flex items-center justify-between gap-3">
                            <span className="text-[12px] opacity-70">{t.arrived ? `Arrived ${billDate(t.arrived)}` : ""}</span>
                            <button type="button" onClick={() => hide([t.id])} disabled={busy} className="state h-9 rounded-full bg-[color-mix(in_srgb,currentColor_16%,transparent)] px-4 text-[13px] font-semibold">
                              Hide it
                            </button>
                          </div>
                        </div>
                      ),
                    }))}
                  />
                </section>
              )}
              <section className="enter" style={{ "--i": 2 } as React.CSSProperties} aria-label="Checked">
                <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">Checked</h2>
                <ul className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
                  {fine.map((t, i) => (
                    <TokenRow key={t.id} t={t} i={i} n={fine.length} />
                  ))}
                </ul>
              </section>
              {hidden.length > 0 && (
                <p className="flex items-center gap-2 px-1 text-[13px] text-muted" role="status">
                  <Check size={15} /> {hidden.length} hidden. Nothing was signed or sent.{" "}
                  <button type="button" onClick={showAgain} disabled={busy} className="font-medium text-text underline underline-offset-2">
                    Show them again
                  </button>
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </MoneyProvider>
  );
}
