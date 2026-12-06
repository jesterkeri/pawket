"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Reorder, useDragControls } from "motion/react";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Sidebar } from "@/components/shell/Sidebar";
import { Button, Spinner } from "@/components/ui/Button";
import { CheckCircle, ErrorNote, Note } from "@/components/ui/bits";
import { ArrowLeft, Check, Copy, Globe, Grip, Layers, Lock, Wallet } from "@/components/ui/icons";
import {
  COUNTRIES,
  DEFAULT_FUNDING_ORDER,
  POCKET_INFO,
  mockCreateWallet,
  mockSession,
  type CountryOption,
  type FundedPocket,
  type SessionUser,
} from "@/lib/mock";

const STEPS = [
  { title: "Where do you live?", short: "Where you live", line: "We show your money in your own currency.", Icon: Globe },
  { title: "What gets filled first?", short: "What gets filled first", line: "Each payment fills your pockets in this order. Spend gets what’s left.", Icon: Layers },
  { title: "Your wallet", short: "Your wallet", line: "Made for you on Solana. Only you control it, and there is no seed phrase.", Icon: Wallet },
];

type WalletState = { kind: "idle" } | { kind: "working" } | { kind: "ready"; address: string } | { kind: "error"; reason: string };

// sessionStorage is read without an effect (and without a hydration mismatch) through useSyncExternalStore.
const noop = () => () => {};
const FALLBACK: SessionUser = { name: "Ada Okafor", email: "ada.okafor@gmail.com" };
let cached: SessionUser | null = null;
const readUser = () => (cached ??= mockSession.get());

export function SetupFlow() {
  const fail = useSearchParams().get("fail");
  const router = useRouter();
  const user = useSyncExternalStore(noop, readUser, () => FALLBACK);
  const [step, setStep] = useState(-1); // -1 = overview
  const [done, setDone] = useState<boolean[]>([false, false, false]);
  const [country, setCountry] = useState<CountryOption | null>(null);
  const [order, setOrder] = useState<FundedPocket[]>(DEFAULT_FUNDING_ORDER);
  const [wallet, setWallet] = useState<WalletState>({ kind: "idle" });

  const markDone = (i: number) => setDone((d) => d.map((v, j) => (j === i ? true : v)));

  // Started by the button that opens the wallet step (and by Try again), never from an effect.
  const createWallet = async (shouldFail: boolean) => {
    if (!country) return;
    setWallet({ kind: "working" });
    const r = await mockCreateWallet({ country: country.code, currency: country.currency, fundingOrder: order }, { fail: shouldFail });
    setWallet(r.ok ? { kind: "ready", address: r.address } : { kind: "error", reason: r.reason });
    if (r.ok) markDone(2);
  };

  const next = () => {
    if (step === 0) {
      markDone(0);
      setStep(1);
    } else if (step === 1) {
      markDone(1);
      setStep(2);
      if (wallet.kind !== "ready") createWallet(fail === "wallet");
    } else if (step === 2) router.push("/home");
  };
  const canNext = step === 0 ? !!country : step === 1 ? true : wallet.kind === "ready";

  return (
    <div className="wash flex min-h-dvh">
      <Sidebar locked user={user} />

      {step < 0 ? (
        <Overview done={done} onStart={() => setStep(done.indexOf(false) === -1 ? 2 : done.indexOf(false))} />
      ) : (
        <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
          <StepHero step={step} done={done} onJump={(i) => i <= done.lastIndexOf(true) + 1 && setStep(i)} />

          <div className="flex min-w-0 flex-1 flex-col">
            <div key={step} className="mx-auto w-full max-w-[560px] flex-1 px-4 pb-32 pt-5 lg:px-10 lg:pt-14">
              {step === 0 && <CountryContent value={country} onChange={setCountry} />}
              {step === 1 && <OrderContent order={order} onChange={setOrder} />}
              {step === 2 && <WalletContent user={user} wallet={wallet} country={country} onRetry={() => createWallet(false)} />}
            </div>

            {/* just the buttons, floating at the bottom (no bar behind them): Back left, the step's action right */}
            <div className="pointer-events-none sticky bottom-0 z-10 mt-auto px-4 pb-4 pt-3 lg:px-10 lg:pb-6">
              <div className="mx-auto flex w-full max-w-[560px] items-center justify-between gap-3 [&>*]:pointer-events-auto">
                <Button variant="tonal" icon={<ArrowLeft />} onClick={() => setStep(step - 1)} className="shadow-[var(--shadow-float)]">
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

function Overview({ done, onStart }: { done: boolean[]; onStart: () => void }) {
  return (
    <main className="flex-1 px-4 pb-10 pt-10 lg:px-16 lg:pt-20">
      <div className="mx-auto max-w-[520px] lg:mx-0">
        <CatTile size={52} className="enter lg:hidden" />
        <h1 className="enter mt-6 text-[34px] font-medium leading-[1.08] tracking-[-0.04em] lg:mt-0 lg:text-[44px]" style={{ "--i": 1 } as React.CSSProperties}>
          Set up Pawket
        </h1>
        <p className="enter mt-3 text-[15px] leading-relaxed text-muted" style={{ "--i": 2 } as React.CSSProperties}>
          Three short steps. Your money stays in a wallet only you control. Pawket covers the network fee and can never move it.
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
      </div>
    </main>
  );
}

/* M3 Expressive segmented list: rows are separate shapes, outer corners large, inner corners small. */
function segRadius(i: number, n: number) {
  if (n === 1) return "rounded-[20px]";
  if (i === 0) return "rounded-t-[20px] rounded-b-[6px]";
  if (i === n - 1) return "rounded-b-[20px] rounded-t-[6px]";
  return "rounded-[6px]";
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
      <p className="mt-4 px-1 text-[13px] text-muted">{value?.note ?? "You can change this later in Settings."}</p>
    </div>
  );
}

/* ---------------------------------------------------------------- step 2 */

function OrderContent({ order, onChange }: { order: FundedPocket[]; onChange: (o: FundedPocket[]) => void }) {
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [p] = next.splice(from, 1);
    next.splice(to, 0, p);
    onChange(next);
  };
  const names = order.map((k) => POCKET_INFO[k].name);
  const total = order.length + 1;

  return (
    <div>
      <Reorder.Group axis="y" values={order} onReorder={onChange} className="flex flex-col gap-[3px]">
        {order.map((k, i) => (
          <OrderRow key={k} pocket={k} index={i} shape={segRadius(i, total)} onMove={(d) => move(i, i + d)} />
        ))}
      </Reorder.Group>
      <div className={`mt-[3px] flex items-center gap-4 bg-sunken px-4 py-3.5 ${segRadius(total - 1, total)}`}>
        <span className="grid size-7 shrink-0 place-items-center rounded-full text-muted shadow-[inset_0_0_0_1.5px_var(--border-strong)]">
          <Lock size={14} />
        </span>
        <span className="flex-1">
          <span className="block text-[15px] font-medium">Spend</span>
          <span className="block text-[13px] text-muted">Always last. What’s left is yours.</span>
        </span>
      </div>
      <p className="mt-4 px-1 text-[14px] leading-relaxed text-muted" aria-live="polite">
        Drag to change the order. Your next payment fills <span className="font-medium text-text">{names[0]}</span> first, then{" "}
        {names.slice(1, -1).join(", ")} and {names[names.length - 1]}.
      </p>
    </div>
  );
}

function OrderRow({ pocket, index, shape, onMove }: { pocket: FundedPocket; index: number; shape: string; onMove: (d: number) => void }) {
  const controls = useDragControls();
  const info = POCKET_INFO[pocket];
  return (
    <Reorder.Item
      value={pocket}
      dragListener={false}
      dragControls={controls}
      whileDrag={{ scale: 1.02, boxShadow: "0 14px 32px rgba(0,0,0,0.16)", zIndex: 5 }}
      transition={{ type: "spring", duration: 0.4, bounce: 0.18 }}
      className={`relative flex items-center gap-4 bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${shape}`}
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[13px] font-semibold text-on-ink num">{index + 1}</span>
      <span className="flex-1">
        <span className="block text-[15px] font-medium">{info.name}</span>
        <span className="block text-[13px] text-muted">{info.line}</span>
      </span>
      <button
        type="button"
        aria-label={`Move ${info.name}. Use the arrow keys.`}
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") { e.preventDefault(); onMove(-1); }
          if (e.key === "ArrowDown") { e.preventDefault(); onMove(1); }
        }}
        className="-mr-1.5 grid size-10 cursor-grab touch-none place-items-center rounded-full text-muted transition-colors hover:bg-sunken active:cursor-grabbing"
      >
        <Grip />
      </button>
    </Reorder.Item>
  );
}

/* ---------------------------------------------------------------- step 3 */

function WalletContent({
  user,
  wallet,
  country,
  onRetry,
}: {
  user: SessionUser;
  wallet: WalletState;
  country: CountryOption | null;
  onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <p className="px-1 text-[14px] text-muted">
        Signed in as <span className="font-medium text-text">{user.email}</span>
      </p>
      <Note>Your wallet is on Solana devnet with test money. Only you control it. Pawket covers the network fee and can never move your money.</Note>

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
                  navigator.clipboard?.writeText(wallet.address);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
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
            <ErrorNote>We couldn’t set up your wallet. {wallet.reason} Nothing was charged.</ErrorNote>
            <Button variant="tonal" onClick={onRetry}>Try again</Button>
          </div>
        ) : (
          <Row first last>
            <Spinner />
            <span className="flex-1 text-[15px]" aria-live="polite">Making your wallet and opening your pockets...</span>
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
