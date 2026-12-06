"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Close } from "./icons";

const noop = () => () => {};

/* A bottom sheet on phones, a centred dialog on wide screens. Escape or the scrim closes it.
   Rendered into <body> so an animated (transformed) parent can't trap it. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [open, onClose]);

  const client = useSyncExternalStore(noop, () => true, () => false);
  if (!client) return null;

  return createPortal(
    <div className={`fixed inset-0 z-50 ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
      <div
        onClick={onClose}
        className={`absolute inset-0 bg-black/40 backdrop-blur-[3px] transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`}
      />
      <div className="absolute inset-x-0 bottom-0 flex justify-center lg:inset-0 lg:items-center">
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          className={`card relative max-h-[88dvh] w-full overflow-auto rounded-b-none p-6 pb-[max(24px,env(safe-area-inset-bottom))] outline-none transition-[opacity,transform] duration-[420ms] ease-[var(--ease-enter)] lg:max-w-[520px] lg:rounded-b-[24px] lg:p-8 ${
            open ? "translate-y-0 opacity-100" : "translate-y-8 opacity-0"
          }`}
        >
          <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-border-strong lg:hidden" aria-hidden />
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-[22px] font-medium leading-tight tracking-[-0.02em]">{title}</h2>
            <button onClick={onClose} aria-label="Close" className="state -mr-2 -mt-1 grid size-10 shrink-0 place-items-center rounded-full text-muted">
              <Close />
            </button>
          </div>
          <div className="mt-4">{children}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
