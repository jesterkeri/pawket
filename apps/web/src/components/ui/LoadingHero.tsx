import type { ReactNode } from "react";
import { Loader } from "./Loader";

/* What a page shows while its numbers load: the hero card it is about to show, with the
   shape-morph loader and one line saying what Pawket is doing (Caracal put its loader in the hero too). */
export function LoadingHero({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`hero grid place-items-center ${className}`}>
      <div className="relative flex flex-col items-center gap-3 px-6 text-center">
        <Loader size={56} label="" className="text-lavender" />
        <p className="text-[14px] font-medium text-on-tux-muted" aria-live="polite">
          {children}
        </p>
      </div>
    </div>
  );
}
