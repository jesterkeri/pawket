# Test dollars

On devnet, Pawket gives people its own valueless test dollar (a mint Pawket controls) so they can try the product
without a faucet. A new account gets 50 once, to the wallet recorded for it. A client opening an invoice's pay page
can get exactly that invoice's amount, once per invoice, so they can pay it. The mint authority key lives only on the
server.

These rules cover this directory, `apps/web/src/app/api/test-dollars/`, `session()` in
`apps/web/src/lib/data/shared.ts`, and `supabase/migrations/20261207110000_test_dollar_grants.sql`.

## Code Review Rules

- Nothing is ever minted twice, whatever the network, the database or the auth service does: timeouts, lost
  confirmations, retries, concurrent requests, slow, lagging or incomplete nodes, and rolled-back blocks. Every grant
  is recorded before it is sent, and a reservation is given back only when the network proves the transaction can
  never land. Treat any path that gives a reservation back on weaker evidence as P0.
- Sign-up: exactly 50, once per account, per wallet and per inbox (one inbox written several ways counts once for
  Gmail, iCloud, Proton and Yandex; other providers' aliases are a documented residual), only to the account's own
  recorded wallet.
- Pay page: exactly an open US-dollar invoice's amount, once per invoice, within the per-wallet daily limit and the
  global daily cap and count. Unconfirmed sends count toward every limit until they are settled.
- Only on devnet with full configuration; otherwise every request answers unavailable, before any other answer.
- Every answer is plain words that are true for the person's real situation: never "signed out" when signed in, never
  "already received" or "sent" when nothing was or the outcome is not yet final.
- No secret (mint authority key, service role key, RPC key) reaches a response, a log or an error.
- Every request ends within 60 seconds (Vercel's limit) and never throws.
- A reservation never blocks a person forever when nothing was minted, except the documented case of a node without
  history.
- Code and migration comments describe the code as it is; a comment that claims more than the code does is a finding.
- Out of scope: the sign-up and pay page UI, row-level security for other tables (reviewed with the data layer), the
  passkey wallet, and live Vercel, Supabase or RPC behaviour.
