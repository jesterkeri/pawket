import type { ReactNode } from "react";

/* Material 3 Expressive shapes behind an icon. Each is a circle with a smooth wave around its edge:
   lobes = how many bumps, depth = how deep they go. Computed once per shape, drawn as a path. */
export const SHAPES = {
  cookie: { lobes: 9, depth: 0.07 },
  clover: { lobes: 4, depth: 0.16 },
  flower: { lobes: 6, depth: 0.11 },
  sunny: { lobes: 8, depth: 0.09 },
  burst: { lobes: 12, depth: 0.05 },
} as const;
export type ShapeName = keyof typeof SHAPES;

const cache = new Map<ShapeName, string>();
function shapePath(name: ShapeName) {
  const hit = cache.get(name);
  if (hit) return hit;
  const { lobes, depth } = SHAPES[name];
  const steps = 120;
  const pts: string[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const r = 20 * (1 - depth + depth * Math.cos(lobes * t));
    pts.push(`${(22 + r * Math.cos(t - Math.PI / 2)).toFixed(2)} ${(22 + r * Math.sin(t - Math.PI / 2)).toFixed(2)}`);
  }
  const d = `M${pts.join("L")}Z`;
  cache.set(name, d);
  return d;
}

export function Shape({ name, fill, className = "", children }: { name: ShapeName; fill: string; className?: string; children?: ReactNode }) {
  return (
    <span className={`relative grid size-11 shrink-0 place-items-center ${className}`}>
      <svg viewBox="0 0 44 44" className="absolute inset-0 size-full transition-transform duration-500 ease-[var(--spring-default)] group-active:rotate-[40deg] group-active:scale-95" aria-hidden>
        <path d={shapePath(name)} style={{ fill }} />
      </svg>
      <span className="relative">{children}</span>
    </span>
  );
}
