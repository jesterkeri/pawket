"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/* Long explanations live behind an (i) button (Joshua, 6 Dec: "use an I info icon for long texts").
   Its title shows beside it. The CoinGecko credit lives once, at the bottom of Home (Joshua, 6 Dec:
   "home is enough"); pass attribution only if a page ever needs it again. The bubble opens from the icon,
   closes on Escape or a tap outside. */
export function InfoNote({ label = "About these numbers", children, attribution = false }: { label?: string; children: ReactNode; attribution?: boolean }) {
  const [open, setOpen] = useState(false);
  // the bubble only exists while open (and while it fades out): a hidden one still stretched the page
  // below its background, so the bottom of short pages scrolled into plain black (Joshua's "ui bug")
  const [shown, setShown] = useState(false);
  const [up, setUp] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const toggle = () => {
    if (!open) {
      // open upward when there isn't room below on screen
      const r = box.current?.getBoundingClientRect();
      if (r) setUp(window.innerHeight - r.bottom < 280 && r.top > window.innerHeight - r.bottom);
      setShown(true);
    }
    setOpen(!open);
  };
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setShown(false), 160);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div ref={box} className="relative flex items-center gap-2 px-1">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className={`state grid size-8 shrink-0 place-items-center rounded-full text-[15px] font-semibold italic transition-[border-radius,background-color] duration-300 ease-[var(--spring-fast)] active:rounded-[10px] ${
          open ? "fill-lavender not-italic" : "bg-card text-muted shadow-[0_0_0_1px_var(--border)]"
        }`}
        style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
      >
        i
      </button>
      {/* Joshua 6 Dec: the (i) says what's inside, not "Data by Coingecko API" ("if people see that
          they wont read it"). The credit stays visible, small, at the end of the row. */}
      <button type="button" tabIndex={-1} aria-hidden onClick={toggle} className="min-w-0 truncate text-left text-[13px] font-medium text-text">
        {label}
      </button>
      {attribution && (
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="ml-auto shrink-0 text-[11.5px] text-muted underline underline-offset-2 hover:text-text">
          Rates by CoinGecko
        </a>
      )}
      {shown && (
        <div
          id={id}
          role="note"
          aria-hidden={!open}
          className={`absolute left-0 z-30 w-[min(360px,calc(100vw-32px))] rounded-[20px] bg-surface p-4 text-[13.5px] leading-relaxed text-muted shadow-[0_0_0_1px_var(--border),var(--shadow-float)] transition-[opacity,scale,translate] starting:scale-[0.92] starting:opacity-0 ${
            up ? "bottom-full mb-2 origin-bottom-left" : "top-full mt-2 origin-top-left"
          } ${open ? "scale-100 opacity-100 duration-300 ease-[var(--spring-fast)]" : "pointer-events-none scale-[0.92] opacity-0 duration-150 ease-[var(--ease-standard)]"}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
