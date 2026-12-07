# Pawket frontend: handoff for the builder

The whole Pawket frontend is designed and built on mock data, page by page, each page approved by Joshua (6 and 7 Dec 2026). This file is what the Claude Code build agent needs to wire it to the chain, CoinGecko and partners without breaking what was agreed. Read it with `docs/CLAUDE_CODE_HANDOFF.md`; where they differ on the frontend, this file is newer and wins (ask Joshua if unsure).

The app is in `apps/web`. Start with `HANDOFF.md`; the planning docs are in `docs/`.

---

## 1. Run it

```
cd apps/web
pnpm install
pnpm dev            # the Claude preview uses port 4370
```

- Next.js 16 (App Router), React 19, Tailwind 4, pnpm. `apps/web/AGENTS.md`: this Next.js has breaking changes; read `node_modules/next/dist/docs/` before writing framework code.
- Every page has demo states in the URL (see the table in section 3), e.g. `?state=new | loading | error`, `?fail=send`.
- **Preview panel** (bottom right, dev only, `?preview=1` elsewhere): theme, time of day, weather, page state, currency, which Pawket. Every new mode or page state must be added to it. It must not ship to users.
- `?time=morning|day|night` pins the time of day (the cat's mood and the night sky depend on it).

## 2. Rules that don't bend

1. **Non-custodial.** Pawket never holds money or keys. Partners (card issuer, payout partner, virtual accounts) hold nothing on Pawket's behalf either: they act at the moment of the user's own action.
2. **Never ask for or show a seed phrase or private key.** Every send is confirmed with the user's passkey.
3. **Locked features stay locked** for the hackathon (`src/lib/features.ts`): `card`, `debts`, `milestones`, `escrow`, `transfer` (send to a bank), `receiveLocal`, `agent`, `yield`, `referrals`. Their screens show "Coming soon", sample data and disabled actions. Do not wire them to services, programs or partners.
4. **CoinGecko key server-side only**, never in the client bundle or the repo.
5. **Copy:** plain English, no crypto jargon, **no em dashes**, sentence case. Say "money check-up", never "audit". Pitch on kakeibo ("Every penny, with purpose." / "Financial harmony, in your Pawket."); never lead with "freelancers" or "earn in dollars".
6. **Tax:** an estimate with a source on every number and "an estimate, not tax advice". Pawket prepares records; it never files or pays tax. Unknown countries or years are refused, never guessed.
7. **Not financial advice** on Can I afford this?, What if and Yield.
8. **Data contracts live in `src/lib/mock/index.ts`.** Every `get*` / `mock*` function is where a real call goes. Components don't hold business logic; replace the mock with the real service and keep the types.

## 3. Screens

| Route | What it is | Opens from | Status | Data (lib/mock) | Demo |
|---|---|---|---|---|---|
| `/signin`, `/signup`, `/setup` | Google or email sign-in, country, funding order | first run | on | `mockSignInWithGoogle`, `mockSendEmailLink`, `mockCreateWallet` | `?fail=google\|email\|wallet` |
| `/home` | Available to spend (main card), services row, pockets stack, money in, recent activity; "Send money" top right on desktop | sidebar, tab bar | on | `getHome` | `?state=` |
| `/invoices`, `/invoices/new` | Invoices: waiting, drafts, paid, expected income, invoice sheet with pay link, QR, Blink, reminders; milestones tile (locked) | sidebar, tab bar, + menu | on (milestones locked) | `getInvoices`, `mockSaveInvoice`, `mockSendReminder`, `mockCancelInvoice` | `?state=`, `?fail=`, `?draft=` |
| `/pay/[id]` | Public pay page for anyone (no account): invoice or permanent pay link, token safety verdict, USDC/USDT/SOL or USDC from another chain by CCTP, receipt | shared links | on | `getPublicInvoice`, `getPayLink`, `mockPayInvoice` | `?state=paid\|cancelled\|missing\|scam`, `?fail=pay`, `?reject=1` |
| `/activity` | Every payment in and out at its value on the day; Money arrived (sort direct payments); Your week tile | Money tab | on | `getActivity`, `mockSortPayment`, `activityCsv` | `?state=`, `?pocket=` |
| `/book` | Kakeibo account book for the Spend pocket: Needs, Wants, Culture, Unexpected; To sort; monthly limits | Money tab, Home's Spend pocket | on | `getBook`, `mockTagEntry`, `mockSaveBookLimit` | `?state=` |
| `/bills` | Bills and subscriptions; card tile (locked) | Money tab | on | `getBills`, `mockSaveBill`, `mockMarkBillPaid` | `?state=`, `?fail=save`, `?add=1` |
| `/goals` | Goals (flexible or locked vault), wavy progress in the goal sheet | Money tab | on | `getGoals`, `mockSaveGoal`, `mockMoveToGoal`, `mockDeleteGoal`, `goalPlan` | `?state=`, `?fail=`, `?add=1` |
| `/yield` | Yield on savings, USDC only | Money tab, services | locked | `getYield` | `?state=` |
| `/split` | Each pocket's share, the order they fill, what each pocket is for | Money tab, Home's pockets link, Me | on | `getSplit`, `mockSaveSplit`, `mockSaveFundingOrder` | `?fail=split\|order` |
| `/digest` | Your week: kakeibo's weekly look back, dollar shield, note for next week | bell, Activity tile, sidebar | on | `getDigest`, `mockSaveDigestNote`, `digestCsv` | `?state=` |
| `/afford` | Can I afford this?: one question (buy now or by a date, income stops, new monthly cost, spend less, save more), one answer with runway, year ahead, what it's based on | sidebar, + menu | on | `TWIN`, `whatIf`, `runwayDays` | `?amount=` |
| `/send` | Send money: to a wallet (Solana or another chain by CCTP); to a bank (locked) | Home top right (desktop), + menu, services | on (bank locked) | `getSendPage`, `mockSendMoney` | `?state=`, `?fail=send`, `?passkey=cancel` |
| `/tax` | Tax estimate, tax share, how you earn, income by type, how it adds up with sources, paying it, spreadsheet, send to accountant | sidebar, tab bar | on | `getTax`, `taxCsv`, `mockSaveTaxShare`, `mockSaveEarner`, `mockSendToAccountant` | `?state=`, `?year=2025`, `?country=GB`, `?fail=` |
| `/wallet` | Your wallet: every token checked with CoinGecko; scam and unknown tokens with reasons, Hide it only | bell, All services | on | `getWallet`, `mockHideToken` | `?state=` |
| `/escrow` | Escrow for buying and selling between people (Binance P2P style) | services | locked | `getEscrow` | `?state=` |
| `/debts` | Debt-free date, what you owe, clear it faster | services | locked | `getDebts`, `debtPlan` | `?state=` |
| `/card` | The Pawket card: pays itself from Bills, where money comes from, controls, recent | services, Bills | locked | `getCard` | `?state=` |
| `/agent` | Pawket agent (chat) | tapping the cat | locked | none | |
| `/me` | Profile = settings: Pawket companion picker, country, split, amounts in local or USD, appearance, weather, about (credits), sign out | sidebar, tab bar | on | `getMe`, `mockSaveCountry`, `mockSignOut` | `?state=`, `?fail=` |
| `/pawkets` | Review board of every companion and emote (dev only) | none | dev | | |

## 4. Navigation (as agreed)

- **Desktop sidebar:** Home, Can I afford this?, Invoices, Bills, Goals, Activity, Book, Your week, Split, Tax, Me. Plus "New invoice" and the round receive (QR) button. **Not** in the sidebar: Send money (Home top right instead), Yield (services), Your wallet (bell and services).
- **Phone tab bar:** Home, Invoices, Money, Tax, Me, and a + button with Send money, Receive money, New invoice, Add a bill, Add a goal, Can I afford this?.
- **Money on phones:** one tab with a full-width switcher of six equal tabs: Activity, Book, Bills, Goals, Yield, Split (no side scroll).
- **Services row on Home** (lavender, under the main card): Send, Receive, Escrow, Debts, (Savings, Yield, Bills on wider cards), More. **All services** sheet: Send, Receive, Escrow, Debts, Bills, Savings, Yield, Referrals, Card, Your wallet.
- **Bell on every page** (top right): Pawket message, money arrived, unpaid invoices, next bill, rate heads-up, Check your wallet, Your week.
- **Receive** is a sheet (`openReceive()`, `#receive`): the permanent pay link (default) or the wallet address. Same address for USDC and SOL.

## 5. Shared pieces (reuse, don't reinvent)

- **Main card + Pawket:** every page with a main card has its own Pawket emote (`<Peek mood="...">`). Moods live in `components/brand/moods.ts`; the props and art in `scripts/PeekingCat.template.txt`; CSS in `globals.css`. Edit the template, then run `python3 scripts/gen_pets.py`. Paws props are drawn only for their own page (`{prop === "x" && ...}`). Morning = yawning, day = the page emote, after 7 pm = dozing holding the page's object.
- **One main action per main card**, amber on dark cards; black (ink) on light pages.
- **`CardStack`** (`components/ui/CardStack.tsx`): Home's overlapping pocket cards, reused to shorten long pages. One stack per section, in Home's colour order (grey, lavender, amber, dark). Inside a card, text uses the card's colour.
- **`WaitDialog`**: every wait the user starts (passkey, sending) is a centred card over the blurred page with Cancel while it can still be cancelled; the result shows on the page. (The public Pay page still has its older inline waiting screen: switch it to `WaitDialog`.)
- **`InfoNote`**: long explanations sit behind an (i) with a short title beside it. Not the CoinGecko credit.
- **`Segmented`, `Sheet` (slide-up, drag to close), `DatePicker`** (never the browser's date input), `StickyColumn` (sticky left column that never traps content), `Loader`/`LoadingHero`, `WavyProgress`.
- **Amounts:** `MoneyProvider` + `useMoney()` everywhere; the flip on Home's main card switches local currency and USD across the app (`pawket-show` in localStorage).
- **Night sky and weather:** after 7 pm the page turns to dusk with stars and clouds (`NightSky`); rain and snow from the city's weather (`WeatherSky`, Open-Meteo, city level, no location permission, credit in Me).

## 6. Page rules worth knowing

### Tax depends on the country
Built for Nigeria 2026. Bands, reliefs (Nigeria: rent relief 20% capped at ₦500,000), what counts as income, valuation rate (Nigeria: the official CBN rate on the day, NRS Circular 2026/21), filing deadline and where to pay are all country data from `getTax()`; nothing is hard-coded in the page. Other countries and earlier years are refused.

### The tax share is the user's choice
Any share, even 0%, is allowed. The app warns instead of blocking: 0% means the whole bill comes from elsewhere; below the estimate shows what won't be set aside; the rate climbs with income ("Earn more, owe a bigger share", e.g. a ₦50m year is about 20.9%). Not everything received is taxed (own money, refunds, gifts).

### Split
`/split` is the one place to change all shares and the funding order. Tax keeps a shortcut for its own share. Spend gets whatever is left. Pocket explanations sit behind the (i).

### Send
Only the Spend pocket can be sent. To a wallet: Solana or any CCTP chain (read Circle's live list of supported chains, not `CCTP_CHAINS`). After sending: tracker (CCTP adds burn and mint steps) and an optional "What was it for?" tag that feeds the Book. To a bank (locked): amount in naira or USDC, the partner's limits, quote (live rate, the partner sets the final one; partner fee on their page; 1.5% stamp duty taken by the partner, with source), "you get about". Partner limits and stamp duty are partner and country data.

### Can I afford this? (What if and runway)
One question card, one answer beside it; looks ahead only. Feed `TWIN` with the user's real numbers: what they live on (Bills + Buffer + Spend), Goals, average monthly costs and income over the last 3 months, the split, and spending by category (from Bills and the Book's tags). Tax never counts toward runway. The runway appears in every answer (before and after) and nowhere else (not on Home).

### Book
Only payments out of Spend, in kakeibo's four groups (Needs, Wants, Culture, Unexpected); Wants are the treats. Groups come from the "What was it for?" tag on a send (map tags to groups) or from To sort. Limits are optional and monthly.

### Your week
From the bell, Activity and the sidebar. Dollar shield = what the user's dollars are worth in local currency today vs the start of the month; rate history from CoinGecko. "Every Sunday" = a weekly bell update (push or email is the builder's call).

### Your wallet
Check every token with CoinGecko: the verified mint (USDC must be Circle's), a listing, trading. Statuses: verified, known, unknown, scam. Never offer to sell, swap or open a flagged token; the only action is to hide it locally. Show token names as plain text, never as links. Raise a bell item when a new flagged token arrives.

### Debts (locked)
`debtPlan()` pays each debt's monthly amount, rolls a cleared debt's payment onto the rest, and puts any extra on one debt first (most interest, or smallest). When unlocked, Debts becomes a pocket filled after Bills and Tax. Pawket never lends.

### The Pawket card (locked)
A licensed issuer. Bills and subscriptions charge the Bills pocket, everything else Spend, never Tax or Goals. The partner converts USDC at the moment of payment and shows the rate and fee.

### CoinGecko credit
Joshua (6 Dec): the "Data by CoinGecko API" credit shows once, at the bottom of Home, plus Me > About and the public Pay page (which has no Home). This is narrower than the build brief's "every screen" rule: **check CoinGecko's attribution terms before submitting** and tell Joshua if Home-only isn't enough.

## 7. Gotchas from building it

- The dev server sometimes serves an old stylesheet after `globals.css` changes; if a new rule is missing, restart it.
- Grid columns that hold lists need `grid-cols-[minmax(0,1fr)]`, or long text pushes them wider than a phone.
- Sticky left columns use `StickyColumn`, never plain `sticky top-24` (tall columns got stuck on short windows).
- Don't run prettier on existing files (there's no config; it reflows everything).
- Tailwind 4 `scale-*`/`translate-*`/`rotate-*` set their own properties: list `scale`, `translate`, `rotate` in transitions.
- Pages with a wash background must not overflow it (the (i) bubbles only exist while open for this reason).

## 8. Open items

- Switch the public Pay page's waiting screen to `WaitDialog`.
- Confirm the CoinGecko attribution (section 6).
- Replace `CCTP_CHAINS` with Circle's live list.
- Tax packs beyond Nigeria come from research; build the engine to load them, never invent rates.
