import { Soon } from "./Soon";

/* Top of a screen that is not switched on yet: it says so plainly, so sample figures are never taken for the
   account's own. */
export function PreviewNote({ className = "" }: { className?: string }) {
  return (
    <div role="note" className={`card enter flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5 ${className}`}>
      <Soon />
      <p className="min-w-0 flex-1 text-[14px] leading-snug text-muted">
        This part of Pawket isn’t switched on yet. The figures here are sample data, not your account, and nothing here moves
        money.
      </p>
    </div>
  );
}
