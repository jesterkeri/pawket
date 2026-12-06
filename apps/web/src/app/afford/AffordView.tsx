"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Peek } from "@/components/brand/Peek";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Button } from "@/components/ui/Button";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { InfoNote } from "@/components/ui/InfoNote";
import { useMoney } from "@/components/ui/money";
import { ErrorNote } from "@/components/ui/bits";
import { Alert, Calendar, Check, ChevronRight, Flag, Tax, Wallet } from "@/components/ui/icons";
import { Segmented } from "@/components/ui/Segmented";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { money, splitFigure } from "@/lib/format";
import { AFFORD_CONTEXT, mockCanIAfford, type AffordAnswer } from "@/lib/mock";
import { WhatIfMode } from "./WhatIf";

const QUICK = [20000, 60000, 150000, 500000];
const QUICK_USD = [10, 40, 100, 300];

/* show typed digits with thousands grouping, at most two decimals */
function groupAmount(raw: string) {
  const clean = raw.replace(/[^\d.]/g, "");
  const [w, d] = clean.split(".");
  const grouped = w ? Number(w).toLocaleString("en-US") : "";
  return d !== undefined ? `${grouped}.${d.slice(0, 2)}` : grouped;
}

const VERDICT: Record<AffordAnswer["verdict"], { chip: string; tone: string }> = {
  yes: { chip: "Yes, you can", tone: "bg-[color-mix(in_srgb,var(--good)_26%,transparent)] text-white" },
  "yes-goal-slips": { chip: "Yes, but a goal slips", tone: "bg-amber text-on-amber" },
  no: { chip: "Not right now", tone: "bg-[color-mix(in_srgb,var(--error)_34%,transparent)] text-white" },
};

const CHECK_LOOK: Record<AffordAnswer["checks"][number]["status"], { ring: string; Icon: typeof Check }> = {
  covered: { ring: "bg-[color-mix(in_srgb,var(--good)_16%,transparent)] text-good-text", Icon: Check },
  "on-track": { ring: "bg-[color-mix(in_srgb,var(--good)_16%,transparent)] text-good-text", Icon: Check },
  slips: { ring: "bg-amber-soft text-amber-text", Icon: Flag },
  short: { ring: "bg-error-soft text-error", Icon: Alert },
};
const CHECK_ICON: Record<string, typeof Check> = { "Rent and subscriptions": Calendar, Tax: Tax };

/* how much of what you can spend this purchase takes */
function Ring({ share }: { share: number }) {
  const r = 28;
  const len = 2 * Math.PI * r;
  const pct = Math.min(Math.max(share, 0), 1);
  return (
    <span className="relative grid size-[84px] shrink-0 place-items-center">
      <svg viewBox="0 0 64 64" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r={r} fill="none" stroke="rgb(255 255 255 / 0.18)" strokeWidth="5" />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke="#fff"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={`${(len * pct).toFixed(1)} ${len.toFixed(1)}`}
          className="afford-ring"
        />
      </svg>
      <span className="relative grid justify-items-center leading-none">
        <b className="text-[16px] font-semibold">{share > 1 ? "All" : `${Math.round(pct * 100)}%`}</b>
        <span className="mt-0.5 text-[9.5px] text-on-tux-muted">of Spend</span>
      </span>
    </span>
  );
}

function Answer({ a, onAgain }: { a: AffordAnswer; onAgain: () => void }) {
  const v = VERDICT[a.verdict];
  const fmt = useMoney({ currency: a.currency, rate: a.rate.usdcToLocal });
  const fig = splitFigure(fmt.value(a.verdict === "no" ? (a.shortBy ?? 0) : a.leftAfter));
  const sym = fmt.sym;
  return (
    <div className="grid gap-4" aria-live="polite">
      {/* the answer, in Home's hero language */}
      <section className="hero enter rounded-[28px] p-5 lg:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <span className={`inline-flex h-7 items-center rounded-full px-3 text-[13px] font-semibold ${v.tone}`}>{v.chip}</span>
            <p className="mt-4 text-[13px] text-on-tux-muted">{a.verdict === "no" ? "You’d be short by" : "Left to spend after"}</p>
            <p className="num mt-1 whitespace-nowrap text-[clamp(2rem,9vw,2.75rem)] font-light leading-none tracking-[-0.045em]">
              {sym}
              {fig.whole}
              <span className="align-top text-[0.45em] text-on-tux-muted">.{fig.cents}</span>
            </p>
          </div>
          <Ring share={a.amount / a.spendBefore} />
        </div>
        <p className="mt-4 text-[14px] leading-relaxed text-white/88">{a.sentence}</p>
      </section>

      {/* the working, iOS-style */}
      <section className="card enter p-2" style={{ "--i": 1 } as React.CSSProperties} aria-label="How we worked it out">
        <div className="rounded-[18px] bg-sunken/60 px-4">
          <Row icon={<Wallet size={17} />} tint="bg-text/[0.07]" name="Yours to spend now" value={fmt.m(a.spendBefore)} />
          <Row icon={<span className="text-[15px] font-semibold leading-none">−</span>} tint="bg-text/[0.07]" name={a.label ? `The ${a.label}` : "This purchase"} value={`−${fmt.m(a.amount)}`} />
          <div className="flex min-h-[56px] items-center justify-between gap-3 border-t-[1.5px] border-text/20">
            <b className="text-[16px] font-semibold">{a.verdict === "no" ? "Short by" : "Left to spend"}</b>
            <b className={`num text-[19px] font-semibold tracking-[-0.02em] ${a.verdict === "no" ? "text-error" : "text-good-text"}`}>
              {fmt.m(a.verdict === "no" ? (a.shortBy ?? 0) : a.leftAfter)}
            </b>
          </div>
        </div>

        <p className="px-4 pb-1 pt-4 text-[12px] font-semibold text-muted">What this means for your plan</p>
        <div className="rounded-[18px] bg-sunken/60 px-4">
          {a.checks.map((c) => {
            const L = CHECK_LOOK[c.status];
            const Icon = c.status === "covered" || c.status === "on-track" ? (CHECK_ICON[c.name] ?? L.Icon) : L.Icon;
            return <Row key={c.name} icon={<Icon size={17} />} tint={L.ring} name={c.name} sub={c.detail} />;
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 px-2 pb-2 pt-4">
          <Button variant="tonal" onClick={onAgain}>
            Check another amount
          </Button>
          {a.verdict !== "yes" && (
            <Link href="/goals#goal_laptop" className="inline-flex h-[52px] items-center gap-1 rounded-full px-4 text-[15px] font-medium">
              See the laptop goal <ChevronRight size={16} />
            </Link>
          )}
        </div>
      </section>

      <p className="px-1 text-[12.5px] text-muted">Not financial advice: a check against your own plan.</p>
      <InfoNote label="How this was worked out">
        Amounts in {fmt.usd ? "US dollars" : "naira"} at {money(a.rate.usdcToLocal, a.currency)} per USDC, from CoinGecko. Pawket looks at what’s in Spend
        after your bills, tax and goals are covered.
      </InfoNote>
    </div>
  );
}

function Row({ icon, tint, name, sub, value }: { icon: React.ReactNode; tint: string; name: string; sub?: string; value?: string }) {
  return (
    <div className="flex min-h-[58px] items-center gap-3 py-2.5 [&+&]:border-t [&+&]:border-text/10">
      <span className={`grid size-[34px] shrink-0 place-items-center rounded-full ${tint}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{name}</span>
        {sub && <span className="block truncate text-[13px] text-muted">{sub}</span>}
      </span>
      {value && <span className="num whitespace-nowrap text-[15px] font-semibold">{value}</span>}
    </div>
  );
}

export function AffordView() {
  const params = useSearchParams();
  const fail = params.get("fail") === "1";
  const [mode, setMode] = useState<"purchase" | "whatif">(params.get("mode") === "whatif" ? "whatif" : "purchase");
  const fmt = useMoney({ currency: AFFORD_CONTEXT.currency, rate: AFFORD_CONTEXT.rate.usdcToLocal });
  const [amount, setAmount] = useState(() => groupAmount(params.get("amount") ?? ""));
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AffordAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  // on phones the answer sits under the form: bring it into view once it arrives
  const reveal = () =>
    requestAnimationFrame(() => {
      if (window.matchMedia("(max-width: 1023px)").matches) result.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });

  const mood = error ? "oops" : busy ? "thinking" : answer ? (answer.verdict === "yes" ? "happy" : answer.verdict === "no" ? "oops" : "thinking") : "peek";
  const value = Number(amount.replace(/[^\d.]/g, ""));
  const ok = value > 0;

  const check = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      // typed in dollars when the flip is on dollars; the check itself runs in the local currency
      setAnswer(await mockCanIAfford({ amount: fmt.usd ? value * fmt.rate : value, label, show: fmt.usd ? "usd" : undefined }, { fail }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      reveal();
    }
  };

  const again = () => {
    setAnswer(null);
    setAmount("");
    setLabel("");
    input.current?.focus();
  };

  const onAmount = (raw: string) => setAmount(groupAmount(raw));

  return (
    <main className="mx-auto w-full max-w-[1100px] px-4 pt-10 lg:px-10 lg:pt-12">
      <header className="enter">
        <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Can I afford this?</h1>
        <p className="mt-2 max-w-[520px] text-[15px] text-muted">
          {mode === "whatif"
            ? "Try a change before it happens and see your year ahead, and how long your money would last."
            : "Check a purchase before you make it. We look at what’s left after your bills, tax and goals."}
        </p>
        {/* FRONTEND_SCOPE: "Can I afford this? becomes the entry to the what-if simulator" */}
        <Segmented
          className="mt-5 max-w-[360px]"
          label="Check"
          value={mode}
          onChange={setMode}
          options={[
            { value: "purchase", label: "A purchase" },
            { value: "whatif", label: "What if" },
          ]}
        />
      </header>

      {mode === "whatif" ? (
        <WhatIfMode />
      ) : (
      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start lg:gap-6">
        {/* the question */}
        <StickyColumn className="mt-14">
        <Peek mood={mood} i={1}>
        <form onSubmit={check} className="card p-5 lg:p-6">
          <label htmlFor="afford-amount" className="text-[13px] font-medium text-muted">
            How much is it?
          </label>
          <div className="mt-2 flex h-[76px] items-center gap-1.5 rounded-[22px] bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
            <span className="text-[30px] font-light text-muted">{fmt.sym}</span>
            <input
              ref={input}
              id="afford-amount"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => onAmount(e.target.value)}
              placeholder="0"
              className="num min-w-0 flex-1 bg-transparent text-[34px] font-light tracking-[-0.03em] outline-none placeholder:text-faint"
            />
          </div>

          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
            {(fmt.usd ? QUICK_USD : QUICK).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setAmount(q.toLocaleString("en-US"))}
                className="state num h-9 rounded-[18px] bg-sunken px-3.5 text-[13px] font-medium transition-[border-radius] duration-300 active:rounded-[10px]"
              >
                {fmt.sym}
                {q.toLocaleString("en-US")}
              </button>
            ))}
          </div>

          <label htmlFor="afford-label" className="mt-5 block text-[13px] font-medium text-muted">
            What is it? <span className="font-normal">(optional)</span>
          </label>
          <input
            id="afford-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="A phone, a course, a trip"
            maxLength={40}
            className="mt-2 h-[52px] w-full rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink"
          />

          <p className="mt-5 flex items-start gap-2 text-[13px] text-muted">
            <Wallet size={16} className="mt-px shrink-0" />
            <span>
              You have <b className="num font-semibold text-text">{fmt.m(AFFORD_CONTEXT.spend)}</b> to spend right now.
            </span>
          </p>

          <Button type="submit" block className="mt-4" disabled={!ok} loading={busy}>
            Check
          </Button>
        </form>
        </Peek>
        </StickyColumn>

        {/* the answer */}
        <div ref={result} className="min-w-0 scroll-mt-6 lg:mt-14">
          {error ? (
            <div className="card p-5">
              <ErrorNote>{error} Nothing was spent or moved.</ErrorNote>
              <Button className="mt-4" variant="tonal" onClick={() => check()}>
                Try again
              </Button>
            </div>
          ) : busy ? (
            <div className="grid gap-4" aria-busy="true" aria-label="Checking">
              <LoadingHero className="h-[208px] rounded-[28px]">Checking your numbers</LoadingHero>
              <div className="shimmer h-[330px] rounded-[24px]" />
            </div>
          ) : answer ? (
            <Answer a={answer} onAgain={again} />
          ) : (
            <div className="card flex items-center gap-4 p-5 text-[14px] text-muted lg:min-h-[208px] lg:flex-col lg:justify-center lg:text-center">
              <CatTile size={44} />
              <p className="max-w-[300px]">Type an amount and I’ll tell you what’s left after it, and whether your bills and goals stay covered.</p>
            </div>
          )}
        </div>
      </div>
      )}
    </main>
  );
}
