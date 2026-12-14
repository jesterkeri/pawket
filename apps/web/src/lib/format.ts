// Display formatting only (no maths that decides anything). Money is shown with two decimals,
// grouped thousands and the currency's own symbol.
import { COUNTRIES, type CurrencyCode } from "@/lib/mock";

const SYMBOL: Record<CurrencyCode, string> = { NGN: "₦", INR: "₹", GBP: "£", USD: "$" };
export const currencySymbol = (c: CurrencyCode) => SYMBOL[c];
export const currencyPlural = (c: CurrencyCode) => COUNTRIES.find((x) => x.currency === c)?.plural ?? c;

const two = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** "₦665,598.72" */
export const money = (amount: number, c: CurrencyCode) => `${SYMBOL[c]}${two.format(amount)}`;
/** "₦28,000" when there are no kobo/pence, otherwise two decimals. */
export const moneyShort = (amount: number, c: CurrencyCode) =>
  `${SYMBOL[c]}${Number.isInteger(amount) ? whole.format(amount) : two.format(amount)}`;
/** "412.80 USDC" */
export const usdc = (amount: number) => `${two.format(amount)} USDC`;
/** Splits a figure for big display: { whole: "665,598", cents: "72" } */
export const splitFigure = (amount: number) => {
  const [w, c] = two.format(amount).split(".");
  return { whole: w, cents: c };
};

const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
const dayShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
export const longDate = (d: Date) => day.format(d);
export const shortDate = (iso: string) => dayShort.format(new Date(iso));
export const clock = (iso: string) => time.format(new Date(iso));
const billDay = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const chars = (s: string) => Array.from(graphemes.segment(s), (g) => g.segment);
/** Up to two initials, each a whole character as drawn (an emoji or a flag is one, never half of one) */
export const initials = (name: string) =>
  chars(name.split(" ").map((w) => chars(w)[0] ?? "").join("")).slice(0, 2).join("");
/** "Tue 9 Dec" (dates are calendar days, read in UTC so they never shift a day) */
export const billDate = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  // a date out of range (a year past 9999, 'infinity') is shown as stored rather than breaking the page
  return Number.isNaN(d.getTime()) ? String(iso) : billDay.format(d).replace(",", "");
};
