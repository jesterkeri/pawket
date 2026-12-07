# Pawket: Claude Code build brief (CoinGecko Long Tail hackathon, Consumer Apps track)

> Working name **Pawket** (paw + pocket), final pending a domain/handle check. Brand: a **tuxedo cat** (black and white, smart, "dressed for business") as logo/mascot; black-and-white base palette with one accent colour. Pawket is a NEW product: it is the Caracal idea rebuilt fresh on Solana. Wherever this file says "Caracal" for the new product, read "Pawket".

Read this whole file, then `BRIEF_CARD.md` and `DECISIONS.md` in this folder. If anything conflicts, BRIEF_CARD.md wins. Ask Joshua before changing scope.

## 0. One paragraph
Pawket is a money companion for freelancers paid in crypto. A freelancer signs up with email or Google and gets a Solana wallet with no seed phrase and no SOL needed. They send an invoice priced in their own currency. **Anyone can pay it from any Solana wallet, with no Caracal account**, in USDC, USDT or SOL. CoinGecko checks the token, quotes the price and values the payment. The money lands as USDC in the freelancer's on-chain pockets, which fill in the order the freelancer chose: Bills (rent, subscriptions, yearly bills), Tax, Goals, Buffer, then Spend. The home screen shows **Available to spend** and the companion explains what just happened: "You received 500 USDC. Rent took 200, subscriptions took 60, tax took 75. You have 165 available to spend."

## 1. Deadlines (Lagos time, WAT)
- Today Fri 4 Dec. **Feature freeze Sat 12 Dec.** Submit on Superteam Earn by **Tue 15 Dec 23:59 UTC** (aim for the morning of the 15th).
- Core flow working end to end on devnet by **Wed 9 Dec**.

## 2. Non-negotiable rules
1. **Fresh code.** New repo, all code written from Dec 2026. The Stellar Caracal (github.com/jesterkeri/caracal, caracal-wallet.vercel.app) is a DESIGN reference only: read its screens, copy and README structure for ideas; do NOT copy files or code across.
2. **Non-custodial.** User funds live in program accounts only the user controls. Caracal never holds user funds or keys. Fee sponsors and relayers pay fees only.
3. **Never ask for a seed phrase or private key.**
4. **Devnet first.** Everything must work on devnet; that is what judges run. Mainnet is optional and only if Joshua has a few dollars of SOL for fees. Never assume mainnet funds.
5. **CoinGecko API key is server-side only.** Never in the client bundle, never committed. `.env.example` with names only. Leaked keys disqualify the entry.
6. **"Data by Coingecko API"** attribution on every screen that shows CoinGecko data (follow CoinGecko's attribution guide).
7. **Numbers come from code, not the agent.** The ledger/tax engine compute; CoinGecko supplies rates; the companion only explains and proposes. It never invents figures and never moves money without the user approving.
8. **Tax = estimate,** sourced rule by rule, versioned by country and tax year, with a refusal mode when data is missing or stale. Call the check-up feature a "money check-up", never an "audit".
9. **Plain English, no crypto jargon in the UI** ("pocket", "get paid", "available to spend"). **No em dashes** in UI text or docs.
10. **VERIFY before relying:** anything marked VERIFY must be checked against current official docs first. If it does not work as assumed, stop and tell Joshua with an alternative.

## 3. Stack (suggested, VERIFY current versions)
- `apps/web`: Next.js (App Router), TypeScript, Tailwind, shadcn/ui, mobile-first. Deploy on Vercel.
- `programs/pockets`: Anchor (Rust) program.
- `packages/coingecko`: typed server-side client + caching (respect rate limits).
- `packages/tax`: pure TS tax engine, rules as data: `rules/NG/2026.json`, `rules/IN/2026-27.json`, `rules/GB/2026-27.json`, `rules/US/2026.json` (packs come from Joshua/Claude research; build the engine to accept them).
- `packages/ledger`: reads chain (payments + program events) into Postgres; computes pockets, bills coverage, available to spend.
- DB/auth: Supabase (Postgres + Google/email auth) or equivalent.
- Embedded wallet: VERIFY options (e.g. Privy, Phantom embedded wallets, Para, Web3Auth, Crossmint). Need: email/Google sign-in, Solana wallet created for the user, user holds the key, works on devnet.
- Fee sponsorship: VERIFY (e.g. Kora fee relayer, or Caracal as fee payer on transactions it builds). Sponsor pays fees only.
- Payments: Solana Pay **transaction requests** + Solana Actions/**Blinks** (`@solana/actions`), wallet adapter for "connect wallet" on the pay page.
- Swap: Jupiter for SOL/USDT -> USDC on MAINNET only. On devnet, use a clearly labelled test swap path (e.g. a fixed-rate test pool you control, or treat devnet USDT as 1:1). VERIFY devnet USDC mint (Circle devnet USDC); create a test USDT mint on devnet.

## 4. CoinGecko: the decision engine (VERIFY every endpoint and its plan tier in docs; Analyst plan key arrives via the hackathon form)
| Job | Data (check exact endpoint names) |
|---|---|
| Supported currencies at sign-up | supported vs_currencies list (NGN, INR, GBP, USD) |
| Live local value of USDC/USDT/SOL | simple price (ids usd-coin, tether, solana; vs ngn/inr/gbp/usd) |
| Quote an invoice in the client's currency and token | simple price across fiat + onchain token price on network `solana` |
| Safe to accept a token | onchain token info/security (mint/freeze authority), top pools + liquidity, top holders, recent trades. Plain-language verdict |
| Value at the moment paid (tax, records) | historical price / market chart range / OHLCV at the payment timestamp |
| Stablecoin peg check | USDC/USDT price vs 1 USD |
| Goals and bills in local currency, rate alerts | live + historical fiat rates |
| Dollar shield | local value at receipt vs local value now |
Show the market rate everywhere. On the tax screen, if the statutory rate differs (e.g. CBN for Nigeria), show both and the gap.

## 5. Pockets program spec (`programs/pockets`) - must be reviewed before any mainnet use
- One `Profile` PDA per user (owner = user's wallet). Holds pocket config and a USDC token vault owned by a PDA.
- Pockets: `Bills` (with a priority-ordered list of bill targets), `Tax` (bps), `Goals` (list with targets), `Buffer` (optional target or bps), `Spend` (remainder).
- Bill and goal **targets are stored in USDC base units** on chain. Local-currency bills (e.g. N300,000 rent) are converted to a USDC target off-chain using CoinGecko. Updating targets when the rate moves: DESIGN DECISION for Codex review. Preferred: owner signs a `set_targets` update, OR the owner grants a limited `updater` key that can ONLY change targets (never move funds), revocable in one tx. Document the choice.
- `pay_invoice(invoice_id, amount)`: anyone can call with their own funds. Transfers USDC into the vault and allocates in this order: Bills by priority up to each remaining target, then Tax %, then Goals, then Buffer, then Spend. Emits a `PaymentSplit` event with every amount and the invoice id.
- Invoice account: owner opens it with an exact USDC amount (or a quote with expiry); payment must match and can happen once; cancel by owner. (The Stellar version's "nobody can block an invoice by paying 1 unit first" property must hold.)
- `withdraw(pocket, amount, to)` and `mark_bill_paid(bill_id, amount)`: owner only.
- No admin key that can move user funds. If an upgrade authority exists on devnet, document it; plan to make it immutable or disclosed before mainnet.
- Tests: allocation math (rounding to Spend, nothing lost), priority order, targets partly filled, auth on every owner instruction, invoice exact-once, events.

## 6. "Anyone can pay" (hard requirement)
The public pay page `/{handle}/invoice/{id}` works with NO Caracal account:
1. **Solana Pay QR** (transaction request): wallet scans, Caracal's API builds the tx (swap if needed + `pay_invoice`), the payer signs.
2. **Connect wallet** on the page (Phantom, Solflare, Backpack via wallet adapter).
3. **Blink**: the invoice URL unfurls as a pay card on X (Actions spec, actions.json).
Show before paying: "You pay X SOL / USDT / USDC, network fee (covered by Caracal if sponsored), freelancer receives Y USDC". Quote expires (show countdown). CoinGecko safety + liquidity check before accepting SOL/USDT. After paying: receipt with amount in the client's currency, rate used, tx link.

## 7. Screens (mobile-first)
1. Sign-up: email/Google, country (NG, IN, GB, US, else USD), wallet created, choose funding order (Bills first etc.)
2. Home: **Available to spend** (local currency first), companion message, Invoices awaiting payment, Next bill, "Can I afford this?"
3. Bills: add rent/subscriptions/yearly bills (amount, currency, due/renewal date, priority); coverage + shortfall; mark paid
4. Goals: local-currency target + date, covered, shortfall, USDC needed, rate-change alert
5. Invoices: create (line items, currency, due date), share link/QR/Blink, statuses, overdue reminder (one tap)
6. Pay page (public): see section 6
7. Activity: each payment with local value at receipt, rate source, tx link
8. Tax: estimate for the user's country + tax year, sources per line, refusal state; CSV export of income records
9. Settings: currency, country, wallet address, sign out

## 8. Companion (agent), hackathon scope
- After each payment: explain the split in one short paragraph (numbers from the ledger).
- "Can I afford this?": user types an amount (and optional item); answer from ledger numbers: "If you spend $100 today you'll have $65 left. Rent and your planned subscriptions are covered."
- Stretch only: set up bills by talking ("Rent is N300,000 at month end, hosting $20 on the 8th, 15% tax"), shown as a plan to approve.
- LLM via Claude API, server-side. Pass it computed numbers; never let it calculate or move funds.

## 9. Day by day
- **Fri 4:** new repo + README skeleton; scaffold monorepo; VERIFY embedded wallet + fee sponsorship on devnet and create a wallet from the app; VERIFY CoinGecko endpoints with the key; Anchor program skeleton.
- **Sat 5:** pockets program (profile, invoice, pay_invoice with allocation order, withdraw) + tests; deploy to devnet.
- **Sun 6:** invoices + public pay page with connect wallet; USDC pay end to end; activity from chain events.
- **Mon 7:** Solana Pay transaction request + QR; Blink; USDT + SOL paths (devnet test swap); CoinGecko safety/liquidity + quote with expiry.
- **Tue 8:** home: available to spend, bills, goals (local currency, shortfall, alerts); companion explanation.
- **Wed 9:** tax engine wired with NG pack (+ others as research lands); CSV export; "Can I afford this?". **Core flow end to end.**
- **Thu 10:** recruit 5 to 10 real testers (Nigeria + India) on devnet; fix what they hit; receipts; reminders.
- **Fri 11:** polish, empty/error states, attribution everywhere, multi-country check (NGN/INR/GBP/USD).
- **Sat 12: FEATURE FREEZE.**
- **Sun 13 - Mon 14:** test on a fresh account x3, README, screenshots/GIFs, 3-minute video, build-in-public post (tag @coingecko_api @superteam).
- **Tue 15:** submit.

## 10. Definition of done (judge-facing)
- A judge following the README on devnet can: sign up -> set rent + a subscription -> create an invoice -> pay it from a separate plain Phantom devnet wallet (no Caracal account) in SOL -> see USDC land, pockets fill in order, companion explanation, Available to spend, tax estimate with sources. Under 3 minutes.
- README (required by the listing): what it is, live link, setup steps + `.env.example`, **"How Coingecko API is used"**, **"How Solana is used"**, 2 to 4 screenshots/GIFs, program address, what is built since 1 Dec (all of it), what is not done.
- Program tests pass; tax engine tests pass; no keys in git history.

## 11. Demo script (draft)
"Ada is a designer in Lagos. Her client in London opens her invoice from an X post and pays in SOL from Phantom. He has never heard of Caracal. Caracal checks the token and the price with CoinGecko, converts it, and Ada receives exactly 500 USDC. Her pockets fill the way she chose: rent first, then her Figma and hosting subscriptions, then tax. Caracal tells her: Rent and your subscriptions are covered. You have 165 USDC, about N240,000, available to spend. She asks: can I afford a N60,000 phone? Yes, and you're still on track for your laptop goal. Same app in rupees for Priya in Bangalore."

## 12. Out of scope (roadmap slide)
Bank withdrawal via payout partner, pay by card, recurring invoices, tax deadline calendar, Telegram/WhatsApp, catching direct transfers, collaborator split (stretch only if ahead), variable costs and debt, savings circles, trading gains.

## 13. Pending from Joshua
Extra features Joshua discussed with you (Claude Code) earlier: list them back to him so they can be sorted into must / nice / cut before Wed 9 Dec. Do not build them before that.

## 14. Report back
End of each day: what works (with devnet tx links), what's blocked, VERIFY results, and any scope question.


## 15. REBUILD INSTRUCTION (read first)
- Create a NEW repo (e.g. `pawket`). Rebuild the SAME DESIGN as the Stellar Caracal app (layout, screens, flows, copy style) but write all code fresh. Use caracal-wallet.vercel.app and its README/screens as visual and product reference. Do NOT copy files, components or code from the Caracal repo. New name, new tuxedo-cat logo, new colours.
- Reason: the hackathon only accepts work built from 1 Dec; the Stellar app and repo are public.

## 16. COMPLETE CHECKLIST: everything decided in planning (3-4 Dec)
Product and story
- [ ] Angle: "the money companion for freelancers paid in crypto: get paid by anyone, and always know what you can safely spend." A complete money companion that checks the user's finances (call it a "money check-up", never "audit").
- [ ] One main number on Home (Available to spend) + one companion message. Depth behind taps, no ten-tab dashboards.

Sign-up and wallet
- [ ] Email/Google sign-up, embedded Solana wallet, user holds keys, no seed phrase, sponsored fees. "Connect existing wallet" optional.
- [ ] Choose country at sign-up: sets currency everywhere.

Countries (one per continent)
- [ ] Nigeria (NGN), India (INR), United Kingdom (GBP), USA (USD). All four get FULL support incl. a tax pack. US = federal income tax + self-employment tax only; state tax = user-entered %.
- [ ] Any other country: currency level if CoinGecko supports the currency (tax pocket = user-set %, labelled "not an estimate"), else USD fallback. Adding a currency = config; adding full support = a new tax pack.
- [ ] Per-country tax years: NG and US Jan-Dec, UK 6 Apr-5 Apr, India 1 Apr-31 Mar.
- [ ] Tax scope: freelance INCOME only. Trading/capital gains shown as "not covered".
- [ ] Tax packs: NG pack exists (NTA 2025 + NRS Circular 2026/21; see Stellar repo packages/tax/rules/NG/2026.json as REFERENCE, re-type into the new format). IN/GB/US packs are being researched separately; build the engine to load them; do NOT invent rates.

Invoices and getting paid
- [ ] Invoices with line items, due date, currency (local or USD), drafts, statuses (waiting/paid/overdue/cancelled).
- [ ] Price in the freelancer's currency; CoinGecko quote converts to USDC with a visible EXPIRY countdown.
- [ ] ANYONE can pay with ANY Solana wallet, NO Pawket account: Solana Pay QR (transaction request), connect wallet on the pay page, and a Blink that unfurls on X.
- [ ] Pay tokens at launch: USDC (direct), USDT and SOL (both converted to USDC IN THE SAME TRANSACTION). Freelancer always receives USDC.
- [ ] Before paying show: you pay X / fee (Pawket can sponsor the client's fee) / freelancer receives Y USDC.
- [ ] CoinGecko safety + liquidity check before accepting SOL/USDT (and any future token): plain-language verdict.
- [ ] Stablecoin peg check for USDC/USDT.
- [ ] Client receipt after payment: amount in client currency, rate used, tx link.
- [ ] Overdue reminder: one tap (auto after due date if time allows).

Pockets (CENTREPIECE)
- [ ] Pockets: Bills, Tax, Goals, Buffer (optional), Spend. On-chain, user-owned.
- [ ] Bills pocket covers rent, monthly subscriptions (ChatGPT, Vercel, Figma, internet, phone), yearly/irregular bills (domains, annual plans, equipment, yearly rent). Each bill: amount, CURRENCY, due/renewal date, priority.
- [ ] Bills keep their own currency: USD bills stay USD; local bills (e.g. N300,000 rent) converted with CoinGecko; shortfall updates when the rate moves.
- [ ] User chooses the FUNDING ORDER. On payment: fill prioritised bills up to what is still needed, then Tax %, then Goals, then Buffer, then Spend. Example: 500 USDC -> rent 200, subscriptions 60, tax 75, 165 available.
- [ ] Mark a bill paid -> recorded against the money already reserved.
- [ ] Yearly rent accrues monthly (N1.2m/yr = N100k reserved each month), from the Ledger design.

Goals
- [ ] Local-currency target + due date; covered, shortfall, USDC needed to close it; alert if a rate change drops a funded goal below target.

Home / dashboard
- [ ] Available to spend (local currency first, USD toggle), Invoices awaiting payment, Your next bill, "Can I afford this?". Each number opens the screen to act on it.
- [ ] "Can I afford this?": "If you spend $100 today you'll have $65 left. Rent and your planned subscriptions are covered."

Companion (agent)
- [ ] After each payment: explains the split in plain words.
- [ ] Answers "Can I afford this?".
- [ ] Stretch: set up bills/rules by talking, shown as a plan to approve first.
- [ ] Rule: ledger/tax engine compute all numbers, CoinGecko gives rates, the agent only explains/proposes, never moves money without approval.

Records
- [ ] Activity: every payment with local value AT RECEIPT (CoinGecko historical), rate source, tx link.
- [ ] Show market rate everywhere; on tax screen show statutory rate (e.g. CBN) too when it differs, plus the gap.
- [ ] Weekly digest: who paid, what's overdue, what went to each pocket, what changed because of the exchange rate (dollar shield: value kept by holding USD vs local currency).
- [ ] CSV export of income history with local reference value on every receipt.
- [ ] Scam/spam token flag for random tokens in the wallet (CoinGecko security data).

Network and money
- [ ] DEVNET FIRST AND ONLY by default (Joshua has no funds for mainnet). Real testers use devnet with faucet tokens. Mainnet is optional, only if a few dollars of SOL appear. SOL->USDC: Jupiter on mainnet only; on devnet a clearly labelled test swap path.
- [ ] Caps if mainnet ever used (max $100 per invoice, "beta" label).

Hackathon requirements
- [ ] CoinGecko API data is core; key server-side only; never committed; "Data by Coingecko API" on every data screen.
- [ ] README: setup + .env.example, "How Coingecko API is used", "How Solana is used", 2-4 screenshots/GIFs, program address, what was built (all from Dec).
- [ ] 3-minute demo video (script in section 11). Hero moment in the first 60 seconds.
- [ ] Do not make it look like the Builder Kit "Wallet interface" recipe (no holdings/PnL hero).
- [ ] Build in public on X, tag @coingecko_api and @superteam.
- [ ] Feature freeze Sat 12 Dec; submit by Tue 15 Dec 23:59 UTC.

Nice to have only if core is done by ~10 Dec
- [ ] Collaborator split (pay a teammate their share in the same tx).

Roadmap slide (do NOT build)
- Bank withdrawal via payout partner (show amount landing after fees), pay by card (on-ramp), recurring invoices, tax deadline calendar, Telegram/WhatsApp alerts, catching direct transfers, agent-drafted late reminders, variable costs + debt with actuals, savings circles, trading gains.

Separate project (NOT part of Pawket)
- Krait (Trading track) is a different entry, built later only if Pawket's core works by ~10 Dec.
