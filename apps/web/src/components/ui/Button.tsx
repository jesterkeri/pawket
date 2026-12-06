import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader } from "./Loader";

/* One button system for every page (a fix over Caracal, where Start, outline and pill buttons differed).
   Joshua, 6 Dec: primary (ink, black / white in dark) = the main action on light pages and in sheets;
   amber = the main action on dark cards and floating; lavender = soft emphasis (selected things, How?);
   tonal = secondary; onDark = white pill on hero cards. All with light depth, 52 px tall, same radius,
   same press feedback (it squeezes a little and its corners tighten, M3 Expressive). A button that
   can't be used yet keeps its colour and fades; a busy one shows the shape-morph loader. */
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
      className={`state inline-flex items-center justify-center gap-2 font-medium
        transition-[scale,opacity,border-radius] duration-300 ease-[var(--spring-fast)] active:scale-[0.97] active:duration-100
        disabled:pointer-events-none disabled:opacity-35
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text
        ${size === "lg" ? "h-[52px] rounded-[26px] px-6 text-[15px] active:rounded-[16px]" : "h-10 rounded-[20px] px-4 text-[14px] active:rounded-[12px]"} ${block ? "w-full" : ""} ${looks[variant]} ${className}`}
    >
      {loading ? <Loader size={22} label="" /> : icon}
      <span>{children}</span>
    </button>
  );
}


