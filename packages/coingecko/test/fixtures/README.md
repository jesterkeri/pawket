# Fixtures

Real responses, saved with curl from the keyless public API (no key sent).
All fetched on 2026-12-07 (UTC). HTTP status in brackets.

| File | URL |
| --- | --- |
| supported_vs_currencies.json | https://api.coingecko.com/api/v3/simple/supported_vs_currencies [200] |
| simple_price.json | https://api.coingecko.com/api/v3/simple/price?ids=usd-coin,tether,solana&vs_currencies=ngn,inr,gbp,usd [200] |
| market_chart_range.json | https://api.coingecko.com/api/v3/coins/solana/market_chart/range?vs_currency=usd&from=2026-12-05&to=2026-12-06 [200] |
| rate_limit_429.json | https://api.coingecko.com/api/v3/coins/solana/market_chart/range?vs_currency=usd&from=2023-01-01&to=2023-01-03 [429, the real rate limit reply] |

## Not recorded: onchain endpoints

The onchain endpoints answer 401 without a key ("Requests without API key are
not allowed for this endpoint"), checked 2026-12-07 on
https://api.coingecko.com/api/v3/onchain/networks/solana/tokens/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/info
so no real response could be saved. Their parser tests use the response
examples printed in the official docs, kept in test/docs-examples.ts:

- Token info: https://docs.coingecko.com/reference/token-info-contract-address
- Top pools for a token: https://docs.coingecko.com/reference/top-pools-contract-address

These are the docs' own examples (trimmed to the fields the parser reads), not
captured live responses.
