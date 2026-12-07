# BRIEF CARD: Long Tail (Superteam x CoinGecko API), Consumer Apps track

> Fill this in BEFORE any work. Joshua signs off. Re-check at every checkpoint. If the plan conflicts with this card, the card wins.

**Angle (Joshua, 3 Dec):** the perfect money companion for people paid in crypto. Pitch line: "Caracal is the money companion for freelancers paid in crypto: get paid by anyone, and always know what you can safely spend." (The track brief itself names "wallet companions" first.)

**Entry:** Caracal, rebuilt fresh on Solana from 3 Dec 2026 (code written new; the Stellar app at caracal-wallet.vercel.app is the design blueprint only).

## 1. Source
- Track listing: https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data
- Hackathon page + FAQ: https://superteam.fun/earn/hackathon/long-tail
- Builder Kit: https://faint-thicket-5vqq.here.now/index.html (source: github.com/cg-growth/content)
- CoinGecko excluded countries: https://support.coingecko.com/articles/1193865412-excluded-countries-list (Nigeria NOT excluded)
- Date read: 2026-12-03

## 2. Deliverable (from the listing)
Submit on Superteam Earn by **15 Dec 2026, 23:59 UTC** (00:59 Lagos, 16 Dec). Results 22 Dec. No Earn credits needed.
Form fields: public GitHub repo; demo video up to 3 min (YouTube, Loom or X, public link); project name + one-line pitch; "What role does Coingecko API play?"; "How does your project use Solana?"; team X handles; optional API feedback.
README must have: setup steps + .env.example (no real keys); "How Coingecko API is used"; "How Solana is used"; 2 to 4 screenshots or GIFs; for an existing project, what was built from 1 Dec.
Hard requirements:
- Working build (no slides/mockups/concept video only)
- CoinGecko API data is a CORE part of the product, used meaningfully
- Uses Solana (onchain data, wallet connect, signs a tx, pays, or uses a program)
- "Data by Coingecko API" attribution wherever data is shown (attribution guide)
- Never commit API keys. Leaked keys or fabricated results = out
- Not a Builder Kit recipe with a new skin (the "Wallet interface" recipe = holdings/PnL/safety badge viewer: do NOT make that the hero)
- One project, one track
- Projects built during the hackathon (from 1 Dec)

## 3. Scoring (verbatim from listing; no weights published)
| Bucket | What earns it | Our plan |
|---|---|---|
| Usefulness | "a real problem for a specific user. Would someone use it next week?" | Freelancer paid in dollars, lives in local currency. Real users quoted |
| Coingecko data at work | "the data drives the product, and it's used well" | CoinGecko = decision engine (section 6b) |
| Execution | "works end to end, and a judge can run it from the README" | Devnet run-it-yourself path; capped mainnet beta for real use |
| Solana integration | "onchain data, wallets, payments, programs, Actions or Blinks" | Embedded wallet, sponsored fees, pockets program, Solana Pay + Blink invoices, SOL to USDC swap in one tx |
| Design and demo | "clear UX and a clear 3-minute story" | One hero moment in the first 60 s |
| Track lens | "could someone new to crypto use it without help?" | Email/Google sign-up, no seed phrase, no SOL needed, no crypto words in UI |

Prizes (Consumer Apps): 1st $3,000 USDC + Lite plan; 2nd $2,000 + Lite; 3rd $1,250 + Lite; 4th/5th Analyst plan only. Cash = top 3 only. 50 submissions already on 3 Dec.

## 4. Past winners (see PAST_CONSUMER_WINNERS.md)
Solana Mobile CLOCK IN: Sprouts (1st, round-up savings shown as a garden), Vanna (one health indicator), Glyf (pay inside keyboard), Polaris (on-time payments build credit), OnePlan (group expenses), Envelope (no SOL for fees). Colosseum Eternal: Conta (payment account in BRL).
Common: attach a good habit to something people already do; one visual + one number; local currency first; no crypto friction; everyday stakes.

## 5. Sponsor narrative
CoinGecko wants its long-tail data (onchain tokens, pools, security, historical prices, fiat rates) used to help people "decide, pay, save or understand" with "a clear answer without jargon". Caracal fuses their prompts #2 (pay with any token, price in local currency, settle USDC), #4 (value at exact timestamp for tax) and #1 (plain-language token check) into one product for one person, plus a money layer none of them have.

## 6. Scope

### 6a. MUST HAVE (the centrepiece, perfect first)
1. Sign up with email/Google, embedded Solana wallet, sponsored fees (connect existing wallet optional). Choose country at sign-up.
2. Invoices priced in the freelancer's local currency or USD, CoinGecko quote with expiry, shared as a Solana Pay QR + Blink + link.
3. **Anyone can pay with any Solana wallet, no Caracal account** (QR, connect wallet, Blink on X). Caracal builds the transaction (Solana Pay transaction request) so the split still runs; Caracal can sponsor the client's fee. Pay in USDC, USDT or SOL (SOL swapped to USDC in the same tx after CoinGecko price + liquidity check). Show: you pay / fee / freelancer receives.
4. **On-chain pockets with rules** (Tax, Rent first, Goals, Spend), applied on payment. "Fill my rent pocket before Spend." CENTREPIECE.
5. **Local-currency goals**: target, due date, shortfall, USDC needed, rate-change alerts. CENTREPIECE.
6. Dashboard: Available to spend, Invoices awaiting payment, Next bill, "Can I afford this?". Each number leads to its action screen.

### 6b. CoinGecko as the decision engine
Safe to accept (token security + pool liquidity, plain language); quote in client currency; live local value of everything; value at receipt (historical price) for tax; safe to spend; goal shortfall and rate alerts; dollar shield (value kept vs local currency); stablecoin peg check (USDT/USDC); scam-token flag. Show statutory vs market rate where they differ (Ledger V2). VERIFY in docs: supported vs_currencies (NGN, INR, GBP, USD), onchain security/pools/top-holders endpoints and plan tier, historical resolution.

### 6c. NICE TO HAVE (after core works, cheap)
7. Weekly digest + CSV income export (local value per receipt, dollar shield)
8. Overdue reminders (one tap, auto after due date)
9. Client receipt (amount, CoinGecko rate, tx link)
10. Stretch "wow" only if ahead by 10 Dec: split with collaborators in the same tx

### 6d. CUT / roadmap slide
Bank withdrawal via payout partner, pay by card (on-ramp), recurring invoices, tax deadline calendar, Telegram/WhatsApp alerts, catching direct transfers, tax assistant, savings circles (Othello), trading gains / capital gains.

### 6e. Countries (one per continent)
| Country | Currency | Level |
|---|---|---|
| Nigeria | NGN | Full (tax pack exists: NTA 2025 + NRS Circular 2026/21) |
| India | INR | Full (tax pack to research) |
| United Kingdom | GBP | Full (tax pack to research) |
| USA | USD | Full, FEDERAL ONLY (income tax + self-employment tax); state = user-entered % |
Tax scope: freelance INCOME only, labelled estimate, sources on every rule, refusal mode. Per-country tax years (UK 6 Apr-5 Apr, India 1 Apr-31 Mar, US/NG Jan-Dec). Research from official sources (HMRC, Income Tax Dept India, IRS). Local review before real reliance. Others: currency level or USD fallback.

### 6f. Network (REVISED 3 Dec: Joshua has no funds for mainnet; devnet-first)
Devnet is the primary network: build, demo and real-user testing all on devnet (devnet SOL + test USDC/USDT from faucets). SOL->USDC swap: Jupiter is mainnet-only, so on devnet use a clearly labelled test swap path (or demo SOL pay on mainnet with a few dollars only if funds appear). Mainnet beta is OPTIONAL and only if a small amount of SOL is available for fees; never required for submission.

(Original plan below kept for reference.)

Build and test on devnet. README run-it-yourself = devnet. Capped mainnet BETA (max $100 per invoice, "beta" label) from ~10-11 Dec for real users + demo video. Pockets program reviewed (Codex) and heavily tested before mainnet. Non-custodial. Licensing check before scaling past beta.

### 6g. Rules
Non-custodial; never a seed phrase; no em dashes in UI or docs; no crypto jargon in UI ("pocket", "get paid"); no API keys in repo; "Data by Coingecko API" on every data screen.


### 6h. Update 3 Dec (Joshua + ChatGPT notes): complete money companion that checks the user's finances
- Payment tokens at launch: USDC (direct), USDT and SOL (both converted to USDC IN THE SAME TRANSACTION at checkout). Freelancer always receives USDC.
- "Rent first" becomes a **Bills pocket**: rent, monthly subscriptions (ChatGPT, Vercel, Figma, internet, phone), annual/irregular bills (domains, yearly plans, equipment), each with amount, CURRENCY and due/renewal date. USD bills stay USD obligations; local-currency bills (e.g. N300,000 rent) are converted with CoinGecko and the shortfall updates when the rate moves.
- **Funding order chosen by the user**: on payment, reserve what is still needed for prioritised bills, then Tax and Goals rules, then Available to spend. Example: 500 USDC -> rent 200, subscriptions 60, tax 75, 165 available.
- Marking a bill paid records it against the money already reserved.
- Optional **buffer** pocket for surprises/slow months.
- "Can I afford this?" = "If I spend $100 today, what is left after the bills I planned for?"
- **Caracal companion (agent)**, hackathon scope = 2 things: (1) proactive explanation after each payment ("You received 500 USDC. Rent took 200 ..."), (2) "Can I afford this?" Q&A. Stretch: set up bills and rules by talking ("Rent is N300,000 end of month, hosting $20 on the 8th, 15% tax"), shown as a plan to review and approve before applying.
- RULE (from Ledger 10-agent-boundary): the ledger and tax engine compute every number; CoinGecko supplies rates; the agent only explains and proposes. It never invents figures and never moves money without the user's approval.
- Wording: call the checking feature a "money check-up" or "review", not an "audit" (audit implies a professional assurance service).
- Roadmap (not hackathon): agent-drafted late-payment reminders, variable costs and debt payments with actuals, full rate-move narration.
- Track: still Consumer Apps (agent is a feature, not the product). One project, one track.

## 7. Demo (write before building)
Ada in Lagos. Client in London opens the invoice from an X post, pays in SOL from a plain Phantom wallet, no account. CoinGecko checks + quotes, USDC lands, pockets fill: "Rent and your subscriptions are covered. Here's what you have left to spend." (companion explains the split) Can I afford these shoes? Goal shortfall in naira. Tax estimate with sources. Quick switch to an Indian user: rupees + India tax. Real user quote. Under 3 minutes, hero moment in first 60 s.

## 8. Timeline (WAT)
- Wed 3 Dec: card sign-off; claim Analyst API key (deadline 12 Dec); verify CoinGecko endpoints + currencies; start UK/India/US tax research
- Thu 4 - Sun 7 Dec: wallet + sign-up, pockets program, invoices + pay page (any wallet), SOL/USDT path
- Mon 8 - Wed 10 Dec: CoinGecko layer, goals + alerts, dashboard, tax packs wired; recruit 5-10 real freelancers (Nigeria + India)
- Thu 10 - Fri 11 Dec: program review, capped mainnet beta, real user payments
- **Sat 12 Dec: FEATURE FREEZE**
- Sun 13 - Mon 14 Dec: testing, README, screenshots, 3-min video, build-in-public posts (tag @coingecko_api @superteam)
- Tue 15 Dec: submit early (deadline 23:59 UTC)
Clashes: Celo AOFB Mon 7 Dec (Attessa Gate), Solana Perps/PM Tue 8 Dec (Mako), Binance Wed 9 Dec (blocked). This card has priority; drop Attessa Gate first.

## 9. Open questions
- Exact CoinGecko endpoints and which need Analyst plan
- PHP/INR/GBP/NGN supported (now INR not PHP)
- Solana embedded wallet + fee sponsorship tooling (verify current options)
- Swap route for SOL to USDC on mainnet (Jupiter) inside a Solana Pay transaction request

- PENDING: extra features Joshua discussed with the Claude Code agent; review and fit into must/nice/cut before sign-off

## 10. Sign-off
- [ ] Joshua approved this card on:

## Checkpoint log
| Checkpoint | Date | Matches sections 2, 3 and 5? | Fixes |
|---|---|---|---|
| Draft | | | |
| Review | | | |
| Pre-submit | | | |
