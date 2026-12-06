"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Peek } from "@/components/brand/Peek";
import { CatHead, CatPaws } from "@/components/brand/PeekingCat";
import { setPet, usePet } from "@/components/brand/pet";
import { PET_IDS, PETS, type PetId, type PetKind } from "@/components/brand/pets";
import { OrderContent, segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { CheckCircle, ErrorNote } from "@/components/ui/bits";
import { Check, ChevronRight, Copy, SignOut } from "@/components/ui/icons";
import { setShowUsd, useShowUsd } from "@/components/ui/money";
import { pinnedWeather } from "@/lib/preview";
import {
  COUNTRIES,
  POCKET_INFO,
  getMe,
  getWeather,
  mockSaveCountry,
  mockSaveFundingOrder,
  mockSignOut,
  type CountryCode,
  type FundedPocket,
  type HomeState,
  type MePage,
} from "@/lib/mock";

const KINDS: { value: PetKind; label: string }[] = [
  { value: "cat", label: "Cats" },
  { value: "dog", label: "Dogs" },
  { value: "rabbit", label: "Rabbits" },
];

const short = (a: string) => `${a.slice(0, 4)}...${a.slice(-4)}`;

/* Me: who you are and the settings, one page (Joshua, 6 Dec: "profile = settings"). The hero is you and
   your wallet, with your Pawket checking itself in a hand mirror; then the Pawket picker, Money, App
   and Account. */
export function MePanel() {
  const params = useSearchParams();
  const router = useRouter();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fail = params.get("fail");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<MePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"country" | "order" | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getMe({ state: demo === "error" ? "error" : "ready" })
      .then((d) => {
        if (!live) return;
        setData(d);
        // /me#funding-order (from Home) opens the funding order
        if (window.location.hash === "#funding-order") {
          document.getElementById("funding-order")?.scrollIntoView({ block: "center" });
          setSheet("order");
        }
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const retry = () => {
    setError(null);
    setData(null);
    if (demo === "error") window.history.replaceState(null, "", "/me");
    setAttempt((a) => a + 1);
  };

  const signOut = async () => {
    setLeaving(true);
    await mockSignOut();
    router.push("/signin");
  };

  if (error)
    return (
      <div className="card mx-auto mt-6 max-w-[480px] p-6">
        <ErrorNote>{error} Your money and settings are safe: this only affects what you see.</ErrorNote>
        <Button className="mt-4" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  if (!data) return <Skeleton />;

  const country = COUNTRIES.find((c) => c.code === data.profile.country) ?? COUNTRIES[0];

  return (
    <>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-6">
        <div className="grid gap-4 lg:sticky lg:top-24">
          <Peek mood="preening" className="mt-14">
            <Hero d={data} />
          </Peek>
        </div>

        <div className="grid min-w-0 gap-7">
          <PetPicker />

          <Group title="Money" i={3}>
            <RowButton i={0} n={3} label="Country" value={country.name} line={country.code === "OTHER" ? "Amounts in US dollars. No local tax rules yet." : `Amounts in ${country.plural}. Tax rules for ${country.name}.`} onClick={() => setSheet("country")} />
            <ShowAmounts i={1} n={3} plural={country.currencyName} usd={country.currency === "USD"} />
            <RowButton
              id="funding-order"
              i={2}
              n={3}
              label="Funding order"
              value={`${data.profile.fundingOrder.map((k) => POCKET_INFO[k].name).join(", ")}, then Spend`}
              line="The order each payment fills your pockets in."
              onClick={() => setSheet("order")}
            />
          </Group>
          <InfoNote label="About amounts">
            Your money is held as USDC, a digital dollar. Amounts in {country.plural} use today’s rate, so they move a little when the rate does.
          </InfoNote>

          <Group title="App" i={4}>
            <Appearance i={0} n={2} />
            <WeatherSwitch i={1} n={2} />
          </Group>

          <Group title="Account" i={5}>
            <div className={`flex flex-wrap items-center gap-3 bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${segRadius(0, 1)}`}>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">Signed in with Google</span>
                <span className="block truncate text-[13px] text-muted">{data.user.email}</span>
              </span>
              <Button size="md" variant="tonal" icon={<SignOut />} loading={leaving} onClick={signOut}>
                Sign out
              </Button>
            </div>
            <p className="mt-2 px-1 text-[12.5px] text-muted">Signing out only closes Pawket on this device. Your wallet and money stay where they are.</p>
          </Group>
        </div>
      </div>

      <CountrySheet
        open={sheet === "country"}
        current={data.profile.country}
        fail={fail === "country"}
        onClose={() => setSheet(null)}
        onSaved={(code) => {
          const c = COUNTRIES.find((x) => x.code === code)!;
          setData({ ...data, profile: { ...data.profile, country: c.code, currency: c.currency } });
          setSheet(null);
        }}
      />
      <OrderSheet
        open={sheet === "order"}
        order={data.profile.fundingOrder}
        fail={fail === "order"}
        onClose={() => {
          setSheet(null);
          if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }}
        onSaved={(order) => {
          setData({ ...data, profile: { ...data.profile, fundingOrder: order } });
          setSheet(null);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------- hero */

function Hero({ d }: { d: MePage }) {
  const [copied, setCopied] = useState(false);
  const since = new Date(d.joined).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="You">
      <p className="text-[15px] font-medium text-on-tux-muted">With Pawket since {since}</p>
      <p className="mt-3 truncate text-[clamp(2rem,9vw,2.75rem)] font-light leading-[1.05] tracking-[-0.045em]">{d.user.name}</p>
      <p className="mt-1.5 truncate text-[14px] text-on-tux-muted">{d.user.email}</p>

      <div className="frost mt-5 flex items-center gap-3 rounded-[20px] py-3 pl-4 pr-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] text-on-tux-muted">Your wallet</span>
          <span className="num block text-[17px] font-semibold tracking-[-0.01em]">{short(d.wallet)}</span>
          <span className="block text-[12px] text-on-tux-muted">Solana devnet</span>
        </span>
        <Button
          size="md"
          variant="onDark"
          icon={copied ? <Check size={15} /> : <Copy size={16} />}
          aria-label={copied ? "Address copied" : "Copy wallet address"}
          onClick={() => {
            navigator.clipboard?.writeText(d.wallet);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>

      <ul className="mt-4 grid gap-1.5 text-[13px] text-on-tux-muted">
        {["Only you can move your money", "No seed phrase to write down", "Network fees covered by Pawket"].map((t) => (
          <li key={t} className="flex items-center gap-2">
            <span className="grid size-[18px] place-items-center rounded-full bg-amber text-[#0b0b0c]">
              <Check size={11} />
            </span>
            {t}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- picker */

/* The twelve companions, a kind at a time. Tapping one makes it yours everywhere at once (the cat on
   this card changes too) and it waves hello. */
function PetPicker() {
  const pet = usePet();
  const [kind, setKind] = useState<PetKind | null>(null);
  const [waving, setWaving] = useState<PetId | null>(null);
  const shown = kind ?? PETS[pet].kind;

  useEffect(() => {
    if (!waving) return;
    const t = setTimeout(() => setWaving(null), 3200);
    return () => clearTimeout(t);
  }, [waving]);

  return (
    <section className="enter" style={{ "--i": 2 } as React.CSSProperties} aria-labelledby="pick-h">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-1">
        <h2 id="pick-h" className="text-[22px] font-normal tracking-[-0.02em]">
          Your Pawket
        </h2>
        <Segmented label="Kind of Pawket" value={shown} onChange={setKind} options={KINDS} className="w-full sm:w-[300px]" />
      </div>
      <p className="mb-3 px-1 text-[14px] text-muted">It keeps you company on every page. Pick the one that feels like yours.</p>
      <div key={shown} className="cascade grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-5">
        {PET_IDS.filter((id) => PETS[id].kind === shown).map((id) => (
          <PetCard
            key={id}
            id={id}
            on={pet === id}
            mood={waving === id ? "hello" : "peek"}
            onPick={() => {
              setPet(id);
              setWaving(id);
            }}
          />
        ))}
      </div>
    </section>
  );
}

function PetCard({ id, on, mood, onPick }: { id: PetId; on: boolean; mood: "peek" | "hello"; onPick: () => void }) {
  const P = PETS[id];
  return (
    <button type="button" role="radio" aria-checked={on} aria-label={`${P.name}, ${P.breed}`} onClick={onPick} className="group relative block w-full pt-[67px] text-left">
      <CatHead pet={id} mood={mood} className="pointer-events-none absolute left-1/2 top-[2px] h-[72px] w-[86px] -translate-x-1/2 transition-[translate] duration-300 ease-[var(--spring-fast)] group-hover:-translate-y-[3px]" />
      <span
        className={`hero relative z-[1] flex h-[78px] flex-col justify-end rounded-[20px] px-3 pb-3 transition-[box-shadow] duration-200 ${
          on ? "shadow-[0_0_0_3px_var(--lavender),var(--shadow-hero)]" : ""
        }`}
      >
        {on && <span className="text-[11.5px] font-semibold text-lavender">Yours</span>}
        <span className="text-[13.5px] font-semibold leading-[1.15] text-on-tux">{P.name}</span>
      </span>
      <CatPaws pet={id} mood={mood} className="pointer-events-none absolute left-1/2 top-[61px] z-[2] h-[15px] w-[86px] -translate-x-1/2" />
    </button>
  );
}

/* ---------------------------------------------------------------- settings rows */

function Group({ title, i, children }: { title: string; i: number; children: ReactNode }) {
  return (
    <section className="enter" style={{ "--i": i } as React.CSSProperties} aria-label={title}>
      <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">{title}</h2>
      <div className="flex flex-col gap-[3px]">{children}</div>
    </section>
  );
}

const rowBox = (i: number, n: number) => `bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${segRadius(i, n)}`;

function RowButton({ id, i, n, label, value, line, onClick }: { id?: string; i: number; n: number; label: string; value: string; line: string; onClick: () => void }) {
  return (
    <button id={id} type="button" onClick={onClick} className={`state flex w-full scroll-mt-24 items-center gap-3 text-left ${rowBox(i, n)}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-muted">{label}</span>
        <span className="block truncate text-[15px] font-medium">{value}</span>
        <span className="block text-[12.5px] text-muted">{line}</span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </button>
  );
}

/* the same flip as the one on Home: every amount in the app switches */
function ShowAmounts({ i, n, plural, usd }: { i: number; n: number; plural: string; usd: boolean }) {
  const showUsd = useShowUsd();
  return (
    <div className={`flex flex-col gap-3 sm:flex-row sm:items-center lg:flex-col lg:items-stretch xl:flex-row xl:items-center ${rowBox(i, n)}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">Show amounts in</span>
        <span className="block text-[12.5px] text-muted">{usd ? "Your amounts already show in US dollars." : "Switches every amount in the app."}</span>
      </span>
      {!usd && (
        <Segmented
          label="Show amounts in"
          value={showUsd ? "usd" : "local"}
          onChange={(v) => setShowUsd(v === "usd")}
          options={[
            { value: "local", label: plural },
            { value: "usd", label: "US dollar" },
          ]}
          className="w-full sm:w-[240px] lg:w-full xl:w-[240px]"
        />
      )}
    </div>
  );
}

type Theme = "light" | "dark" | "system";

/* Light, dark or follow the device. Kept on the device and applied before the first paint (layout.tsx). */
function Appearance({ i, n }: { i: number; n: number }) {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    let t: string | null = null;
    try {
      t = localStorage.getItem("pawket-theme");
    } catch {}
    // read once after mount: it lives in the browser
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (t === "light" || t === "dark") setTheme(t);
  }, []);
  const pick = (v: Theme) => {
    setTheme(v);
    try {
      if (v === "system") {
        localStorage.removeItem("pawket-theme");
        delete document.documentElement.dataset.theme;
      } else {
        localStorage.setItem("pawket-theme", v);
        document.documentElement.dataset.theme = v;
      }
    } catch {}
  };
  return (
    <div className={`flex flex-col gap-3 sm:flex-row sm:items-center lg:flex-col lg:items-stretch xl:flex-row xl:items-center ${rowBox(i, n)}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">Appearance</span>
        <span className="block text-[12.5px] text-muted">{theme === "system" ? "Follows your device." : theme === "dark" ? "Dark, always." : "Light, always."}</span>
      </span>
      <Segmented
        label="Appearance"
        value={theme}
        onChange={pick}
        options={[
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
          { value: "system", label: "Auto" },
        ]}
        className="w-full sm:w-[240px] lg:w-full xl:w-[240px]"
      />
    </div>
  );
}

/* Rain and snow on the pages when it is raining or snowing in your city (Open-Meteo, by city, never
   your location). On by default; off is kept on the device (localStorage pawket-weather = "off"). */
function WeatherSwitch({ i, n }: { i: number; n: number }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    let off = false;
    try {
      off = localStorage.getItem("pawket-weather") === "off";
    } catch {}
    // read once after mount: it lives in the browser
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (off) setOn(false);
  }, []);
  const flip = () => {
    const next = !on;
    setOn(next);
    const root = document.documentElement;
    const pin = pinnedWeather();
    try {
      if (next) localStorage.removeItem("pawket-weather");
      else {
        localStorage.setItem("pawket-weather", "off");
        sessionStorage.removeItem("pawket-weather-now");
      }
    } catch {}
    if (pin) return; // a preview pin keeps the sky as it is
    if (!next) delete root.dataset.weather;
    else
      getWeather().then((w) => {
        root.dataset.weather = w.kind;
        try {
          sessionStorage.setItem("pawket-weather-now", w.kind);
        } catch {}
      });
  };
  return (
    <div className={`flex items-center gap-3 ${rowBox(i, n)}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">Show the weather</span>
        <span className="block text-[12.5px] text-muted">Rain or snow on your pages when it’s raining or snowing in your city. Weather by Open-Meteo.</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Show the weather"
        onClick={flip}
        className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 ${on ? "bg-ink" : "bg-border-strong"}`}
      >
        <span className={`absolute left-0 top-1 size-6 rounded-full bg-card transition-[translate] duration-300 ease-[var(--spring-fast)] ${on ? "translate-x-[24px]" : "translate-x-1"}`} />
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- sheets */

function CountrySheet({ open, current, fail, onClose, onSaved }: { open: boolean; current: CountryCode; fail: boolean; onClose: () => void; onSaved: (c: CountryCode) => void }) {
  const [pick, setPick] = useState(current);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    // a fresh choice each time the sheet opens
    /* eslint-disable react-hooks/set-state-in-effect */
    setPick(current);
    setErr(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, current]);

  const save = async () => {
    if (pick === current) return onClose();
    setBusy(true);
    setErr(null);
    const r = await mockSaveCountry(pick, { fail });
    setBusy(false);
    if (r.ok) onSaved(r.country.code);
    else setErr(r.reason);
  };

  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title="Country">
      <p className="mb-4 text-[14px] text-muted">Your country decides which tax rules Pawket uses and the currency your amounts show in.</p>
      <div role="radiogroup" aria-label="Country" className="flex flex-col gap-[3px]">
        {COUNTRIES.map((c, i) => (
          <button
            key={c.code}
            type="button"
            role="radio"
            aria-checked={pick === c.code}
            onClick={() => setPick(c.code)}
            className={`state flex items-center gap-3 px-4 py-3 text-left transition-colors ${segRadius(i, COUNTRIES.length)} ${
              pick === c.code ? "bg-[color-mix(in_srgb,var(--lavender)_24%,var(--card))]" : "bg-sunken"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">{c.name}</span>
              <span className="block text-[13px] text-muted">{c.note ?? `${c.currencyName} (${c.symbol})`}</span>
            </span>
            <CheckCircle on={pick === c.code} />
          </button>
        ))}
      </div>
      {err && (
        <div className="mt-4">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        <Button type="button" variant="tonal" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" block loading={busy} onClick={save}>
          Save country
        </Button>
      </div>
    </Sheet>
  );
}

function OrderSheet({ open, order, fail, onClose, onSaved }: { open: boolean; order: FundedPocket[]; fail: boolean; onClose: () => void; onSaved: (o: FundedPocket[]) => void }) {
  const [draft, setDraft] = useState(order);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setDraft(order);
    setErr(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, order]);

  const changed = draft.join() !== order.join();
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await mockSaveFundingOrder(draft, { fail });
    setBusy(false);
    if (r.ok) onSaved(r.order);
    else setErr(r.reason);
  };

  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title="Funding order">
      <p className="mb-4 text-[14px] text-muted">Each payment fills your pockets in this order. Whatever is left goes to Spend.</p>
      <OrderContent order={draft} onChange={setDraft} />
      {err && (
        <div className="mt-4">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        <Button type="button" variant="tonal" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" block disabled={!changed} loading={busy} onClick={save}>
          Save order
        </Button>
      </div>
    </Sheet>
  );
}

/* ---------------------------------------------------------------- loading */

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your profile">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Getting your profile</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-40 rounded-full`} />
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
          {[0, 1, 2, 3, 4].map((k) => (
            <div key={k} className={`${b} mt-[67px] h-[78px] rounded-[20px]`} />
          ))}
        </div>
        <div className={`${b} mt-4 h-[220px]`} />
      </div>
    </div>
  );
}
