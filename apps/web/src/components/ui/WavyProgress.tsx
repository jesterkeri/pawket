"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useCountUp } from "./motion";

/* Material 3 Expressive wavy progress (Caracal's progress look; Joshua rejected straight bars there):
   the done part is a gently drifting wave, a small upright handle marks where it ends, then a plain
   track. It grows from zero when it first shows. Colour comes from currentColor. */
export function WavyProgress({ value, label, className = "" }: { value: number; label: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const v = Math.max(0, Math.min(1, value));
  const shown = useCountUp(v, { ms: 1100 });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.offsetWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 18;
  const mid = H / 2;
  const A = 3; // wave height
  const L = 22; // wavelength
  const gap = 5;
  const end = shown * w;
  const full = shown >= 0.999;
  const waveTo = full ? w : Math.max(0, end - gap);
  const trackFrom = Math.min(w, end + gap);

  // a wave from one wavelength before 0 to one after the end, so drifting never shows a gap
  let d = "";
  for (let x = -L; x <= waveTo + L; x += 2) d += `${d ? "L" : "M"}${x} ${(mid + A * Math.sin((x / L) * Math.PI * 2)).toFixed(2)}`;

  return (
    <div
      ref={box}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      className={`h-[18px] w-full ${className}`}
    >
      {w > 0 && (
        <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden className="block overflow-visible">
          <defs>
            <clipPath id={`wp-${Math.round(w)}-${Math.round(waveTo)}`}>
              <rect x={-2} y={0} width={Math.max(0, waveTo + 2)} height={H} />
            </clipPath>
          </defs>
          {!full && trackFrom < w - 2 && <line x1={trackFrom + 2} y1={mid} x2={w - 2} y2={mid} stroke="var(--border-strong)" strokeWidth={4} strokeLinecap="round" />}
          {waveTo > 0 && (
            <g clipPath={`url(#wp-${Math.round(w)}-${Math.round(waveTo)})`}>
              <path className="wave-drift" d={d} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" />
            </g>
          )}
          {!full && end > 0 && <rect x={end - 2} y={mid - 9} width={4} height={18} rx={2} fill="currentColor" />}
        </svg>
      )}
    </div>
  );
}
