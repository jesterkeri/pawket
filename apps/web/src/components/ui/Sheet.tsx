"use client";

import { useEffect, useRef, useSyncExternalStore, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Close } from "./icons";

const noop = () => () => {};

/* A bottom sheet on phones, a centred dialog on wide screens. Escape or the scrim closes it.
   Rendered into <body> so an animated (transformed) parent can't trap it.
   Motion: phones slide it up on the iOS drawer curve and let you drag it down to close (a quick flick
   is enough); wide screens scale it in from 96%. Closing is quicker than opening. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);

  // the latest onClose, so a parent passing a new function each render (every keystroke in a form)
  // doesn't re-run the effect below, which used to pull focus out of the field being typed in
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    // Escape closes the sheet unless something inside (an open date picker) handled it first
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus({ preventScroll: true });
    };
  }, [open]);

  const client = useSyncExternalStore(noop, () => true, () => false);
  if (!client) return null;

  // drag to dismiss, phones only, from the grabber and title row
  const onDown = (e: RPointerEvent) => {
    if (window.matchMedia("(min-width: 1024px)").matches || (e.target as Element).closest("button")) return;
    drag.current = { y: e.clientY, t: performance.now(), dy: 0 };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (panel.current) panel.current.style.transition = "none";
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d || !panel.current) return;
    const raw = e.clientY - d.y;
    // pulling up meets more and more resistance instead of a wall
    d.dy = raw > 0 ? raw : -Math.sqrt(-raw) * 3;
    panel.current.style.transform = `translateY(${d.dy}px)`;
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !panel.current) return;
    const speed = d.dy / Math.max(1, performance.now() - d.t);
    panel.current.style.transition = "";
    panel.current.style.transform = "";
    if (d.dy > 120 || (d.dy > 24 && speed > 0.5)) onClose();
  };

  return createPortal(
    <div className={`fixed inset-0 z-50 ${open ? "" : "pointer-events-none"}`} aria-hidden={!open} inert={!open}>
      <div
        onClick={onClose}
        className={`absolute inset-0 bg-black/40 backdrop-blur-[3px] transition-opacity ${open ? "opacity-100 duration-300" : "opacity-0 duration-200"}`}
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center lg:inset-0 lg:items-center">
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          className={`card relative max-h-[88dvh] w-full overflow-auto rounded-b-none p-6 pb-[max(24px,env(safe-area-inset-bottom))] outline-none transition-[translate,scale,opacity,transform] lg:max-w-[520px] lg:rounded-b-[24px] lg:p-8 ${
            open
              ? "pointer-events-auto translate-y-0 opacity-100 duration-[480ms] ease-[cubic-bezier(0.32,0.72,0,1)] lg:scale-100 lg:duration-[360ms] lg:ease-[var(--spring-fast)]"
              : "translate-y-[105%] duration-[260ms] ease-[cubic-bezier(0.3,0,0.8,0.15)] lg:translate-y-0 lg:scale-[0.96] lg:opacity-0 lg:duration-[180ms]"
          }`}
        >
          <div className="-mx-6 -mt-6 touch-none px-6 pt-6 lg:contents" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-border-strong lg:hidden" aria-hidden />
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-[22px] font-medium leading-tight tracking-[-0.02em]">{title}</h2>
              <button onClick={onClose} aria-label="Close" className="state -mr-2 -mt-1 grid size-10 shrink-0 place-items-center rounded-full text-muted">
                <Close />
              </button>
            </div>
          </div>
          <div className={`mt-4 transition-[opacity,translate] ease-[var(--ease-enter)] ${open ? "translate-y-0 opacity-100 delay-75 duration-500" : "translate-y-2 opacity-0 duration-150"}`}>
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
