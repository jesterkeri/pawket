"use client";

/* M3 connected button group as a single-choice control: the chosen option fills with lavender
   (same as the Money tabs), the rest stay quiet. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className = "",
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex gap-1 rounded-full bg-sunken p-1 ${className}`}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`h-10 flex-1 rounded-full px-3 text-[14px] font-medium transition-[background-color,color,box-shadow] duration-200 ${
              on ? "fill-lavender font-semibold" : "text-muted hover:text-text"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
