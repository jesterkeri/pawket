import type { CSSProperties } from "react";

/* The night effect (Joshua, 6 Dec: "we are simulating real night"). After 7 pm the top of the page
   wash becomes a real-looking night sky, in light and dark mode: many pinprick stars of different
   brightness and slight colour that scintillate unevenly, each at its own pace; a few bright ones
   with a faint halo; soft cumulus clouds with fluffy edges (lit on top, darker underneath) that pass in front of
   the stars and drift across in a couple of minutes; now and then a faint shooting star. No moon:
   the greeting already shows one. It sits inside the wash, behind every card. The clouds stay out
   all day (Joshua, 6 Dec); the stars and the shooting star only show when <html data-daypart="night">.
   Reduced motion: a still sky. */

type Star = { x: number; y: number; r: number; o: number; c: string; d: number; t: number };

// stars at fixed spots, so the sky is the same on every page and every visit
const STARS: Star[] = (() => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  return Array.from({ length: 92 }, () => {
    const k = rnd();
    // most stars are pinpricks; a few are brighter
    const r = k < 0.7 ? 0.45 + rnd() * 0.4 : k < 0.95 ? 0.9 + rnd() * 0.45 : 1.5 + rnd() * 0.5;
    const tint = rnd();
    return {
      x: Math.round(rnd() * 1000),
      y: Math.round(Math.pow(rnd(), 1.5) * 400), // denser near the top
      r: +r.toFixed(2),
      o: +(r > 1.4 ? 1 : 0.4 + rnd() * 0.5).toFixed(2),
      c: tint < 0.7 ? "var(--star-white)" : tint < 0.88 ? "var(--star-blue)" : "var(--star-warm)",
      d: +(-rnd() * 8).toFixed(2), // already part-way through, so nothing shimmers together at load
      t: +(2.2 + rnd() * 4.5).toFixed(2),
    };
  });
})();

// clouds: a flat-ish base with rounded puffs on top (cumulus), three shapes so they don't repeat.
// Each part is [cx, cy, r] for a puff, or [cx, cy, rx, ry] for the base.
type Part = [number, number, number] | [number, number, number, number];
const SHAPES: Part[][] = [
  [[150, 92, 128, 22], [70, 80, 30], [112, 64, 38], [160, 54, 44], [207, 67, 34], [243, 81, 25]],
  [[150, 94, 118, 18], [82, 82, 24], [120, 68, 32], [166, 60, 37], [211, 75, 27]],
  [[150, 94, 88, 16], [108, 82, 22], [146, 68, 30], [186, 80, 22]],
];
const BANKS = [
  { cls: "night-cloud-1", shape: 0 },
  { cls: "night-cloud-2", shape: 1 },
  { cls: "night-cloud-3", shape: 2 },
  { cls: "night-cloud-4", shape: 1 },
  { cls: "night-cloud-5", shape: 2 },
];

export function NightSky() {
  return (
    <div className="night-sky" aria-hidden>
      <svg className="night-stars" viewBox="0 0 1000 420" preserveAspectRatio="xMidYMin slice">
        {STARS.map((s, i) => (
          <g key={i} className="night-star" style={{ "--o": s.o, animationDelay: `${s.d}s`, animationDuration: `${s.t}s` } as CSSProperties}>
            {s.r > 1.4 && <circle cx={s.x} cy={s.y} r={s.r * 3.2} style={{ fill: s.c }} className="night-halo" />}
            <circle cx={s.x} cy={s.y} r={s.r} style={{ fill: s.c }} />
          </g>
        ))}
      </svg>

      <svg className="night-defs" width="0" height="0">
        <defs>
          <linearGradient id="night-cloud-fill" x1="0" y1="20" x2="0" y2="116" gradientUnits="userSpaceOnUse">
            <stop offset="0" style={{ stopColor: "var(--cloud-top)" }} />
            <stop offset="1" style={{ stopColor: "var(--cloud-under)" }} />
          </linearGradient>
          {/* fluffy, uneven edges: the outline is pushed about by noise, then softened a little */}
          <filter id="night-cloud-soft" x="-15%" y="-40%" width="130%" height="180%">
            <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="3" seed="4" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="16" xChannelSelector="R" yChannelSelector="G" result="rough" />
            <feGaussianBlur in="rough" stdDeviation="2.2" />
          </filter>
        </defs>
      </svg>
      {BANKS.map((b) => (
        <svg key={b.cls} className={`night-cloud ${b.cls}`} viewBox="0 0 300 124">
          <g filter="url(#night-cloud-soft)" fill="url(#night-cloud-fill)">
            {SHAPES[b.shape].map((p, i) =>
              p.length === 4 ? <ellipse key={i} cx={p[0]} cy={p[1]} rx={p[2]} ry={p[3]} /> : <circle key={i} cx={p[0]} cy={p[1]} r={p[2]} />,
            )}
          </g>
        </svg>
      ))}

      <span className="night-meteor" />
    </div>
  );
}
