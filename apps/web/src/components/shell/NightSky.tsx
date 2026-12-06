/* The night effect (Joshua, 6 Dec): after 7 pm the top of the page wash becomes a quiet sky, with
   stars that twinkle out of step, two slow clouds and a crescent moon, in light and dark mode.
   It sits inside the wash (behind every card) and only shows when <html data-daypart="night">,
   which the root layout sets before first paint and keeps current. Reduced motion: still sky. */

// stars at fixed spots, so the sky is the same on every page and every visit
const STARS = (() => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  return Array.from({ length: 46 }, () => ({
    x: Math.round(rnd() * 1000),
    y: Math.round(Math.pow(rnd(), 1.4) * 380), // more near the top
    r: +(0.7 + rnd() * 1.5).toFixed(2),
    d: +(rnd() * 6).toFixed(2), // twinkle delay
    t: +(3 + rnd() * 4).toFixed(2), // twinkle length
  }));
})();

export function NightSky() {
  return (
    <div className="night-sky" aria-hidden>
      <svg className="night-stars" viewBox="0 0 1000 420" preserveAspectRatio="xMidYMin slice">
        {STARS.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r} style={{ animationDelay: `${s.d}s`, animationDuration: `${s.t}s` }} />
        ))}
        {/* two brighter stars with a soft cross glint */}
        <g className="night-glint">
          <path d="M318 62v14M311 69h14" />
          <path d="M742 128v10M737 133h10" />
        </g>
      </svg>
      <span className="night-cloud night-cloud-1" />
      <span className="night-cloud night-cloud-2" />
      <span className="night-cloud night-cloud-3" />
      <span className="night-moon" />
    </div>
  );
}
