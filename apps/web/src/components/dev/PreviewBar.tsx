"use client";

import { useEffect, useState } from "react";
import { setShowUsd, useShowUsd } from "@/components/ui/money";
import { setPet, usePet } from "@/components/brand/pet";
import { PET_IDS, PETS } from "@/components/brand/pets";
import { PIN, pinnedTime, pinnedWeather } from "@/lib/preview";

/* The Preview panel, for reviewing the design (like Caracal's prototype bar). It is NOT part of
   Pawket: it looks like a tool on purpose, shows only in development or with ?preview=1, and never
   ships to users. It switches theme, time of day, weather, the page's state and the currency, and
   the choices hold across pages for this tab. */

type Opt<T extends string> = { value: T; label: string };
const THEMES: Opt<"system" | "light" | "dark">[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];
const TIMES: Opt<"auto" | "morning" | "day" | "night">[] = [
  { value: "auto", label: "Clock" },
  { value: "morning", label: "Morning" },
  { value: "day", label: "Day" },
  { value: "night", label: "Night" },
];
const WEATHERS: Opt<"auto" | "clear" | "rain" | "snow">[] = [
  { value: "auto", label: "City" },
  { value: "clear", label: "Clear" },
  { value: "rain", label: "Rain" },
  { value: "snow", label: "Snow" },
];
const STATES: Opt<"ready" | "new" | "loading" | "error">[] = [
  { value: "ready", label: "Ready" },
  { value: "new", label: "New user" },
  { value: "loading", label: "Loading" },
  { value: "error", label: "Error" },
];

const DEV = process.env.NODE_ENV !== "production";

// reload this page without any preview params in the address, so the pinned values decide
function reload(params: Record<string, string | null> = {}) {
  const u = new URL(window.location.href);
  u.searchParams.delete("time");
  u.searchParams.delete("weather");
  for (const [k, v] of Object.entries(params)) {
    if (v === null) u.searchParams.delete(k);
    else u.searchParams.set(k, v);
  }
  window.location.assign(u.pathname + u.search + u.hash);
}

export function PreviewBar() {
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  const [time, setTime] = useState<string>("auto");
  const [weather, setWeather] = useState<string>("auto");
  const [state, setState] = useState<string>("ready");
  const usd = useShowUsd();
  const pet = usePet();

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    let on = DEV;
    try {
      if (q.get("preview") === "1") sessionStorage.setItem("pawket-preview-on", "1");
      on = on || sessionStorage.getItem("pawket-preview-on") === "1";
    } catch {}
    const t = localStorage.getItem("pawket-theme");
    // read once after mount: these live in the browser (storage and the address)
    /* eslint-disable react-hooks/set-state-in-effect */
    setShown(on);
    setTheme(t === "light" || t === "dark" ? t : "system");
    setTime(pinnedTime() ?? "auto");
    setWeather(pinnedWeather() ?? "auto");
    setState(q.get("state") ?? "ready");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  if (!shown) return null;

  const pickTheme = (v: "system" | "light" | "dark") => {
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
  const pin = (key: string, v: string) => {
    try {
      if (v === "auto") sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, v);
      if (key === PIN.weather) sessionStorage.removeItem("pawket-weather-now");
    } catch {}
    reload();
  };
  const reset = () => {
    try {
      sessionStorage.removeItem(PIN.time);
      sessionStorage.removeItem(PIN.weather);
      sessionStorage.removeItem("pawket-weather-now");
      localStorage.removeItem("pawket-theme");
    } catch {}
    setShowUsd(false);
    reload({ state: null });
  };

  return (
    <div className="pv-tool fixed bottom-[92px] right-3 z-[70] flex flex-col items-end gap-2 lg:bottom-4 lg:right-4">
      {open && (
        <div role="dialog" aria-label="Preview modes" className="pv-panel w-[min(340px,calc(100vw-24px))] max-h-[70dvh] overflow-auto rounded-[16px] p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[12px] font-semibold uppercase tracking-[0.08em] opacity-60">Preview modes</p>
            <span className="text-[11px] opacity-45">not part of the app</span>
          </div>
          <Group label="Theme" value={theme} options={THEMES} onPick={pickTheme} />
          <Group label="Pawket" value={pet} options={PET_IDS.map((id) => ({ value: id, label: PETS[id].name }))} onPick={(v) => setPet(v)} />
          <Group label="Time of day" value={time} options={TIMES} onPick={(v) => pin(PIN.time, v)} />
          <Group label="Weather" value={weather} options={WEATHERS} onPick={(v) => pin(PIN.weather, v)} />
          <Group label="This page" value={state} options={STATES} onPick={(v) => reload({ state: v === "ready" ? null : v })} />
          <Group
            label="Amounts in"
            value={usd ? "usd" : "local"}
            options={[
              { value: "local", label: "Local" },
              { value: "usd", label: "USDC" },
            ]}
            onPick={(v) => setShowUsd(v === "usd")}
          />
          <button type="button" onClick={reset} className="pv-btn mt-1 w-full rounded-[10px] py-2 text-[12.5px] font-medium">
            Reset everything
          </button>
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="pv-fab flex h-9 items-center gap-2 rounded-full px-3.5 text-[12.5px] font-semibold">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
        </svg>
        {open ? "Close" : "Preview"}
      </button>
    </div>
  );
}

function Group<T extends string>({ label, value, options, onPick }: { label: string; value: string; options: Opt<T>[]; onPick: (v: T) => void }) {
  return (
    <div className="mb-3">
      <p className="mb-1.5 text-[11.5px] opacity-60">{label}</p>
      <div className="flex flex-wrap gap-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onPick(o.value)}
            className={`pv-btn rounded-[8px] px-2.5 py-1.5 text-[12.5px] ${o.value === value ? "pv-on font-semibold" : ""}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
