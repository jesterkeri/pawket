// Preview pins for the design review (the Preview panel, components/dev/PreviewBar.tsx). Not part of
// the product: in the real app nothing is pinned and the clock and the city's weather decide.
// A pin comes from the address (?time= / ?weather=) or, so it holds across pages, from the tab's
// sessionStorage. Client-only helpers; call them after hydration.
import type { DayPart } from "@/components/brand/moods";
import type { WeatherKind } from "@/lib/mock";

export const PIN = { time: "pawket-preview-time", weather: "pawket-preview-weather" } as const;
const TIMES: DayPart[] = ["morning", "day", "night"];
const WEATHERS: WeatherKind[] = ["clear", "rain", "snow"];

function read(param: string, key: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(param) ?? sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function pinnedTime(): DayPart | null {
  const v = read("time", PIN.time);
  return TIMES.includes(v as DayPart) ? (v as DayPart) : null;
}

export function pinnedWeather(): WeatherKind | null {
  const v = read("weather", PIN.weather);
  return WEATHERS.includes(v as WeatherKind) ? (v as WeatherKind) : null;
}

/** The hour to use for greetings: the clock's, or a typical hour for a pinned part of the day. */
export function effectiveHour(): number {
  const t = pinnedTime();
  return t === "morning" ? 9 : t === "day" ? 15 : t === "night" ? 21 : new Date().getHours();
}
