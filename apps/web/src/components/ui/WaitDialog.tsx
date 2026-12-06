"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Loader } from "@/components/ui/Loader";

/* Waiting screens (Joshua, 6 Dec: "all sending and loading screens should be on a drop down just like
   caracal"): a centred card over the blurred page while something the user started is under way,
   like waiting for their passkey or sending money. One morphing shape, a title, one line, and a
   Cancel only while cancelling is still possible. The result shows on the page afterwards. */
export function WaitDialog({ open, title, children, onCancel }: { open: boolean; title: string; children?: ReactNode; onCancel?: () => void }) {
  // stays mounted briefly after closing so it can fade out
  const [shown, setShown] = useState(open);
  const cancel = useRef<HTMLButtonElement>(null);
  if (open && !shown) setShown(true);
  useEffect(() => {
    if (open) {
      cancel.current?.focus({ preventScroll: true });
      return;
    }
    const t = setTimeout(() => setShown(false), 220);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => {
    if (!open || !onCancel) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onCancel]);

  if (!shown) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center p-4">
      <div className={`absolute inset-0 bg-black/30 backdrop-blur-[6px] transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0"}`} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        aria-live="polite"
        className={`card relative w-full max-w-[420px] rounded-[32px] px-7 pb-7 pt-9 text-center transition-[opacity,scale] ${
          open ? "scale-100 opacity-100 duration-[360ms] ease-[var(--spring-fast)]" : "scale-[0.96] opacity-0 duration-200"
        }`}
      >
        <div className="mx-auto grid size-16 place-items-center">
          <Loader size={56} label="" />
        </div>
        <h2 className="mt-5 text-[24px] font-medium leading-tight tracking-[-0.02em]">{title}</h2>
        {children && <p className="mx-auto mt-2 max-w-[320px] text-[14.5px] leading-relaxed text-muted">{children}</p>}
        {onCancel && (
          <button
            ref={cancel}
            type="button"
            onClick={onCancel}
            className="state mt-6 inline-flex h-12 items-center rounded-full px-6 text-[15px] font-medium shadow-[inset_0_0_0_1px_var(--border-strong)] transition-[border-radius] duration-300 active:rounded-[14px]"
          >
            Cancel
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
