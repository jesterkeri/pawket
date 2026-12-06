import type { ReactNode } from "react";
import { Alert, Check } from "./icons";

/* Status pill, like Caracal's "Stellar testnet" chip. */
export function NetworkPill({ dark = false, long = false }: { dark?: boolean; long?: boolean }) {
  return (
    <span
      className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] font-medium ${
        dark ? "frost text-on-tux" : "bg-sunken text-muted"
      }`}
    >
      <span className="size-1.5 rounded-full bg-amber" />
      {long ? "Solana devnet, test money" : "Solana devnet"}
    </span>
  );
}

/* iOS-style selection mark: an empty ring, or an amber disc with an ink tick. */
export function CheckCircle({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid size-6 shrink-0 place-items-center rounded-full border-2 transition-[background-color,border-color,transform] duration-300 ease-[var(--spring-fast)] ${
        on ? "scale-100 border-amber bg-amber text-on-amber" : "scale-95 border-border-strong text-transparent"
      }`}
    >
      <Check size={14} />
    </span>
  );
}

/* A tick on a hero card list: a frosted disc, as on Caracal's sign-in. */
export function HeroTick() {
  return (
    <span className="frost grid size-[22px] shrink-0 place-items-center rounded-full text-on-tux lg:size-7">
      <Check size={12} className="lg:size-4" />
    </span>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2.5 rounded-[14px] bg-error-soft px-4 py-3 text-[14px]">
      <Alert size={18} className="mt-0.5 shrink-0 text-error" />
      <span>{children}</span>
    </p>
  );
}

/* A soft note card (Caracal used a brown note here; Pawket uses the amber-soft tone). */
export function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-[14px] bg-amber-soft px-4 py-3 text-[14px] leading-relaxed text-on-amber-soft">{children}</p>;
}
