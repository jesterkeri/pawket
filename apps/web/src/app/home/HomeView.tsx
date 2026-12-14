"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Hero } from "@/components/home/Hero";
import { MoneyIn } from "@/components/home/MoneyIn";
import { PocketStack } from "@/components/home/PocketStack";
import { RecentActivity } from "@/components/home/RecentActivity";
import { Button } from "@/components/ui/Button";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { MoneyProvider } from "@/components/ui/money";
import { Services } from "@/components/home/Services";
import { ErrorNote } from "@/components/ui/bits";
import { ChevronRight, Moon, Send, Sun } from "@/components/ui/icons";
import { longDate, money } from "@/lib/format";
import { getHome as getSampleHome, type HomeState, type HomeSummary } from "@/lib/mock";
import { getHome } from "@/lib/services/read";
import { effectiveHour } from "@/lib/preview";
import { useSessionUser } from "@/lib/services/account/use-session-user";

const noop = () => () => {};
const hourNow = () => effectiveHour();

/* Greeting and date come from the device clock, so they render after hydration. */
/** `name` is null until the signed-in account has answered: a quiet bar holds its place, never a made-up name. */
function Greeting({ name, children }: { name: string | null; children?: React.ReactNode }) {
  const hour = useSyncExternalStore(noop, hourNow, () => -1);
  const part = hour < 0 ? "Hello" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const today = useSyncExternalStore(noop, () => longDate(new Date()), () => "");
  return (
    <header className="enter relative z-20 flex items-start justify-between gap-3" style={{ "--i": 0 } as React.CSSProperties}>
      <div className="min-w-0">
      <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">
        {part},{" "}
        {name ?? <span aria-hidden className="inline-block h-[0.7em] w-[3.5em] rounded-full bg-sunken align-baseline" />}{" "}
        {hour >= 0 &&
          (hour >= 17 || hour < 5 ? (
            <Moon size={30} className="inline-block -translate-y-1 text-muted" />
          ) : (
            <Sun size={30} className="inline-block -translate-y-1 text-muted" />
          ))}
      </h1>
      <p className="mt-1 h-5 text-[14px] text-muted">{today}</p>
      </div>
      {children}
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

function Skeleton() {
  const block = "shimmer rounded-[24px]";
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)] lg:gap-6" aria-busy="true" aria-label="Loading your money">
      <div className="grid content-start gap-5">
        <LoadingHero className="h-[264px] rounded-[32px] lg:h-[300px]">Counting your pockets</LoadingHero>
        <div className={`${block} h-[90px] lg:h-[380px]`} />
      </div>
      <div className="grid content-start gap-3">
        <div className={`${block} h-9 w-40 rounded-full`} />
        <div className={`${block} h-[420px]`} />
      </div>
    </div>
  );
}

export function HomeView() {
  const me = useSessionUser();
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<HomeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    // a ?state= preview shows sample data; otherwise the signed-in account's own
    (demo ? getSampleHome({ state: demo }) : getHome())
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
    <MoneyProvider currency={data?.profile.currency ?? "NGN"} rate={data?.rate.usdcToLocal ?? 1}>
    <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
      <Greeting name={me ? me.name.split(" ")[0] || me.name : null}>
        {/* Send money lives here on desktop, top right next to the bell (Joshua, 7 Dec), not in the sidebar;
            phones use the + button */}
        <Link
          href="/send"
          aria-label="Send money"
          className="state fill-ink -mt-1.5 hidden h-11 shrink-0 items-center justify-center gap-2 rounded-full px-5 text-[14.5px] font-medium transition-[border-radius] duration-300 active:rounded-[14px] lg:inline-flex"
        >
          <Send size={18} />
          <span>Send money</span>
        </Link>
      </Greeting>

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
          /* Caracal's layout: two aligned rows on wide screens (hero | Pockets, Recent activity | Money in),
             each pair sharing top and bottom edges. Phones: hero, Pockets, Money in, Recent activity. */
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(340px,1fr)] lg:gap-6">
            {/* the hero fills its cell (h-full), so the cell is a column: the hero takes what's left and the
                services row sits under it, inside the cell (it used to spill over Pockets) */}
            <div className="enter flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1" style={{ "--i": 1 } as React.CSSProperties}>
              <div className="min-h-0 flex-1">
                <Hero data={data} />
              </div>
              {/* services, after OPay's grid: under the main card (Joshua, 6 Dec), so on phones it sits
                  between the card and Pockets */}
              <Services />
            </div>
            <div className="enter flex min-w-0 flex-col gap-3 lg:col-start-2 lg:row-start-1" style={{ "--i": 2 } as React.CSSProperties}>
              <SectionTitle title="Pockets" count={data.pockets.length} href="/split" link="Your split" />
              <PocketStack pockets={data.pockets} currency={data.profile.currency} rate={data.rate.usdcToLocal} />
            </div>
            <div className="enter min-w-0 lg:col-start-2 lg:row-start-2" style={{ "--i": 3 } as React.CSSProperties}>
              <MoneyIn data={data.moneyIn} currency={data.profile.currency} />
            </div>
            <div className="enter min-w-0 lg:col-start-1 lg:row-start-2" style={{ "--i": 4 } as React.CSSProperties}>
              <RecentActivity items={data.recentActivity} currency={data.profile.currency} />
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
    </MoneyProvider>
  );
}
