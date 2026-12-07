# Pawket frontend scope (agreed 6 Dec 2026)

Joshua, 6 Dec: the frontend shows the **full projected product** (every feature below is designed and built on mock data in this session). When the build goes to Claude Code, the features marked **Locked** stay switched off for the hackathon: the build agent does not wire them to real services, chain programs or partners. They stay visible in the code and designs for the pitch and the roadmap.

Pitch (Joshua, 6 Dec): framed on **kakeibo**, the Japanese way of mindful money (four questions: what do I have, what's promised, what can I safely spend, am I getting better).
- **Motto:** Every penny, with purpose.
- **Line that explains the app:** Financial harmony, in your Pawket.
- Do NOT lead with "freelancers" or "earn in dollars" (Joshua: too narrow / generic).

Product frame: Pawket is a personal money operating system. Six pillars: **Earn, Manage, Protect, Plan, Grow, Automate** (Grow = roadmap only, no screens).

## How locking works (for the build agent)
- One switch per feature in `apps/web/src/lib/features.ts` (`"on"` or `"locked"`).
- A locked feature keeps its screens and mock data, shows a clear "Coming soon" state, and its actions are disabled. No backend, contract or partner work for it before the hackathon.
- To unlock later: flip the switch and replace its mock service in `lib/mock` with the real one.

## Screens and status

| Pillar | Screen / feature | Status | Notes |
|---|---|---|---|
| Manage | Sign-in, setup | Built | |
| Manage | Home (available to spend, pockets, money in, recent activity, updates bell) | Built | No Pockets page (Joshua). Ask before adding anything to Home. |
| Plan | Can I afford this? | Built | Becomes the entry to the what-if simulator. |
| Plan | **What-if simulator (financial digital twin)** | Must | Afford X by a date; income stops for N months; add a monthly subscription; raise savings by N%. |
| Plan | **Runway: days before money runs out** | Must | One number in the balance sheet / Home hero area. |
| Protect | **Token safety + scam-token flag** | Must | CoinGecko-powered. Pay page verdict + wallet notice. |
| Manage | Bills and subscriptions | To build | Rent, subscriptions, yearly bills; covered / short / due in N days; mark paid. |
| Manage | **Subscription price-rise alert** | Nice | In the bell and on the bill. |
| Earn | **Expected income calendar** | Nice | Regular clients' expected payments this month. |
| Plan | Goals | To build | Local-currency targets, shortfall, USDC to close, rate-change alerts. |
| Earn | Invoices (create, line items, share, QR, Blink, reminders) | To build | |
| Earn | Public pay page + receipt | To build | USDC / USDT / SOL, safety verdict, fee covered. |
| Manage | Activity (money tracking) | To build | Value at receipt, rate source, tx link, filter by pocket. |
| Plan | Tax | To build | Country + tax year, rule-by-rule estimate with sources, refusal state, CSV. |
| Automate | Weekly digest | To build | Who paid, overdue, pocket totals, dollar shield. |
| Manage | Settings | To build | Country, currency, funding order, wallet, appearance, sign out. |
| Manage | **Debit card** (pay subscriptions and payments) | **Locked** | Needs a licensed card-issuing partner; Pawket never holds funds. |
| Plan | **Debt management** | **Locked** | Loans/debts, repayment plan, debt-free date, early-repayment simulation. |
| Earn / Protect | **Escrow and milestone payments** | **Locked** | Client funds a milestone up front; release on approval or after an inspection period. Needs its own program review and an arbitration design before any real money. |
| Earn | **Receive in your currency** (like Grey) | **Locked** | Each user gets account details to receive by bank transfer in their own currency (e.g. a naira account; USD/GBP/EUR accounts later), alongside their USDC wallet address. Money that arrives in local currency is converted to USDC at the live CoinGecko rate (rate and fee shown) and fills the pockets in the usual order. Invoices can offer "pay by bank transfer" too. Needs a licensed virtual-account / on-ramp partner; Pawket never holds the money. |
| Manage | **Transfer at the live rate** | **Locked** | Send money priced in your own currency (e.g. ₦50,000): Pawket converts from USDC at the current CoinGecko rate and shows the rate, fee and exact amount that arrives before you confirm. Bank payouts go through a licensed payout partner; Pawket never holds the money. |
| Automate | **Pawket agent** | **Locked** | Conversational assistant + proactive insights; acts only with the user's approval. The companion messages already on Home stay on. |

## Out of scope (roadmap slide only)
Investments / portfolio P&L (also risks looking like CoinGecko's sample app), bank account sync, credit cards, retirement planning.
