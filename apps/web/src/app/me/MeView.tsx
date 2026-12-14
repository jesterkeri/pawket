"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Peek } from "@/components/brand/Peek";
import { PetAvatar } from "@/components/brand/PetAvatar";
import { CatHead, CatPaws } from "@/components/brand/PeekingCat";
import { setPet, usePet } from "@/components/brand/pet";
import { PET_IDS, PETS, type PetId, type PetKind } from "@/components/brand/pets";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { Shape, type ShapeName } from "@/components/ui/Shape";
import { Sheet } from "@/components/ui/Sheet";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { CheckCircle, ErrorNote } from "@/components/ui/bits";
import { Auto, Check, ChevronRight, Cloud, Copy, Globe, Layers, Moon, Palette, SignOut, Sun, Swap } from "@/components/ui/icons";
import { setShowUsd, useShowUsd } from "@/components/ui/money";
import { saveCountry, signOut as endSession, useSessionUser } from "@/lib/services/account";
import { loadAccount } from "@/lib/services/account/actions";
import { pinnedWeather } from "@/lib/preview";
import {
  COUNTRIES,
  POCKET_INFO,
  getMe as getSampleMe,
  getWeather,
  mockSaveCountry,
  type CountryCode,
  type HomeState,
  type MePage,
} from "@/lib/mock";
import { getMe } from "@/lib/services/read";

const KINDS: { value: PetKind; label: string }[] = [
  { value: "cat", label: "Cats" },
  { value: "dog", label: "Dogs" },
  { value: "rabbit", label: "Rabbits" },
];

const short = (a: string) => `${a.slice(0, 4)}...${a.slice(-4)}`;

/* Me: who you are and the settings, one page (Joshua, 6 Dec: "profile = settings"). The hero is you and
   your wallet, with your Pawket checking itself in a hand mirror. The settings follow Caracal's profile
   page in Pawket's own colours (Joshua, 6 Dec: "see how caracal does profile page"): small coloured
   section labels, an M3 shape icon on every row, choices as icon buttons with their label under them,
   an About row that opens in place, and Sign out last. */
export function MePanel() {
  const params = useSearchParams();
  const router = useRouter();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fail = params.get("fail");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<MePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"country" | "order" | "pet" | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  // who is signed in is the account Supabase confirms (blank until it answers), never the page data's user
  const me = useSessionUser();
  const who = { name: me?.name ?? "", email: me?.email ?? "" };
  // the account's own wallet address: undefined while it loads, null when it has none, a reason when it could not be
  // read; never the mock's
  const [address, setAddress] = useState<WalletRead>(undefined);
  useEffect(() => {
    let live = true;
    loadAccount().then(
      (r) => live && setAddress(r.ok ? r.data.address : { reason: r.reason }),
      () => live && setAddress({ reason: "Pawket couldn’t load your wallet address. Try again in a moment." }),
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    // a ?state= preview shows sample data; otherwise the signed-in account's own
    (demo ? getSampleMe({ state: demo === "error" ? "error" : "ready" }) : getMe())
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
    setLeaveError(null);
    try {
      await endSession();
    } catch (e) {
      setLeaving(false);
      setLeaveError(e instanceof Error ? e.message : "We could not sign you out. Try again.");
      return;
    }
    // a full load, so no page of this account stays kept in memory for Back
    window.location.replace("/signin");
  };

  if (error)
    return (
      <div className="card mx-auto mt-6 max-w-[480px] p-6">
        <ErrorNote>{error} Your money and settings are safe: this only affects what you see.</ErrorNote>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={retry}>Try again</Button>
          {/* signing out never waits on the account's data */}
          <Button variant="text" onClick={signOut} loading={leaving}>
            Sign out{who.email ? ` of ${who.email}` : ""}
          </Button>
        </div>
        {leaveError && <ErrorNote>{leaveError}</ErrorNote>}
      </div>
    );
  if (!data) return <Skeleton />;

  const country = COUNTRIES.find((c) => c.code === data.profile.country) ?? COUNTRIES[0];

  return (
    <>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-6">
        <StickyColumn className="grid gap-4">
          <Peek mood="preening" className="mt-14">
            <Hero d={{ ...data, user: who }} wallet={address} />
          </Peek>
        </StickyColumn>

        <div className="grid min-w-0 gap-6">
          <Group title="Your Pawket" i={2}>
            <PetRow onOpen={() => setSheet("pet")} />
          </Group>

          <Group title="Money" i={3}>
            <RowButton i={0} n={3} shape="cookie" fill="var(--ink)" ink="var(--on-ink)" Icon={Globe} title="Country" line={`${country.name}. Amounts in ${country.plural}.`} onClick={() => setSheet("country")} />
            <RowButton
              id="funding-order"
              i={1}
              n={3}
              shape="flower"
              fill="var(--lavender)"
              ink="var(--on-lavender)"
              Icon={Layers}
              title="Your split"
              line={`${data.profile.fundingOrder.map((k) => POCKET_INFO[k].name).join(", ")}, then Spend. Lives under Money.`}
              onClick={() => router.push("/split")}
            />
            <ShowAmounts i={2} n={3} plural={country.currencyName} symbol={country.symbol} usd={country.currency === "USD"} />
          </Group>

          <Group title="App" i={4}>
            <Appearance i={0} n={4} />
            <WeatherSwitch i={1} n={4} />
            <About i={2} n={4} />
            <SignOutRow i={3} n={4} email={who.email} busy={leaving} onSignOut={signOut} />
          </Group>
          {leaveError && <ErrorNote>{leaveError}</ErrorNote>}
          <p className="-mt-3 px-1 text-[12.5px] leading-relaxed text-muted">
            Only your passkey can sign for your wallet. Signing out signs you out of Pawket everywhere you’re signed in; your wallet and money stay where they are.
          </p>
        </div>
      </div>

      <CountrySheet
        open={sheet === "country"}
        current={data.profile.country}
        preview={!!demo}
        fail={fail === "country"}
        onClose={() => setSheet(null)}
        onSaved={(code) => {
          const c = COUNTRIES.find((x) => x.code === code)!;
          setData({ ...data, profile: { ...data.profile, country: c.code, currency: c.currency } });
          setSheet(null);
        }}
      />
      <Sheet open={sheet === "pet"} onClose={() => setSheet(null)} title="Choose your Pawket">
        <PetPicker />
        <Button type="button" block className="mt-6" onClick={() => setSheet(null)}>
          Done
        </Button>
      </Sheet>
    </>
  );
}

/* ------------------------------------------------------------------- hero */

/** The signed-in account's wallet address: undefined while it loads, null when it has none, or why it could not be read. */
type WalletRead = string | null | undefined | { reason: string };

function Hero({ d, wallet }: { d: MePage; wallet: WalletRead }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="You">
      <p className="truncate text-[clamp(2rem,9vw,2.75rem)] font-light leading-[1.05] tracking-[-0.045em]">{d.user.name}</p>
      <p className="mt-1.5 truncate text-[14px] text-on-tux-muted">{d.user.email}</p>

      <div className="frost mt-5 flex items-center gap-3 rounded-[20px] py-3 pl-4 pr-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] text-on-tux-muted">Your wallet</span>
          <span className="num block text-[17px] font-semibold tracking-[-0.01em]">
            {typeof wallet === "string" ? (
              short(wallet)
            ) : wallet === null ? (
              <a href="/setup" className="underline underline-offset-2">Set up your wallet</a>
            ) : wallet ? (
              <span className="block text-[14px] font-normal leading-snug">{wallet.reason}</span>
            ) : (
              "…"
            )}
          </span>
          <span className="block text-[12px] text-on-tux-muted">Solana devnet</span>
        </span>
        {typeof wallet === "string" && (
          <Button
            size="md"
            variant="onDark"
            icon={copied ? <Check size={15} /> : <Copy size={16} />}
            aria-label={copied ? "Address copied" : "Copy wallet address"}
            onClick={() => {
              // "Copied" only once the browser has copied it (it may refuse, or have no clipboard off https)
              navigator.clipboard?.writeText(wallet).then(
                () => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                },
                () => setCopied(false),
              );
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        )}
      </div>

      <ul className="mt-4 grid gap-1.5 text-[13px] text-on-tux-muted">
        {["Only your passkey signs for your wallet", "No seed phrase to write down", "Network fees covered by Pawket"].map((t) => (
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

/* On the page: one row with your Pawket and a Change button (Joshua, 6 Dec: the full picker "takes up
   so much space, user should click choose pawket then see the options"). */
function PetRow({ onOpen }: { onOpen: () => void }) {
  const pet = usePet();
  const P = PETS[pet];
  return (
    <button type="button" onClick={onOpen} className={`state flex w-full items-center gap-4 text-left ${rowBox(0, 1)}`}>
      <PetAvatar size={44} round={false} />
      <RowText title={P.name} line="Your avatar and company on every page" />
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </button>
  );
}

/* In the sheet: the twelve companions, a kind at a time. Tapping one makes it yours everywhere at
   once (the cat on the hero changes too) and it waves hello. */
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
    <div>
      <p className="mb-4 text-[14px] text-muted">Pick the one that feels like yours. It changes everywhere straight away.</p>
      <Segmented label="Kind of Pawket" value={shown} onChange={setKind} options={KINDS} className="w-full" />
      <div key={shown} role="radiogroup" aria-label="Pawket" className="cascade mt-2 grid grid-cols-3 gap-x-2.5 gap-y-3">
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
    </div>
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
      <h2 className="mb-2 px-1 text-[15px] font-semibold text-section">{title}</h2>
      <div className="flex flex-col gap-[3px]">{children}</div>
    </section>
  );
}

const rowBox = (i: number, n: number) => `bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] ${segRadius(i, n)}`;

/* the M3 shape icon at the start of every row */
function RowIcon({ shape, fill, ink, Icon }: { shape: ShapeName; fill: string; ink: string; Icon: (p: { size?: number }) => ReactNode }) {
  return (
    <Shape name={shape} fill={fill} className="size-11 shrink-0">
      <span className="grid" style={{ color: ink }}>
        <Icon size={20} />
      </span>
    </Shape>
  );
}

function RowText({ title, line }: { title: string; line?: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-[17px] font-medium tracking-[-0.01em]">{title}</span>
      {line && <span className="block text-[13.5px] leading-snug text-muted">{line}</span>}
    </span>
  );
}

type RowLook = { shape: ShapeName; fill: string; ink: string; Icon: (p: { size?: number }) => ReactNode };

function RowButton({ id, i, n, title, line, onClick, ...look }: RowLook & { id?: string; i: number; n: number; title: string; line: string; onClick: () => void }) {
  return (
    <button id={id} type="button" onClick={onClick} className={`state flex w-full scroll-mt-24 items-center gap-4 text-left ${rowBox(i, n)}`}>
      <RowIcon {...look} />
      <RowText title={title} line={line} />
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </button>
  );
}

/* Choices as icon buttons with the label under them (after Caracal): the chosen one turns lavender
   and its circle tightens into a rounded square. */
function IconChoice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; icon: ReactNode }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="ml-auto flex shrink-0 gap-2.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.value)} className="group flex w-[52px] flex-col items-center gap-1">
            <span
              className={`state grid size-12 place-items-center transition-[border-radius,background-color,color] duration-300 ease-[var(--spring-fast)] group-active:rounded-[12px] ${
                on ? "fill-lavender rounded-[16px]" : "rounded-[24px] bg-sunken text-muted"
              }`}
            >
              {o.icon}
            </span>
            <span className={`text-[12px] ${on ? "font-semibold text-text" : "text-muted"}`}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const glyph = (c: string) => <span className="text-[19px] font-semibold leading-none">{c}</span>;

/* the same flip as the one on Home: every amount in the app switches */
function ShowAmounts({ i, n, plural, symbol, usd }: { i: number; n: number; plural: string; symbol: string; usd: boolean }) {
  const showUsd = useShowUsd();
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-3 ${rowBox(i, n)}`}>
      <RowIcon shape="sunny" fill="var(--amber)" ink="#0b0b0c" Icon={Swap} />
      <RowText title="Show amounts in" line={usd ? "Your amounts already show in US dollars." : "Across Pawket. Your money stays in USDC."} />
      {!usd && (
        <IconChoice
          label="Show amounts in"
          value={showUsd ? "usd" : "local"}
          onChange={(v) => setShowUsd(v === "usd")}
          options={[
            { value: "local", label: plural, icon: glyph(symbol) },
            { value: "usd", label: "Dollar", icon: glyph("$") },
          ]}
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
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-3 ${rowBox(i, n)}`}>
      <RowIcon shape="clover" fill="var(--pk-bills)" ink="#ffffff" Icon={Palette} />
      <RowText title="Appearance" />
      <IconChoice
        label="Appearance"
        value={theme}
        onChange={pick}
        options={[
          { value: "light", label: "Light", icon: <Sun size={20} /> },
          { value: "dark", label: "Dark", icon: <Moon size={20} /> },
          { value: "system", label: "Auto", icon: <Auto size={20} /> },
        ]}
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
    <div className={`flex items-center gap-4 ${rowBox(i, n)}`}>
      <RowIcon shape="burst" fill="var(--lavender)" ink="var(--on-lavender)" Icon={Cloud} />
      <RowText title="Show the weather" line="Rain or snow on your pages when it’s raining or snowing in your city" />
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

/* opens in place: the version, the network and the credits for the data Pawket shows */
function About({ i, n }: { i: number; n: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={rowBox(i, n)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-4 text-left">
        <RowIcon shape="cookie" fill="var(--ink)" ink="var(--on-ink)" Icon={({ size }) => <span style={{ fontSize: size }} className="font-semibold italic leading-none">i</span>} />
        <RowText title="About Pawket" line="Version 0.1, test version" />
        <ChevronRight size={18} className={`shrink-0 text-muted transition-[rotate] duration-300 ease-[var(--spring-fast)] ${open ? "rotate-[-90deg]" : "rotate-90"}`} />
      </button>
      <div aria-hidden={!open} className={`grid transition-[grid-template-rows] duration-300 ease-[var(--ease-standard)] ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="overflow-hidden">
          <ul className="mt-3 grid gap-1.5 pl-[60px] text-[13.5px] leading-snug text-muted">
            <li>Runs on Solana devnet with test money.</li>
            <li>
              Rates:{" "}
              <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="underline underline-offset-2">
                Data by CoinGecko API
              </a>
            </li>
            <li>
              Weather by{" "}
              <a href="https://open-meteo.com" target="_blank" rel="noreferrer" className="underline underline-offset-2">
                Open-Meteo
              </a>
              , by city. Pawket never asks for your location.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function SignOutRow({ i, n, email, busy, onSignOut }: { i: number; n: number; email: string; busy: boolean; onSignOut: () => void }) {
  return (
    <button type="button" onClick={onSignOut} disabled={busy} className={`state flex w-full items-center gap-4 text-left disabled:opacity-60 ${rowBox(i, n)}`}>
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-error-soft text-error">
        <SignOut size={19} />
      </span>
      <RowText title={busy ? "Signing out" : "Sign out"} line={`Signed in as ${email || "…"}`} />
    </button>
  );
}

/* ---------------------------------------------------------------- sheets */

function CountrySheet({ open, current, preview, fail, onClose, onSaved }: { open: boolean; current: CountryCode; preview: boolean; fail: boolean; onClose: () => void; onSaved: (c: CountryCode) => void }) {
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
    const r = preview ? await mockSaveCountry(pick, { fail }) : await saveCountry(pick);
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


/* ---------------------------------------------------------------- loading */

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your profile">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Getting your profile</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-40 rounded-full`} />
        <div className={`${b} h-[76px] rounded-[20px]`} />
        <div className={`${b} mt-4 h-8 w-32 rounded-full`} />
        <div className={`${b} h-[220px]`} />
      </div>
    </div>
  );
}
