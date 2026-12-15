"use client";

import { NightSky } from "@/components/shell/NightSky";
import { WeatherSky } from "@/components/shell/WeatherSky";
import { OrderContent, segRadius } from "@/components/pockets/OrderList";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Sidebar } from "@/components/shell/Sidebar";
import { Button } from "@/components/ui/Button";
import { Loader } from "@/components/ui/Loader";
import { CheckCircle, ErrorNote, Note } from "@/components/ui/bits";
import { ArrowLeft, Check, Copy, Globe, Layers, Wallet } from "@/components/ui/icons";
import {
  COUNTRIES,
  DEFAULT_FUNDING_ORDER,
  type CountryOption,
  type FundedPocket,
  type SessionUser,
} from "@/lib/mock";
import { createWallet as createAccountWallet, signOut as endSession, useSessionUser } from "@/lib/services/account";

const STEPS = [
  { title: "Where do you live?", short: "Where you live", line: "We show your money in your own currency.", Icon: Globe },
  { title: "How should your pockets be listed?", short: "Pocket order", line: "Each pocket takes its own share of every payment. This is the order you’ll see them in. Spend gets what’s left.", Icon: Layers },
  { title: "Your wallet", short: "Your wallet", line: "Made for you on Solana. Only your passkey signs for it, and there is no seed phrase.", Icon: Wallet },
];

// `choices`: the country and order setup stored when the wallet became ready, so a change made after it is stored too
type WalletState = { kind: "idle" } | { kind: "working" } | { kind: "ready"; address: string; choices: string } | { kind: "error"; reason: string };
const choicesOf = (country: CountryOption | null, order: FundedPocket[]) => `${country?.code ?? ""}:${order.join(",")}`;

export function SetupFlow() {
  const router = useRouter();
  const user = useSessionUser();
  const [step, setStep] = useState(-1); // -1 = overview
  const [done, setDone] = useState<boolean[]>([false, false, false]);
  const [country, setCountry] = useState<CountryOption | null>(null);
  const [order, setOrder] = useState<FundedPocket[]>(DEFAULT_FUNDING_ORDER);
  const [wallet, setWallet] = useState<WalletState>({ kind: "idle" });

  const markDone = (i: number) => setDone((d) => d.map((v, j) => (j === i ? true : v)));

  // Started by the button that opens the wallet step (and by Try again), never from an effect.
  const createWallet = async () => {
    if (!country) return;
    setWallet({ kind: "working" });
    const choices = choicesOf(country, order);
    const r = await createAccountWallet({ country: country.code, currency: country.currency, fundingOrder: order });
    setWallet(r.ok ? { kind: "ready", address: r.address, choices } : { kind: "error", reason: r.reason });
    if (r.ok) markDone(2);
  };

  // A wallet made with other choices than the screen shows (the person went back and changed them) is not done.
  const current = wallet.kind === "ready" && wallet.choices === choicesOf(country, order);
  // Every way into the wallet step (Next, the step list, Start on the overview) runs setup again when it has not run with these choices
  // (setup is safe to repeat: the wallet is reused and nothing on chain is made twice). Never while it is running:
  // Back and the step list are off then, so the choices cannot change under it.
  const openWallet = () => {
    setStep(2);
    if (wallet.kind !== "working" && !current) createWallet();
  };

  const next = () => {
    if (step === 0) {
      markDone(0);
      setStep(1);
    } else if (step === 1) {
      markDone(1);
      openWallet();
    } else if (step === 2) router.push("/home");
  };
  const canNext = step === 0 ? !!country : step === 1 ? true : current;
  // While the wallet is being made with the choices already given, they cannot be changed (a change would not be stored)
  const busy = wallet.kind === "working";

  return (
    <div className="wash flex min-h-dvh">
      <NightSky />
      <WeatherSky />
      <Sidebar locked user={user ?? undefined} />

      {step < 0 ? (
        <Overview done={done} email={user?.email ?? null} onStart={() => (done.indexOf(false) === -1 ? openWallet() : setStep(done.indexOf(false)))} />
      ) : (
        <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
          <StepHero step={step} done={done} onJump={(i) => !busy && i <= done.lastIndexOf(true) + 1 && (i === 2 ? openWallet() : setStep(i))} />

          <div className="flex min-w-0 flex-1 flex-col">
            <div key={step} className="mx-auto w-full max-w-[560px] flex-1 px-4 pb-32 pt-5 lg:px-10 lg:pt-14">
              {step === 0 && <CountryContent value={country} onChange={setCountry} />}
              {step === 1 && <OrderContent order={order} onChange={setOrder} />}
              {step === 2 && <WalletContent user={user} wallet={wallet} country={country} onRetry={createWallet} />}
            </div>

            {/* just the buttons, floating at the bottom (no bar behind them): Back left, the step's action right */}
            <div className="pointer-events-none sticky bottom-0 z-10 mt-auto px-4 pb-4 pt-3 lg:px-10 lg:pb-6">
              <div className="mx-auto flex w-full max-w-[560px] items-center justify-between gap-3 [&>*]:pointer-events-auto">
                <Button variant="tonal" icon={<ArrowLeft />} onClick={() => setStep(step - 1)} disabled={busy} className="shadow-[var(--shadow-float)]">
                  Back
                </Button>
                <Button onClick={next} disabled={!canNext} className="min-w-[132px] shadow-[var(--shadow-float)]">
                  {step === 2 ? "Go to Home" : "Next"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- overview */

function Overview({ done, email, onStart }: { done: boolean[]; email: string | null; onStart: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  // Me (where Sign out lives) opens only after setup, so a person sent here by someone else's unfinished account can
  // leave from here
  const signOut = async () => {
    setLeaving(true);
    setLeaveError(null);
    try {
      await endSession();
    } catch (e) {
      setLeaving(false);
      setLeaveError(e instanceof Error ? e.message : "We could not sign you out. Try again.");
      return;
    }
    window.location.replace("/signin");
  };
  return (
    <main className="flex-1 px-4 pb-10 pt-10 lg:px-16 lg:pt-20">
      <div className="mx-auto max-w-[520px] lg:mx-0">
        <CatTile size={52} className="enter lg:hidden" />
        <h1 className="enter mt-6 text-[34px] font-medium leading-[1.08] tracking-[-0.04em] lg:mt-0 lg:text-[44px]" style={{ "--i": 1 } as React.CSSProperties}>
          Set up Pawket
        </h1>
        <p className="enter mt-3 text-[15px] leading-relaxed text-muted" style={{ "--i": 2 } as React.CSSProperties}>
          Three short steps. Your money stays in a wallet only your passkey can sign for, and Pawket covers the network fee.
        </p>
        <ol className="enter mt-7 flex flex-col gap-[3px]" style={{ "--i": 3 } as React.CSSProperties}>
          {STEPS.map((s, i) => (
            <li key={s.title} className={`flex items-center gap-4 bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${segRadius(i, STEPS.length)}`}>
              <StepNumber n={i + 1} state={done[i] ? "done" : i === done.indexOf(false) ? "current" : "todo"} />
              <span className="flex-1">
                <span className="block text-[15px] font-medium">{s.short}</span>
                <span className="block text-[13px] text-muted">{done[i] ? "Done" : "Not done yet"}</span>
              </span>
            </li>
          ))}
        </ol>
        <Button onClick={onStart} className="enter mt-6 min-w-[132px]" style={{ "--i": 4 } as React.CSSProperties}>
          Start
        </Button>
        <p className="enter mt-6 text-[13px] text-muted" style={{ "--i": 5 } as React.CSSProperties}>
          {email ? <>Signed in as {email}. </> : null}Not you?{" "}
          <button type="button" onClick={signOut} disabled={leaving} className="font-medium text-ink underline underline-offset-2 disabled:opacity-60">
            {leaving ? "Signing out" : "Sign out"}
          </button>
        </p>
        {leaveError ? <div className="mt-3"><ErrorNote>{leaveError}</ErrorNote></div> : null}
      </div>
    </main>
  );
}

function StepNumber({ n, state, dark = false }: { n: number; state: "done" | "current" | "todo"; dark?: boolean }) {
  const look =
    state === "done"
      ? "bg-amber text-on-amber"
      : state === "current"
        ? dark
          ? "bg-white text-[#0b0b0c]"
          : "bg-ink text-on-ink"
        : dark
          ? "shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.4)] text-white/70"
          : "shadow-[inset_0_0_0_1.5px_var(--border-strong)] text-muted";
  return (
    <span className={`grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold num transition-colors duration-300 ${look}`}>
      {state === "done" ? <Check size={14} /> : n}
    </span>
  );
}

/* ---------------------------------------------------------------- step hero */

function StepHero({ step, done, onJump }: { step: number; done: boolean[]; onJump: (i: number) => void }) {
  const s = STEPS[step];
  return (
    <section className="hero m-3 flex shrink-0 flex-col p-5 lg:sticky lg:top-4 lg:m-4 lg:h-[calc(100dvh-32px)] lg:w-[300px] lg:p-6">
      <div className="flex items-center gap-3">
        <span className="rounded-full bg-white/14 px-2.5 py-1 text-[12px] font-medium num">
          Step {step + 1} of {STEPS.length}
        </span>
        {/* Fix over Caracal: one segment per step, filled for done and current steps (no half-filled bar). */}
        <span className="flex flex-1 gap-1.5" aria-hidden>
          {STEPS.map((_, i) => (
            <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-white/18">
              <span
                className="block h-full rounded-full bg-white transition-transform duration-500 ease-[var(--spring-default)]"
                style={{ transform: `scaleX(${i <= step ? 1 : 0})`, transformOrigin: "left" }}
              />
            </span>
          ))}
        </span>
      </div>

      <div key={step} className="mt-5 lg:mt-7">
        <span className="enter grid size-11 place-items-center rounded-[14px] bg-white/12">
          <s.Icon />
        </span>
        <h1 className="enter mt-4 text-[26px] font-medium leading-[1.1] tracking-[-0.035em] lg:text-[30px]" style={{ "--i": 1 } as React.CSSProperties}>
          {s.title}
        </h1>
        <p className="enter mt-2 text-[14px] leading-relaxed text-on-tux-muted lg:text-[15px]" style={{ "--i": 2 } as React.CSSProperties}>
          {s.line}
        </p>
      </div>

      <ol className="mt-auto hidden flex-col gap-1 border-t border-white/12 pt-4 lg:flex">
        {STEPS.map((x, i) => {
          const reachable = i <= done.lastIndexOf(true) + 1;
          return (
            <li key={x.title}>
              <button
                onClick={() => onJump(i)}
                disabled={!reachable}
                className={`flex w-full items-center gap-3 rounded-full px-3 py-2 text-left text-[14px] font-medium transition-colors ${
                  i === step ? "bg-white/14 text-on-tux" : reachable ? "text-white/75 hover:bg-white/8" : "text-white/40"
                }`}
              >
                <StepNumber n={i + 1} dark state={done[i] && i !== step ? "done" : i === step ? "current" : "todo"} />
                {x.short}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ---------------------------------------------------------------- step 1 */

function CountryContent({ value, onChange }: { value: CountryOption | null; onChange: (c: CountryOption) => void }) {
  return (
    <div>
      <div role="radiogroup" aria-label="Country" className="flex flex-col gap-[3px]">
        {COUNTRIES.map((c, i) => {
          const on = value?.code === c.code;
          return (
            <button
              key={c.code}
              role="radio"
              aria-checked={on}
              onClick={() => onChange(c)}
              className={`state enter flex w-full items-center gap-4 bg-card px-4 py-3.5 text-left shadow-[0_0_0_1px_var(--border)] ${segRadius(i, COUNTRIES.length)}`}
              style={{ "--i": i } as React.CSSProperties}
            >
              <span className={`grid size-10 shrink-0 place-items-center rounded-full text-[17px] font-semibold transition-colors ${on ? "bg-ink text-on-ink" : "bg-sunken"}`}>
                {c.symbol}
              </span>
              <span className="flex-1">
                <span className="block text-[15px] font-medium">{c.name}</span>
                <span className="block text-[13px] text-muted">{c.code === "OTHER" ? "US dollar" : `${c.currencyName}, ${c.currency}`}</span>
              </span>
              <CheckCircle on={on} />
            </button>
          );
        })}
      </div>
      <p className="mt-4 px-1 text-[13px] text-muted">{value?.note ?? "You can change this later on the Me page."}</p>
    </div>
  );
}

/* ---------------------------------------------------------------- step 2 */

/* ---------------------------------------------------------------- step 3 */

function WalletContent({
  user,
  wallet,
  country,
  onRetry,
}: {
  user: SessionUser | null;
  wallet: WalletState;
  country: CountryOption | null;
  onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      {user && (
        <p className="px-1 text-[14px] text-muted">
          Signed in as <span className="font-medium text-text">{user.email}</span>
        </p>
      )}
      <Note>Your wallet is on Solana devnet with test money. Only your passkey can sign for it, and Pawket covers the network fee. While Pawket is on devnet, its team can still update its pockets program; it will be locked before any real money.</Note>

      <div className="flex flex-col gap-[3px]">
        {wallet.kind === "ready" ? (
          <>
            <Row first>
              <span className="flex-1">
                <span className="block text-[13px] text-muted">Wallet address</span>
                <span className="block text-[15px] font-medium num">{`${wallet.address.slice(0, 4)}...${wallet.address.slice(-4)}`}</span>
              </span>
              <Button
                size="md"
                variant="tonal"
                icon={copied ? <Check size={15} /> : <Copy size={16} />}
                onClick={() => {
                  // "Copied" only once the browser has copied it (it may refuse, or have no clipboard off https)
                  navigator.clipboard?.writeText(wallet.address).then(
                    () => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    },
                    () => setCopied(false),
                  );
                }}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            </Row>
            <Row><Tick /> No seed phrase to write down</Row>
            <Row><Tick /> Network fees covered by Pawket</Row>
            <Row last><Tick /> Amounts in {country?.plural ?? "US dollars"}</Row>
          </>
        ) : wallet.kind === "error" ? (
          <div className="space-y-3">
            <ErrorNote>{wallet.reason}</ErrorNote>
            <Button variant="tonal" onClick={onRetry}>Try again</Button>
          </div>
        ) : (
          <Row first last>
            <Loader size={30} label="" />
            <span className="flex-1" aria-live="polite">
              <span className="block text-[15px]">Making your wallet and opening your pockets...</span>
              {/* LazorKit looks for a passkey first and makes one only once that window is closed */}
              <span className="mt-1 block text-[13px] text-muted">If you’re asked to choose a passkey and don’t have one for Pawket yet, press Cancel. You’ll then be asked to make one.</span>
              <span className="mt-1 block text-[13px] text-muted">Your device can ask a few times: to find a passkey, to make yours, to link your wallet, and to open your pockets with your test dollars in Spend.</span>
            </span>
          </Row>
        )}
      </div>
    </div>
  );
}

function Row({ children, first, last }: { children: ReactNode; first?: boolean; last?: boolean }) {
  const r = first && last ? "rounded-[20px]" : first ? "rounded-t-[20px] rounded-b-[6px]" : last ? "rounded-b-[20px] rounded-t-[6px]" : "rounded-[6px]";
  return <div className={`enter flex items-center gap-3 bg-card px-4 py-3.5 text-[15px] shadow-[0_0_0_1px_var(--border)] ${r}`}>{children}</div>;
}
function Tick() {
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-amber text-on-amber">
      <Check size={13} />
    </span>
  );
}
