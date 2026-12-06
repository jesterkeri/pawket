// Pawket data contracts + mock data. ONE place: components import only from here.
// The build agent swaps the mock functions at the bottom for real ones (Supabase, CoinGecko, the pockets program)
// without touching components. Amounts in USDC are plain numbers (not base units); local amounts are in the
// profile's currency. No business logic or chain calls live in components.

/* ---------------------------------------------------------------- contracts */

export type CountryCode = "NG" | "IN" | "GB" | "US" | "OTHER";
export type CurrencyCode = "NGN" | "INR" | "GBP" | "USD";
export type PocketKind = "bills" | "tax" | "goals" | "buffer" | "spend";
/** Spend is always last, so it is never part of the order the user picks. */
export type FundedPocket = Exclude<PocketKind, "spend">;

export type Profile = {
  country: CountryCode;
  currency: CurrencyCode;
  fundingOrder: FundedPocket[];
  taxPercentOverride?: number;
};

export type Bill = {
  id: string;
  name: string;
  amount: number;
  currency: CurrencyCode;
  repeat: "monthly" | "yearly" | "one-off";
  dueDate: string; // ISO date
  priority: number; // 1 = filled first
  reservedUsdc: number;
  neededUsdc: number;
  status: "covered" | "short" | "paid";
};

export type Goal = {
  id: string;
  name: string;
  targetLocal: number;
  currency: CurrencyCode;
  dueDate: string;
  coveredUsdc: number;
  shortfallLocal: number;
  usdcToClose: number;
  rateAlert?: string;
};

export type Pocket = { kind: PocketKind; balanceUsdc: number; localValue: number };

export type InvoiceLine = { label: string; qty: number; unitPrice: number };
export type Invoice = {
  id: string;
  lineItems: InvoiceLine[];
  currency: CurrencyCode;
  totalLocal: number;
  quoteUsdc: number;
  quoteExpiresAt: string;
  dueDate: string;
  status: "draft" | "waiting" | "paid" | "overdue" | "cancelled";
  payLink: string;
  blinkUrl: string;
  qrData: string;
};

export type PayToken = "USDC" | "USDT" | "SOL";
export type PayQuote = {
  token: PayToken;
  payAmount: number;
  networkFee: number;
  feeSponsored: boolean;
  freelancerReceivesUsdc: number;
  safety: { verdict: "safe" | "caution" | "refused"; reasons: string[] };
  expiresAt: string;
};

export type Payment = {
  id: string;
  invoiceId: string;
  amountUsdc: number;
  receivedAt: string;
  localValueAtReceipt: number;
  rateSource: string;
  split: Record<PocketKind, number>;
  txUrl: string;
};

export type TaxEstimate = {
  country: CountryCode;
  taxYear: string;
  lines: { rule: string; amount: number; source: string }[];
  total: number;
  status: "ok" | "refused";
  refusalReason?: string;
  marketRate: number;
  statutoryRate?: number;
};

export type Digest = {
  weekOf: string;
  paidBy: { client: string; amountUsdc: number }[];
  overdue: { client: string; amountLocal: number; daysLate: number }[];
  pocketTotals: Record<PocketKind, number>;
  rateEffectLocal: number;
};

export type AffordAnswer = {
  amount: number;
  leftAfter: number;
  coveredBills: boolean;
  goalImpact?: string;
  verdict: "yes" | "yes-goal-slips" | "no";
};

/* ------------------------------------------------------- reference data (config) */

export type CountryOption = {
  code: CountryCode;
  name: string;
  currency: CurrencyCode;
  currencyName: string;
  /** How amounts read in a sentence: "Amounts show in naira." */
  plural: string;
  symbol: string;
  note?: string;
};

export const COUNTRIES: CountryOption[] = [
  { code: "NG", name: "Nigeria", currency: "NGN", currencyName: "Naira", plural: "naira", symbol: "₦" },
  { code: "IN", name: "India", currency: "INR", currencyName: "Rupee", plural: "rupees", symbol: "₹" },
  { code: "GB", name: "United Kingdom", currency: "GBP", currencyName: "Pound", plural: "pounds", symbol: "£" },
  { code: "US", name: "United States", currency: "USD", currencyName: "US dollar", plural: "US dollars", symbol: "$" },
  {
    code: "OTHER",
    name: "Somewhere else",
    currency: "USD",
    currencyName: "US dollar",
    plural: "US dollars",
    symbol: "$",
    note: "We'll show amounts in US dollars for now.",
  },
];

export const POCKET_INFO: Record<PocketKind, { name: string; line: string }> = {
  bills: { name: "Bills", line: "Rent and subscriptions" },
  tax: { name: "Tax", line: "A share of each payment" },
  goals: { name: "Goals", line: "What you're saving for" },
  buffer: { name: "Buffer", line: "For slow months and surprises" },
  spend: { name: "Spend", line: "What's left is yours to spend" },
};

export const DEFAULT_FUNDING_ORDER: FundedPocket[] = ["bills", "tax", "goals", "buffer"];

/* ------------------------------------------------------------ mock services */
// Each returns after a short delay so loading states show. Pass fail: true to see the error state.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type SessionUser = { name: string; email: string };

/** Mock session, kept for the browser tab only. The build agent replaces it with Supabase auth. */
export const mockSession = {
  get(): SessionUser {
    try {
      const raw = sessionStorage.getItem("pawket-session");
      if (raw) return JSON.parse(raw) as SessionUser;
    } catch {}
    return { name: "Ada Okafor", email: "ada.okafor@gmail.com" };
  },
  set(user: SessionUser) {
    try {
      sessionStorage.setItem("pawket-session", JSON.stringify(user));
    } catch {}
  },
};

export type SignInResult = { ok: true; email: string } | { ok: false; reason: string };

export async function mockSignInWithGoogle(opts: { fail?: boolean } = {}): Promise<SignInResult> {
  await wait(900);
  if (opts.fail) return { ok: false, reason: "Google sign-in was closed before it finished." };
  return { ok: true, email: "ada.okafor@gmail.com" };
}

export async function mockSendEmailLink(email: string, opts: { fail?: boolean } = {}): Promise<SignInResult> {
  await wait(900);
  if (opts.fail) return { ok: false, reason: "We couldn't send the link. Check the address and try again." };
  return { ok: true, email };
}

export type WalletResult = { ok: true; address: string } | { ok: false; reason: string };

export async function mockCreateWallet(_profile: Profile, opts: { fail?: boolean } = {}): Promise<WalletResult> {
  await wait(1600);
  if (opts.fail) return { ok: false, reason: "Setting up your wallet took too long." };
  return { ok: true, address: "7xKp3QvNfW2mR8tLcY9dJ4hB6sE1aZqU5gT0nV3pM2kD" };
}
