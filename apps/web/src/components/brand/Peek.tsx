import Link from "next/link";
import type { ReactNode } from "react";
import type { CatMood } from "./moods";
import { CatHead, CatPaws } from "./PeekingCat";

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
  return (
    <div className={`enter relative ${className}`} style={{ "--i": i } as React.CSSProperties}>
      <CatLink mood={mood} right={right} />
      <div className="relative z-[1] h-full">{children}</div>
      <CatPaws mood={mood} className="pointer-events-none absolute -top-[7px] z-[2] h-[18.5px] w-[107px]" style={{ right }} />
    </div>
  );
}

/* The cat's head as the way to the agent. Used by Peek and by Home's hero. */
export function CatLink({ mood, right = 34 }: { mood: CatMood; right?: number }) {
  return (
    <Link href="/agent" aria-label="Ask Pawket" title="Ask Pawket" className="cat-link absolute -top-[84px] z-0 block h-[90px] w-[107px]" style={{ right }}>
      <CatHead mood={mood} className="size-full" />
    </Link>
  );
}
