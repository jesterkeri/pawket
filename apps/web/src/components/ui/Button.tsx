import type { ButtonHTMLAttributes, ReactNode } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "quiet";
  loading?: boolean;
  icon?: ReactNode;
};

const styles = {
  primary: "bg-primary text-on-primary hover:opacity-90",
  secondary: "bg-surface text-text border border-line hover:bg-raised",
  quiet: "bg-transparent text-text hover:bg-raised",
};

export function Button({ variant = "primary", loading, icon, children, className = "", disabled, ...rest }: Props) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`relative inline-flex h-14 w-full items-center justify-center gap-2.5 rounded-full px-6 text-[16px] font-semibold
        transition-[transform,opacity,background-color] duration-150 ease-out active:scale-[0.97]
        disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text ${styles[variant]} ${className}`}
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
