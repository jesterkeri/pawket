/* The sign-in pitch (Joshua, 6 Dec). Motto: "Every penny, with purpose." The line that explains the
   app: "Financial harmony, in your Pawket." Framing: kakeibo, the Japanese way of mindful money. */
export function Pitch() {
  return (
    <>
      <p className="enter text-[13px] font-medium text-on-tux-muted lg:text-[15px]" style={{ "--i": 0 } as React.CSSProperties}>
        Kakeibo, the Japanese way of mindful money
      </p>
      <h1
        className="enter mt-1.5 text-[clamp(1.75rem,7.4vw,2.125rem)] font-medium leading-[1.06] tracking-[-0.045em] [text-wrap:balance] lg:mt-3 lg:text-[clamp(2.9rem,4.4vw,4.25rem)]"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        Every penny, with purpose.
      </h1>
      <p className="enter mt-2 text-[15px] font-medium text-white/88 lg:mt-3 lg:text-[19px]" style={{ "--i": 2 } as React.CSSProperties}>
        Financial harmony, in your Pawket.
      </p>
    </>
  );
}
