import { Lock } from "./icons";

/* Marks a locked feature (see lib/features.ts): visible, explained, not usable yet. */
export function Soon({ dark = false, className = "" }: { dark?: boolean; className?: string }) {
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold ${
        dark ? "bg-white/14 text-white/85" : "bg-lavender text-on-lavender"
      } ${className}`}
    >
      <Lock size={12} /> Coming soon
    </span>
  );
}
