"use client";

import { useEffect, useRef, useState } from "react";
import { getWeather } from "@/lib/mock";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* A number that rolls up to its value (from 0 the first time, from the last value after that).
   `run` = false holds it at 0, so a closed accordion can roll its amount up when it opens. */
export function useCountUp(target: number, { ms = 720, run = true }: { ms?: number; run?: boolean } = {}) {
  const [shown, setShown] = useState(run && reduced() ? target : 0);
  const from = useRef(0);

  useEffect(() => {
    if (!run) {
      from.current = 0;
      return;
    }
    if (reduced()) {
      from.current = target;
      const id = requestAnimationFrame(() => setShown(target));
      return () => cancelAnimationFrame(id);
    }
    let raf = 0;
    const a = from.current;
    const start = performance.now();
    const tick = (now: number) => {
      const x = Math.min(1, Math.max(0, now - start) / ms);
      const e = 1 - Math.pow(1 - x, 4); // fast start, gentle landing
      setShown(a + (target - a) * e);
      if (x < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, run]);

  return shown;
}

/* Keeps <html data-daypart> current while the app stays open (7 pm turns the sky to night).
   The root layout sets it before first paint; ?time= in the address pins it for previews. */
export function DayPartClock() {
  useEffect(() => {
    const set = () => {
      const q = new URLSearchParams(window.location.search).get("time");
      const h = new Date().getHours();
      document.documentElement.dataset.daypart =
        q === "morning" || q === "day" || q === "night" ? q : h >= 5 && h < 12 ? "morning" : h >= 12 && h < 19 ? "day" : "night";
    };
    set();
    const id = setInterval(set, 60000);
    return () => clearInterval(id);
  }, []);
  return null;
}

/* Sets <html data-weather> from the user's city (rain, harmattan, snow or clear), for the sky and
   the cat. ?weather= pins it for previews. Remembered for the tab so the next page paints with it.
   "Show the weather" off in Settings (localStorage pawket-weather = "off") turns it all off. */
export function WeatherClock() {
  useEffect(() => {
    const root = document.documentElement;
    const q = new URLSearchParams(window.location.search).get("weather");
    if (q === "clear" || q === "rain" || q === "harmattan" || q === "snow") {
      root.dataset.weather = q;
      return;
    }
    let off = false;
    try {
      off = localStorage.getItem("pawket-weather") === "off";
    } catch {}
    if (off) {
      delete root.dataset.weather;
      return;
    }
    let live = true;
    const load = () =>
      getWeather().then((w) => {
        if (!live) return;
        root.dataset.weather = w.kind;
        try {
          sessionStorage.setItem("pawket-weather-now", w.kind);
        } catch {}
      });
    load();
    const id = setInterval(load, 30 * 60000); // every half hour
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  return null;
}

/* Material ripples: a press on anything with the `.state` class (buttons, rows, links) spreads a
   soft circle out from the finger, and it fades when the finger lifts. Mounted once, in the root layout. */
export function Ripples() {
  useEffect(() => {
    if (reduced()) return;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const host = (e.target as Element | null)?.closest<HTMLElement>(".state");
      if (!host || host.matches(":disabled, [aria-disabled='true']")) return;
      const box = host.getBoundingClientRect();
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      const r = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
      const dot = document.createElement("span");
      dot.className = "ripple";
      dot.style.cssText = `left:${x - r}px;top:${y - r}px;width:${r * 2}px;height:${r * 2}px`;
      host.appendChild(dot);
      const grow = dot.animate([{ transform: "scale(0.12)" }, { transform: "scale(1)" }], {
        duration: Math.min(560, 260 + r * 1.2),
        easing: "cubic-bezier(0.05, 0.7, 0.1, 1)",
        fill: "forwards",
      });
      const release = () => {
        window.removeEventListener("pointerup", release);
        window.removeEventListener("pointercancel", release);
        // let the circle reach most of the way before it fades, so a quick tap still shows
        const wait = Math.max(0, 140 - (grow.currentTime as number));
        setTimeout(() => {
          dot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: "linear", fill: "forwards" }).onfinish = () => dot.remove();
        }, wait);
      };
      window.addEventListener("pointerup", release);
      window.addEventListener("pointercancel", release);
    };
    document.addEventListener("pointerdown", down, { passive: true });
    return () => document.removeEventListener("pointerdown", down);
  }, []);
  return null;
}
