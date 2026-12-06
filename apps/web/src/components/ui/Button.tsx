import type { ButtonHTMLAttributes, ReactNode } from "react";

/* One button system for every page (a fix over Caracal, where Start, outline and pill buttons differed).
   Pawket's accents carry the main actions (Joshua, 6 Dec):
   lavender = the main action on a light page or in a sheet; amber = the main action on a dark card or
   floating; primary (ink) = sign-in only; tonal = secondary; onDark = white pill on hero cards.
   All 52 px tall, same radius, same press feedback, same disabled look. */
type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "lavender" | "amber" | "tonal" | "onDark" | "text";
  size?: "md" | "lg";
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
};

const looks = {
  primary: "bg-ink text-on-ink",
  lavender: "fill-lavender font-semibold",
  amber: "fill-amber font-semibold",
  tonal: "bg-sunken text-text",
  onDark: "bg-white text-[#0b0b0c]",
  text: "bg-transparent text-text",
};

export function Button({ variant = "primary", size = "lg", loading, icon, block, children, className = "", disabled, ...rest }: Props) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`state inline-flex items-center justify-center gap-2 rounded-full font-medium
        transition-[transform,opacity] duration-150 ease-[var(--ease-effects)] active:scale-[0.97]
        disabled:pointer-events-none disabled:bg-sunken disabled:bg-none disabled:text-faint disabled:shadow-none
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text
        ${size === "lg" ? "h-[52px] px-6 text-[15px]" : "h-10 px-4 text-[14px]"} ${block ? "w-full" : ""} ${looks[variant]} ${className}`}
    >
      {loading ? <Spinner /> : icon}
      <span>{children}</span>
    </button>
  );
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="animate-spin" aria-hidden>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 00-9-9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
