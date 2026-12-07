# Pawket

Every penny, with purpose. Financial harmony, in your Pawket.

Pawket is a money companion on Solana, shaped by kakeibo, the Japanese way of mindful money. Get paid by anyone, in USDC; every payment is split into your own pockets (Bills, Tax, Goals, Buffer, Spend) so you always know what's safe to spend. Built fresh for the CoinGecko Long Tail hackathon (Consumer Apps track), from 6 Dec 2026.

## Status

The frontend is complete on mock data (`apps/web/src/lib/mock`): every screen designed and approved. The pockets program, CoinGecko and the chain are wired in behind the same data contracts.

- **Builders, start with [`HANDOFF.md`](HANDOFF.md)**, then [`FRONTEND_NOTES.md`](FRONTEND_NOTES.md).
- Planning docs are in [`docs/`](docs).
- This is the `frontend` feature branch. It is not merged into `main`.

## Run

```
cd apps/web
pnpm install
pnpm dev
```

Open `/signin`, or `/home` to go straight in. Every page has demo states in the URL (`?state=new | loading | error`, and more listed in `FRONTEND_NOTES.md`). A Preview panel (bottom right, dev only) switches theme, time of day, weather, page state, currency and companion.

## Screens

Home, Invoices, the public Pay page, Activity, Book, Bills, Goals, Yield, Split, Your week, Can I afford this?, Send money, Tax, Your wallet, Escrow, Debts, the Pawket card, Me. Locked for the hackathon (shown as "Coming soon"): the card, debts, milestone payments, escrow, sending to a bank, receiving in your own currency, the Pawket agent, yield and referrals.

Data by CoinGecko API.
