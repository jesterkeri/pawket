// Pawket's mark: a tuxedo cat's head. Black head, white blaze running down to the chin, amber eyes.
// Drawn on a 64 grid so it holds up at 16 px: two ears, one blaze, two eyes, nothing finer.
// variant "color": ink head, white blaze, amber eyes. "mono": one colour (currentColor), blaze and eyes cut out.

export const HEAD =
  "M9 31C8 22 9 13 12 6L26 17C29.5 16 34.5 16 38 17L52 6C55 13 56 22 55 31C58 37 58 46 53 52C48 58 40 61 32 61C24 61 16 58 11 52C6 46 6 37 9 31Z";
export const BLAZE =
  "M32 29C34 34 37 40 41 44C44 47 43 52 39 55C37 56.5 34.5 57.5 32 57.5C29.5 57.5 27 56.5 25 55C21 52 20 47 23 44C27 40 30 34 32 29Z";
export const EYES = "M18.9 37a3.6 4.2 0 1 0 7.2 0a3.6 4.2 0 1 0-7.2 0ZM37.9 37a3.6 4.2 0 1 0 7.2 0a3.6 4.2 0 1 0-7.2 0Z";
export const PUPILS = "M21.6 37a0.9 2.8 0 1 0 1.8 0a0.9 2.8 0 1 0-1.8 0ZM40.6 37a0.9 2.8 0 1 0 1.8 0a0.9 2.8 0 1 0-1.8 0Z";
export const NOSE = "M29.4 44.6H34.6L32 47.8Z";

type Props = {
  size?: number;
  variant?: "color" | "mono";
  className?: string;
  title?: string;
};

export function TuxedoCat({ size = 32, variant = "color", className, title = "Pawket" }: Props) {
  if (variant === "mono") {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label={title}>
        <path d={`${HEAD}${BLAZE}${EYES}`} fill="currentColor" fillRule="evenodd" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label={title}>
      <path d={HEAD} fill="#0B0B0C" />
      <path d={BLAZE} fill="#FFFFFF" />
      <path d={EYES} fill="#F2B705" />
      <path d={PUPILS} fill="#0B0B0C" />
      <path d={NOSE} fill="#0B0B0C" />
    </svg>
  );
}

/* The cat on its app-icon tile: a paper square with soft corners. The tile keeps the black head visible
   on dark backgrounds; on paper it carries a hairline so it still reads as a tile. */
export function CatTile({ size = 40, className = "" }: { size?: number; className?: string }) {
  return (
    <span
      className={`inline-grid shrink-0 place-items-center bg-paper shadow-[inset_0_0_0_1px_var(--line)] ${className}`}
      style={{ width: size, height: size, borderRadius: size * 0.28 }}
    >
      <TuxedoCat size={size * 0.74} />
    </span>
  );
}

export function Wordmark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className ?? ""}`}>
      <CatTile size={size} />
      <span className="font-semibold tracking-[-0.03em]" style={{ fontSize: size * 0.66 }}>
        Pawket
      </span>
    </span>
  );
}
