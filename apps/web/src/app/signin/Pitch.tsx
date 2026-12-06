"use client";

import { useSearchParams } from "next/navigation";

/* The sign-in pitch. Kakeibo framing (Joshua, 6 Dec): mindful money, every payment given a job.
   Two taglines are on trial: the default, and ?tag=harmony. Keep one once Joshua picks. */
const TAGLINES = {
  penny: "Every penny, with purpose.",
  harmony: "Financial harmony, in your Pawket.",
};

export function Pitch() {
  const tag = useSearchParams().get("tag") === "harmony" ? "harmony" : "penny";
  return (
    <>
      <p className="enter text-[13px] font-medium text-on-tux-muted lg:text-[15px]" style={{ "--i": 0 } as React.CSSProperties}>
        Kakeibo, the Japanese way of mindful money
      </p>
      <h1
        className="enter mt-1.5 text-[clamp(1.75rem,7.4vw,2.125rem)] font-medium leading-[1.06] tracking-[-0.045em] [text-wrap:balance] lg:mt-3 lg:text-[clamp(2.9rem,4.4vw,4.25rem)]"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        {TAGLINES[tag]}
      </h1>
    </>
  );
}
