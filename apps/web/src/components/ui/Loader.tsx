"use client";

import { useEffect, useRef } from "react";

/* Material 3 Expressive loading indicator: one soft shape that keeps turning and morphs into the
   next shape every beat (burst, cookie, pentagon, pill, sunny, clover, oval, and round again).
   Each shape is a list of radii around the centre, worked out once; a frame only blends two lists
   and turns the group, so nothing re-renders in React. Reduced motion: one still shape that breathes. */

const N = 120;
const ANG = Array.from({ length: N }, (_, i) => (i / N) * Math.PI * 2);

function wave(lobes: number, depth: number) {
  return ANG.map((t) => 1 - depth + depth * Math.cos(lobes * t));
}

// a capsule lying on its side: half length `l`, end radius `rr`; distance to its edge along each angle
function capsule(l: number, rr: number) {
  return ANG.map((t) => {
    const dx = Math.cos(t);
    const dy = Math.sin(t);
    let lo = 0;
    let hi = l + rr;
    for (let k = 0; k < 22; k++) {
      const m = (lo + hi) / 2;
      const x = m * dx;
      const y = m * dy;
      const cx = Math.max(-l, Math.min(l, x));
      if (Math.hypot(x - cx, y) < rr) lo = m;
      else hi = m;
    }
    return lo;
  });
}

function oval(a: number, b: number) {
  return ANG.map((t) => (a * b) / Math.hypot(b * Math.cos(t), a * Math.sin(t)));
}

// scale every shape to the same area, so the morph never looks like it grows or shrinks
function even(r: number[]) {
  const area = r.reduce((s, v) => s + v * v, 0) / N;
  const k = Math.sqrt(1 / area);
  return r.map((v) => v * k);
}

const SEQUENCE = [
  wave(10, 0.07), // soft burst
  wave(9, 0.1), // cookie
  wave(5, 0.1), // pentagon
  capsule(0.48, 0.62), // pill
  wave(8, 0.075), // sunny
  wave(4, 0.17), // clover
  oval(1.12, 0.86), // oval
].map(even);

const BEAT = 650; // ms per shape
const MORPH = 0.62; // share of the beat spent morphing; the rest holds the shape

// emphasised, slightly springy: overshoots a touch and settles
function spring(x: number) {
  const c = 1.35;
  return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
}

function pathFor(r: number[], scale: number) {
  let d = "";
  for (let i = 0; i < N; i++) {
    const x = 50 + r[i] * scale * Math.cos(ANG[i] - Math.PI / 2);
    const y = 50 + r[i] * scale * Math.sin(ANG[i] - Math.PI / 2);
    d += `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d + "Z";
}

const STILL = pathFor(SEQUENCE[1], 36);

export function Loader({
  size = 48,
  label = "Loading",
  contained = false,
  className = "",
}: {
  size?: number;
  /** read out to screen readers; pass "" when the text beside it already says it */
  label?: string;
  /** M3's contained version: the shape sits in a soft round plate */
  contained?: boolean;
  className?: string;
}) {
  const path = useRef<SVGPathElement>(null);
  const group = useRef<SVGGElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const start = performance.now();
    const blend: number[] = new Array(N);
    const scale = contained ? 30 : 38;
    const tick = (now: number) => {
      // a frame's timestamp can be a hair earlier than `start`
      const t = Math.max(0, now - start);
      const beat = Math.floor(t / BEAT);
      const into = (t % BEAT) / BEAT;
      const p = into < MORPH ? spring(into / MORPH) : 1;
      const a = SEQUENCE[beat % SEQUENCE.length];
      const b = SEQUENCE[(beat + 1) % SEQUENCE.length];
      for (let i = 0; i < N; i++) blend[i] = a[i] + (b[i] - a[i]) * p;
      path.current?.setAttribute("d", pathFor(blend, scale));
      // a steady turn, plus a quarter-turn kick that rides each morph
      const turn = (t / 1000) * 150 + beat * 90 + p * 90;
      group.current?.setAttribute("transform", `rotate(${(turn % 360).toFixed(1)} 50 50)`);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [contained]);

  return (
    <span
      role={label ? "progressbar" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      className={`m3-loader inline-grid shrink-0 place-items-center ${className}`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
        {contained && <circle cx="50" cy="50" r="50" className="m3-loader-plate" />}
        <g ref={group}>
          <path ref={path} d={contained ? pathFor(SEQUENCE[1], 30) : STILL} fill="currentColor" />
        </g>
      </svg>
    </span>
  );
}
