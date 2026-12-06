import type { ButtonHTMLAttributes, ReactNode } from "react";

/* One button system for every page (a fix over Caracal, where Start, outline and pill buttons differed).
   Joshua, 6 Dec: primary (ink, black / white in dark) = the main action on light pages and in sheets;
   amber = the main action on dark cards and floating; lavender = soft emphasis (selected things, How?);
   tonal = secondary; onDark = white pill on hero cards. All with light depth, 52 px tall, same radius,
   same press feedback. A button that can't be used yet keeps its colour and fades. */
type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "lavender" | "amber" | "tonal" | "onDark" | "text";
  size?: "md" | "lg";
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
};

const looks = {
  primary: "fill-ink",
  lavender: "fill-lavender",
  amber: "fill-amber",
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
        disabled:pointer-events-none disabled:opacity-35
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
