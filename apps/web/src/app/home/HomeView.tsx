"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Hero } from "@/components/home/Hero";
import { MoneyIn } from "@/components/home/MoneyIn";
import { PocketStack } from "@/components/home/PocketStack";
import { Shape } from "@/components/ui/Shape";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/bits";
import { ArrowUpRight, Calculator, Calendar, ChevronRight, Flag, Invoice, Moon, Spark, Sun } from "@/components/ui/icons";
import { billDate, clock, currencySymbol, longDate, money, moneyShort } from "@/lib/format";
import { getHome, type HomeState, type HomeSummary } from "@/lib/mock";

const noop = () => () => {};
const hourNow = () => new Date().getHours();

/* Greeting and date come from the device clock, so they render after hydration. */
function Greeting({ name }: { name: string }) {
  const hour = useSyncExternalStore(noop, hourNow, () => -1);
  const part = hour < 0 ? "Hello" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const today = useSyncExternalStore(noop, () => longDate(new Date()), () => "");
  return (
    <header className="enter" style={{ "--i": 0 } as React.CSSProperties}>
      <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">
        {part}, {name}{" "}
        {hour >= 0 &&
          (hour >= 17 || hour < 5 ? (
            <Moon size={30} className="inline-block -translate-y-1 text-muted" />
          ) : (
            <Sun size={30} className="inline-block -translate-y-1 text-muted" />
          ))}
      </h1>
      <p className="mt-1 h-5 text-[14px] text-muted">{today}</p>
    </header>
  );
}

function SectionTitle({ title, count, href, link }: { title: string; count?: number; href?: string; link?: string }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="flex items-center gap-2.5 text-[28px] font-light tracking-[-0.03em]">
        {title}
        {count !== undefined && (
          <span className="grid h-6 min-w-6 place-items-center rounded-[8px] bg-sunken px-1.5 text-[12px] font-semibold tracking-normal text-muted">
            {count}
          </span>
        )}
      </h2>
      {href && (
        <Link href={href} className="flex items-center gap-1 text-[14px] font-medium text-muted hover:text-text">
          {link} <ChevronRight size={16} />
        </Link>
      )}
    </div>
  );
}

function Companion({ data }: { data: HomeSummary }) {
  const c = data.companion;
  return (
    <section className="card flex gap-3.5 p-5" aria-label="Latest from Pawket">
      <CatTile size={40} />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2 text-[14px]">
          <b className="font-semibold">Pawket</b>
          {c && <span className="text-[12px] text-muted">Today, {clock(c.at)}</span>}
        </p>
        <p className="mt-1 text-[15px] leading-relaxed">
          {c ? c.text : `Hi ${data.user.firstName}. When your first payment arrives, I’ll show you where every dollar went.`}
        </p>
        {c ? (
          <Link href="/activity" className="mt-2.5 inline-flex items-center gap-1 text-[14px] font-semibold">
            See where it went <ChevronRight size={16} />
          </Link>
        ) : (
          <Link href="/invoices/new" className="mt-2.5 inline-flex items-center gap-1 text-[14px] font-semibold">
            Send your first invoice <ChevronRight size={16} />
          </Link>
        )}
      </div>
    </section>
  );
}

function Tile({ href, Icon, title, children }: { href: string; Icon: typeof Invoice; title: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="card state group flex min-h-[156px] flex-col p-4 lg:p-5">
      <span className="flex items-center justify-between">
        <span className="grid size-10 place-items-center rounded-full bg-sunken">
          <Icon size={19} />
        </span>
        <ArrowUpRight size={18} className="text-muted transition-transform duration-300 ease-[var(--spring-fast)] group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
      </span>
      <span className="mt-auto block pt-4 text-[13px] font-medium text-muted">{title}</span>
      {children}
    </Link>
  );
}

function AffordTile({ currency }: { currency: HomeSummary["profile"]["currency"] }) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const go = (e: FormEvent) => {
    e.preventDefault();
    const n = amount.replace(/[^\d.]/g, "");
    router.push(n ? `/afford?amount=${encodeURIComponent(n)}` : "/afford");
  };
  return (
    <form onSubmit={go} className="card col-span-2 flex flex-col gap-3 p-4 sm:flex-row sm:items-center lg:p-5">
      <span className="flex items-center gap-3 sm:flex-1">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-sunken">
          <Calculator size={19} />
        </span>
        <span>
          <span className="block text-[15px] font-semibold">Can I afford this?</span>
          <span className="block text-[13px] text-muted">Check a purchase against your bills and goals first.</span>
        </span>
      </span>
      <span className="flex items-center gap-2">
        <label className="flex h-[52px] min-w-0 flex-1 items-center gap-1 rounded-full bg-sunken px-4 focus-within:ring-2 focus-within:ring-ink sm:w-40 sm:flex-none">
          <span className="text-muted">{currencySymbol(currency)}</span>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Amount"
            aria-label="Amount to check"
            className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
        </label>
        <Button type="submit" className="px-5">
          Check
        </Button>
      </span>
    </form>
  );
}

function Tiles({ data }: { data: HomeSummary }) {
  const cur = data.profile.currency;
  const inv = data.invoices;
  const bill = data.nextBill;
  return (
    <div className="grid grid-cols-2 gap-3">
      {/* phones: one grouped list, a slim row each (the tiles take too much room there) */}
      <div className="col-span-2 grid gap-[3px] lg:hidden">
        <QuickRow
          href="/invoices"
          first
          icon={
            <Shape name="cookie" fill="var(--lavender)" className="size-10">
              <Invoice size={18} className="text-on-lavender" />
            </Shape>
          }
          title="Unpaid invoices"
          line={
            inv.waiting ? (
              <>
                {inv.waiting} waiting
                {inv.overdue > 0 && <span className="font-medium text-error">, {inv.overdue} overdue</span>}
              </>
            ) : (
              "None yet"
            )
          }
          value={inv.waiting ? moneyShort(Math.round(inv.waitingLocal), cur) : undefined}
        />
        <QuickRow
          href="/bills"
          last
          icon={
            <Shape name="sunny" fill="var(--sunken)" className="size-10">
              <Calendar size={18} />
            </Shape>
          }
          title={bill ? `Next bill: ${bill.name}` : "Your next bill"}
          line={
            bill ? (
              <>
                {billDate(bill.dueDate)},{" "}
                <span className={`font-medium ${bill.status === "short" ? "text-error" : "text-good-text"}`}>
                  {bill.status === "short" ? "short" : "covered"}
                </span>
              </>
            ) : (
              "Add rent and subscriptions"
            )
          }
          value={bill ? moneyShort(bill.amount, bill.currency) : undefined}
        />
      </div>

      <div className="hidden lg:contents">
      <Tile href="/invoices" Icon={Invoice} title="Invoices awaiting payment">
        {inv.waiting ? (
          <>
            <span className="mt-0.5 block text-[22px] font-medium tracking-[-0.02em]">{inv.waiting} waiting</span>
            <span className="num mt-0.5 block text-[13px] text-muted">{moneyShort(Math.round(inv.waitingLocal), cur)} in total</span>
            {inv.overdue > 0 && <span className="mt-0.5 block text-[13px] font-medium text-error">{inv.overdue} overdue</span>}
          </>
        ) : (
          <>
            <span className="mt-0.5 block text-[22px] font-medium tracking-[-0.02em]">None yet</span>
            <span className="mt-0.5 block text-[13px] text-muted">Send one in a minute</span>
          </>
        )}
      </Tile>
      <Tile href="/bills" Icon={Calendar} title="Your next bill">
        {bill ? (
          <>
            <span className="mt-0.5 block text-[22px] font-medium tracking-[-0.02em]">{bill.name}</span>
            <span className="num mt-0.5 block text-[13px] text-muted">
              {moneyShort(bill.amount, bill.currency)}, {billDate(bill.dueDate)}
            </span>
            <span className={`mt-0.5 block text-[13px] font-medium ${bill.status === "short" ? "text-error" : "text-good-text"}`}>
              {bill.status === "short" ? "Short" : "Covered"}, in {bill.daysUntil} {bill.daysUntil === 1 ? "day" : "days"}
            </span>
          </>
        ) : (
          <>
            <span className="mt-0.5 block text-[22px] font-medium tracking-[-0.02em]">No bills yet</span>
            <span className="mt-0.5 block text-[13px] text-muted">Add rent and subscriptions</span>
          </>
        )}
      </Tile>
      </div>
      <AffordTile currency={cur} />
    </div>
  );
}

function QuickRow({ href, icon, title, line, value, first, last }: { href: string; icon: React.ReactNode; title: string; line: React.ReactNode; value?: string; first?: boolean; last?: boolean }) {
  return (
    <Link
      href={href}
      className={`state flex items-center gap-3 bg-card px-3.5 py-3 shadow-[0_0_0_1px_var(--border)] ${first ? "rounded-t-[20px]" : "rounded-t-[6px]"} ${
        last ? "rounded-b-[20px]" : "rounded-b-[6px]"
      }`}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-semibold">{title}</span>
        <span className="block truncate text-[13px] text-muted">{line}</span>
      </span>
      {value && <span className="num whitespace-nowrap text-[14.5px] font-semibold">{value}</span>}
      <ChevronRight size={16} className="shrink-0 text-muted" />
    </Link>
  );
}

function RowCard({ href, Icon, title, line, tone }: { href: string; Icon: typeof Flag; title: string; line: string; tone: string }) {
  return (
    <Link href={href} className="card state flex items-center gap-3.5 p-4">
      <span className={`grid size-10 shrink-0 place-items-center rounded-full ${tone}`}>
        <Icon size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] leading-snug text-muted">{line}</span>
      </span>
      <ChevronRight className="shrink-0 text-muted" />
    </Link>
  );
}

function Skeleton() {
  const block = "animate-pulse rounded-[24px] bg-text/[0.06]";
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)] lg:gap-6" aria-busy="true" aria-label="Loading your money">
      <div className="grid gap-5">
        <div className={`${block} h-[264px] rounded-[32px] lg:h-[300px]`} />
        <div className={`${block} h-[120px]`} />
        <div className="grid grid-cols-2 gap-3">
          <div className={`${block} h-[156px]`} />
          <div className={`${block} h-[156px]`} />
        </div>
      </div>
      <div className="grid content-start gap-3">
        <div className={`${block} h-9 w-40 rounded-full`} />
        <div className={`${block} h-[330px]`} />
      </div>
    </div>
  );
}

export function HomeView() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<HomeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getHome({ state: demo ?? "ready" })
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const retry = () => {
    setError(null);
    setData(null);
    // a retry of the demo error loads the normal Home
    if (demo === "error") window.history.replaceState(null, "", "/home");
    setAttempt((a) => a + 1);
  };

  return (
    <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
      <Greeting name={data?.user.firstName ?? "Ada"} />

      <div className="mt-[52px] lg:mt-8">
        {error ? (
          <div className="card mx-auto mt-10 max-w-[480px] p-6">
            <ErrorNote>{error} Your money is safe: this only affects what you see.</ErrorNote>
            <Button className="mt-4" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <Skeleton />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)] lg:gap-6">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5">
              <div className="enter" style={{ "--i": 1 } as React.CSSProperties}>
                <Hero data={data} />
              </div>
              <div className="enter" style={{ "--i": 2 } as React.CSSProperties}>
                <Companion data={data} />
              </div>
              <div className="enter" style={{ "--i": 3 } as React.CSSProperties}>
                <Tiles data={data} />
              </div>
              {(data.goalAlert || data.digest) && (
                <div className="enter grid gap-3" style={{ "--i": 4 } as React.CSSProperties}>
                  {data.goalAlert && (
                    <RowCard href={`/goals#${data.goalAlert.goalId}`} Icon={Flag} title="Heads up" line={data.goalAlert.text} tone="bg-lavender text-on-lavender" />
                  )}
                  {data.digest && <RowCard href="/digest" Icon={Spark} title="Your week" line={data.digest.line} tone="bg-sunken" />}
                </div>
              )}
            </div>

            <div className="enter grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3 lg:pt-1" style={{ "--i": 5 } as React.CSSProperties}>
              <SectionTitle title="Pockets" count={data.pockets.length} href="/pockets" link="Funding order" />
              <PocketStack pockets={data.pockets} currency={data.profile.currency} />
              <div className="mt-2">
                <MoneyIn data={data.moneyIn} currency={data.profile.currency} />
              </div>
            </div>
          </div>
        )}

        <p className="mt-8 text-center text-[12px] text-muted lg:text-left">
          Rates:{" "}
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
            Data by Coingecko API
          </a>
          {data && data.profile.currency !== "USD" && <>, 1 USDC = {money(data.rate.usdcToLocal, data.profile.currency)}</>}
        </p>
      </div>
    </main>
  );
}
