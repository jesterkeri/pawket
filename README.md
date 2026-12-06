# Pawket

The money companion for freelancers paid in crypto: get paid by anyone, and always know what you can safely spend.

Built fresh on Solana for the CoinGecko Long Tail hackathon (Consumer Apps track), from 6 Dec 2026.

## Status

Frontend first, page by page, on mock data (`apps/web/src/lib/mock`). Chain, CoinGecko and the pockets program are wired in later behind the same data contracts.

| Page | State |
|---|---|
| Sign-up (`/signup`) | built, awaiting review |

## Run

```
cd apps/web
pnpm install
pnpm dev
```

Demo error states: `/signup?fail=google`, `?fail=email`, `?fail=wallet`.
