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
  /* display fields */
  kind?: "bill" | "subscription";
  daysUntil?: number;
  /** Local amount still missing, when short */
  shortByLocal?: number;
  /** Yearly bills: what is set aside each month, and saved so far */
  monthlyShareLocal?: number;
  savedLocal?: number;
  /** Subscription price went up */
  priceChange?: { from: number; to: number; since: string };
  /** Paid with the Pawket card (locked feature) */
  payWithCard?: boolean;
};

export type GoalIcon = "laptop" | "gift" | "plane" | "home" | "heart" | "spark";

export type Goal = {
  id: string;
  name: string;
  icon: GoalIcon;
  /** The target, in the profile's currency */
  targetLocal: number;
  currency: CurrencyCode;
  dueDate: string; // calendar day
  startDate: string;
  /** Saved for it so far, held as USDC in the Goals pocket */
  coveredUsdc: number;
  /* display fields, worked out by the service */
  /** What the saved USDC is worth today */
  coveredLocal: number;
  /** Still to save, at today's rate */
  shortfallLocal: number;
  /** USDC that would close it today */
  usdcToClose: number;
  /** What each month needs from now on to reach it on time */
  monthlyLocal: number;
  weeksLeft: number;
  status: "on-track" | "behind" | "reached";
  /** How far behind the plan it is right now */
  behindByLocal?: number;
  /** When the rate moved the goal: the naira got stronger, so the saved USDC is worth less */
  rateAlert?: { fromRate: number; toRate: number; since: string; lostLocal: number };
  reachedAt?: string;
  /** Flexible: money can come out any time (and can earn yield). Locked vault: it stays until the due date
   *  (Caracal's two savings types, Joshua 6 Dec). */
  lock: "flexible" | "vault";
};

export type Pocket = {
  kind: PocketKind;
  balanceUsdc: number;
  localValue: number;
  /** What the pocket is aiming for right now (bills due this month, this quarter's tax...). None for Spend. */
  targetUsdc?: number;
  /** What the target is, for display: "due this month", "this quarter's estimate"... */
  targetLabel?: string;
  /** Share of each payment, as set by the funding order and the bills/goals it covers. */
  sharePercent: number;
};

export type InvoiceLine = { label: string; qty: number; unitPrice: number };
export type InvoiceStatus = "draft" | "waiting" | "paid" | "overdue" | "cancelled";
export type Invoice = {
  id: string;
  /** the number people read ("INV-0007"); sample invoices use their id as their number */
  number?: string;
  client: { name: string; email: string };
  lineItems: InvoiceLine[];
  /** the currency the invoice is priced in: US dollars (paid as USDC 1:1) or the user's own */
  currency: CurrencyCode;
  /** total in `currency` */
  total: number;
  /** total in the user's currency at today's rate (for lists and sums) */
  totalLocal: number;
  /** what the client pays in USDC: fixed for dollar invoices, re-quoted when the client opens the link for local ones */
  quoteUsdc: number;
  quoteExpiresAt: string;
  /** the day it was sent, YYYY-MM-DD, or "" when it never was */
  issuedAt: string;
  dueDate: string;
  status: InvoiceStatus;
  note?: string;
  /** automatic reminders: 3 days before, on the day, 3 days after */
  reminders: boolean;
  lastReminderAt?: string;
  paidAt?: string;
  /** the Activity transaction this invoice was paid by */
  paymentId?: string;
  /** what it was worth in the user's currency when it arrived */
  receivedLocal?: number;
  /** "/pay/INV-0013": the public pay page (the app adds its own address) */
  payLink: string;
  /** Solana Action behind the Blink: shared on X it shows a Pay button */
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
  /* display fields (all amounts in the profile's currency) */
  currency: CurrencyCode;
  label?: string;
  /** What's in Spend right now */
  spendBefore: number;
  /** The one-line answer the companion gives */
  sentence: string;
  /** What stays covered, line by line */
  checks: { name: string; status: "covered" | "on-track" | "slips" | "short"; detail: string }[];
  /** Only for "no": how much would be missing */
  shortBy?: number;
  rate: { usdcToLocal: number; source: "CoinGecko"; at: string };
};

export type ActivityItem = {
  id: string;
  direction: "in" | "out";
  /** Who paid, or who was paid */
  counterparty: string;
  /** "Invoice INV-0012", "Bill, from Bills"... */
  detail: string;
  at: string;
  amountUsdc: number;
  localAtTime: number;
  rateSource: "CoinGecko";
  /** CoinGecko had no price for that day, so localAtTime uses today's rate */
  rateIsToday?: true;
  txUrl: string;
};

/** Everything Home shows. The server composes the companion message; the UI only lays it out. */
export type HomeSummary = {
  user: { firstName: string };
  profile: Profile;
  rate: { usdcToLocal: number; source: "CoinGecko"; at: string };
  availableUsdc: number;
  availableLocal: number;
  setAsideUsdc: number;
  setAsideLocal: number;
  companion: { text: string; at: string; paymentId?: string } | null;
  invoices: { waiting: number; overdue: number; waitingUsdc: number; waitingLocal: number };
  /** money sent straight to the address that the user hasn't sorted yet (no invoice said what it was) */
  arrived: { count: number; id: string; amountUsdc: number; amountLocal: number; at: string } | null;
  nextBill: (Pick<Bill, "id" | "name" | "amount" | "currency" | "dueDate" | "status"> & { daysUntil: number }) | null;
  billsLeftThisMonth: number;
  pockets: Pocket[];
  goalAlert: { goalId: string; text: string } | null;
  digest: { weekOf: string; rateEffectLocal: number; line: string } | null;
  /** tokens in the wallet that CoinGecko can't vouch for (scam-token flag) */
  walletFlags: { count: number; line: string } | null;
  /** Latest wallet moves, newest first. Local value is what it was worth at the time (CoinGecko rate then). */
  recentActivity: ActivityItem[];
  /** Received per month, oldest first; the last entry is the current month so far. */
  moneyIn: {
    /** key: the month as YYYY-MM, when its bar opens that month in Activity */
    months: { label: string; usdc: number; key?: string }[];
    thisMonthLabel: string;
    thisMonthUsdc: number;
    thisMonthLocal: number;
    /** Change against last month, in percent (negative = less came in). Null when there is nothing to compare. */
    changePercent: number | null;
    /** Average received per month over the months shown, from the first one anything came in. */
    averageUsdc: number;
  };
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

/** `account` is the passkey wallet's LazorKit wallet account (the SDK's smartWallet), whose vault `address` is. */
export type WalletResult = { ok: true; address: string; account?: string; credentialId?: string } | { ok: false; reason: string };

export async function mockCreateWallet(_profile: Profile, opts: { fail?: boolean } = {}): Promise<WalletResult> {
  await wait(1600);
  if (opts.fail) return { ok: false, reason: "Setting up your wallet took too long." };
  return { ok: true, address: "7xKp3QvNfW2mR8tLcY9dJ4hB6sE1aZqU5gT0nV3pM2kD" };
}

/* ------------------------------------------------------------------- Home */

const NGN_RATE = 1612.4;
const ng = (usdc: number) => Math.round(usdc * NGN_RATE * 100) / 100;

const HOME_READY: HomeSummary = {
  user: { firstName: "Ada" },
  profile: { country: "NG", currency: "NGN", fundingOrder: [...DEFAULT_FUNDING_ORDER] },
  rate: { usdcToLocal: NGN_RATE, source: "CoinGecko", at: "2026-12-06T14:00:00Z" },
  availableUsdc: 412.8,
  availableLocal: ng(412.8),
  setAsideUsdc: 2090,
  setAsideLocal: ng(2090),
  companion: {
    text: "You received 500 USDC from Halden Studio. Rent took 200, subscriptions 60 and tax 75, so 165 went to Spend.",
    at: "2026-12-06T09:14:00Z",
    paymentId: "pay_0142",
  },
  invoices: { waiting: 2, overdue: 1, waitingUsdc: 1047.69, waitingLocal: ng(1047.69) },
  arrived: { count: 2, id: "act_22", amountUsdc: 200, amountLocal: ng(200), at: "2026-12-06T13:20:00Z" },
  nextBill: { id: "bill_internet", name: "Internet", amount: 28000, currency: "NGN", dueDate: "2026-12-09", status: "covered", daysUntil: 3 },
  billsLeftThisMonth: 4,
  pockets: [
    { kind: "bills", balanceUsdc: 860, localValue: ng(860), targetUsdc: 1044.5, targetLabel: "for this month’s bills and rent so far", sharePercent: 40 },
    { kind: "tax", balanceUsdc: 410, localValue: ng(410), targetUsdc: 600, targetLabel: "this quarter’s estimate", sharePercent: 15 },
    { kind: "goals", balanceUsdc: 520, localValue: ng(520), targetUsdc: 900, targetLabel: "what your goals need by now", sharePercent: 10 },
    { kind: "buffer", balanceUsdc: 300, localValue: ng(300), targetUsdc: 1200, targetLabel: "one month of costs", sharePercent: 5 },
    { kind: "spend", balanceUsdc: 412.8, localValue: ng(412.8), sharePercent: 30 },
  ],
  goalAlert: { goalId: "goal_laptop", text: "A rate change means your laptop goal is now ₦12,000 short." },
  digest: { weekOf: "2026-11-30", rateEffectLocal: 38000, line: "Holding dollars kept you ₦38,000 of value this month." },
  walletFlags: { count: 3, line: "3 tokens in your wallet that Pawket can’t vouch for. Don’t open or swap them." },
  recentActivity: [
    { id: "act_19", direction: "in", counterparty: "Halden Studio", detail: "Invoice INV-0012", at: "2026-12-06T09:14:00Z", amountUsdc: 500, localAtTime: 806200, rateSource: "CoinGecko", txUrl: "https://explorer.solana.com/tx/4hQx9pVd2mLwB7sN3kRf8tYc6zGa1eJu5oPn?cluster=devnet" },
    { id: "act_18", direction: "in", counterparty: "Northbeam Ltd", detail: "Invoice INV-0010", at: "2026-12-02T15:40:00Z", amountUsdc: 650, localAtTime: 1046435, rateSource: "CoinGecko", txUrl: "https://explorer.solana.com/tx/2kZt7wQe4rYb9nVc1mXs6pLd3hGf8jUa5oTi?cluster=devnet" },
    { id: "act_17", direction: "out", counterparty: "Spectranet", detail: "Internet bill, from Bills", at: "2026-12-01T08:00:00Z", amountUsdc: 17.37, localAtTime: 28000, rateSource: "CoinGecko", txUrl: "https://explorer.solana.com/tx/5nRc2xTb8vKq4mZw7jYd1sLp9hFa3eGu6oVi?cluster=devnet" },
    { id: "act_16", direction: "in", counterparty: "Kola & Co", detail: "Invoice INV-0009", at: "2026-11-24T11:05:00Z", amountUsdc: 640, localAtTime: 1025280, rateSource: "CoinGecko", txUrl: "https://explorer.solana.com/tx/3pLw6yRf1nTc8kVb4mQz7sXd2hJa9eGu5oKi?cluster=devnet" },
    { id: "act_15", direction: "out", counterparty: "Figma", detail: "Subscription, from Bills", at: "2026-11-12T07:30:00Z", amountUsdc: 15, localAtTime: 24186, rateSource: "CoinGecko", txUrl: "https://explorer.solana.com/tx/6mVb3zWq9pRt2kNc5jXs8yLd1hGf4eTu7oBi?cluster=devnet" },
  ],
  moneyIn: {
    months: [
      { label: "Jul", usdc: 520 },
      { label: "Aug", usdc: 760 },
      { label: "Sep", usdc: 410 },
      { label: "Oct", usdc: 880 },
      { label: "Nov", usdc: 640 },
      { label: "Dec", usdc: 1150 },
    ],
    thisMonthLabel: "December",
    thisMonthUsdc: 1150,
    thisMonthLocal: ng(1150),
    changePercent: 80,
    averageUsdc: 726.67,
  },
};

const HOME_NEW: HomeSummary = {
  ...HOME_READY,
  availableUsdc: 0,
  availableLocal: 0,
  setAsideUsdc: 0,
  setAsideLocal: 0,
  companion: null,
  invoices: { waiting: 0, overdue: 0, waitingUsdc: 0, waitingLocal: 0 },
  arrived: null,
  nextBill: null,
  billsLeftThisMonth: 0,
  pockets: HOME_READY.pockets.map((p) => ({ ...p, balanceUsdc: 0, localValue: 0 })),
  goalAlert: null,
  digest: null,
  walletFlags: null,
  recentActivity: [],
  moneyIn: {
    ...HOME_READY.moneyIn,
    months: HOME_READY.moneyIn.months.map((m) => ({ ...m, usdc: 0 })),
    thisMonthUsdc: 0,
    thisMonthLocal: 0,
    changePercent: null,
    averageUsdc: 0,
  },
};

export type HomeState = "ready" | "new" | "error";

/** the user's own Solana wallet (devnet) and Circle's devnet USDC mint */
export const MY_WALLET = "7xKp3QvNfW2mR8tLcY9dJ4hB6sE1aZqU5gT0nV3pM2kD";
export const USDC_MINT_DEVNET = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
/** the user's permanent pay link: pawket.app/pay/ada takes any amount, from Solana or any chain on CCTP V2 */
export const MY_HANDLE = "ada";


/** Home data. state: "new" = signed up, nothing received yet; "error" = the request fails. */
export async function getHome(opts: { state?: HomeState } = {}): Promise<HomeSummary> {
  await wait(700);
  if (opts.state === "error") throw new Error("We couldn't load your money just now.");
  return opts.state === "new" ? HOME_NEW : HOME_READY;
}

/* ------------------------------------------------------- Can I afford this? */
// Mock rules (the real answer comes from the ledger): up to ₦400k is fine; up to everything in Spend,
// the laptop goal slips; more than Spend would dip into money promised to bills.

const fmtLocal = (n: number) => `₦${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** `amount` is in the local currency; `show: "usd"` writes the sentences in US dollars (the currency flip). */
export async function mockCanIAfford(q: { amount: number; label?: string; show?: "usd" }, opts: { fail?: boolean } = {}): Promise<AffordAnswer> {
  await wait(800);
  if (opts.fail) throw new Error("We couldn’t check that just now.");
  const fmtNgn = q.show === "usd" ? (n: number) => `$${(n / HOME_READY.rate.usdcToLocal).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : fmtLocal;
  const spend = HOME_READY.availableLocal;
  const amount = Math.round(q.amount * 100) / 100;
  const left = Math.round((spend - amount) * 100) / 100;
  const thing = q.label?.trim() ? q.label.trim() : "this";
  const base = {
    amount,
    currency: "NGN" as const,
    label: q.label?.trim() || undefined,
    spendBefore: spend,
    rate: HOME_READY.rate,
  };
  if (left < 0) {
    return {
      ...base,
      verdict: "no",
      leftAfter: 0,
      coveredBills: false,
      shortBy: -left,
      sentence: `${thing === "this" ? "It" : `The ${thing}`} costs ${fmtNgn(-left)} more than you have to spend, so it would take money set aside for rent.`,
      checks: [
        { name: "Rent and subscriptions", status: "short", detail: `Would be ${fmtNgn(-left)} short` },
        { name: "Tax", status: "covered", detail: "Not touched" },
        { name: "New laptop goal", status: "slips", detail: "Would stop growing this month" },
      ],
    };
  }
  if (amount > 400000) {
    return {
      ...base,
      verdict: "yes-goal-slips",
      leftAfter: left,
      coveredBills: true,
      goalImpact: "Your laptop goal slips by about 3 weeks.",
      sentence: `If you spend ${fmtNgn(amount)} today you’ll have ${fmtNgn(left)} left. Rent and your planned subscriptions are covered, but your laptop goal slips by about 3 weeks.`,
      checks: [
        { name: "Rent and subscriptions", status: "covered", detail: "Covered for December" },
        { name: "Tax", status: "covered", detail: "Not touched" },
        { name: "New laptop goal", status: "slips", detail: "About 3 weeks later, now mid-March" },
      ],
    };
  }
  return {
    ...base,
    verdict: "yes",
    leftAfter: left,
    coveredBills: true,
    sentence: `If you spend ${fmtNgn(amount)} today you’ll have ${fmtNgn(left)} left. Rent and your planned subscriptions are covered.`,
    checks: [
      { name: "Rent and subscriptions", status: "covered", detail: "Covered for December" },
      { name: "Tax", status: "covered", detail: "Not touched" },
      { name: "New laptop goal", status: "on-track", detail: "Still on track for 28 Feb" },
    ],
  };
}

/** What Spend holds now, for the question screen before an answer. */
export const AFFORD_CONTEXT = { spend: HOME_READY.availableLocal, currency: "NGN" as CurrencyCode, rate: HOME_READY.rate };

/* ------------------------------------------------------------- What if (twin) */
// FRONTEND_SCOPE "What-if simulator (financial digital twin)" and "Runway". A small model of the user's
// money: what they can live on (Bills + Buffer + Spend; Tax is owed, Goals are optional), what a month
// costs, and what a month usually brings in. The build agent replaces these with the user's real
// averages (last 3 months of Activity and Bills). Not financial advice.

export type Twin = {
  currency: CurrencyCode;
  rate: number;
  liveOnLocal: number; // Bills + Buffer + Spend pockets
  spendLocal: number; // what's in Spend right now
  goalsLocal: number;
  monthlyCostsLocal: number; // bills, subscriptions and usual spending
  monthlyIncomeLocal: number; // average of the last 3 months
  taxShare: number;
  goalsShare: number;
  spendShare: number;
  goal: { name: string; leftLocal: number; date: string };
  today: string;
  /** what the averages come from (Joshua 7 Dec: "Yes, show it"): the last three months, and monthly
   *  spending by category from Bills and the "What was it for?" tags (untagged goes under Other) */
  basis: {
    from: string;
    to: string;
    months: { month: string; inLocal: number; outLocal: number }[];
    categories: { name: string; monthlyLocal: number; kind: "bill" | "spend" }[];
  };
};
export const TWIN: Twin = {
  currency: "NGN",
  rate: 1612.4,
  liveOnLocal: 2535983,
  spendLocal: 665598.72,
  goalsLocal: 838448,
  monthlyCostsLocal: 780000,
  monthlyIncomeLocal: 2600000,
  taxShare: 0.15,
  goalsShare: 0.1,
  spendShare: 0.3,
  goal: { name: "New laptop", leftLocal: 690000, date: "2027-02-28" },
  today: "2026-12-07",
  basis: {
    from: "2026-09-01",
    to: "2026-11-30",
    months: [
      { month: "2026-09", inLocal: 2410000, outLocal: 745000 },
      { month: "2026-10", inLocal: 2860000, outLocal: 812000 },
      { month: "2026-11", inLocal: 2530000, outLocal: 783000 },
    ],
    categories: [
      { name: "Rent", monthlyLocal: 300000, kind: "bill" },
      { name: "Other bills", monthlyLocal: 150000, kind: "bill" },
      { name: "Food", monthlyLocal: 140000, kind: "spend" },
      { name: "Transport", monthlyLocal: 70000, kind: "spend" },
      { name: "Family", monthlyLocal: 60000, kind: "spend" },
      { name: "Shopping", monthlyLocal: 40000, kind: "spend" },
      { name: "Other", monthlyLocal: 20000, kind: "spend" },
    ],
  },
};

export type WhatIf =
  | { kind: "buy"; amountLocal: number; months: number; label: string } // months 0 = now
  | { kind: "stop"; months: number; useGoals: boolean }
  | { kind: "cost"; monthlyLocal: number; label: string }
  | { kind: "save"; extra: number }
  | { kind: "cut"; category: string; lessLocal: number };
export type WhatIfResult = {
  verdict: "fine" | "tight" | "no";
  headline: string;
  /** one big number, when the answer has one (buying now: what's left, or what you're short) */
  figure?: { label: string; value: number };
  sentence: string;
  runwayDays: number;
  runwayBefore: number;
  months: { month: string; now: number; then: number }[];
  checks: { name: string; status: "covered" | "on-track" | "slips" | "short"; detail: string }[];
};

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
const addMonths = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const ngnShort = (n: number) => `₦${Math.round(n).toLocaleString("en-US")}`;
const dayLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Days the money you live on lasts if nothing more came in. */
export const runwayDays = (t: Twin, extraCosts = 0, useGoals = false) => Math.floor(((t.liveOnLocal + (useGoals ? t.goalsLocal : 0)) / (t.monthlyCostsLocal + extraCosts)) * 30);

/** Runs a what-if against the twin: 12 months ahead, now vs with the change. */
export function whatIf(s: WhatIf, t: Twin = TWIN): WhatIfResult {
  const kept = 1 - t.taxShare; // tax is owed, so it never counts as money to live on
  const runwayBefore = runwayDays(t);
  const months: WhatIfResult["months"] = [];
  let now = t.liveOnLocal;
  let then = t.liveOnLocal + (s.kind === "stop" && s.useGoals ? t.goalsLocal : 0);
  const monthly = t.monthlyIncomeLocal * (kept - t.goalsShare) - t.monthlyCostsLocal;
  for (let m = 1; m <= 12; m++) {
    now += monthly;
    let change = monthly;
    if (s.kind === "stop" && m <= s.months) change = -t.monthlyCostsLocal;
    if (s.kind === "cost") change = monthly - s.monthlyLocal;
    if (s.kind === "save") change = monthly - t.monthlyIncomeLocal * s.extra;
    if (s.kind === "cut") change = monthly + s.lessLocal;
    if (s.kind === "buy" && m === Math.max(1, s.months)) change = monthly - s.amountLocal;
    then += change;
    months.push({ month: addMonths(t.today, m).slice(0, 7), now: Math.round(now), then: Math.round(then) });
  }
  const tax = { name: "Tax", status: "covered" as const, detail: "Not touched: it’s owed" };

  if (s.kind === "stop") {
    const days = runwayDays(t, 0, s.useGoals);
    const need = s.months * 30;
    const verdict = days >= need * 1.25 ? "fine" : days >= need ? "tight" : "no";
    const out = addDays(t.today, days);
    return {
      verdict,
      headline: verdict === "no" ? `Money runs out around ${dayLabel(out)}` : verdict === "tight" ? "You’d just get through it" : "You’d get through it",
      sentence:
        verdict === "no"
          ? `With no income for ${s.months} months, what you live on lasts ${days} days. ${s.useGoals ? "That already counts your Goals pocket." : "Counting your Goals pocket would add " + (runwayDays(t, 0, true) - days) + " days."}`
          : `With no income for ${s.months} ${s.months === 1 ? "month" : "months"}, what you live on lasts ${days} days, ${days - need} days more than you’d need.`,
      runwayDays: days,
      runwayBefore,
      months,
      checks: [
        { name: "Rent and subscriptions", status: days >= need ? "covered" : "short", detail: days >= need ? "Paid all the way through" : `Covered until ${dayLabel(out)}` },
        tax,
        { name: t.goal.name, status: s.useGoals ? "slips" : "slips", detail: s.useGoals ? "You’d spend what’s saved" : "Stops growing while nothing comes in" },
      ],
    };
  }
  if (s.kind === "cost") {
    const days = runwayDays(t, s.monthlyLocal);
    const left = monthly - s.monthlyLocal;
    const verdict = left > t.monthlyCostsLocal * 0.25 ? "fine" : left > 0 ? "tight" : "no";
    return {
      verdict,
      headline: verdict === "no" ? "That’s more than a month leaves" : verdict === "tight" ? "You can carry it, just" : "You can carry it",
      sentence: `${s.label ? `The ${s.label}` : "It"} takes ${ngnShort(s.monthlyLocal)} a month from Spend. If your income stopped, your money would last ${days} days instead of ${runwayBefore}.`,
      runwayDays: days,
      runwayBefore,
      months,
      checks: [
        { name: "Rent and subscriptions", status: "covered", detail: "Still covered every month" },
        tax,
        { name: t.goal.name, status: verdict === "no" ? "slips" : "on-track", detail: verdict === "no" ? "Would stop growing" : `Still on track for ${dayLabel(t.goal.date)}` },
      ],
    };
  }
  if (s.kind === "save") {
    const perMonthNow = t.monthlyIncomeLocal * t.goalsShare;
    const perMonthThen = t.monthlyIncomeLocal * (t.goalsShare + s.extra);
    const daysNow = Math.ceil((t.goal.leftLocal / perMonthNow) * 30);
    const daysThen = Math.ceil((t.goal.leftLocal / perMonthThen) * 30);
    const date = addDays(t.today, daysThen);
    const spendLess = t.monthlyIncomeLocal * s.extra;
    return {
      verdict: monthly - spendLess > 0 ? "fine" : "tight",
      headline: `${t.goal.name} by ${dayLabel(date)}`,
      sentence: `Putting ${Math.round(s.extra * 100)}% more of each payment into Goals gets you there ${daysNow - daysThen} days sooner. Spend gets about ${ngnShort(spendLess)} less a month.`,
      runwayDays: runwayBefore,
      runwayBefore,
      months,
      checks: [
        { name: "Rent and subscriptions", status: "covered", detail: "Still covered every month" },
        tax,
        { name: t.goal.name, status: "on-track", detail: `${dayLabel(date)} instead of ${dayLabel(t.goal.date)}` },
      ],
    };
  }
  if (s.kind === "cut") {
    const days = runwayDays(t, -s.lessLocal);
    const cat = s.category.toLowerCase();
    return {
      verdict: "fine",
      headline: `${days - runwayBefore} more ${days - runwayBefore === 1 ? "day" : "days"} of runway`,
      sentence: `Spending ${ngnShort(s.lessLocal)} less on ${cat} a month leaves that much more in Spend, about ${ngnShort(s.lessLocal * 12)} over a year, and stretches your runway from ${runwayBefore} to ${days} days.`,
      runwayDays: days,
      runwayBefore,
      months,
      checks: [
        { name: "Rent and subscriptions", status: "covered", detail: "Still covered every month" },
        tax,
        { name: t.goal.name, status: "on-track", detail: `On track for ${dayLabel(t.goal.date)}, sooner if you move the difference to Goals` },
      ],
    };
  }
  // buy something now: is it in Spend after bills, tax and goals? (the old "Can I afford this?")
  if (s.kind === "buy" && s.months === 0) {
    const left = t.spendLocal - s.amountLocal;
    const what = s.label ? `the ${s.label}` : "it";
    const verdict = left < 0 ? "no" : s.amountLocal <= 400000 ? "fine" : "tight";
    const runwayAfter = Math.max(0, Math.floor(((t.liveOnLocal - Math.min(s.amountLocal, t.spendLocal)) / t.monthlyCostsLocal) * 30));
    return {
      verdict,
      headline: verdict === "no" ? "Not right now" : verdict === "tight" ? "Yes, but your goal slips" : "Yes, you can",
      figure: verdict === "no" ? { label: "You’d be short by", value: -left } : { label: "Left to spend after", value: left },
      sentence:
        verdict === "no"
          ? `That’s ${ngnShort(-left)} more than Spend has. Bills, tax and goals are kept apart, so they stay safe.`
          : verdict === "tight"
            ? `You can buy ${what}, but it takes money your ${t.goal.name.toLowerCase()} goal was going to get this month, so it lands about three weeks later.`
            : `Buy ${what} today and you’ll have ${ngnShort(left)} left to spend. Rent and your subscriptions stay covered.`,
      runwayDays: runwayAfter,
      runwayBefore,
      months,
      checks: [
        { name: "Rent and subscriptions", status: "covered", detail: "Kept apart in Bills, so still covered" },
        tax,
        verdict === "fine"
          ? { name: t.goal.name, status: "on-track", detail: `Still on track for ${dayLabel(t.goal.date)}` }
          : { name: t.goal.name, status: "slips", detail: verdict === "no" ? "Untouched, but you can’t buy it from Spend" : "About three weeks later, mid-March" },
      ],
    };
  }
  // buy something by a date: put a little aside from Spend each month
  const perMonth = s.amountLocal / s.months;
  const room = t.monthlyIncomeLocal * t.spendShare - t.monthlyCostsLocal * 0.45; // what Spend has left a month after everyday spending
  const share = perMonth / room;
  const verdict = share <= 0.7 ? "fine" : share <= 1 ? "tight" : "no";
  const by = addMonths(t.today, s.months);
  return {
    verdict,
    headline: verdict === "no" ? `Not by ${dayLabel(by)}` : verdict === "tight" ? `Yes, by ${dayLabel(by)}, but it’s tight` : `Yes, by ${dayLabel(by)}`,
    sentence:
      verdict === "no"
        ? `You’d need ${ngnShort(perMonth)} a month, more than Spend has left after everyday spending. Give it ${Math.ceil(s.amountLocal / (room * 0.7))} months instead.`
        : `Put ${ngnShort(perMonth)} a month aside from Spend and ${s.label ? `the ${s.label}` : "it"} is yours by ${dayLabel(by)}.`,
    runwayDays: runwayDays(t) - Math.round((s.amountLocal / t.monthlyCostsLocal) * 30),
    runwayBefore,
    months,
    checks: [
      { name: "Rent and subscriptions", status: "covered", detail: "Still covered every month" },
      tax,
      { name: t.goal.name, status: verdict === "fine" ? "on-track" : "slips", detail: verdict === "fine" ? `Still on track for ${dayLabel(t.goal.date)}` : "Would grow more slowly" },
    ],
  };
}

/* ------------------------------------------------------------------ Pockets */

/** Saves the order pockets fill in (Spend is always last). The build agent writes it to the pockets program. */
export async function mockSaveFundingOrder(order: FundedPocket[], opts: { fail?: boolean } = {}): Promise<{ ok: true; order: FundedPocket[] } | { ok: false; reason: string }> {
  await wait(700);
  if (opts.fail) return { ok: false, reason: "We couldn’t save the new order. Your old order still applies." };
  return { ok: true, order };
}

/* -------------------------------------------------------------------- Split */

/** How every payment is split: each pocket's share (Spend gets what's left) and the order they fill. */
export type SplitPage = {
  currency: CurrencyCode;
  rate: number;
  shares: Record<PocketKind, number>;
  order: FundedPocket[];
  last: { usdc: number; from: string; at: string };
};

export async function getSplit(opts: { state?: HomeState } = {}): Promise<SplitPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your split just now.");
  const shares = Object.fromEntries(HOME_READY.pockets.map((p) => [p.kind, p.sharePercent])) as Record<PocketKind, number>;
  return { currency: "NGN", rate: HOME_READY.rate.usdcToLocal, shares, order: [...HOME_READY.profile.fundingOrder], last: { usdc: 500, from: "Halden Studio", at: "2026-12-06" } };
}

/** Saves every pocket's share at once. Spend is always whatever is left. */
export async function mockSaveSplit(shares: Record<PocketKind, number>, opts: { fail?: boolean } = {}): Promise<{ ok: true; shares: Record<PocketKind, number> } | { ok: false; reason: string }> {
  await wait(800);
  if (opts.fail) return { ok: false, reason: "We couldn’t change your split. Your old split still applies." };
  return { ok: true, shares };
}

/* ----------------------------------------------------------------------- Me */

export type MePage = {
  user: SessionUser;
  profile: Profile;
  /** the user's own Solana wallet (non-custodial: Pawket can never move this money) */
  wallet: string;
  network: "devnet";
  joined: string;
  rate?: HomeSummary["rate"];
};

/** Profile and settings. state "error" = the request fails. */
export async function getMe(opts: { state?: HomeState } = {}): Promise<MePage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your profile just now.");
  return {
    user: mockSession.get(),
    profile: { ...HOME_READY.profile, fundingOrder: [...HOME_READY.profile.fundingOrder] },
    wallet: MY_WALLET,
    network: "devnet",
    joined: "2026-10-02",
    rate: HOME_READY.rate,
  };
}

/** Changes the country (which sets the tax rules and the currency amounts show in). */
export async function mockSaveCountry(code: CountryCode, opts: { fail?: boolean } = {}): Promise<{ ok: true; country: CountryOption } | { ok: false; reason: string }> {
  await wait(700);
  if (opts.fail) return { ok: false, reason: "We couldn’t change your country. Nothing changed." };
  return { ok: true, country: COUNTRIES.find((c) => c.code === code)! };
}

/** Ends the session on this device. The wallet and its money stay where they are. */
export async function mockSignOut(): Promise<void> {
  await wait(500);
  try {
    sessionStorage.removeItem("pawket-session");
  } catch {}
}

/* -------------------------------------------------------------------- Bills */

export type BillsPage = {
  currency: CurrencyCode;
  rate: HomeSummary["rate"];
  /** What the Bills pocket holds now */
  setAsideLocal: number;
  /** Everything due this calendar month (incl. this month's share of yearly bills) */
  dueThisMonthLocal: number;
  shortLocal: number;
  bills: Bill[];
};

const usd = (n: number) => Math.round(n * NGN_RATE * 100) / 100;

const BILLS: Bill[] = [
  { id: "bill_internet", kind: "bill", name: "Internet", amount: 28000, currency: "NGN", repeat: "monthly", dueDate: "2026-12-09", daysUntil: 3, priority: 1, reservedUsdc: 17.37, neededUsdc: 17.37, status: "covered" },
  { id: "bill_power", kind: "bill", name: "Electricity", amount: 30000, currency: "NGN", repeat: "monthly", dueDate: "2026-12-15", daysUntil: 9, priority: 1, reservedUsdc: 18.61, neededUsdc: 18.61, status: "covered" },
  { id: "bill_phone", kind: "bill", name: "Phone", amount: 8500, currency: "NGN", repeat: "monthly", dueDate: "2026-12-20", daysUntil: 14, priority: 2, reservedUsdc: 5.27, neededUsdc: 5.27, status: "covered" },
  { id: "sub_figma", kind: "subscription", name: "Figma", amount: 15, currency: "USD", repeat: "monthly", dueDate: "2026-12-12", daysUntil: 6, priority: 1, reservedUsdc: 15, neededUsdc: 15, status: "covered", priceChange: { from: 12, to: 15, since: "2026-11-12" }, payWithCard: true },
  { id: "sub_chatgpt", kind: "subscription", name: "ChatGPT Plus", amount: 20, currency: "USD", repeat: "monthly", dueDate: "2026-12-14", daysUntil: 8, priority: 1, reservedUsdc: 20, neededUsdc: 20, status: "covered", payWithCard: true },
  { id: "sub_vercel", kind: "subscription", name: "Vercel Pro", amount: 20, currency: "USD", repeat: "monthly", dueDate: "2026-12-18", daysUntil: 12, priority: 2, reservedUsdc: 20, neededUsdc: 20, status: "covered" },
  { id: "bill_domain", kind: "subscription", name: "Domain renewal", amount: 18, currency: "USD", repeat: "yearly", dueDate: "2026-12-20", daysUntil: 14, priority: 2, reservedUsdc: 10, neededUsdc: 18, status: "short", shortByLocal: usd(8) },
  { id: "bill_rent", kind: "bill", name: "Rent", amount: 3600000, currency: "NGN", repeat: "yearly", dueDate: "2027-03-01", daysUntil: 85, priority: 1, reservedUsdc: 744.23, neededUsdc: 2232.66, status: "covered", monthlyShareLocal: 300000, savedLocal: 1200000 },
  { id: "sub_notion", kind: "subscription", name: "Notion", amount: 96, currency: "USD", repeat: "yearly", dueDate: "2027-04-02", daysUntil: 117, priority: 3, reservedUsdc: 64, neededUsdc: 96, status: "covered", monthlyShareLocal: usd(8), savedLocal: usd(64) },
];

export async function getBills(opts: { state?: HomeState } = {}): Promise<BillsPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your bills just now.");
  const bills = opts.state === "new" ? [] : BILLS;
  const local = (b: Bill) => (b.currency === "USD" ? usd(b.amount) : b.amount);
  const thisMonth = bills.reduce((a, b) => a + (b.repeat === "yearly" && (b.daysUntil ?? 0) > 31 ? (b.monthlyShareLocal ?? 0) : local(b)), 0);
  return {
    currency: "NGN",
    rate: HOME_READY.rate,
    setAsideLocal: opts.state === "new" ? 0 : HOME_READY.pockets[0].localValue,
    dueThisMonthLocal: Math.round(thisMonth * 100) / 100,
    shortLocal: bills.reduce((a, b) => a + (b.shortByLocal ?? 0), 0),
    bills,
  };
}

export type BillInput = Pick<Bill, "name" | "amount" | "currency" | "repeat" | "dueDate" | "priority" | "kind" | "payWithCard"> & { id?: string };

/** Adds or updates a bill. The build agent writes it to the ledger and updates the Bills target on chain. */
export async function mockSaveBill(input: BillInput, opts: { fail?: boolean } = {}): Promise<{ ok: true; bill: Bill } | { ok: false; reason: string }> {
  await wait(700);
  if (opts.fail) return { ok: false, reason: "We couldn’t save this bill. Nothing changed." };
  const days = Math.max(0, Math.round((new Date(`${input.dueDate}T12:00:00Z`).getTime() - new Date("2026-12-06T12:00:00Z").getTime()) / 86400000));
  const usdcAmount = input.currency === "USD" ? input.amount : input.amount / NGN_RATE;
  const localAmount = input.currency === "USD" ? usd(input.amount) : input.amount;
  const bill: Bill = {
    ...input,
    id: input.id ?? `bill_${Date.now()}`,
    daysUntil: days,
    reservedUsdc: 0,
    neededUsdc: Math.round(usdcAmount * 100) / 100,
    status: "covered",
    monthlyShareLocal: input.repeat === "yearly" ? Math.round((localAmount / 12) * 100) / 100 : undefined,
  };
  return { ok: true, bill };
}

/** Marks a bill paid; the next due date moves on by one cycle (a one-off stays where it is). */
export async function mockMarkBillPaid(
  bill: Pick<Bill, "id" | "dueDate" | "repeat">,
  opts: { fail?: boolean } = {},
): Promise<{ ok: true; id: string; nextDueDate: string } | { ok: false; reason: string }> {
  await wait(500);
  if (opts.fail) return { ok: false, reason: "We couldn’t mark it paid. Try again." };
  const d = new Date(`${bill.dueDate}T12:00:00Z`);
  if (bill.repeat === "monthly") d.setUTCMonth(d.getUTCMonth() + 1);
  if (bill.repeat === "yearly") d.setUTCFullYear(d.getUTCFullYear() + 1);
  return { ok: true, id: bill.id, nextDueDate: d.toISOString().slice(0, 10) };
}

/* -------------------------------------------------------------------- Goals */

export type GoalsPage = {
  currency: CurrencyCode;
  rate: HomeSummary["rate"];
  /** The Goals pocket */
  savedUsdc: number;
  savedLocal: number;
  /** Share of each payment that goes to Goals */
  sharePercent: number;
  /** What Spend holds now: money can move from there into a goal */
  spendLocal: number;
  goals: Goal[];
  /** Goals already reached (their money has gone to Spend) */
  reached: Goal[];
};

type GoalRaw = Pick<Goal, "id" | "name" | "icon" | "targetLocal" | "currency" | "dueDate" | "startDate" | "coveredUsdc" | "rateAlert" | "reachedAt" | "behindByLocal" | "lock">;

const TODAY = "2026-12-06";
const dayGap = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86400000);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Works out a goal's display fields from what is stored. */
function deriveGoal(g: GoalRaw): Goal {
  const coveredLocal = r2(g.coveredUsdc * NGN_RATE);
  const shortfallLocal = Math.max(0, r2(g.targetLocal - coveredLocal));
  const days = Math.max(0, dayGap(TODAY, g.dueDate));
  const months = days / 30.44;
  const reached = !!g.reachedAt || shortfallLocal === 0;
  return {
    ...g,
    coveredLocal,
    shortfallLocal,
    usdcToClose: r2(shortfallLocal / NGN_RATE),
    // whole naira: what to put aside, not an accounting figure
    monthlyLocal: reached ? 0 : Math.ceil(shortfallLocal / Math.max(1, months)),
    weeksLeft: Math.floor(days / 7),
    status: reached ? "reached" : g.behindByLocal ? "behind" : "on-track",
  };
}

const GOALS: GoalRaw[] = [
  {
    id: "goal_laptop",
    name: "New laptop",
    icon: "laptop",
    targetLocal: 1500000,
    currency: "NGN",
    dueDate: "2027-02-28",
    startDate: "2026-09-01",
    coveredUsdc: 434,
    lock: "flexible",
    behindByLocal: 12000,
    // 434 USDC at 1,640.05 was worth 12,000 more than at 1,612.40
    rateAlert: { fromRate: 1640.05, toRate: NGN_RATE, since: "2026-11-29", lostLocal: 12000 },
  },
  { id: "goal_mum", name: "Mum’s 60th", icon: "gift", targetLocal: 200000, currency: "NGN", dueDate: "2027-01-18", startDate: "2026-10-15", coveredUsdc: 56, lock: "vault" },
  { id: "goal_accra", name: "Trip to Accra", icon: "plane", targetLocal: 450000, currency: "NGN", dueDate: "2027-06-12", startDate: "2026-11-20", coveredUsdc: 30, lock: "flexible" },
];
const REACHED: GoalRaw[] = [
  { id: "goal_headphones", name: "Headphones", icon: "spark", targetLocal: 180000, currency: "NGN", dueDate: "2026-11-30", startDate: "2026-08-10", coveredUsdc: 0, reachedAt: "2026-11-14", lock: "flexible" },
];

export async function getGoals(opts: { state?: HomeState } = {}): Promise<GoalsPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your goals just now.");
  const goals = opts.state === "new" ? [] : GOALS.map(deriveGoal);
  const savedUsdc = goals.reduce((a, g) => a + g.coveredUsdc, 0);
  return {
    currency: "NGN",
    rate: HOME_READY.rate,
    savedUsdc,
    savedLocal: r2(savedUsdc * NGN_RATE),
    sharePercent: 10,
    spendLocal: HOME_READY.availableLocal,
    goals,
    reached: opts.state === "new" ? [] : REACHED.map(deriveGoal),
  };
}

export type GoalInput = { id?: string; name: string; icon: GoalIcon; targetLocal: number; dueDate: string; coveredUsdc?: number; lock?: Goal["lock"] };

/** Adds or edits a goal. The build agent writes it to the ledger and updates the Goals target on chain. */
export async function mockSaveGoal(input: GoalInput, opts: { fail?: boolean } = {}): Promise<{ ok: true; goal: Goal } | { ok: false; reason: string }> {
  await wait(700);
  if (opts.fail) return { ok: false, reason: "We couldn’t save this goal. Nothing changed." };
  const old = GOALS.find((g) => g.id === input.id);
  const goal = deriveGoal({
    id: input.id ?? `goal_${Date.now()}`,
    name: input.name,
    icon: input.icon,
    targetLocal: input.targetLocal,
    currency: "NGN",
    dueDate: input.dueDate,
    startDate: old?.startDate ?? TODAY,
    coveredUsdc: input.coveredUsdc ?? old?.coveredUsdc ?? 0,
    behindByLocal: old?.behindByLocal,
    rateAlert: old?.rateAlert,
    lock: input.lock ?? old?.lock ?? "flexible",
  });
  return { ok: true, goal };
}

/** Moves money from Spend into a goal, inside the user's own wallet (Spend pocket to Goals pocket).
 *  Catching up (moving at least what it is behind by) clears the rate alert. */
export async function mockMoveToGoal(
  goal: Goal,
  amountLocal: number,
  opts: { fail?: boolean } = {},
): Promise<{ ok: true; goal: Goal; spendLocal: number } | { ok: false; reason: string }> {
  await wait(900);
  if (opts.fail) return { ok: false, reason: "The move didn’t go through. Your money is where it was." };
  if (amountLocal > HOME_READY.availableLocal) return { ok: false, reason: "That’s more than you have in Spend." };
  const behind = Math.max(0, (goal.behindByLocal ?? 0) - amountLocal);
  const next = deriveGoal({
    ...goal,
    coveredUsdc: Math.round((goal.coveredUsdc + amountLocal / NGN_RATE) * 1e6) / 1e6, // USDC has 6 decimals
    behindByLocal: behind || undefined,
    rateAlert: behind ? goal.rateAlert : undefined,
  });
  return { ok: true, goal: next.status === "reached" ? { ...next, reachedAt: TODAY } : next, spendLocal: r2(HOME_READY.availableLocal - amountLocal) };
}

/** Deletes a goal; what it held goes back to Spend. */
export async function mockDeleteGoal(goal: Pick<Goal, "id">, opts: { fail?: boolean } = {}): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  await wait(600);
  if (opts.fail) return { ok: false, reason: "We couldn’t delete it. Try again." };
  return { ok: true, id: goal.id };
}

/** What a goal would ask for, before it is saved (the form's preview line). */
export function goalPlan(targetLocal: number, dueDate: string, coveredUsdc = 0): Pick<Goal, "monthlyLocal" | "usdcToClose" | "shortfallLocal" | "weeksLeft"> {
  const g = deriveGoal({ id: "preview", name: "", icon: "spark", targetLocal, currency: "NGN", dueDate, startDate: TODAY, coveredUsdc, lock: "flexible" });
  return { monthlyLocal: g.monthlyLocal, usdcToClose: g.usdcToClose, shortfallLocal: g.shortfallLocal, weeksLeft: g.weeksLeft };
}

/* ----------------------------------------------------------------- Activity */

/** One movement of money. "move" = between your own pockets (nothing leaves your wallet). */
export type Transaction = Omit<ActivityItem, "direction"> & {
  direction: "in" | "out" | "move";
  /** CoinGecko USDC price in local currency when it happened */
  rateAtTime: number;
  /** CoinGecko had no price for that hour, so `rateAtTime` is today's rate */
  rateIsToday?: true;
  /** Money out and moves: the pocket it came from. Moves: `to` is where it went. */
  pocket?: PocketKind;
  to?: PocketKind;
  /** Money in: USDC that went to each pocket, in the funding order */
  split?: Partial<Record<PocketKind, number>>;
  invoiceId?: string;
  /** Short wallet address of the other side, when there is one */
  wallet?: string;
  /** Money in straight to the address (no invoice): not split until the user says what it is */
  unsorted?: boolean;
  /** what the user said it was, once sorted */
  sortedAs?: ArrivalKind;
  /** Money in from the owner's own wallet: shown as a row, never counted as money that came in */
  own?: true;
  /** how money without an invoice came in: the permanent pay link (any chain, via CCTP) or the address */
  via?: "link" | "address";
  /** what the payer wrote on the pay link */
  payerNote?: string;
  /** the chain it was paid from, when it came over with CCTP */
  fromChain?: string;
};

/** What a payment straight to the address was (Caracal's "Money arrived" sorting). */
export type ArrivalKind = "work" | "own" | "refund" | "other";

export type ActivityPage = {
  currency: CurrencyCode;
  rate: HomeSummary["rate"];
  month: {
    label: string;
    inUsdc: number;
    inLocal: number;
    outUsdc: number;
    outLocal: number;
    /** came in minus went out, at today's rate */
    keptUsdc: number;
    keptLocal: number;
    /** kept this month vs last month, as a percentage (positive = better) */
    keptChangePercent: number | null;
    lastMonthLabel: string;
  };
  items: Transaction[];
  /** Where older items start (pass to the "See more" read); absent or null when every item is here. */
  next?: string | null;
};

const tx = (id: string) => `https://explorer.solana.com/tx/${id}?cluster=devnet`;
const at = (usdc: number, rate: number) => r2(usdc * rate);

const ACTIVITY: Transaction[] = [
  { id: "act_22", direction: "in", counterparty: "Someone on Base", detail: "Through your pay link", at: "2026-12-06T13:20:00Z", amountUsdc: 80, rateAtTime: 1612.4, localAtTime: at(80, 1612.4), rateSource: "CoinGecko", wallet: "0x9b1E...44aF", unsorted: true, via: "link", payerNote: "Logo tweaks, thanks!", fromChain: "Base", txUrl: tx("6pTw2kRq8nXb3vLc9pYs4dZa1hGf7eJu5oWi") },
  { id: "act_21", direction: "in", counterparty: "An address Pawket doesn’t know", detail: "Sent straight to your address", via: "address", at: "2026-12-06T11:02:00Z", amountUsdc: 120, rateAtTime: 1612.4, localAtTime: at(120, 1612.4), rateSource: "CoinGecko", wallet: "9fQk...Wd3E", unsorted: true, txUrl: tx("5nRw8kTq3mXb7vLc2pYs9dZa4hGf1eJu6oQi") },
  { id: "act_19", direction: "in", counterparty: "Halden Studio", detail: "Invoice INV-0012", invoiceId: "INV-0012", at: "2026-12-06T09:14:00Z", amountUsdc: 500, rateAtTime: 1612.4, localAtTime: 806200, rateSource: "CoinGecko", wallet: "Hx7q...9Lm2", split: { bills: 260, tax: 75, spend: 165 }, txUrl: tx("4hQx9pVd2mLwB7sN3kRf8tYc6zGa1eJu5oPn") },
  { id: "act_20", direction: "out", counterparty: "Tunde Bakare", detail: "Sent from Spend", at: "2026-12-04T18:22:00Z", amountUsdc: 40, rateAtTime: 1610.4, localAtTime: at(40, 1610.4), rateSource: "CoinGecko", pocket: "spend", wallet: "Tb4k...2Qw8", txUrl: tx("7tBq2kXn5wRm9vLc3pYs8dZa1hGf6eJu4oMi") },
  { id: "act_18", direction: "in", counterparty: "Northbeam Ltd", detail: "Invoice INV-0010", invoiceId: "INV-0010", at: "2026-12-02T15:40:00Z", amountUsdc: 650, rateAtTime: 1609.9, localAtTime: 1046435, rateSource: "CoinGecko", wallet: "Nb2w...7Kp4", split: { bills: 260, tax: 97.5, goals: 65, buffer: 32.5, spend: 195 }, txUrl: tx("2kZt7wQe4rYb9nVc1mXs6pLd3hGf8jUa5oTi") },
  { id: "act_17", direction: "out", counterparty: "Spectranet", detail: "Internet bill, from Bills", at: "2026-12-01T08:00:00Z", amountUsdc: 17.37, rateAtTime: 1612, localAtTime: 28000, rateSource: "CoinGecko", pocket: "bills", wallet: "Sp9t...4Ne1", txUrl: tx("5nRc2xTb8vKq4mZw7jYd1sLp9hFa3eGu6oVi") },
  { id: "act_16", direction: "in", counterparty: "Kola & Co", detail: "Invoice INV-0009", invoiceId: "INV-0009", at: "2026-11-24T11:05:00Z", amountUsdc: 640, rateAtTime: 1602, localAtTime: 1025280, rateSource: "CoinGecko", wallet: "Kc5m...8Rz3", split: { bills: 256, tax: 96, goals: 64, buffer: 32, spend: 192 }, txUrl: tx("3pLw6yRf1nTc8kVb4mQz7sXd2hJa9eGu5oKi") },
  { id: "act_14", direction: "move", counterparty: "Mum’s 60th", detail: "From Spend into a goal", at: "2026-11-20T19:02:00Z", amountUsdc: 12, rateAtTime: 1604.2, localAtTime: at(12, 1604.2), rateSource: "CoinGecko", pocket: "spend", to: "goals", txUrl: tx("8wKd4mQz1nVb7tXc2pLs9yRa3hGf5eJu6oTi") },
  { id: "act_13", direction: "out", counterparty: "Vercel", detail: "Subscription, from Bills", at: "2026-11-18T07:30:00Z", amountUsdc: 20, rateAtTime: 1605.1, localAtTime: at(20, 1605.1), rateSource: "CoinGecko", pocket: "bills", wallet: "Vc3x...1Fd7", txUrl: tx("9vMc5nRb2kTw8xLq4pZs1yDa6hGf3eJu7oPi") },
  { id: "act_12", direction: "out", counterparty: "Mum", detail: "Sent from Spend", at: "2026-11-18T12:40:00Z", amountUsdc: 60, rateAtTime: 1605.1, localAtTime: at(60, 1605.1), rateSource: "CoinGecko", pocket: "spend", wallet: "Mo8r...5Tc2", txUrl: tx("1xNb6kRw3mTq9vLc5pYs2dZa7hGf4eJu8oRi") },
  { id: "act_11", direction: "move", counterparty: "Headphones", detail: "Goal reached, moved to Spend", at: "2026-11-14T10:20:00Z", amountUsdc: 112.3, rateAtTime: 1602.8, localAtTime: at(112.3, 1602.8), rateSource: "CoinGecko", pocket: "goals", to: "spend", txUrl: tx("6yPd3kVw8nRq2mXc7tLs4bZa9hGf1eJu5oNi") },
  { id: "act_10", direction: "out", counterparty: "ChatGPT Plus", detail: "Subscription, from Bills", at: "2026-11-14T07:30:00Z", amountUsdc: 20, rateAtTime: 1602.8, localAtTime: at(20, 1602.8), rateSource: "CoinGecko", pocket: "bills", wallet: "Oa1i...6Gp9", txUrl: tx("4zQc8nWb5kRt1mVx9pLs6yDa2hGf7eJu3oWi") },
  { id: "act_15", direction: "out", counterparty: "Figma", detail: "Subscription, from Bills", at: "2026-11-12T07:30:00Z", amountUsdc: 15, rateAtTime: 1612.4, localAtTime: 24186, rateSource: "CoinGecko", pocket: "bills", wallet: "Fg6a...3Mn5", txUrl: tx("6mVb3zWq9pRt2kNc5jXs8yLd1hGf4eTu7oBi") },
  { id: "act_09", direction: "in", counterparty: "Brightwater", detail: "Invoice INV-0008", invoiceId: "INV-0008", at: "2026-11-06T16:10:00Z", amountUsdc: 400, rateAtTime: 1598.6, localAtTime: at(400, 1598.6), rateSource: "CoinGecko", wallet: "Bw4e...0Hs6", split: { bills: 160, tax: 60, goals: 40, buffer: 20, spend: 120 }, txUrl: tx("2aRd7kNw4mTq8vXc1pLs5yZb3hGf9eJu6oCi") },
];

export async function getActivity(opts: { state?: HomeState } = {}): Promise<ActivityPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your activity just now.");
  const items = opts.state === "new" ? [] : ACTIVITY;
  const sum = (month: string, dir: "in" | "out") => items.filter((t) => t.direction === dir && t.at.startsWith(month)).reduce((a, t) => a + t.amountUsdc, 0);
  const inU = sum("2026-12", "in");
  const outU = sum("2026-12", "out");
  const keptU = r2(inU - outU);
  const lastKept = sum("2026-11", "in") - sum("2026-11", "out");
  return {
    currency: "NGN",
    rate: HOME_READY.rate,
    month: {
      label: "December",
      inUsdc: inU,
      inLocal: at(inU, NGN_RATE),
      outUsdc: outU,
      outLocal: at(outU, NGN_RATE),
      keptUsdc: keptU,
      keptLocal: at(keptU, NGN_RATE),
      keptChangePercent: lastKept > 0 && items.length ? Math.round(((keptU - lastKept) / lastKept) * 100) : null,
      lastMonthLabel: "November",
    },
    items,
  };
}

/** The activity as a CSV for an accountant: one row per movement, with the value on the day and its source. */
export function activityCsv(items: Transaction[], currency: CurrencyCode): string {
  const head = ["Date", "Type", "Who", "Detail", "USDC", `Value then (${currency})`, `Rate (${currency} per USDC)`, "Rate source", "Pocket", "Transaction"];
  const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = items.map((t) =>
    [
      t.at.slice(0, 10),
      t.own ? "From your own wallet" : t.direction === "in" ? "Money in" : t.direction === "out" ? "Money out" : "Between pockets",
      t.counterparty,
      t.detail,
      (t.direction === "out" ? -t.amountUsdc : t.amountUsdc).toFixed(2),
      (t.direction === "out" ? -t.localAtTime : t.localAtTime).toFixed(2),
      // the rate as used, unrounded, so amount times rate gives the value beside it
      String(t.rateAtTime),
      t.rateIsToday ? `${t.rateSource}, today's rate: none for that day` : t.rateSource,
      t.direction === "in" ? Object.keys(t.split ?? {}).join(" / ") : `${t.pocket ?? ""}${t.to ? ` to ${t.to}` : ""}`,
      t.txUrl,
    ]
      .map(cell)
      .join(","),
  );
  return [head.map(cell).join(","), ...rows].join("\n");
}

/* ------------------------------------------------------------------ Weather */

export type WeatherKind = "clear" | "rain" | "snow";
export type Weather = { kind: WeatherKind; city: string; tempC: number; source: "Open-Meteo" };

/** The weather for the user's city, for the page's sky and the cat. Mock: clear in Lagos. The build agent uses Open-Meteo (free, no key) with the city from the profile:
 *  NO location permission, city level only, behind a "Show the weather" switch in Settings (on by
 *  default), and "Weather by Open-Meteo" credited in Settings (CC BY 4.0). Codes: rain/drizzle/
 *  thunder = rain, snow = snow, everything else = clear (Joshua, 6 Dec: rain and snow only). */
export async function getWeather(): Promise<Weather> {
  await wait(300);
  return { kind: "clear", city: "Lagos", tempC: 31, source: "Open-Meteo" };
}

/* ----------------------------------------------------------------- Invoices */

/** A regular client's payment Pawket expects this month (expected income calendar). */
export type ExpectedPayment = {
  id: string;
  client: string;
  day: string;
  amountUsdc: number;
  amountLocal: number;
  status: "received" | "invoiced" | "expected";
  /** why Pawket expects it: "Pays around the 24th, 3 months running" */
  basis: string;
  invoiceId?: string;
};

export type InvoicesPage = {
  currency: CurrencyCode;
  rate: HomeSummary["rate"];
  invoices: Invoice[];
  month: string;
  expected: ExpectedPayment[];
};

const payPath = (id: string) => `/pay/${id}`;
const blink = (id: string) => `https://dial.to/?action=solana-action:https://pawket.app/api/actions/pay/${id}&cluster=devnet`;

function makeInvoice(x: Omit<Invoice, "total" | "totalLocal" | "quoteUsdc" | "quoteExpiresAt" | "payLink" | "blinkUrl" | "qrData">): Invoice {
  const total = r2(x.lineItems.reduce((a, l) => a + l.qty * l.unitPrice, 0));
  const usd = x.currency === "USD";
  const quoteUsdc = usd ? total : r2(total / NGN_RATE);
  return {
    ...x,
    total,
    totalLocal: usd ? r2(total * NGN_RATE) : total,
    quoteUsdc,
    quoteExpiresAt: "2026-12-06T14:30:00Z",
    payLink: payPath(x.id),
    blinkUrl: blink(x.id),
    qrData: payPath(x.id),
  };
}

const INVOICES: Invoice[] = [
  makeInvoice({
    id: "INV-0014",
    client: { name: "Lumen Labs", email: "hello@lumenlabs.io" },
    lineItems: [{ label: "Landing page copy", qty: 1, unitPrice: 300 }],
    currency: "USD",
    issuedAt: "2026-12-05",
    dueDate: "2026-12-20",
    status: "draft",
    reminders: true,
  }),
  makeInvoice({
    id: "INV-0013",
    client: { name: "Halden Studio", email: "accounts@haldenstudio.com" },
    lineItems: [
      { label: "Brand refresh, phase 2", qty: 1, unitPrice: 600 },
      { label: "Icon set (24 icons)", qty: 1, unitPrice: 150 },
    ],
    currency: "USD",
    issuedAt: "2026-12-01",
    dueDate: "2026-12-15",
    status: "waiting",
    reminders: true,
    note: "Thanks for the smooth project. Phase 3 kicks off in January.",
  }),
  makeInvoice({
    id: "INV-0011",
    client: { name: "Okoro Foods", email: "ops@okorofoods.ng" },
    lineItems: [
      { label: "Menu design", qty: 1, unitPrice: 330000 },
      { label: "Social media posts", qty: 6, unitPrice: 25000 },
    ],
    currency: "NGN",
    issuedAt: "2026-11-10",
    dueDate: "2026-11-30",
    status: "overdue",
    reminders: true,
    lastReminderAt: "2026-12-03T09:00:00Z",
  }),
  makeInvoice({
    id: "INV-0012",
    client: { name: "Halden Studio", email: "accounts@haldenstudio.com" },
    lineItems: [{ label: "Monthly design retainer, December", qty: 1, unitPrice: 500 }],
    currency: "USD",
    issuedAt: "2026-11-28",
    dueDate: "2026-12-08",
    status: "paid",
    reminders: true,
    paidAt: "2026-12-06T09:14:00Z",
    paymentId: "act_19",
    receivedLocal: 806200,
  }),
  makeInvoice({
    id: "INV-0010",
    client: { name: "Northbeam Ltd", email: "finance@northbeam.co.uk" },
    lineItems: [{ label: "Pitch deck design", qty: 1, unitPrice: 650 }],
    currency: "USD",
    issuedAt: "2026-11-20",
    dueDate: "2026-12-04",
    status: "paid",
    reminders: true,
    paidAt: "2026-12-02T15:40:00Z",
    paymentId: "act_18",
    receivedLocal: 1046435,
  }),
  makeInvoice({
    id: "INV-0009",
    client: { name: "Kola & Co", email: "kola@kolaandco.com" },
    lineItems: [{ label: "Product photos, 32 edits", qty: 32, unitPrice: 20 }],
    currency: "USD",
    issuedAt: "2026-11-14",
    dueDate: "2026-11-28",
    status: "paid",
    reminders: false,
    paidAt: "2026-11-24T11:05:00Z",
    paymentId: "act_16",
    receivedLocal: 1025280,
  }),
  makeInvoice({
    id: "INV-0008",
    client: { name: "Brightwater", email: "team@brightwater.dev" },
    lineItems: [{ label: "App store screenshots", qty: 1, unitPrice: 400 }],
    currency: "USD",
    issuedAt: "2026-10-30",
    dueDate: "2026-11-10",
    status: "paid",
    reminders: true,
    paidAt: "2026-11-06T16:10:00Z",
    paymentId: "act_09",
    receivedLocal: at(400, 1598.6),
  }),
];

const EXPECTED: ExpectedPayment[] = [
  { id: "exp_northbeam", client: "Northbeam Ltd", day: "2026-12-02", amountUsdc: 650, amountLocal: 1046435, status: "received", basis: "Paid on 2 Dec", invoiceId: "INV-0010" },
  { id: "exp_halden", client: "Halden Studio", day: "2026-12-06", amountUsdc: 500, amountLocal: 806200, status: "received", basis: "Retainer, paid on 6 Dec", invoiceId: "INV-0012" },
  { id: "exp_brightwater", client: "Brightwater", day: "2026-12-08", amountUsdc: 400, amountLocal: ng(400), status: "expected", basis: "Pays in the first week, 3 months running" },
  { id: "exp_halden2", client: "Halden Studio", day: "2026-12-15", amountUsdc: 750, amountLocal: ng(750), status: "invoiced", basis: "INV-0013 is due that day", invoiceId: "INV-0013" },
  { id: "exp_kola", client: "Kola & Co", day: "2026-12-24", amountUsdc: 640, amountLocal: ng(640), status: "expected", basis: "Pays around the 24th, 3 months running" },
];

/** Invoices and this month's expected income. state "new" = none yet; "error" = the request fails. */
export async function getInvoices(opts: { state?: HomeState } = {}): Promise<InvoicesPage> {
  await wait(650);
  if (opts.state === "error") throw new Error("We couldn’t load your invoices just now.");
  const none = opts.state === "new";
  return {
    currency: "NGN",
    rate: HOME_READY.rate,
    invoices: none ? [] : INVOICES.map((i) => ({ ...i })),
    month: "2026-12",
    expected: none ? [] : EXPECTED,
  };
}

export type InvoiceInput = {
  id?: string;
  client: { name: string; email: string };
  lineItems: InvoiceLine[];
  currency: CurrencyCode;
  dueDate: string;
  note?: string;
  reminders: boolean;
  /** false = keep as a draft */
  send: boolean;
};

let nextInvoice = 15;

/** Saves an invoice. send: true makes the pay link live and emails the client. */
export async function mockSaveInvoice(input: InvoiceInput, opts: { fail?: boolean } = {}): Promise<{ ok: true; invoice: Invoice } | { ok: false; reason: string }> {
  await wait(1000);
  if (opts.fail) return { ok: false, reason: input.send ? "We couldn’t create the pay link. Nothing was sent." : "We couldn’t save the draft." };
  const id = input.id ?? `INV-${String(nextInvoice++).padStart(4, "0")}`;
  return {
    ok: true,
    invoice: makeInvoice({
      id,
      client: input.client,
      lineItems: input.lineItems,
      currency: input.currency,
      issuedAt: "2026-12-06",
      dueDate: input.dueDate,
      status: input.send ? "waiting" : "draft",
      note: input.note,
      reminders: input.reminders,
    }),
  };
}

/** Emails the client a reminder with the pay link. */
export async function mockSendReminder(id: string, opts: { fail?: boolean } = {}): Promise<{ ok: true; at: string } | { ok: false; reason: string }> {
  await wait(800);
  if (opts.fail) return { ok: false, reason: "The reminder didn’t go out. Try again in a moment." };
  return { ok: true, at: "2026-12-06T14:05:00Z" };
}

/** Cancels an unpaid invoice: the pay link stops working. */
export async function mockCancelInvoice(id: string, opts: { fail?: boolean } = {}): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  await wait(700);
  if (opts.fail) return { ok: false, reason: "We couldn’t cancel the invoice. The pay link still works." };
  return { ok: true, id };
}

/** One invoice, for its edit page. */
export async function getInvoice(id: string): Promise<Invoice | null> {
  await wait(400);
  return INVOICES.find((i) => i.id === id) ?? null;
}

/* ------------------------------------------------------- Money arrived (sorting) */

/** Where a sorted payment goes and whether it counts as income (for tax). */
export const ARRIVAL_INFO: Record<ArrivalKind, { label: string; line: string; income: boolean }> = {
  work: { label: "Payment for my work", line: "Split into your pockets like an invoice, and counted as income.", income: true },
  own: { label: "My own money", line: "From another wallet of yours. Goes to Spend, not counted as income.", income: false },
  refund: { label: "A refund", line: "Money coming back to you. Goes to Spend, not counted as income.", income: false },
  other: { label: "Something else", line: "A gift or anything else. Goes to Spend, not counted as income.", income: false },
};

/** Sorts a payment that came straight to the address. "work" splits it by the funding order. */
export async function mockSortPayment(t: Transaction, kind: ArrivalKind, opts: { fail?: boolean } = {}): Promise<{ ok: true; tx: Transaction } | { ok: false; reason: string }> {
  await wait(900);
  if (opts.fail) return { ok: false, reason: "We couldn’t sort it just now. The money is safe in your wallet." };
  const u = t.amountUsdc;
  const split: Partial<Record<PocketKind, number>> =
    kind === "work" ? { bills: r2(u * 0.4), tax: r2(u * 0.15), goals: r2(u * 0.1), buffer: r2(u * 0.05), spend: r2(u * 0.3) } : { spend: u };
  return {
    ok: true,
    tx: { ...t, unsorted: false, sortedAs: kind, split, detail: kind === "work" ? "Payment for work, no invoice" : ARRIVAL_INFO[kind].label },
  };
}

/* ------------------------------------------------------------- Pay page (public) */

export type PublicInvoiceState = "open" | "paid" | "cancelled" | "missing";
export type PublicInvoice = {
  state: PublicInvoiceState;
  invoice: Invoice | null;
  /** who is asking to be paid (shown to the client: the pay page never leaves them guessing) */
  from: { name: string; city: string; wallet: string };
  quotes: PayQuote[];
  rate: HomeSummary["rate"];
  /** a token in the payer's wallet that looks like one we accept but isn't (scam-token flag) */
  lookalike?: { symbol: string; mint: string; reason: string };
};

/** What a payer would send for a USDC amount, per token (USDC, USDT, SOL on Solana). */
export const payQuotes = (usdcAmount: number): PayQuote[] => PAYER_QUOTES(usdcAmount);
const PAYER_QUOTES = (usdcAmount: number): PayQuote[] => [
  { token: "USDC", payAmount: usdcAmount, networkFee: 0, feeSponsored: true, freelancerReceivesUsdc: usdcAmount, safety: { verdict: "safe", reasons: ["Circle’s USDC, the verified mint", "CoinGecko price $1.00"] }, expiresAt: "2026-12-06T14:30:00Z" },
  { token: "USDT", payAmount: r2(usdcAmount * 1.0004), networkFee: 0, feeSponsored: true, freelancerReceivesUsdc: usdcAmount, safety: { verdict: "safe", reasons: ["Tether’s USDT, the verified mint", "Swapped to USDC on the way, at the CoinGecko price"] }, expiresAt: "2026-12-06T14:30:00Z" },
  { token: "SOL", payAmount: Math.round((usdcAmount / 228.4) * 1.005 * 10000) / 10000, networkFee: 0, feeSponsored: true, freelancerReceivesUsdc: usdcAmount, safety: { verdict: "caution", reasons: ["SOL’s price moves, so the amount is fixed for 10 minutes", "Up to 0.5% extra covers the swap; anything unused comes back"] }, expiresAt: "2026-12-06T14:15:00Z" },
];

/** The invoice a client opens from a pay link. ?state= previews: paid, cancelled, missing, scam (a lookalike token in the payer's wallet). */
export async function getPublicInvoice(id: string, opts: { state?: string } = {}): Promise<PublicInvoice> {
  await wait(700);
  const inv = INVOICES.find((i) => i.id === id) ?? null;
  const from = { name: "Ada Okafor", city: "Lagos", wallet: "7xKp...pM2kD" };
  let state: PublicInvoiceState = !inv ? "missing" : inv.status === "paid" ? "paid" : inv.status === "cancelled" ? "cancelled" : inv.status === "draft" ? "missing" : "open";
  if (opts.state === "paid" || opts.state === "cancelled" || opts.state === "missing") state = opts.state;
  return {
    state,
    invoice: inv,
    from,
    quotes: inv ? PAYER_QUOTES(inv.quoteUsdc) : [],
    rate: HOME_READY.rate,
    lookalike: opts.state === "scam" ? { symbol: "USDC", mint: "UsDCx...k91P", reason: "Same name as USDC, but not Circle’s token: no CoinGecko listing and no real price." } : undefined,
  };
}

export type PayResult = { ok: true; txUrl: string; paidAt: string } | { ok: false; reason: string; cancelled?: boolean };

/** Chains a client can pay USDC from: Circle's CCTP burns it there and mints it on Solana (Joshua, 6 Dec). */
// CCTP V2 chains a payer can send USDC from. The first six show as quick picks, the rest behind
// "More chains". The build agent reads Circle's live list of supported chains instead of this one.
export const CCTP_CHAINS = ["Ethereum", "Base", "Arbitrum", "Optimism", "Avalanche", "Polygon", "Linea", "Unichain", "Sonic", "World Chain", "Sei", "Codex"] as const;
export type CctpChain = (typeof CCTP_CHAINS)[number];

/** The client pays from their own wallet: a Solana token, or USDC from another chain over CCTP.
 *  fail = network error, reject = they cancelled in their wallet. */
export async function mockPayInvoice(id: string, token: PayToken | { cctp: CctpChain }, opts: { fail?: boolean; reject?: boolean } = {}): Promise<PayResult> {
  await wait(1800);
  if (opts.reject) return { ok: false, cancelled: true, reason: "Payment not sent. Nothing left your wallet." };
  if (opts.fail) return { ok: false, reason: "The network didn’t answer, so nothing was sent. Try again in a moment." };
  return { ok: true, txUrl: tx("3uYw9kPq2nXb8vLc5pRs1dZa7hGf4eJu6oTi"), paidAt: "2026-12-06T14:05:00Z" };
}

/* --------------------------------------------------------- the permanent pay link */

export type PayLinkPage = { state: "open" | "missing"; handle: string; from: { name: string; city: string; wallet: string }; rate: HomeSummary["rate"] };

/** The page behind pawket.app/pay/<handle>: anyone can send any amount, from any supported chain. */
export async function getPayLink(handle: string): Promise<PayLinkPage> {
  await wait(600);
  const from = { name: "Ada Okafor", city: "Lagos", wallet: "7xKp...pM2kD" };
  return { state: handle.toLowerCase() === MY_HANDLE ? "open" : "missing", handle, from, rate: HOME_READY.rate };
}

/* --------------------------------------------------------------------- Escrow */
// Buying and selling between people, like Binance P2P (Joshua, 6 Dec): the buyer's money is locked by a
// program on Solana (never by Pawket or the seller), the seller hands over the item, the buyer confirms
// and the money goes to the seller. No invoice. Locked for the hackathon (lib/features.ts "escrow").

export type DealStatus = "awaiting_payment" | "locked" | "delivered" | "released" | "disputed" | "cancelled";
export type Deal = {
  id: string;
  role: "buying" | "selling";
  other: { name: string; handle: string };
  item: string;
  detail?: string;
  priceUsdc: number;
  priceLocal: number;
  status: DealStatus;
  createdAt: string;
  lockedAt?: string;
  deliveredAt?: string;
  /** released to the seller automatically on this day unless the buyer raises a problem */
  releaseBy?: string;
  releasedAt?: string;
  autoReleaseDays: number;
  /** the escrow program account holding the money */
  vault: string;
};
export type EscrowPage = { currency: CurrencyCode; rate: HomeSummary["rate"]; deals: Deal[] };

const DEALS: Deal[] = [
  { id: "DL-0007", role: "selling", other: { name: "Chidi Eze", handle: "chidi" }, item: "MacBook Air M2, 256GB", detail: "Meeting in Yaba on Tuesday", priceUsdc: 650, priceLocal: ng(650), status: "locked", createdAt: "2026-12-05T10:00:00Z", lockedAt: "2026-12-05T10:42:00Z", autoReleaseDays: 3, vault: "8Jk2...Esc7" },
  { id: "DL-0006", role: "buying", other: { name: "Tola Adeyemi", handle: "tola" }, item: "Sony WH-1000XM5 headphones", detail: "Sent by GIG Logistics", priceUsdc: 210, priceLocal: ng(210), status: "delivered", createdAt: "2026-12-01T09:00:00Z", lockedAt: "2026-12-01T09:20:00Z", deliveredAt: "2026-12-05T16:00:00Z", releaseBy: "2026-12-08", autoReleaseDays: 3, vault: "3Wq9...Esc2" },
  { id: "DL-0005", role: "buying", other: { name: "Kemi Bello", handle: "kemi" }, item: "Two concert tickets", priceUsdc: 90, priceLocal: ng(90), status: "awaiting_payment", createdAt: "2026-12-06T08:30:00Z", autoReleaseDays: 1, vault: "5Lm1...Esc4" },
  { id: "DL-0004", role: "selling", other: { name: "Ifeanyi Obi", handle: "ifeanyi" }, item: "iPhone 13, 128GB", priceUsdc: 480, priceLocal: at(480, 1598.6), status: "released", createdAt: "2026-11-24T12:00:00Z", lockedAt: "2026-11-24T12:10:00Z", deliveredAt: "2026-11-26T15:00:00Z", releasedAt: "2026-11-27T09:05:00Z", autoReleaseDays: 3, vault: "9Pa4...Esc1" },
  { id: "DL-0003", role: "buying", other: { name: "Seyi Lawal", handle: "seyi" }, item: "Canon 50mm lens", detail: "Arrived scratched; refund asked", priceUsdc: 140, priceLocal: ng(140), status: "disputed", createdAt: "2026-11-28T11:00:00Z", lockedAt: "2026-11-28T11:05:00Z", deliveredAt: "2026-12-03T13:00:00Z", autoReleaseDays: 3, vault: "2Hd8...Esc9" },
];

/** Escrow deals. state "new" = none yet; "error" = the request fails. */
export async function getEscrow(opts: { state?: HomeState } = {}): Promise<EscrowPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your deals just now.");
  return { currency: "NGN", rate: HOME_READY.rate, deals: opts.state === "new" ? [] : DEALS };
}

/* -------------------------------------------------------------------- Send */

export type SendResult = { ok: true; txUrl: string; at: string } | { ok: false; reason: string };

/** Sends USDC from the Spend pocket to a wallet: on Solana, or to another chain through CCTP. */
export async function mockSendMoney(to: { address: string; chain: "Solana" | CctpChain }, amountUsdc: number, opts: { fail?: boolean } = {}): Promise<SendResult> {
  await wait(1400);
  if (opts.fail) return { ok: false, reason: "The network didn’t answer, so nothing was sent. Try again in a moment." };
  return { ok: true, txUrl: tx("8vTq1kWn6mRb3vLc7pYs2dZa9hGf5eJu4oNi"), at: "2026-12-06T15:30:00Z" };
}

/** The Send page: what can go out (Spend only), this month's sends, and people sent to before. */
export type SendRecent = { id: string; name: string; address: string; chain: "Solana" | CctpChain; amountUsdc: number; at: string };
export type SendPage = {
  currency: CurrencyCode;
  rate: number;
  spendUsdc: number;
  spendLocal: number;
  sentThisMonthUsdc: number;
  sendsThisMonth: number;
  recent: SendRecent[];
};

export async function getSendPage(opts: { state?: HomeState } = {}): Promise<SendPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your Spend pocket just now.");
  const rate = HOME_READY.rate.usdcToLocal;
  const spendUsdc = opts.state === "new" ? 0 : Math.round((HOME_READY.availableLocal / rate) * 100) / 100;
  return {
    currency: "NGN",
    rate,
    spendUsdc,
    spendLocal: opts.state === "new" ? 0 : HOME_READY.availableLocal,
    sentThisMonthUsdc: opts.state === "new" ? 0 : 65,
    sendsThisMonth: opts.state === "new" ? 0 : 2,
    recent:
      opts.state === "new"
        ? []
        : [
            { id: "snd_3", name: "Tunde Bakare", address: "Tb4kQ9mXv2Lr7Nc5Hs3Jd8Wf1Pz6Ga2Qw8", chain: "Solana", amountUsdc: 40, at: "2026-12-04T18:22:00Z" },
            { id: "snd_2", name: "Kemi Adeyemi", address: "0x7a3f9c21b4e85d06f1a2c39e4b7d8f0123456789", chain: "Base", amountUsdc: 25, at: "2026-12-02T11:05:00Z" },
            { id: "snd_1", name: "Chidi’s Phantom", address: "Ch7dPq3Vx9Lm2Nr5Ks8Jw4Tf6Bz1Ya3Hn9", chain: "Solana", amountUsdc: 120, at: "2026-11-21T09:40:00Z" },
          ],
  };
}

/* ----------------------------------------------------------------------- Card */
// The Pawket card (FRONTEND_SCOPE, LOCKED for the hackathon): a debit card issued by a licensed partner.
// Bills and subscriptions charge it and the money comes out of the Bills pocket; everyday spending comes
// out of Spend; Tax and Goals are never touched. The partner turns USDC into the card's currency at the
// moment you pay. Pawket never holds the money. Sample numbers only.

export type CardCharge = { id: string; what: string; at: string; local: number; currency: CurrencyCode | "USD"; amount: number; from: "bills" | "spend" };
export type CardPage = {
  currency: CurrencyCode;
  rate: number;
  last4: string;
  name: string;
  frozen: boolean;
  online: boolean;
  monthlyLimitLocal: number;
  spentThisMonthLocal: number;
  subscriptions: { id: string; name: string; amount: number; currency: CurrencyCode | "USD"; next: string }[];
  recent: CardCharge[];
};

export async function getCard(opts: { state?: HomeState } = {}): Promise<CardPage> {
  await wait(550);
  if (opts.state === "error") throw new Error("We couldn’t load your card just now.");
  return {
    currency: "NGN",
    rate: 1612.4,
    last4: "4821",
    name: "Ada Okafor",
    frozen: false,
    online: true,
    monthlyLimitLocal: 300000,
    spentThisMonthLocal: 96500,
    subscriptions: [
      { id: "sub_figma", name: "Figma", amount: 15, currency: "USD", next: "2026-12-12" },
      { id: "sub_chatgpt", name: "ChatGPT Plus", amount: 20, currency: "USD", next: "2026-12-14" },
      { id: "sub_vercel", name: "Vercel Pro", amount: 20, currency: "USD", next: "2026-12-18" },
      { id: "bill_internet", name: "Internet", amount: 28000, currency: "NGN", next: "2026-12-09" },
    ],
    recent: [
      { id: "cc_1", what: "Shoprite", at: "2026-12-06", local: 38500, currency: "NGN", amount: 38500, from: "spend" },
      { id: "cc_2", what: "Bolt", at: "2026-12-05", local: 3400, currency: "NGN", amount: 3400, from: "spend" },
      { id: "cc_3", what: "Internet", at: "2026-12-01", local: 28000, currency: "NGN", amount: 28000, from: "bills" },
      { id: "cc_4", what: "Figma", at: "2026-11-12", local: 24186, currency: "USD", amount: 15, from: "bills" },
    ],
  };
}

/* ---------------------------------------------------------------------- Debts */
// Debt management (FRONTEND_SCOPE, LOCKED for the hackathon): what you owe, a plan to clear it a bit at a
// time, the debt-free date, and what paying a little more would change. Sample numbers only.

export type Debt = {
  id: string;
  name: string;
  to: string;
  kind: "loan" | "person" | "instalments";
  totalLocal: number;
  leftLocal: number;
  monthlyLocal: number;
  monthlyRate: number; // interest per month on what's left, 0 for none
  nextDue: string | null;
};
export type DebtsPage = { currency: CurrencyCode; rate: number; debts: Debt[]; today: string };
export type DebtPlan = { months: number; date: string; interestLocal: number; order: string[] };

export async function getDebts(opts: { state?: HomeState } = {}): Promise<DebtsPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load your debts just now.");
  return {
    currency: "NGN",
    rate: 1612.4,
    today: "2026-12-07",
    debts:
      opts.state === "new"
        ? []
        : [
            { id: "debt_laptop", name: "Laptop loan", to: "A lender", kind: "loan", totalLocal: 700000, leftLocal: 420000, monthlyLocal: 70000, monthlyRate: 0.035, nextDue: "2026-12-15" },
            { id: "debt_phone", name: "Phone on instalments", to: "The phone shop", kind: "instalments", totalLocal: 240000, leftLocal: 160000, monthlyLocal: 40000, monthlyRate: 0, nextDue: "2026-12-20" },
            { id: "debt_tunde", name: "Owe Tunde", to: "Tunde Bakare", kind: "person", totalLocal: 80000, leftLocal: 50000, monthlyLocal: 25000, monthlyRate: 0, nextDue: null },
          ],
  };
}

/** Month by month: each debt gets its own payment, plus any extra goes to one debt first
 *  ("cost" = highest interest first, "small" = smallest first); a cleared debt's payment rolls on. */
export function debtPlan(debts: Debt[], extraLocal: number, first: "cost" | "small", today = "2026-12-07"): DebtPlan {
  const left = Object.fromEntries(debts.map((d) => [d.id, d.leftLocal]));
  const order = [...debts].sort((a, b) => (first === "cost" ? b.monthlyRate - a.monthlyRate || a.leftLocal - b.leftLocal : a.leftLocal - b.leftLocal)).map((d) => d.id);
  let interest = 0;
  let months = 0;
  while (Object.values(left).some((v) => v > 0.5) && months < 240) {
    months++;
    let pot = extraLocal;
    for (const d of debts) {
      if (left[d.id] <= 0) {
        pot += d.monthlyLocal;
        continue;
      }
      const i = left[d.id] * d.monthlyRate;
      interest += i;
      left[d.id] += i;
      const pay = Math.min(d.monthlyLocal, left[d.id]);
      left[d.id] -= pay;
      pot += d.monthlyLocal - pay;
    }
    for (const id of order) {
      if (pot <= 0) break;
      const pay = Math.min(pot, left[id]);
      left[id] -= pay;
      pot -= pay;
    }
  }
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return { months, date: d.toISOString().slice(0, 10), interestLocal: Math.round(interest), order };
}

/* --------------------------------------------------------------------- Wallet */
// Token safety + scam-token flag for the user's own wallet (FRONTEND_REFRESH_BRIEF #14 "Wallet notice":
// "We don't recognise this token. Don't interact with it."). Every token in the wallet is checked
// against CoinGecko: the verified mint, a listing, trading volume. Pawket never offers to sell or swap a
// flagged token (that's how drainers work); the only action is to hide it from view.

export type TokenStatus = "verified" | "known" | "unknown" | "scam";
export type WalletToken = {
  id: string;
  symbol: string;
  name: string;
  amount: number;
  status: TokenStatus;
  line: string;
  reasons?: string[];
  valueLocal?: number;
  arrived?: string;
};
/** rate: null when no exchange rate could be read; then no token has a local value. */
/** `hidden`: held tokens the person hid (left out of `tokens`), so they can be shown again after a reload. */
export type WalletPage = { address: string; currency: CurrencyCode; rate: number | null; checkedAt: string; tokens: WalletToken[]; hidden?: string[] };

export async function getWallet(opts: { state?: HomeState } = {}): Promise<WalletPage> {
  await wait(650);
  if (opts.state === "error") throw new Error("We couldn’t check your wallet just now.");
  const safe: WalletToken[] = [
    { id: "tok_usdc", symbol: "USDC", name: "USD Coin", amount: 2502.8, status: "verified", line: "Circle’s USDC, the verified mint. Your pockets hold this.", valueLocal: r2(2502.8 * 1612.4) },
    { id: "tok_sol", symbol: "SOL", name: "Solana", amount: 0.42, status: "verified", line: "Solana’s own coin. A little is kept for network fees.", valueLocal: r2(0.42 * 231.4 * 1612.4) },
  ];
  if (opts.state === "new") return { address: "AdA7kq9Pw3Vz5Rt8Lm2Nx4Yb6Hs1Jc3Fd9Ge2Qp5Mt", currency: "NGN", rate: 1612.4, checkedAt: "2026-12-07T08:00:00Z", tokens: safe };
  return {
    address: "AdA7kq9Pw3Vz5Rt8Lm2Nx4Yb6Hs1Jc3Fd9Ge2Qp5Mt",
    currency: "NGN",
    rate: 1612.4,
    checkedAt: "2026-12-07T08:00:00Z",
    tokens: [
      ...safe,
      { id: "tok_jup", symbol: "JUP", name: "Jupiter", amount: 41.2, status: "known", line: "A known Solana token, listed on CoinGecko. Pawket doesn’t use it, so it isn’t in your pockets.", valueLocal: r2(41.2 * 0.92 * 1612.4), arrived: "2026-11-02" },
      {
        id: "tok_fake_usdc",
        symbol: "USDC",
        name: "USD Coin",
        amount: 5000,
        status: "scam",
        line: "Looks like USDC, but it isn’t Circle’s.",
        reasons: ["Same name and symbol as USDC, but a different mint", "Not listed on CoinGecko, so it’s worth nothing", "Sent to thousands of wallets at once"],
        arrived: "2026-12-05",
      },
      {
        id: "tok_claim",
        symbol: "CLAIM",
        name: "Claim 500 SOL at sol-rewards.click",
        amount: 1,
        status: "scam",
        line: "Its name is a link: a common trick to empty wallets.",
        reasons: ["The name sends you to a website that asks you to sign", "Signing there can give away your money", "Not listed on CoinGecko"],
        arrived: "2026-12-06",
      },
      { id: "tok_meow", symbol: "MEOW", name: "Meow Inu", amount: 1200000, status: "unknown", line: "Pawket doesn’t recognise this token. It isn’t listed and nobody trades it.", reasons: ["No CoinGecko listing", "No trading in the last 30 days"], arrived: "2026-11-28" },
    ],
  };
}

/** Hides a token from Pawket's view. Nothing is sent, signed or swapped. */
export async function mockHideToken(id: string): Promise<{ ok: true; id: string }> {
  await wait(400);
  return { ok: true, id };
}

/* ----------------------------------------------------------------------- Book */
// The book (kakeibo, the household account book): what the Spend pocket went on, month by month, in
// kakeibo's four groups. Bills, tax and goals have their own pockets, so this is everyday spending and
// indulgences (Joshua, 7 Dec: "so basically book tracks indulgences"). Each payment out of Spend gets a
// group: from the "What was it for?" tag, or by the user here.

export type BookGroup = "needs" | "wants" | "culture" | "unexpected";
export const BOOK_GROUPS: Record<BookGroup, { name: string; line: string }> = {
  needs: { name: "Needs", line: "Food, transport, the home" },
  wants: { name: "Wants", line: "Eating out, shopping, treats" },
  culture: { name: "Culture", line: "Books, courses, events" },
  unexpected: { name: "Unexpected", line: "Repairs, gifts, surprises" },
};
export type BookEntry = { id: string; what: string; at: string; local: number; usdc: number; group: BookGroup | null };
export type BookPage = {
  month: "this" | "last";
  monthLabel: string;
  currency: CurrencyCode;
  rate: number;
  spendLeftLocal: number;
  entries: BookEntry[];
  limits: Record<BookGroup, number | null>;
  lastMonth: Record<BookGroup, number>;
  monthLabelBefore: string;
};

const be = (id: string, what: string, at: string, local: number, group: BookGroup | null): BookEntry => ({ id, what, at, local, usdc: r2(local / 1612.4), group });

export async function getBook(opts: { month?: "this" | "last"; state?: HomeState } = {}): Promise<BookPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t open your book just now.");
  const month = opts.month ?? "this";
  const base = {
    currency: "NGN" as CurrencyCode,
    rate: 1612.4,
    spendLeftLocal: opts.state === "new" ? 0 : HOME_READY.availableLocal,
    limits: { needs: 180000, wants: 80000, culture: 30000, unexpected: 50000 } as Record<BookGroup, number | null>,
  };
  if (opts.state === "new")
    return { ...base, month, monthLabel: "December", monthLabelBefore: "November", entries: [], limits: { needs: null, wants: null, culture: null, unexpected: null }, lastMonth: { needs: 0, wants: 0, culture: 0, unexpected: 0 } };
  if (month === "last")
    return {
      ...base,
      month,
      monthLabel: "November",
      monthLabelBefore: "October",
      entries: [
        be("bk_n1", "Shoprite", "2026-11-02", 41200, "needs"),
        be("bk_n2", "Bolt rides", "2026-11-04", 18600, "needs"),
        be("bk_n3", "Dinner at Nok", "2026-11-07", 32000, "wants"),
        be("bk_n4", "Mum", "2026-11-18", 96744, "needs"),
        be("bk_n5", "Concert tickets", "2026-11-15", 25000, "culture"),
        be("bk_n6", "Sneakers", "2026-11-21", 46000, "wants"),
        be("bk_n7", "Fuel", "2026-11-23", 24000, "needs"),
        be("bk_n8", "Suya and drinks", "2026-11-27", 18000, "wants"),
        be("bk_n9", "Laptop charger", "2026-11-29", 20000, "unexpected"),
      ],
      lastMonth: { needs: 162000, wants: 112000, culture: 8000, unexpected: 35000 },
    };
  return {
    ...base,
    month,
    monthLabel: "December",
    monthLabelBefore: "November",
    entries: [
      be("bk_d1", "Shoprite", "2026-12-01", 38500, "needs"),
      be("bk_d2", "Bolt rides", "2026-12-02", 12400, "needs"),
      be("bk_d3", "Dinner at Nok", "2026-12-03", 24000, "wants"),
      be("bk_d4", "Tunde Bakare", "2026-12-04", 64496, null),
      be("bk_d5", "Udemy course", "2026-12-05", 14900, "culture"),
      be("bk_d6", "Phone case", "2026-12-05", 18000, "wants"),
      be("bk_d7", "Phone screen repair", "2026-12-06", 45000, "unexpected"),
      be("bk_d8", "Mama Put lunch", "2026-12-06", 6500, null),
      be("bk_d9", "Fuel", "2026-12-07", 20000, null),
    ],
    lastMonth: { needs: 180544, wants: 96000, culture: 25000, unexpected: 20000 },
  };
}

/** Puts a payment from Spend in one of the four groups. */
export async function mockTagEntry(id: string, group: BookGroup): Promise<{ ok: true; id: string; group: BookGroup }> {
  await wait(350);
  return { ok: true, id, group };
}

/** Sets (or clears, with null) a group's monthly limit. */
export async function mockSaveBookLimit(group: BookGroup, limit: number | null): Promise<{ ok: true; group: BookGroup; limit: number | null }> {
  await wait(500);
  return { ok: true, group, limit };
}

/* --------------------------------------------------------------------- Digest */
// The weekly look back (kakeibo's weekly review): who paid, what's still owed, where it went, and
// what the exchange rate did to the dollars you hold ("dollar shield").

export type DigestPayment = { id: string; from: string; what: string; usdc: number; local: number; at: string };
export type DigestOwed = { id: string; client: string; local: number; currency: CurrencyCode; usd?: number; due: string; daysLate: number; lastReminder?: string };
export type DigestPage = {
  week: "this" | "last";
  from: string;
  to: string;
  currency: CurrencyCode;
  rate: number;
  paid: DigestPayment[];
  unsorted: { count: number; local: number };
  owed: DigestOwed[];
  pockets: Record<PocketKind, number>; // what went into each pocket this week, in USDC
  wentOutUsdc: number;
  wentOut: { what: string; usdc: number; from: PocketKind }[];
  shield: { monthStart: string; rateStart: number; rateEnd: number; keptLocal: number; points: { day: string; rate: number }[] };
  note: string;
  everySunday: boolean;
};

const splitOf = (usdc: number): Record<PocketKind, number> => ({ bills: r2(usdc * 0.4), tax: r2(usdc * 0.15), goals: r2(usdc * 0.1), buffer: r2(usdc * 0.05), spend: r2(usdc * 0.3) });
// the naira per dollar over the last 30 days (CoinGecko), ending at today's rate
const RATE_POINTS = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 10, 7 + i));
  const rate = i === 29 ? 1612.4 : r2(1588.6 + (i / 29) * 23.8 + Math.sin(i * 1.7) * 2.6 + Math.sin(i * 0.6) * 1.8);
  return { day: d.toISOString().slice(0, 10), rate };
});

export async function getDigest(opts: { week?: "this" | "last"; state?: HomeState } = {}): Promise<DigestPage> {
  await wait(650);
  if (opts.state === "error") throw new Error("We couldn’t put your week together just now.");
  const week = opts.week ?? "this";
  const shield = { monthStart: "2026-11-07", rateStart: 1588.6, rateEnd: 1612.4, keptLocal: 38000, points: RATE_POINTS };
  const base = { currency: "NGN" as CurrencyCode, rate: 1612.4, shield, note: "", everySunday: true };
  if (opts.state === "new")
    return { ...base, week, from: "2026-11-30", to: "2026-12-06", paid: [], unsorted: { count: 0, local: 0 }, owed: [], pockets: splitOf(0), wentOutUsdc: 0, wentOut: [], shield: { ...shield, keptLocal: 0 } };
  if (week === "last")
    return {
      ...base,
      week,
      from: "2026-11-23",
      to: "2026-11-29",
      paid: [{ id: "act_16", from: "Kola & Co", what: "Invoice INV-0009", usdc: 640, local: 1025280, at: "2026-11-24T11:05:00Z" }],
      unsorted: { count: 0, local: 0 },
      owed: [{ id: "INV-0011", client: "Okoro Foods", local: 480000, currency: "NGN", due: "2026-11-30", daysLate: 0 }],
      pockets: splitOf(640),
      wentOutUsdc: 0,
      wentOut: [],
      note: "Ask Okoro Foods for a date before the invoice is due.",
    };
  const paid = [
    { id: "act_19", from: "Halden Studio", what: "Invoice INV-0012", usdc: 500, local: 806200, at: "2026-12-06T09:14:00Z" },
    { id: "act_18", from: "Northbeam Ltd", what: "Invoice INV-0010", usdc: 650, local: 1046435, at: "2026-12-02T15:40:00Z" },
  ];
  return {
    ...base,
    week,
    from: "2026-11-30",
    to: "2026-12-06",
    paid,
    unsorted: { count: 2, local: at(200, 1612.4) },
    owed: [
      { id: "INV-0011", client: "Okoro Foods", local: 480000, currency: "NGN", due: "2026-11-30", daysLate: 6, lastReminder: "2026-12-03" },
      { id: "INV-0013", client: "Halden Studio", local: at(750, 1612.4), currency: "USD", usd: 750, due: "2026-12-15", daysLate: 0 },
    ],
    pockets: splitOf(1150),
    wentOutUsdc: 57.37,
    wentOut: [
      { what: "Tunde Bakare", usdc: 40, from: "spend" },
      { what: "Spectranet, internet", usdc: 17.37, from: "bills" },
    ],
  };
}

/** Saves the user's note for next week (kakeibo's last question). */
export async function mockSaveDigestNote(note: string): Promise<{ ok: true; note: string }> {
  await wait(500);
  return { ok: true, note };
}

/** The week's money as CSV: each payment with its local value at the time. */
export function digestCsv(d: DigestPage): string {
  const rows: (string | number)[][] = [
    ["Pawket week", `${d.from} to ${d.to}`],
    [],
    ["Date", "From", "What", "USDC", `Value then (${d.currency})`],
    ...d.paid.map((p) => [p.at.slice(0, 10), p.from, p.what, p.usdc.toFixed(2), p.local.toFixed(2)]),
    [],
    ["Went out", "USDC", "From pocket"],
    ...d.wentOut.map((o) => [o.what, o.usdc.toFixed(2), o.from]),
  ];
  return rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(",")).join("\n");
}

/* ---------------------------------------------------------------------- Yield */
// USDC only, no staking (Joshua, 6 Dec: "just yield since we only deal with usdc"). Opt-in and
// non-custodial: the user's own wallet lends savings USDC to a Solana lending protocol; Pawket shows
// the protocol's live variable rate and the risks, never holds or pools it, gives no advice.
// Locked for the hackathon (lib/features.ts "yield").

export type YieldSource = { id: string; name: string; kind: "goal" | "pocket"; savedUsdc: number; savedLocal: number; earning: boolean; earnedUsdc: number; vaultUntil?: string };
export type YieldPage = {
  currency: CurrencyCode;
  rate: HomeSummary["rate"];
  /** the lending protocol's variable rate today and its 30-day average, % a year */
  apy: number;
  apy30: number;
  sources: YieldSource[];
};

/** Yield. state "new" = nothing lent yet; "error" = the request fails. */
export async function getYield(opts: { state?: HomeState } = {}): Promise<YieldPage> {
  await wait(600);
  if (opts.state === "error") throw new Error("We couldn’t load the rates just now.");
  const none = opts.state === "new";
  return {
    currency: "NGN",
    rate: HOME_READY.rate,
    apy: 5.8,
    apy30: 6.1,
    sources: [
      { id: "goal_laptop", name: "New laptop", kind: "goal", savedUsdc: 434.2, savedLocal: ng(434.2), earning: !none, earnedUsdc: none ? 0 : 2.14 },
      { id: "goal_mum", name: "Mum’s 60th", kind: "goal", savedUsdc: 56, savedLocal: ng(56), earning: false, earnedUsdc: 0, vaultUntil: "2027-01-18" },
      { id: "goal_accra", name: "Trip to Accra", kind: "goal", savedUsdc: 30, savedLocal: ng(30), earning: false, earnedUsdc: 0 },
      { id: "buffer", name: "Buffer pocket", kind: "pocket", savedUsdc: 300, savedLocal: ng(300), earning: !none, earnedUsdc: none ? 0 : 1.28 },
    ],
  };
}

/* ------------------------------------------------------------------------ Tax */
// Nigeria 2026 rules with their sources (facts from Caracal's verified rules file, 25 Nov 2026):
// Nigeria Tax Act 2025 bands and rent relief; NRS Information Circular 2026/21 on virtual assets
// (fees received in crypto are taxable income, valued at the official naira rate on the day).
// An estimate, not tax advice. Other countries and years before 2026 are refused, not guessed.

export type TaxSource = { title: string; url: string; verifiedOn: string };
/** How the user earns (decides which rules apply and what Pawket counts). */
export type Earner = "self-employed" | "employed" | "business" | "unsure";
export const EARNER_INFO: Record<Earner, { label: string; line: string }> = {
  "self-employed": { label: "Self-employed", line: "Freelance, contracts and gigs, paid by clients. Pawket counts all your pay for work." },
  employed: { label: "Employed, with side income", line: "Your employer takes tax from your salary (PAYE). Pawket counts only what you earn on the side." },
  business: { label: "I run a registered business", line: "Company tax isn’t covered. Pawket estimates your personal income only." },
  unsure: { label: "Not sure", line: "Pawket treats you as self-employed until you choose. An accountant can tell you which fits." },
};
/** Income by what it was (from invoices, the pay link and "Money arrived" sorting). */
export type IncomeType = { kind: "work" | "own" | "refund" | "other"; label: string; local: number; /** the exact dollars, for the NGN | USD switch */ usdc?: number; count: number; counted: boolean; line: string };
export type TaxBand = { from: number; to: number | null; rate: number; taxedLocal: number; taxLocal: number };
export type TaxMonth = { month: string; usdc: number; cbnRate: number; local: number; payments: number };
export type TaxPage =
  | { state: "estimate"; country: CountryCode; year: number; currency: CurrencyCode;
      months: TaxMonth[]; incomeLocal: number; incomeUsdc: number; payments: number;
      rentPaidLocal: number; rentReliefLocal: number; taxableLocal: number;
      bands: TaxBand[]; totalLocal: number; effectiveRate: number;
      setAsideLocal: number; /** the exact dollars, for the NGN | USD switch */ setAsideUsdc?: number; sharePercent: number;
      earner: Earner;
      incomeTypes: IncomeType[];
      unsorted: { count: number; local: number; usdc?: number };
      accountant: { name: string; email: string } | null;
      remindInMarch: boolean;
      sources: { bands: TaxSource; rent: TaxSource; income: TaxSource; valuation: TaxSource; stamp: TaxSource };
      notIncluded: { title: string; reason: string }[];
      asOf: string;
      /** NGN for one USDC today, for the NGN | USD switch */
      rate: number;
      /** the signed-in account's own figures: the parts not built yet (earner, accountant, reminder) are left out */
      live?: true;
      /** payments counted at CoinGecko's naira rate because the CBN has no official one for their day (yet) */
      atMarketRate?: { count: number; local: number } }
  | { state: "refused"; country: CountryCode; year: number; reason: string;
      /** what is in the Tax pocket all the same, and the share of each payment that goes there */
      pocket?: { usdc: number; percent: number } };

const SRC = {
  bands: { title: "Nigeria Tax Act 2025, s.58 and Fourth Schedule (PwC Tax Summaries)", url: "https://taxsummaries.pwc.com/nigeria/individual", verifiedOn: "2026-11-25" },
  rent: { title: "Nigeria Tax Act 2025, s.30(2)(a)(vi) (Legal500)", url: "https://www.legal500.com/intelligence/nigeria/tax/understanding-personal-income-tax-under-the-nigerian-tax-act-2025", verifiedOn: "2026-11-25" },
  income: { title: "NRS Information Circular 2026/21, taxation of virtual assets (KPMG)", url: "https://assets.kpmg.com/content/dam/kpmgsites/ng/pdf/2026/10/Taxing%20the%20Digital%20Frontier.pdf", verifiedOn: "2026-11-25" },
  valuation: { title: "NRS Information Circular 2026/21, valuation at the official rate (The Paypers)", url: "https://thepaypers.com/crypto-web3-and-cbdc/expert-views/nigerias-new-tax-rules-for-virtual-assets", verifiedOn: "2026-11-25" },
  stamp: { title: "Nigeria Tax Act 2025, Ninth Schedule item 33 (PwC Nigeria tax alert)", url: "https://www.pwc.com/ng/en/assets/pdf/tax-alert-taxing-the-intangible.pdf", verifiedOn: "2026-11-25" },
};

const NG_BANDS: [number, number | null, number][] = [
  [0, 800000, 0],
  [800000, 3000000, 0.15],
  [3000000, 12000000, 0.18],
  [12000000, 25000000, 0.21],
  [25000000, 50000000, 0.23],
  [50000000, null, 0.25],
];

// sample income for 2026: what came in each month (USDC) and the CBN official rate that month
const MONTHS_2026: [string, number, number, number][] = [
  ["2026-01", 520, 1478.2, 3], ["2026-02", 610, 1471.5, 3], ["2026-03", 480, 1462.8, 2], ["2026-04", 700, 1455.1, 4],
  ["2026-05", 560, 1447.9, 3], ["2026-06", 640, 1439.4, 3], ["2026-07", 590, 1431.0, 3], ["2026-08", 720, 1422.6, 4],
  ["2026-09", 610, 1411.3, 3], ["2026-10", 680, 1402.7, 3], ["2026-11", 1690, 1394.9, 4], ["2026-12", 1150, 1385.6, 2],
];

/** The tax page. year: 2026 estimates; earlier years are refused (the old law). country other than NG is refused. */
export async function getTax(opts: { year?: number; country?: CountryCode; state?: HomeState } = {}): Promise<TaxPage> {
  await wait(700);
  if (opts.state === "error") throw new Error("We couldn’t work out your tax just now.");
  const year = opts.year ?? 2026;
  const country = opts.country ?? "NG";
  if (country !== "NG")
    return { state: "refused", country, year, reason: "Pawket only knows Nigeria’s rules so far. We’d rather say nothing than guess another country’s tax." };
  if (year < 2026)
    return { state: "refused", country, year, reason: "Before 2026 Nigeria used the old law (PITA). Pawket only estimates from 2026, when the Nigeria Tax Act 2025 took effect." };
  const months: TaxMonth[] = (opts.state === "new" ? [] : MONTHS_2026).map(([month, usdc, cbnRate, payments]) => ({ month, usdc, cbnRate, local: r2(usdc * cbnRate), payments }));
  const incomeLocal = r2(months.reduce((a, m) => a + m.local, 0));
  const incomeUsdc = months.reduce((a, m) => a + m.usdc, 0);
  const rentPaidLocal = opts.state === "new" ? 0 : 3600000;
  const rentReliefLocal = Math.min(500000, r2(rentPaidLocal * 0.2));
  const taxableLocal = Math.max(0, r2(incomeLocal - rentReliefLocal));
  const bands: TaxBand[] = NG_BANDS.map(([from, to, rate]) => {
    const taxedLocal = Math.max(0, Math.min(taxableLocal, to ?? Infinity) - from);
    return { from, to, rate, taxedLocal: r2(taxedLocal), taxLocal: r2(taxedLocal * rate) };
  });
  const totalLocal = r2(bands.reduce((a, b) => a + b.taxLocal, 0));
  return {
    state: "estimate",
    country,
    year,
    currency: "NGN",
    months,
    incomeLocal,
    incomeUsdc,
    payments: months.reduce((a, m) => a + m.payments, 0),
    rentPaidLocal,
    rentReliefLocal,
    taxableLocal,
    bands,
    totalLocal,
    effectiveRate: incomeLocal ? totalLocal / incomeLocal : 0,
    setAsideLocal: opts.state === "new" ? 0 : 661084,
    sharePercent: 15,
    earner: "self-employed",
    incomeTypes:
      opts.state === "new"
        ? []
        : [
            { kind: "work", label: "Pay for work", local: incomeLocal, usdc: incomeUsdc, count: months.reduce((a, m) => a + m.payments, 0), counted: true, line: "Invoices, your pay link and payments you sorted as work" },
            { kind: "own", label: "Your own money", local: 310000, count: 2, counted: false, line: "Moved in from your other wallets. Not income." },
            { kind: "refund", label: "Refunds", local: 96000, count: 1, counted: false, line: "Money coming back to you. Not income." },
            { kind: "other", label: "Something else", local: 50000, count: 1, counted: false, line: "Gifts and the like. Not counted here; ask your accountant if unsure." },
          ],
    unsorted: opts.state === "new" ? { count: 0, local: 0 } : { count: 2, local: r2(200 * 1612.4) },
    accountant: opts.state === "new" ? null : { name: "Tolu Okeke", email: "tolu@okekeaccounting.ng" },
    remindInMarch: true,
    sources: SRC,
    rate: 1612.4,
    notIncluded: TAX_NOT_INCLUDED,
    asOf: "2026-12-06",
  };
}

export const TAX_NOT_INCLUDED = [
  { title: "Withholding tax on fees paid in crypto", reason: "It applies, but no source gives the rate for professional fees yet, so Pawket leaves it out rather than guess." },
  { title: "Stamp duty on cashing out (1.5%)", reason: "Charged when tokens become naira or naira becomes tokens. It’s a cost on cash-outs, not income tax." },
  { title: "Gains from selling crypto", reason: "Pawket only counts what you were paid for work, not trading." },
];

/** The tax estimate as CSV, for an accountant. */
export function taxCsv(t: Extract<TaxPage, { state: "estimate" }>): string {
  const rows: (string | number)[][] = [
    ["Pawket tax estimate", `Nigeria ${t.year}`, `as of ${t.asOf}`, "An estimate, not tax advice"],
    [],
    ["Month", "Payments", "USDC received", "CBN rate (NGN per USD)", "Income (NGN)"],
    ...t.months.map((m) => [m.month, m.payments, m.usdc.toFixed(2), m.cbnRate.toFixed(2), m.local.toFixed(2)]),
    ["Total", t.payments, t.incomeUsdc.toFixed(2), "", t.incomeLocal.toFixed(2)],
    [],
    ["Rent paid (NGN)", t.rentPaidLocal.toFixed(2)],
    ["Rent relief, 20% capped at 500,000 (NGN)", (-t.rentReliefLocal).toFixed(2)],
    ["Taxable income (NGN)", t.taxableLocal.toFixed(2)],
    [],
    ["Band from (NGN)", "Band to (NGN)", "Rate", "Taxed in band (NGN)", "Tax (NGN)"],
    ...t.bands.map((b) => [b.from, b.to ?? "and above", `${Math.round(b.rate * 100)}%`, b.taxedLocal.toFixed(2), b.taxLocal.toFixed(2)]),
    ["Estimated tax (NGN)", "", "", "", t.totalLocal.toFixed(2)],
    [],
    ["Sources"],
    ...Object.values(t.sources).map((x) => [x.title, x.url, `checked ${x.verifiedOn}`]),
  ];
  return rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(",")).join("\n");
}

/** Changes the Tax share of every payment (the split). */
export async function mockSaveTaxShare(percent: number, opts: { fail?: boolean } = {}): Promise<{ ok: true; percent: number } | { ok: false; reason: string }> {
  await wait(700);
  if (opts.fail) return { ok: false, reason: "We couldn’t change your split. Nothing changed." };
  return { ok: true, percent };
}

/** Saves how the user earns. */
export async function mockSaveEarner(earner: Earner): Promise<{ ok: true; earner: Earner }> {
  await wait(500);
  return { ok: true, earner };
}

/** Emails the year's spreadsheet and a short summary to the user's accountant. */
export async function mockSendToAccountant(to: { name: string; email: string }, opts: { fail?: boolean } = {}): Promise<{ ok: true; at: string } | { ok: false; reason: string }> {
  await wait(1100);
  if (opts.fail) return { ok: false, reason: "The email didn’t go out. Try again, or download the spreadsheet and send it yourself." };
  return { ok: true, at: "2026-12-06T15:40:00Z" };
}

