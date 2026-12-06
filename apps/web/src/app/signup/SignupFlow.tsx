"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Reorder, useDragControls } from "motion/react";
import { CatTile, Wordmark } from "@/components/brand/TuxedoCat";
import { Button } from "@/components/ui/Button";
import { Alert, Check, ChevronLeft, Copy, GoogleG, Grip, Lock, Mail } from "@/components/ui/icons";
import {
  COUNTRIES,
  DEFAULT_FUNDING_ORDER,
  POCKET_INFO,
  mockCreateWallet,
  mockSendEmailLink,
  mockSignInWithGoogle,
  type CountryOption,
  type FundedPocket,
} from "@/lib/mock";

type Step = "welcome" | "country" | "order" | "wallet";
const STEP_NO: Record<Step, number> = { welcome: 0, country: 1, order: 2, wallet: 3 };

export function SignupFlow() {
  const fail = useSearchParams().get("fail") ?? undefined;
  const [step, setStep] = useState<Step>("welcome");
  const [email, setEmail] = useState<string | null>(null);
  const [country, setCountry] = useState<CountryOption | null>(null);
  const [order, setOrder] = useState<FundedPocket[]>(DEFAULT_FUNDING_ORDER);
  const [wallet, setWallet] = useState<WalletState>({ kind: "working" });

  const back = () => setStep(step === "order" ? "country" : step === "country" ? "welcome" : step);

  // Started by the button that opens the wallet step (and by Try again), never from an effect.
  const createWallet = async (shouldFail: boolean) => {
    if (!country) return;
    setWallet({ kind: "working" });
    setStep("wallet");
    const r = await mockCreateWallet(
      { country: country.code, currency: country.currency, fundingOrder: order },
      { fail: shouldFail },
    );
    setWallet(r.ok ? { kind: "ready", address: r.address } : { kind: "error", reason: r.reason });
  };

  return (
    <div className="flex min-h-dvh w-full">
      <BrandPanel />
      <main className="flex min-h-dvh flex-1 flex-col">
        <header className="flex h-16 items-center justify-between px-5 lg:px-10">
          {step === "country" || step === "order" ? (
            <button
              onClick={back}
              className="-ml-2 grid size-11 place-items-center rounded-full transition-colors hover:bg-raised active:scale-95"
              aria-label="Back"
            >
              <ChevronLeft />
            </button>
          ) : (
            <Wordmark size={30} className="lg:invisible" />
          )}
          {STEP_NO[step] > 0 && step !== "wallet" && (
            <p className="text-[14px] font-medium text-muted num">Step {STEP_NO[step]} of 2</p>
          )}
        </header>

        <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col px-5 pb-6 lg:justify-center lg:pb-16">
          {step === "welcome" && (
            <Welcome
              fail={fail}
              onSignedIn={(e) => {
                setEmail(e);
                setStep("country");
              }}
            />
          )}
          {step === "country" && (
            <CountryStep value={country} onChange={setCountry} onNext={() => setStep("order")} />
          )}
          {step === "order" && (
            <OrderStep order={order} onChange={setOrder} onNext={() => createWallet(fail === "wallet")} />
          )}
          {step === "wallet" && country && (
            <WalletStep wallet={wallet} email={email} country={country} onRetry={() => createWallet(false)} />
          )}
        </div>
      </main>
    </div>
  );
}

/* Desktop only: the brand side. Ink panel, the cat, one line, three plain facts. */
function BrandPanel() {
  return (
    <aside className="sticky top-0 hidden h-dvh w-[44%] max-w-[620px] flex-col justify-between bg-ink p-12 text-paper lg:flex">
      <span className="inline-flex items-center gap-2.5">
        <CatTile size={40} />
        <span className="text-[22px] font-semibold tracking-[-0.03em]">Pawket</span>
      </span>
      <div>
        <h2 className="max-w-[440px] text-[44px] font-semibold leading-[1.05] tracking-[-0.035em]">
          Get paid by anyone. Know what you can spend.
        </h2>
        <ul className="mt-10 space-y-4 text-[16px] text-paper/70">
          <li className="flex gap-3"><Dot />Clients pay a link from any Solana wallet, no account needed.</li>
          <li className="flex gap-3"><Dot />Each payment fills your bills, tax and goals first.</li>
          <li className="flex gap-3"><Dot />What’s left is yours, shown in your own currency.</li>
        </ul>
      </div>
      <p className="text-[13px] text-paper/45">Pawket is on Solana. Testing on devnet with test money.</p>
    </aside>
  );
}
const Dot = () => <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-accent" />;

/* ------------------------------------------------------------------ step 0 */

function Welcome({ fail, onSignedIn }: { fail?: string; onSignedIn: (email: string) => void }) {
  const [mode, setMode] = useState<"choose" | "email" | "sent">("choose");
  const [busy, setBusy] = useState<"google" | "email" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState("");

  const google = async () => {
    setBusy("google");
    setError(null);
    const r = await mockSignInWithGoogle({ fail: fail === "google" });
    setBusy(null);
    if (r.ok) onSignedIn(r.email);
    else setError(r.reason);
  };
  const sendLink = async () => {
    setBusy("email");
    setError(null);
    const r = await mockSendEmailLink(address, { fail: fail === "email" });
    setBusy(null);
    if (r.ok) setMode("sent");
    else setError(r.reason);
  };
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);

  if (mode === "sent") {
    return (
      <section className="rise flex flex-1 flex-col pt-6 lg:flex-none lg:pt-0">
        <span className="grid size-14 place-items-center rounded-2xl bg-raised"><Mail size={26} /></span>
        <h1 className="mt-6 text-[32px] font-semibold leading-[1.1] tracking-[-0.03em]">Check your inbox</h1>
        <p className="mt-3 text-[17px] leading-relaxed text-muted">
          We sent a sign-in link to <span className="font-medium text-text">{address}</span>. Open it on this device.
        </p>
        <div className="mt-auto space-y-3 pt-10 lg:mt-10">
          {/* Mock: stands in for the user tapping the link in the email. */}
          <Button onClick={() => onSignedIn(address)}>I opened the link</Button>
          <Button variant="quiet" onClick={() => setMode("email")}>Use a different email</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="rise flex flex-1 flex-col lg:flex-none">
      <div className="pt-8 lg:pt-0">
        <CatTile size={64} className="lg:hidden" />
        {/* On desktop the brand panel carries the pitch, so the form side just says what to do. */}
        <h1 className="mt-7 text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] lg:hidden">
          Get paid by anyone.<br />Know what you can spend.
        </h1>
        <p className="mt-4 text-[17px] leading-relaxed text-muted lg:hidden">
          Pawket sorts every payment into bills, tax and goals, then shows what’s yours, in your own currency.
        </p>
        <h1 className="hidden text-[32px] font-semibold leading-[1.1] tracking-[-0.03em] lg:block">Start with Pawket</h1>
        <p className="mt-3 hidden text-[17px] text-muted lg:block">Sign in, or create your account. It takes a minute.</p>
      </div>

      <div className="mt-auto space-y-3 pt-10 lg:mt-10">
        {error && <ErrorNote text={error} />}
        {mode === "choose" ? (
          <>
            <Button variant="secondary" icon={<GoogleG />} loading={busy === "google"} onClick={google}>
              Continue with Google
            </Button>
            <Button icon={<Mail />} onClick={() => { setMode("email"); setError(null); }} disabled={busy !== null}>
              Continue with email
            </Button>
          </>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (validEmail) sendLink();
            }}
          >
            <label className="block">
              <span className="sr-only">Email</span>
              <input
                type="email"
                autoFocus
                autoComplete="email"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="you@example.com"
                className="h-14 w-full rounded-2xl border border-line bg-surface px-5 text-[17px] outline-none transition-colors focus:border-text"
              />
            </label>
            <Button type="submit" loading={busy === "email"} disabled={!validEmail}>Send sign-in link</Button>
            <Button type="button" variant="quiet" onClick={() => { setMode("choose"); setError(null); }}>Back</Button>
          </form>
        )}
        <p className="pt-2 text-center text-[13px] text-muted">No seed phrase. Network fees are covered.</p>
      </div>
    </section>
  );
}

function ErrorNote({ text }: { text: string }) {
  return (
    <p role="alert" className="flex items-start gap-2.5 rounded-2xl bg-raised px-4 py-3 text-[15px]">
      <Alert size={20} className="mt-px shrink-0 text-bad" />
      <span>{text}</span>
    </p>
  );
}

/* ------------------------------------------------------------------ step 1 */

function CountryStep({
  value,
  onChange,
  onNext,
}: {
  value: CountryOption | null;
  onChange: (c: CountryOption) => void;
  onNext: () => void;
}) {
  return (
    <section className="rise flex flex-1 flex-col lg:flex-none">
      <h1 className="pt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em]">Where do you live?</h1>
      <p className="mt-2 text-[16px] text-muted">We’ll show your money in your own currency.</p>

      <div role="radiogroup" aria-label="Country" className="mt-7 overflow-hidden rounded-3xl border border-line bg-surface">
        {COUNTRIES.map((c, i) => {
          const on = value?.code === c.code;
          return (
            <button
              key={c.code}
              role="radio"
              aria-checked={on}
              onClick={() => onChange(c)}
              className={`flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-raised ${i ? "border-t border-line" : ""}`}
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-raised text-[18px] font-semibold">
                {c.symbol}
              </span>
              <span className="flex-1">
                <span className="block text-[16px] font-medium">{c.name}</span>
                <span className="block text-[14px] text-muted">
                  {c.code === "OTHER" ? "US dollar" : `${c.currencyName}, ${c.currency}`}
                </span>
              </span>
              <CheckCircle on={on} />
            </button>
          );
        })}
      </div>
      {value?.note && <p className="mt-3 px-1 text-[14px] text-muted">{value.note}</p>}

      <div className="mt-auto pt-8 lg:mt-8">
        <Button disabled={!value} onClick={onNext}>Continue</Button>
        <p className="pt-3 text-center text-[13px] text-muted">You can change this later in Settings.</p>
      </div>
    </section>
  );
}

function CheckCircle({ on }: { on: boolean }) {
  return (
    <span
      className={`grid size-6 shrink-0 place-items-center rounded-full border-2 transition-[background-color,border-color,transform] duration-200 ease-out ${
        on ? "scale-100 border-accent bg-accent text-accent-ink" : "border-line text-transparent"
      }`}
    >
      <Check size={14} />
    </span>
  );
}

/* ------------------------------------------------------------------ step 2 */

function OrderStep({
  order,
  onChange,
  onNext,
}: {
  order: FundedPocket[];
  onChange: (o: FundedPocket[]) => void;
  onNext: () => void;
}) {
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [p] = next.splice(from, 1);
    next.splice(to, 0, p);
    onChange(next);
  };
  const names = order.map((k) => POCKET_INFO[k].name);

  return (
    <section className="rise flex flex-1 flex-col lg:flex-none">
      <h1 className="pt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em]">
        When you get paid, what gets filled first?
      </h1>
      <p className="mt-2 text-[16px] text-muted">Drag to change the order.</p>

      <Reorder.Group axis="y" values={order} onReorder={onChange} className="mt-7 space-y-2">
        {order.map((k, i) => (
          <OrderRow key={k} pocket={k} index={i} onMove={(d) => move(i, i + d)} />
        ))}
      </Reorder.Group>
      <div className="mt-2 flex items-center gap-4 rounded-2xl border border-dashed border-line px-4 py-3.5 text-muted">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-raised"><Lock size={16} /></span>
        <span className="flex-1">
          <span className="block text-[16px] font-medium text-text">Spend</span>
          <span className="block text-[14px]">Always last. What’s left is yours.</span>
        </span>
      </div>

      <p className="mt-5 px-1 text-[15px] leading-relaxed text-muted" aria-live="polite">
        Your next payment fills <span className="text-text">{names[0]}</span> first, then {names.slice(1, -1).join(", ")} and{" "}
        {names[names.length - 1]}.
      </p>

      <div className="mt-auto pt-8 lg:mt-8">
        <Button onClick={onNext}>Set up my Pawket</Button>
        <p className="pt-3 text-center text-[13px] text-muted">You can change the order any time.</p>
      </div>
    </section>
  );
}

function OrderRow({ pocket, index, onMove }: { pocket: FundedPocket; index: number; onMove: (d: number) => void }) {
  const controls = useDragControls();
  const info = POCKET_INFO[pocket];
  return (
    <Reorder.Item
      value={pocket}
      dragListener={false}
      dragControls={controls}
      whileDrag={{ scale: 1.02, boxShadow: "0 12px 28px rgba(0,0,0,0.14)" }}
      transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
      className="relative flex items-center gap-4 rounded-2xl border border-line bg-surface px-4 py-3.5"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-text text-[14px] font-semibold text-bg num">
        {index + 1}
      </span>
      <span className="flex-1">
        <span className="block text-[16px] font-medium">{info.name}</span>
        <span className="block text-[14px] text-muted">{info.line}</span>
      </span>
      <button
        type="button"
        aria-label={`Move ${info.name}. Use arrow keys.`}
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") { e.preventDefault(); onMove(-1); }
          if (e.key === "ArrowDown") { e.preventDefault(); onMove(1); }
        }}
        className="-mr-1.5 grid size-10 cursor-grab touch-none place-items-center rounded-xl text-muted transition-colors hover:bg-raised active:cursor-grabbing"
      >
        <Grip />
      </button>
    </Reorder.Item>
  );
}

/* ------------------------------------------------------------------ step 3 */

type WalletState = { kind: "working" } | { kind: "ready"; address: string } | { kind: "error"; reason: string };

function WalletStep({
  wallet,
  email,
  country,
  onRetry,
}: {
  wallet: WalletState;
  email: string | null;
  country: CountryOption;
  onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const router = useRouter();

  if (wallet.kind === "working") {
    return (
      <section className="rise flex flex-1 flex-col items-center justify-center text-center" aria-live="polite">
        <span className="relative grid size-24 place-items-center">
          <span className="absolute inset-0 animate-spin rounded-full border-[3px] border-line border-t-accent" />
          <CatTile size={60} />
        </span>
        <h1 className="mt-7 text-[24px] font-semibold tracking-[-0.02em]">Setting up your Pawket</h1>
        <p className="mt-2 text-[16px] text-muted">Making your wallet and opening your pockets.</p>
      </section>
    );
  }

  if (wallet.kind === "error") {
    return (
      <section className="rise flex flex-1 flex-col pt-8 lg:flex-none lg:pt-0">
        <span className="grid size-14 place-items-center rounded-2xl bg-raised text-bad"><Alert size={26} /></span>
        <h1 className="mt-6 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em]">We couldn’t set up your wallet</h1>
        <p className="mt-3 text-[16px] text-muted">{wallet.reason} Nothing was charged. Try again.</p>
        <div className="mt-auto pt-10 lg:mt-10">
          <Button onClick={onRetry}>Try again</Button>
        </div>
      </section>
    );
  }

  const address = wallet.address;
  const short = `${address.slice(0, 4)}...${address.slice(-4)}`;
  return (
    <section className="rise flex flex-1 flex-col pt-8 lg:flex-none lg:pt-0">
      <CatTile size={64} />
      <h1 className="mt-6 text-[32px] font-semibold leading-[1.1] tracking-[-0.03em]">Your Pawket is ready</h1>
      {email && <p className="mt-2 text-[16px] text-muted">Signed in as {email}</p>}

      <div className="mt-7 overflow-hidden rounded-3xl border border-line bg-surface">
        <div className="flex items-center gap-3 px-4 py-3.5">
          <span className="flex-1">
            <span className="block text-[14px] text-muted">Your wallet</span>
            <span className="block text-[16px] font-medium num">{short}</span>
          </span>
          <button
            onClick={() => {
              navigator.clipboard?.writeText(address);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-raised px-3.5 text-[14px] font-medium transition-transform active:scale-95"
          >
            {copied ? <Check size={15} /> : <Copy size={16} />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <Fact>No seed phrase to write down. You sign in with {email?.endsWith("gmail.com") ? "Google" : "your email"}.</Fact>
        <Fact>Network fees are covered by Pawket.</Fact>
        <Fact>Amounts show in {country.plural}.</Fact>
      </div>

      <div className="mt-auto pt-10 lg:mt-10">
        <Button onClick={() => router.push("/home")}>Go to Home</Button>
      </div>
    </section>
  );
}

function Fact({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-3 border-t border-line px-4 py-3.5 text-[15px]">
      <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
        <Check size={12} />
      </span>
      {children}
    </p>
  );
}
