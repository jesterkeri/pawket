"use client";

/* M3 connected button group as a single-choice control. One lavender (or amber) thumb slides on a
   spring to the chosen option, the way Caracal's chips moved; the rest stay quiet. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  tone = "lavender",
  className = "",
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
  /** colour of the chosen option */
  tone?: "lavender" | "amber";
  className?: string;
}) {
  const n = options.length;
  const at = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div role="radiogroup" aria-label={label} className={`relative flex gap-1 rounded-full bg-sunken p-1 ${className}`}>
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-y-1 left-1 rounded-full transition-[translate] duration-[460ms] ease-[var(--spring-default)] ${tone === "amber" ? "fill-amber" : "fill-lavender"}`}
        style={{
          width: `calc((100% - 8px - ${(n - 1) * 4}px) / ${n})`,
          translate: `calc(${at} * (100% + 4px)) 0`,
        }}
      />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`relative h-10 min-w-0 flex-1 whitespace-nowrap rounded-full px-2 text-[13px] font-medium transition-colors duration-200 sm:px-3 sm:text-[14px] ${
              on ? (tone === "amber" ? "text-on-amber" : "text-on-lavender") : "text-muted hover:text-text"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
