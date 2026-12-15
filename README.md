<h1 align="center">Pawket</h1>

<p align="center"><i>Every penny, with purpose.</i><br>
<b>Kakeibo, the Japanese art of mindful money, rebuilt on Solana.</b><br>
Every dollar that comes in gets a purpose before you spend it: bills, tax, goals, a buffer, and what's left is yours, shown in your own currency with live CoinGecko rates.</p>

<p align="center"><b><a href="https://pawket-beta.vercel.app">Open the app</a> · <a href="#demo-video">Demo</a> · <a href="#proof">Proof</a> · <a href="programs/pockets/README.md">The program</a></b></p>

Kakeibo is the Japanese household money journal: you give money a purpose before you spend it. Pawket is that journal on Solana, and it fills itself in. Each payment divides into five pockets as it lands, bills are counted against the pocket that pays them, savings goals can be locked until a date, Tax shows what this year may owe (Nigeria for now), and "Can I afford this?" answers from what the pockets really hold.

It is built first for people paid in dollars who live in another currency, like a freelancer who needs to know what they can safely spend. They send an invoice as a link. The client opens it, pays in USDC from any Solana wallet, and needs no SOL for fees. On chain, the Pawket program splits that payment into the freelancer's own pockets (Bills, Tax, Goals, Buffer, Spend) in the same transaction. Pawket then shows the balance in the freelancer's own currency at the live CoinGecko rate, and every past payment at what it was worth on the day it landed. A wallet check reads every token in the wallet, so a scam token posing as USDC is named before anyone trusts it, and on mainnet asks CoinGecko whether each one is listed and traded. Sign-in is email or Google, and the wallet is a passkey: no seed phrase to write down and no SOL to buy.

Built for the CoinGecko Long Tail hackathon · Consumer Apps track ([how Pawket meets it](#how-pawket-meets-the-hackathon)). Built from 6 Dec 2026, on Solana devnet with test dollars.

## At a glance

| | |
|---|---|
| **What it is** | A web app for mindful money: an on-chain split into pockets, bills, savings goals, a tax estimate, "Can I afford this?", invoices anyone can pay, a balance and history in your own currency, and a token safety check |
| **Who it is for** | Freelancers and remote workers paid in USDC who live and spend in another currency (naira, rupees, pounds, and more) |
| **CoinGecko** | Live rates for the balance and invoice pricing, historical rates for each past payment, and token verification for the wallet check, on mainnet tokens ([how](#how-the-coingecko-api-is-used)) |
| **Solana** | A passkey smart wallet, an Anchor program that splits payments, Solana Pay and Actions (Blinks) for invoices, sponsored fees ([how](#how-solana-is-used)) |
| **Network** | Devnet only. Money is Pawket's devnet test dollars, a stand-in for USDC that the app hands out, worth nothing |
| **Try it** | [pawket-beta.vercel.app](https://pawket-beta.vercel.app), with Google, email, or the one-click demo account for judges |
| **Proof** | 2,380 web tests, 550 package tests and 126 program tests, run by CI on every push ([Proof](#proof)) |

**For an AI reviewer:** every claim below links to the file that keeps it. Start with [What a judge can do today](#what-a-judge-can-do-today), then the [code map](#code-map).

## The problem

A designer in Lagos is paid 500 dollars by a client in London. Today the client wires money or pays through a platform that takes a cut and holds it for days. If they pay in USDC instead, the designer gets a wallet address and a number in dollars. Then the work starts: what is 500 USDC in naira today, how much of it is rent, how much is tax set aside, what is left to spend. That lives in a spreadsheet or in their head. Crypto wallets show tokens and charts, not "you can spend this much". And anyone can airdrop a token named USDC into the same wallet, so the number on screen is not even safe to trust.

## The idea

Pawket does those steps for them. The freelancer chooses once how a payment divides (say 30% Bills, 15% Tax, 10% Goals, 10% Buffer, the rest Spend). From then on every payment is split as it arrives, on chain, and Pawket answers in their currency: what came in, what it was worth, and what is theirs to spend.

### What a judge can do today

On [pawket-beta.vercel.app](https://pawket-beta.vercel.app), on devnet:

1. **Sign in** with Google, email, or **Try Pawket with a demo account** (a real account made for you, with a random password shown once). Choose your country.
2. **Get a wallet.** Pawket creates a LazorKit passkey wallet ([`lib/wallet`](apps/web/src/lib/wallet/index.ts)), sends it 50 test dollars ([`lib/testdollars`](apps/web/src/lib/testdollars/chain.ts)), and sets up your pockets on chain with `init_profile` ([`lib/services/account`](apps/web/src/lib/services/account/index.ts)). If your device first asks you to choose a passkey, press Cancel: the next window makes yours. Setup asks for your passkey a few times. The 50 test dollars go into **Spend** (the program's `deposit`), so Home opens with money to look at; a payment is what fills the other pockets.
3. **Choose your split** on Split. It is saved on chain with `set_split`.
4. **Send an invoice** from Invoices. Price it in **US dollars** for this walk: the test-dollar button in step 5 covers dollar invoices. Your own currency works too, converted at the CoinGecko rate. It opens on chain with `open_invoice` ([`invoices/client.ts`](apps/web/src/lib/services/invoices/client.ts)).
5. **Pay it as the client.** Open the invoice link in another browser that has Phantom or Solflare, with the wallet switched to Solana devnet. Connect it, press **Get test dollars for this invoice**, and pay. Pawket's sponsor pays the fee, so the client needs no SOL ([`lib/pay/sponsor.ts`](apps/web/src/lib/pay/sponsor.ts)). The program's `pay_invoice` splits the money into the pockets in that same transaction ([`programs/pockets`](programs/pockets/src/lib.rs)). The same invoice is also a Solana Action, so a Blink-aware wallet can pay it from a link.
6. **See it land.** Home shows the balance in your currency at the live CoinGecko rate, and what came in over the last six months. Activity lists each payment at what it was worth on the day it arrived, each linking to its transaction on the Solana explorer.
7. **Check your wallet.** Your wallet lists every token in it and checks each one: is it the real mint, who can make more of it, is it a known scam pattern. CoinGecko only covers mainnet tokens, so on devnet the card says it has nothing on them; for a mainnet wallet the same check also asks CoinGecko whether the token is listed and whether anyone trades it ([`lib/live/wallet.ts`](apps/web/src/lib/live/wallet.ts), [`lib/live/verdict.ts`](apps/web/src/lib/live/verdict.ts)).
8. **See the tax on it.** Tax estimates Nigeria's 2026 income tax on what you've been paid this year, so choose Nigeria at setup to see it; any other country gets a plain "Pawket can't estimate this one". The first ₦800,000 a year is tax-free, so tax shows once payments pass about 600 dollars; the test-dollar button covers an invoice of up to 1,000 ([`read/tax.ts`](apps/web/src/lib/services/read/tax.ts), [`packages/tax`](packages/tax)).
9. **Add a bill and ask a question.** Bills saves to your account and counts your Bills pocket against what is due ([`read/bills.ts`](apps/web/src/lib/services/read/bills.ts)). Can I afford this? answers from what your pockets hold, your bills and your last months of payments ([`read/afford.ts`](apps/web/src/lib/services/read/afford.ts), [`lib/afford`](apps/web/src/lib/afford/what-if.ts)).
10. **Save for something.** Add a goal with a price and a date, then move money in from Spend. Both are signed with your passkey and happen on chain ([`lib/services/goals`](apps/web/src/lib/services/goals/index.ts)). From then on the Goals share of every payment fills it. A locked vault refuses to give money back before its date, and the program enforces that, not the page.

Book, Your week and Send money are designed and built on sample data, and each says so at its top ("Coming soon"). See [What is live and what is a preview](#what-is-live-and-what-is-a-preview).

### Screenshots

Taken from the app's own screens with its sample data (`?state=ready`, or a sample invoice), so the names and amounts are made up.

**Home**: what you can spend, in your own currency at the CoinGecko rate, beside the pockets each payment filled.

![Home: available to spend in naira, the five pockets, recent payments and money in by month](docs/screenshots/home.png)

**Pay page**: what the client sees from the invoice link.

![Pay page: the invoice, the checked USDC mint, and the wallet buttons](docs/screenshots/pay.png)

**Tax**: what this year's payments likely owe, and how much is already set aside.

![Tax: the estimate for Nigeria in 2026, income by type, and the Tax pocket](docs/screenshots/tax.png)

## Demo video

[![Watch the Pawket demo](https://i.ytimg.com/vi/-DeLzyvn0yk/hqdefault.jpg)](https://youtu.be/-DeLzyvn0yk)

**[Watch the demo on YouTube](https://youtu.be/-DeLzyvn0yk)** (2:52). One real payment on devnet, start to finish: send a $1,000 invoice, pay it from another wallet, and watch it split into pockets and land in naira. Then Can I afford this?, Bills, Goals, Activity and Tax, all on the same account.

## How the CoinGecko API is used

CoinGecko is how Pawket turns dollars on a chain into an answer in someone's own currency, and how it checks whether a mainnet token is listed and traded (it has no devnet tokens). The client is [`packages/coingecko`](packages/coingecko/src/index.ts).

| Endpoint | What Pawket decides with it | Where |
|---|---|---|
| `/simple/price` (USDC, USDT, SOL in the user's currency) | The balance in your currency on Home, and the dollar amount of an invoice priced in naira, rupees or pounds | [`lib/live/rates.ts`](apps/web/src/lib/live/rates.ts), [`read/deps.ts`](apps/web/src/lib/services/read/deps.ts), [`invoices/deps.ts`](apps/web/src/lib/services/invoices/deps.ts) |
| `/coins/usd-coin/market_chart/range` | What each past payment was worth on the day it landed (Home, Activity, and Tax when the Central Bank of Nigeria has no rate for the day). Home looks up its newest 8 transaction hours and the other two 40; older ones use today's rate | [`read/deps.ts`](apps/web/src/lib/services/read/deps.ts) |
| `/coins/solana/contract/{mint}` | Is this token the verified mint, and is it listed | [`lib/live/wallet.ts`](apps/web/src/lib/live/wallet.ts) |
| `/onchain/networks/solana/tokens/{mint}/info` and `/pools` | Liquidity and honeypot signals behind the wallet check's verdict | [`lib/live/wallet.ts`](apps/web/src/lib/live/wallet.ts), [`lib/live/verdict.ts`](apps/web/src/lib/live/verdict.ts) |

A linked CoinGecko credit sits next to every place its data is shown: Home and Me ("Data by CoinGecko API", with today's rate), Activity, Invoices, a new invoice priced in your currency, a Pay page priced in another currency, the updates bell, Bills, Goals, Can I afford this?, Tax and Your wallet ([`CoinGeckoCredit`](apps/web/src/components/ui/CoinGeckoCredit.tsx)). Each Activity entry shows the rate it used, its source and the time it was taken, or says when CoinGecko had no price for that day and today's rate was used instead ([`ActivityView.tsx`](apps/web/src/app/activity/ActivityView.tsx)).

## How Solana is used

| Piece | What it does | Where |
|---|---|---|
| Pockets program (Anchor, devnet `65fNUkFcqv13aAmqNJuCGUtCBiVWAsAYqsbKfnCmAgcM`) | Holds a profile's money in a vault and books each payment to the pockets in the same instruction; invoices open, re-price, cancel and get paid once, for exactly their amount | [`programs/pockets`](programs/pockets/src/lib.rs), [trust model](programs/pockets/README.md#trust-model) |
| Pockets client | Builds and decodes the program's instructions, accounts and events | [`packages/pockets-client`](packages/pockets-client/src/instructions.ts) |
| LazorKit passkey wallet | The user's wallet: a smart wallet unlocked by a passkey, its fees paid by Pawket's own relayer | [`lib/wallet`](apps/web/src/lib/wallet/index.ts), [`lib/relay`](apps/web/src/lib/relay/check.ts) |
| Solana Pay and Actions | Each invoice is a transaction request and an Action, so a wallet or Blink can pay it | [`api/pay/[id]`](apps/web/src/app/api/pay/[id]/route.ts), [`api/actions/pay/[id]`](apps/web/src/app/api/actions/pay/[id]/route.ts), [`actions.json`](apps/web/src/app/actions.json/route.ts) |
| Sponsored fees | One Pawket key pays every fee, behind two separate checks. For someone paying an invoice it signs only a `pay_invoice`. For a user's own wallet it signs only LazorKit's create-wallet and execute transactions, up to a fixed cost, for signed-in users | [`lib/pay/sponsor.ts`](apps/web/src/lib/pay/sponsor.ts), [`lib/relay`](apps/web/src/lib/relay/check.ts) |
| On-chain history | Home and Activity read the wallet's transactions and the program's events | [`read/chain.ts`](apps/web/src/lib/services/read/chain.ts) |
| Test dollars | Pawket's own devnet mint (`7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z`), minted once per entitlement | [`lib/testdollars`](apps/web/src/lib/testdollars/chain.ts) |

## What is live and what is a preview

<details>
<summary><b>Live screens</b>: real accounts, real devnet transactions, real CoinGecko data</summary>

| Screen | Reads | Where |
|---|---|---|
| Sign in, setup | Supabase auth (email, Google, demo account), LazorKit, `init_profile` | [`app/signin`](apps/web/src/app/signin), [`lib/services/account`](apps/web/src/lib/services/account/index.ts) |
| Home | Balance, pockets, six months of money in, recent activity | [`read/actions.ts`](apps/web/src/lib/services/read/actions.ts) |
| Activity | Every payment and pocket move, 20 at a time, with "See more" | [`read/actions.ts`](apps/web/src/lib/services/read/actions.ts) |
| Invoices, new invoice | Invoices saved in Supabase and opened on chain | [`lib/services/invoices`](apps/web/src/lib/services/invoices/index.ts) |
| Pay page | The public invoice, payer wallet connect, sponsored payment, receipt | [`app/pay/[id]`](apps/web/src/app/pay/[id]), [`lib/pay`](apps/web/src/lib/pay) |
| Split | The split, saved on chain | [`app/split`](apps/web/src/app/split) |
| Your wallet | The token check | [`lib/services/wallet`](apps/web/src/lib/services/wallet/actions.ts) |
| Tax | This year's payments for work at the Central Bank of Nigeria's official rate for the day (CoinGecko's when the bank has none), Nigeria's 2026 bands, and what is in the Tax pocket. Nigeria only | [`read/tax.ts`](apps/web/src/lib/services/read/tax.ts), [`lib/tax`](apps/web/src/lib/tax/cbn-rates.ts) |
| Bills | The bills you saved, and how far the Bills pocket covers each, the ones to fill first and then the soonest due | [`read/bills.ts`](apps/web/src/lib/services/read/bills.ts) |
| Can I afford this? | Pocket balances, bills due in the next 30 days, and the last three whole months of payments. It says so when there is not enough to answer from | [`read/afford.ts`](apps/web/src/lib/services/read/afford.ts), [`lib/afford`](apps/web/src/lib/afford/what-if.ts) |
| Goals | What each goal holds and whether it is locked, from the network; its name, picture and date, from your account | [`read/goals.ts`](apps/web/src/lib/services/read/goals.ts), [`lib/services/goals`](apps/web/src/lib/services/goals/index.ts) |
| Me | Profile, currency, CoinGecko credit | [`app/me`](apps/web/src/app/me) |

Any live screen also has sample states for design review, reached only by adding `?state=` to its URL.

</details>

<details>
<summary><b>Previews</b>: designed and built on sample data, marked "Coming soon"</summary>

Book, Your week and Send money render sample data from [`lib/mock`](apps/web/src/lib/mock/index.ts) and open with a note saying so ([`PreviewNote`](apps/web/src/components/ui/PreviewNote.tsx)). The program already has the instructions for moving between pockets and withdrawals; no screen calls them yet. Escrow, debts, the card, yield and the agent are switched off ([`lib/features.ts`](apps/web/src/lib/features.ts)).

</details>

## How Pawket meets the hackathon

The Consumer Apps track asks for "something people would actually use in their everyday lives", using CoinGecko data to help people "decide, pay, save or understand", with "a clear answer without jargon or ten-tab dashboards".

| Criterion | How Pawket meets it | Where to check |
|---|---|---|
| Eligibility: CoinGecko API data a core part | Every amount in the user's currency and every past payment's value comes from the CoinGecko API, and so do the listing and trading checks on a mainnet token | [How the CoinGecko API is used](#how-the-coingecko-api-is-used), [`packages/coingecko`](packages/coingecko/src/index.ts) |
| Eligibility: uses Solana | A passkey wallet, an Anchor program that splits each payment, invoices as Solana Pay requests and Actions | [How Solana is used](#how-solana-is-used) |
| Usefulness: "a real problem for a specific user. Would someone use it next week?" | A freelancer paid in USDC sends an invoice, gets paid, and sees what is theirs to spend in their own currency | [The problem](#the-problem), steps 4 to 6 of [What a judge can do today](#what-a-judge-can-do-today) |
| CoinGecko data at work: "the data drives the product, and it's used well" | Live rates price invoices and balances, historical rates value each past payment on its own day, token data feeds the wallet check's verdict on mainnet tokens | [`read/deps.ts`](apps/web/src/lib/services/read/deps.ts), [`lib/live/verdict.ts`](apps/web/src/lib/live/verdict.ts) |
| Execution: "it works end to end, and a judge can run it from the README" | The demo account, test dollars and sponsored fees let a judge go from sign-in to a split payment with no setup | [What a judge can do today](#what-a-judge-can-do-today), [Run it locally](#run-it-locally) |
| Solana integration: "onchain data, wallets, payments, programs, Actions or Blinks" | All of them: the program, the passkey wallet, sponsored payments, Actions, and history read from the chain | [`programs/pockets`](programs/pockets/src/lib.rs), [`api/actions/pay/[id]`](apps/web/src/app/api/actions/pay/[id]/route.ts) |
| Design and demo: "clear UX and a clear 3-minute story" | No seed phrase and no SOL to buy; the screens talk about money, with amounts in the user's own currency | [Demo video](#demo-video) |
| Track lens: "could someone new to crypto use it without help?" | Sign-in by email, Google or the demo account; the wallet is a passkey; the payer needs no SOL | [`lib/wallet`](apps/web/src/lib/wallet/index.ts), [`lib/pay/sponsor.ts`](apps/web/src/lib/pay/sponsor.ts) |

## Proof

| Suite | Count | Command |
|---|---|---|
| Web app (vitest) | 2,380 | `pnpm --filter web test` |
| CoinGecko client | 38 | `pnpm --filter ./packages/coingecko test` |
| Pockets client | 206 | `pnpm --filter ./packages/pockets-client test` |
| Tax engine | 306 | `pnpm --filter ./packages/tax test` |
| Pockets program (Rust, LiteSVM) | 126 | `cargo test` after `cargo build-sbf` |

CI runs all of them, plus typecheck and lint, on every push ([`.github/workflows`](.github/workflows)). Features were attacked by an adversarial test writer while they were built; the tests that proved a defect are kept as regression tests (the `adversary-*` files).

## Code map

```
apps/web                 Next.js app (the whole product)
  src/app                screens and API routes (pay, actions, test-dollars, wallet link, demo account)
  src/lib/services       what each screen reads and writes: read, invoices, pay, wallet, account
  src/lib/live           CoinGecko rates and the wallet check's verdict
  src/lib/pay            the payment builder and the sponsor's one signing rule
  src/lib/mock           sample data for the preview screens
packages/coingecko       typed CoinGecko client with caching and plan limits
packages/pockets-client  instructions, accounts and events of the pockets program
packages/tax             tax estimate engine (used by the Tax page)
programs/pockets         the Anchor program (devnet)
supabase/migrations      tables, row-level security, test-dollar and pay limits
```

Read first: [`programs/pockets/src/lib.rs`](programs/pockets/src/lib.rs), [`lib/pay/build.ts`](apps/web/src/lib/pay/build.ts), [`lib/live/verdict.ts`](apps/web/src/lib/live/verdict.ts), [`lib/services/read/actions.ts`](apps/web/src/lib/services/read/actions.ts).

## Run it locally

With no outside account, the tests run in a fresh clone:

```
pnpm install
pnpm --filter web exec next typegen
pnpm --filter web test
pnpm --filter "./packages/*" test
```

The program tests need the Solana CLI 3.1.10 and Anchor:

```
cargo build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy
cargo build-sbf --manifest-path programs/pockets/tests/fixtures/wallet/Cargo.toml --sbf-out-dir target/deploy
cargo test
```

Running the app needs a Supabase project (apply `supabase/migrations`) and a CoinGecko API key. Copy [`.env.example`](.env.example) and [`apps/web/.env.example`](apps/web/.env.example), fill them in, then `pnpm --filter web dev`.

| Setting | What it turns on |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Accounts, invoices, limits, the demo account |
| `COINGECKO_API_KEY`, `COINGECKO_PLAN` | Rates, history and the wallet check |
| `SOLANA_RPC_URL`, `NEXT_PUBLIC_SOLANA_RPC_URL`, `SOLANA_NETWORK`, `PAWKET_SOLANA_CLUSTER` | Which devnet RPC to read and send through |
| `NEXT_PUBLIC_WALLET_RP_ID`, `NEXT_PUBLIC_RELAYER_URL` | The passkey wallet's domain, and another fee relayer in place of Pawket's own `/api/relay` |
| `PAWKET_SPONSOR_SECRET_KEY` | The key that pays network fees: the payer's on an invoice, and each Pawket wallet's. It needs devnet SOL |
| `TEST_DOLLAR_MINT_AUTHORITY_SECRET` | Minting devnet test dollars |

## Honest limits

- **Devnet only.** Money is test dollars with no value. The program is upgradeable by Pawket's deploy key on devnet; before mainnet it is audited and made immutable or put behind a multisig ([trust model](programs/pockets/README.md#trust-model)).
- **Previews.** The three screens above are sample data. Withdrawing and moving between pockets exist in the program and its client but no screen calls them yet.
- **History depth.** Home and Activity read up to 200 recent transactions per load, covering six months; older history is not shown. A stored monthly summary is the next step.
- **Tax.** An estimate for Nigeria in 2026 only, not tax advice. It counts what came into the pockets, not a salary or other pay, and leaves out rent relief, withholding tax and stamp duty (the page says so). The rules come from published summaries of the law (PwC, KPMG and others), not from its text. Past 200 transactions it refuses rather than leave payments out.
- **Payments the app does not see.** Money sent straight to the wallet, outside an invoice, is not split until it is sorted.
- **Wallet check.** It judges a token's metadata from its first 4 KB, reads names over 256 characters from their first 2 KB, and leaves out Scaled UI Amount tokens that round to zero. A Token-2022 mint the node returns only as raw bytes shows as unknown, never as known, even when it is a scam. Scam-bait words are read in English only.
- **Pay page.** A page left open after its invoice closes can still offer test dollars; an owner who links a new wallet leaves old invoice links unpayable; invoices over 9 billion in a non-dollar currency compare as floating point. An invoice already paid shows "Already paid" with a receipt button and a general explorer link, not the payment's own transaction. The Pay page needs a wallet that signs directly (Phantom or Solflare on devnet); when a payment's outcome is unclear it says to check the wallet before paying again, and never claims nothing was taken unless the wallet reports the payer declined.
- **Rates.** Home's price lookup uses CoinGecko's hourly history for recent days.
- **No users yet.** Pawket has not been tested with outside users; the demo account is there so a judge can try it without sharing an email.

Pawket was built during the hackathon, from 6 Dec 2026. Parts of its sign-in, setup and tax estimate were adapted from the author's earlier project, Caracal, with permission.
