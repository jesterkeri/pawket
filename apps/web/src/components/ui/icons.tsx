// Line icons on a 24 grid, 1.75 stroke, currentColor. One set for the whole app.
type P = { size?: number; className?: string };
const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export const ArrowLeft = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M19 12H5M11 6l-6 6 6 6" /></svg>
);
export const Check = ({ size = 16, className }: P) => (
  <svg {...base(size)} strokeWidth={2.4} className={className}><path d="M5 12.5l4.2 4.2L19 7" /></svg>
);
export const Grip = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth={3} />
  </svg>
);
export const Lock = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8.5 11V8a3.5 3.5 0 017 0v3" /></svg>
);
export const Mail = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M4 7.5l8 5.5 8-5.5" /></svg>
);
export const Copy = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5" /></svg>
);
export const Alert = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
);
export const Home = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M4 10.5L12 4l8 6.5V19a1.5 1.5 0 01-1.5 1.5H15v-6h-6v6H5.5A1.5 1.5 0 014 19z" /></svg>
);
export const Invoice = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M6.5 3.5h8l4 4V19a1.5 1.5 0 01-1.5 1.5H6.5A1.5 1.5 0 015 19V5a1.5 1.5 0 011.5-1.5z" /><path d="M14.5 3.5v4h4M8.5 12h7M8.5 15.5h5" /></svg>
);
export const Pockets = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><ellipse cx="12" cy="6.5" rx="7" ry="3" /><path d="M5 6.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5M5 11.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" /></svg>
);
export const Tax = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><rect x="4.5" y="3.5" width="15" height="17" rx="2" /><path d="M9 15l6-6M9.5 9.5h.01M14.5 14.5h.01" strokeWidth={2} /></svg>
);
/* Me (profile and settings): a person */
export const Person = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></svg>
);
export const Globe = ({ size = 22, className }: P) => (
  <svg {...base(size)} className={className}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.6 3.5 5.4 3.5 8.5s-1.1 5.9-3.5 8.5c-2.4-2.6-3.5-5.4-3.5-8.5s1.1-5.9 3.5-8.5z" /></svg>
);
export const Layers = ({ size = 22, className }: P) => (
  <svg {...base(size)} className={className}><path d="M12 4l8.5 4.5L12 13 3.5 8.5z" /><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" /></svg>
);
export const Wallet = ({ size = 22, className }: P) => (
  <svg {...base(size)} className={className}><path d="M4 7.5A2.5 2.5 0 016.5 5H18v3" /><rect x="4" y="8" width="16.5" height="11" rx="2.5" /><path d="M16 13.5h.01" strokeWidth={2.6} /></svg>
);

export const GoogleG = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z" />
  </svg>
);

export const Plus = ({ size = 22, className }: P) => (
  <svg {...base(size)} className={className}><path d="M12 5v14M5 12h14" /></svg>
);
export const ChevronRight = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M9.5 6l6 6-6 6" /></svg>
);
export const ArrowUpRight = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M7 17L17 7M9 7h8v8" /></svg>
);
export const Calendar = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M8 3.5v4M16 3.5v4M4 10h16" /></svg>
);
export const Flag = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M5.5 21V4.5M5.5 5h11l-2 3.5 2 3.5h-11" /></svg>
);
export const Activity = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M3.5 12.5h4l2.5-6 4 12 2.5-6h4" /></svg>
);
export const Calculator = ({ size = 22, className }: P) => (
  <svg {...base(size)} className={className}><rect x="5.5" y="3.5" width="13" height="17" rx="2.5" /><path d="M8.5 7.5h7M9 12h.01M12 12h.01M15 12h.01M9 15.5h.01M12 15.5h.01M15 15.5h.01" strokeWidth={2.2} /></svg>
);
export const Sun = ({ size = 26, className }: P) => (
  <svg {...base(size)} className={className}><circle cx="12" cy="12" r="4" /><path d="M12 2.8v1.8M12 19.4v1.8M2.8 12h1.8M19.4 12h1.8M5.5 5.5l1.3 1.3M17.2 17.2l1.3 1.3M5.5 18.5l1.3-1.3M17.2 6.8l1.3-1.3" /></svg>
);
export const Moon = ({ size = 26, className }: P) => (
  <svg {...base(size)} className={className}><path d="M19.5 14.5A7.5 7.5 0 019.5 4.5a7.5 7.5 0 1010 10z" /><path d="M17 3.5v3M15.5 5h3" /></svg>
);
export const Auto = ({ size = 26, className }: P) => (
  <svg {...base(size)} className={className}><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 010 16z" fill="currentColor" stroke="none" /></svg>
);
export const SignOut = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M14 4.5H7.5a2 2 0 00-2 2v11a2 2 0 002 2H14" /><path d="M11 12h9M17 8.5l3.5 3.5-3.5 3.5" /></svg>
);
export const Palette = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M12 3.5a8.5 8.5 0 000 17c1.2 0 1.8-.8 1.8-1.7 0-1.2-1-1.5-1-2.6 0-.9.7-1.6 1.6-1.6h2.1a3.9 3.9 0 003.9-3.9C20.4 6.6 16.6 3.5 12 3.5z" /><circle cx="7.8" cy="11.2" r="1.1" fill="currentColor" stroke="none" /><circle cx="10.4" cy="7.4" r="1.1" fill="currentColor" stroke="none" /><circle cx="15" cy="7.6" r="1.1" fill="currentColor" stroke="none" /></svg>
);
export const QrCode = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><rect x="4" y="4" width="6" height="6" rx="1.2" /><rect x="14" y="4" width="6" height="6" rx="1.2" /><rect x="4" y="14" width="6" height="6" rx="1.2" /><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 19.5v.5M19.5 14h.5" /></svg>
);
export const Shield = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M12 3.5l7 2.6v5.4c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6.1z" /><path d="M9 12l2.2 2.2L15.2 10" /></svg>
);
export const Piggy = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M5.5 11.5c0-3 2.9-5 6.5-5 1.6 0 3 .4 4.1 1l2.4-1.2-.5 2.7c.9.8 1.5 1.8 1.6 2.9H21v3h-1.6c-.5 1.1-1.4 2-2.4 2.6V20h-2.5v-1.5h-4V20H8v-2.1c-1.6-1.1-2.5-2.6-2.5-4.4z" /><path d="M10 8.8h3.2" /><circle cx="16" cy="11" r=".6" fill="currentColor" stroke="none" /><path d="M5.5 12.5C4 12.5 3 11.6 3 10.3" /></svg>
);
export const Debt = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><rect x="3.5" y="6" width="17" height="12" rx="2.5" /><path d="M3.5 10h17M7.5 14.5h3" /><path d="M15 14.5h2" /></svg>
);
export const Cloud = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M7 18.5h10a4 4 0 00.6-7.95A5.5 5.5 0 006.9 9.6 4.5 4.5 0 007 18.5z" /></svg>
);
export const Close = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M6 6l12 12M18 6L6 18" /></svg>
);
export const Spark = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9z" /></svg>
);
export const Bell = ({ size = 22, className }: P) => (
  <svg {...base(size)} className={className}><path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2.2 2.2 0 004 0" /></svg>
);
export const CreditCard = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3 10h18M7 15h3" /></svg>
);
export const TrendUp = ({ size = 16, className }: P) => (
  <svg {...base(size)} className={className}><path d="M4 16l5-5 4 4 7-7M15 8h5v5" /></svg>
);
export const Laptop = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><rect x="4.5" y="5" width="15" height="10.5" rx="1.8" /><path d="M2.5 19h19" /></svg>
);
export const Gift = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}>
    <rect x="3.5" y="8.5" width="17" height="4" rx="1" /><path d="M5 12.5V20h14v-7.5M12 8.5V20" />
    <path d="M12 8.5C10.6 5 7 4.6 7 6.6S10.3 8.5 12 8.5zM12 8.5c1.4-3.5 5-3.9 5-1.9s-3.3 1.9-5 1.9z" />
  </svg>
);
/* a symmetric plane, centred on the 24 grid so it sits true inside round shapes */
export const Plane = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 3.2c.9 0 1.5.7 1.5 1.6v4.4l6.7 4.1v1.9l-6.7-2.1v4l2 1.5v1.7L12 19.3l-3.5 1v-1.7l2-1.5v-4l-6.7 2.1v-1.9l6.7-4.1V4.8c0-.9.6-1.6 1.5-1.6z" />
  </svg>
);
export const Heart = ({ size = 20, className }: P) => (
  <svg {...base(size)} className={className}><path d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0112 7a4.2 4.2 0 017.5 2.5c0 5.6-7.5 10-7.5 10z" /></svg>
);
export const Trash = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M4.5 7h15M10 7V5h4v2M6.5 7l.9 12.5h9.2L17.5 7M10.2 10.5v6M13.8 10.5v6" /></svg>
);
export const Swap = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M7 4.5L4 7.5l3 3M4 7.5h13M17 13.5l3 3-3 3M20 16.5H7" /></svg>
);
export const Download = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" /></svg>
);
export const Send = ({ size = 18, className }: P) => (
  <svg {...base(size)} className={className}><path d="M5 12h12M12.5 6.5L18 12l-5.5 5.5" /></svg>
);
