/* Weather on the page wash (Joshua, 6 Dec), in light and dark mode, day or night: rain (fine slanted
   streaks under an overcast tint), harmattan (a warm dusty haze with fine dust drifting sideways)
   and snow (flakes swaying down). Which one shows is <html data-weather>, set from the user's city
   (components/ui/motion.tsx WeatherClock; ?weather= previews). Behind every card, like NightSky.
   Reduced motion: the tints stay, the particles go. */

const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

const DROPS = (() => {
  const r = seeded(23);
  return Array.from({ length: 70 }, () => ({
    x: +(r() * 112 - 6).toFixed(1),
    len: Math.round(12 + r() * 14),
    d: +(-r() * 2).toFixed(2),
    t: +(0.55 + r() * 0.4).toFixed(2),
    o: +(0.35 + r() * 0.65).toFixed(2),
  }));
})();

const DUST = (() => {
  const r = seeded(31);
  return Array.from({ length: 44 }, () => ({
    x: +(r() * 100).toFixed(1),
    y: Math.round(r() * 460),
    s: +(1 + r() * 2.2).toFixed(1),
    d: +(-r() * 30).toFixed(1),
    t: +(18 + r() * 20).toFixed(1),
  }));
})();

const FLAKES = (() => {
  const r = seeded(47);
  return Array.from({ length: 56 }, () => ({
    x: +(r() * 100).toFixed(1),
    s: +(2 + r() * 3.5).toFixed(1),
    d: +(-r() * 14).toFixed(1),
    t: +(8 + r() * 7).toFixed(1),
    o: +(0.55 + r() * 0.45).toFixed(2),
  }));
})();

export function WeatherSky() {
  return (
    <div className="weather-sky" aria-hidden>
      <div className="wx-overcast" />
      <div className="wx-rain">
        {DROPS.map((d, i) => (
          <i key={i} style={{ left: `${d.x}%`, height: d.len, opacity: d.o, animationDelay: `${d.d}s`, animationDuration: `${d.t}s` }} />
        ))}
      </div>
      <div className="wx-haze" />
      <div className="wx-dust">
        {DUST.map((d, i) => (
          <i key={i} style={{ left: `${d.x}%`, top: d.y, width: d.s, height: d.s, animationDelay: `${d.d}s`, animationDuration: `${d.t}s` }} />
        ))}
      </div>
      <div className="wx-snow">
        {FLAKES.map((f, i) => (
          <i key={i} style={{ left: `${f.x}%`, width: f.s, height: f.s, opacity: f.o, animationDelay: `${f.d}s`, animationDuration: `${f.t}s` }} />
        ))}
      </div>
    </div>
  );
}
