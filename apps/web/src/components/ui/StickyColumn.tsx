"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

/* The left column on wide screens (hero card and the tiles under it) stays in view while the list
   beside it scrolls. When the column is taller than the window it can't simply pin 96 px from the
   top, or its bottom would be cut off and unreachable (Joshua, 6 Dec: the "scroll bug" on a
   1280 x 640 window). So it scrolls along with the page until its bottom is in view, then stays
   there: its sticky offset is the smaller of 96 px and (window height - its height - 24 px). */
export function StickyColumn({ className = "", style, children, gap = 24 }: { className?: string; style?: CSSProperties; children: ReactNode; gap?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => el.style.setProperty("--stick", `${Math.min(96, window.innerHeight - el.offsetHeight - gap)}px`);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [gap]);
  return (
    <div ref={ref} style={style} className={`lg:sticky lg:top-[var(--stick,6rem)] ${className}`}>
      {children}
    </div>
  );
}
