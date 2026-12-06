"use client";

import { useId, useState, type ReactNode } from "react";
import { sheen, type Look } from "@/components/pockets/look";
import { Shape } from "@/components/ui/Shape";

/* Home's stacked pocket cards as a reusable pattern (Joshua, 6 Dec: "some pages will still reuse the
   stacked cards design"): bold cards that overlap, each lit from the top left with a shape behind its
   icon. Closed, a card shows its title, one line and one number; tapping opens it in place (one at a
   time, all closed to start) to show what's inside. Inside, text uses the card's own colour. */
export type StackItem = { key: string; look: Look; title: string; line: string; aside?: ReactNode; children: ReactNode };

export function CardStack({ items, label }: { items: StackItem[]; label: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const base = useId();
  return (
    <div className="flex flex-col" role="group" aria-label={label}>
      {items.map((c, i) => {
        const L = c.look;
        const isOpen = open === c.key;
        const isLast = i === items.length - 1;
        const panel = `${base}-${c.key}`;
        return (
          <div
            key={c.key}
            className={`relative rounded-[26px] ${i ? "-mt-[26px]" : ""} ${L.ring ? "shadow-[0_0_0_1px_var(--border)]" : (L.edge ?? "")}`}
            style={{ zIndex: i + 1, background: sheen(L.bg), color: `var(${L.on})` }}
          >
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : c.key)}
              aria-expanded={isOpen}
              aria-controls={panel}
              className={`flex w-full items-center gap-3 rounded-[26px] px-4 pt-3 text-left transition-[padding] duration-300 ${isOpen ? "pb-1" : isLast ? "pb-3" : "pb-9"}`}
            >
              <Shape name={L.shape} fill={L.shapeFill} className="size-10">
                <span className="grid" style={{ color: L.iconColor }}>
                  <L.Icon size={18} />
                </span>
              </Shape>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{c.title}</span>
                <span className="block truncate text-[12.5px] opacity-70">{c.line}</span>
              </span>
              {c.aside != null && (
                <span className={`num whitespace-nowrap text-[15px] font-semibold transition-opacity duration-200 ${isOpen ? "opacity-0" : "opacity-100"}`} aria-hidden={isOpen}>
                  {c.aside}
                </span>
              )}
            </button>
            <div
              id={panel}
              role="region"
              aria-label={c.title}
              inert={!isOpen}
              className={`grid transition-[grid-template-rows] duration-500 ease-[var(--spring-default)] ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
            >
              <div className="min-h-0 overflow-hidden">
                <div className={`px-4 pt-2 transition-[opacity,translate] duration-300 ease-[var(--ease-enter)] ${isOpen ? "translate-y-0 opacity-100 delay-75" : "translate-y-2 opacity-0"} ${isLast ? "pb-4" : "pb-[42px]"}`}>
                  {c.children}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
