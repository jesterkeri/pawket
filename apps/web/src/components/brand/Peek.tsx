"use client";

import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { MOOD_PROP, dayPart, timeMood, type CatMood, type DayPart } from "./moods";
import { CatHead, CatPaws } from "./PeekingCat";

const noop = () => () => {};
/** Morning, day or night from the device clock (null while rendering on the server).
 *  Demo: ?time=morning | day | night shows that part of the day. */
export function useDayPart(): DayPart | null {
  return useSyncExternalStore(
    noop,
    () => {
      const t = new URLSearchParams(window.location.search).get("time");
      return t === "morning" || t === "day" || t === "night" ? t : dayPart(new Date().getHours());
    },
    () => null,
  );
}

/* Every page's main card has the cat peeking over it, as Caracal's caracal does (Joshua, 6 Dec).
   The head sits behind the card, the paws in front on its rim, and the mood fits the moment.
   Tapping the cat opens the Pawket agent (Joshua: no petting reactions). Leave ~84px above the card. */
export function Peek({
  children,
  mood = "peek",
  className = "",
  right = 34,
  i = 0,
}: {
  children: ReactNode;
  mood?: CatMood;
  className?: string;
  right?: number;
  /** place in the page's entrance stagger */
  i?: number;
}) {
  /* The cat and its card fade in as ONE piece (opacity on this wrapper), so the card always hides the
     part of the cat behind it. If the card faded on its own, the cat showed through it for a moment
     on every page switch (Joshua, 6 Dec). The card inside must not carry its own `enter`. */
  const shown = timeMood(mood, useDayPart());
  const prop = MOOD_PROP[mood];
  return (
    <div className={`enter relative ${className}`} style={{ "--i": i } as React.CSSProperties}>
      <CatLink mood={shown} right={right} prop={prop} />
      <div className="relative z-[1] h-full">{children}</div>
      <CatPaws mood={shown} prop={prop} className="pointer-events-none absolute -top-[7px] z-[2] h-[18.5px] w-[107px]" style={{ right }} />
    </div>
  );
}

/* The cat's head as the way to the agent. Used by Peek and by Home's hero. */
export function CatLink({ mood, right = 34, prop }: { mood: CatMood; right?: number; prop?: string }) {
  return (
    <Link href="/agent" aria-label="Ask Pawket" title="Ask Pawket" className="cat-link absolute -top-[84px] z-0 block h-[90px] w-[107px]" style={{ right }}>
      <CatHead mood={mood} prop={prop} className="size-full" />
    </Link>
  );
}
