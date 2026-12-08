import ng2026 from "../rules/NG/2026.json" with { type: "json" };
import type { DeepReadonly, Rules } from "./types";

/** Freezes every object and list in `v`, so no caller can change rules another caller relies on. */
function deepFreeze<T>(v: T): DeepReadonly<T> {
  const stack: unknown[] = [v];
  while (stack.length > 0) {
    const o = stack.pop();
    if (typeof o !== "object" || o === null || Object.isFrozen(o)) continue;
    Object.freeze(o);
    stack.push(...Object.values(o));
  }
  return v as DeepReadonly<T>;
}

// Adding a year means adding a JSON file and one line here.
const registry: Readonly<Record<string, DeepReadonly<Rules>>> = deepFreeze({
  "NG:2026": ng2026 as unknown as Rules,
});

/**
 * Returns the rules for a country and year, or null when none exist. The rules
 * are frozen: writing to them throws, and nothing a caller does changes them.
 */
export function getRules(country: string, year: number): DeepReadonly<Rules> | null {
  // "2026" (text) is not the year 2026, as estimate() also says
  if (typeof country !== "string" || typeof year !== "number") return null;
  const key = `${country}:${year}`;
  return Object.hasOwn(registry, key) ? registry[key]! : null;
}
