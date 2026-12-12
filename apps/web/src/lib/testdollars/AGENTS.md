# Test dollars

On devnet, Pawket gives people its own valueless test dollar (a mint Pawket controls) so they can try the product
without a faucet. A new account gets 50 once, to the passkey wallet linked to it on proof (see
`apps/web/src/lib/walletlink/AGENTS.md`). A client opening an invoice's pay page
can get exactly that invoice's amount, once per invoice, so they can pay it. The mint authority key lives only on the
server.

These rules cover this directory, `apps/web/src/app/api/test-dollars/`, `session()` in
`apps/web/src/lib/data/shared.ts`, and `supabase/migrations/20261207110000_test_dollar_grants.sql`, `supabase/migrations/20261208120000_test_dollars_r2.sql` and
`supabase/migrations/20261209100000_test_dollars_r3.sql` (the first two are live and are not edited; every later change goes
in a new migration), `supabase/migrations/20261212130000_wallet_links.sql` as the grant reads it (`test_dollar_link`),
and the proxy's matcher in `apps/web/src/proxy.ts` as it applies to the test-dollar routes.

## Code Review Rules

- Nothing is ever minted twice, whatever the network, the database or the auth service does: timeouts, lost
  confirmations, retries, concurrent requests, slow, lagging or incomplete nodes, and rolled-back blocks. Every grant
  is recorded before it is sent, and a reservation is given back only when the network proves the transaction can
  never land. Treat any path that gives a reservation back on weaker evidence as P0.
- The proof is the grant's once-only marker: a 1-byte System-owned account, at an address derived from the mint
  authority and the entitlement (sign-up user id or invoice id), created by the mint transaction itself, so a second
  transaction for the same entitlement fails whole. A grant counts as sent only when its marker exists at finalized
  commitment. A reservation is given back only when the finalized block height is past the transaction's last valid
  height AND the marker is absent at finalized commitment in a read at a slot at least where that height was seen
  (a transaction that was never submitted, or that the node's own preflight refused, is also given back). The
  preflight refusal is read only from the node's JSON-RPC answer itself: an HTTP 200, well-formed JSON-RPC 2.0 reply
  carrying this send's own id and an error and no result, whose error is a whole JSON-RPC error object (the
  preflight-failure code -32002 and a text message) with one of Solana's own transaction errors in its simulation
  result, in a shape Solana gives down to its inner instruction error (a named one, Custom with a u32, or BorshIoError
  with text), other than AlreadyProcessed.
  Any other answer to a send, however it is worded, keeps the reservation. Heights and slots count as evidence only
  when they are whole and not negative (a finalized height never past its slot, a last valid height above zero, and a
  marker read, present or absent, at a real slot no older than the height's); a stored last valid height is read only
  as a positive safe integer or a canonical decimal string; anything else proves nothing, and a blockhash whose last valid height is not real is not signed with. Signature
  history says nothing and is not used. Nothing is signed or reserved without a positive rent quote for the marker.
- Sign-up: exactly 50, once per account, per wallet and per inbox (one inbox written several ways counts once for
  Gmail, iCloud, Proton and Yandex; other providers' aliases are a documented residual; two different inboxes never
  count as one: elsewhere a +tag names the same inbox, and otherwise only invisible characters, spaces and quotes are
  dropped), only to the vault linked to the
  account (read by the account's id; nothing the request sends chooses where it goes), and at most 300 sign-up grants in any rolling 24 hours across everyone (unconfirmed ones count at
  any age; the refusal gives the wait in hours only when it is known).
- The sign-up grant goes only to a passkey wallet the account proved it controls: the vault linked to the account,
  with the LazorKit wallet account it was linked with (the SDK's `smartWallet`). The vault must be that account's vault
  (the program address for ["lk2:vault", account] under LazorKit's devnet v2 program) while the account exists on chain
  as a LazorKit wallet (owned by that program, first byte 0x21, read at confirmed commitment), and the vault, read at a
  slot no older than that wallet read, is one the wallet can spend from. Anything else (a marker,
  the mint authority, a plain key, another wallet's vault) is refused before anything is reserved, so it costs the
  account nothing. One vault is linked to one account, so no account can use up another's grant by naming its wallet.
- The sign-up grant also sends the wallet exactly 0.02 devnet SOL (`SIGNUP_DEPOSIT_LAMPORTS`) for its account deposits,
  in the same transaction as the 50 test dollars, so it goes with them or not at all, once per account. The pay-page
  grant sends no SOL.
- Pay page: exactly an open US-dollar invoice's amount, once per invoice, within the per-wallet daily limit and the
  global daily cap and count. Unconfirmed sends count toward every limit, at any age, until they are settled;
  confirmed ones count by when they were confirmed. The invoice link is the only credential: whoever opens the pay page
  first takes the invoice's one grant for the wallet they name (accepted, devnet only).
- Only on devnet with full configuration; otherwise every request answers unavailable, before any other answer.
- Every answer is plain words that are true for the person's real situation: never "signed out" when signed in, never
  "already received" or "sent" when nothing was or the outcome is not yet final.
- No secret (mint authority key, service role key, RPC key) reaches a response, a log or an error.
- Every request ends within 60 seconds (Vercel's limit) and never throws. The session proxy does not run before the
  test-dollar routes, so their budget starts with the request; the sign-up route checks (and refreshes) the session
  itself, inside that budget, and reads no body. A sign-up request that names the account it was made for (the
  x-pawket-account header, as setup sends) is refused, with nothing reserved or sent, when another account is signed
  in now.
- A reservation never blocks a person forever when nothing was minted, once the network answers about it: the sweep
  rotates through stale reservations, oldest checked first, and one bad or slow row never blocks the others.
- Every grant has a marker. A row without one (reserved before round 2) is never released or re-dated by a guess: the
  round-3 migration refuses to apply while one exists, so a person settles it from its transaction.
- The claim functions lock the wallet row and the invoice row they check until they commit. Release records are kept
  indefinitely.
- Code and migration comments describe the code as it is; a comment that claims more than the code does is a finding.
- Out of scope: the sign-up and pay page UI, row-level security for other tables (reviewed with the data layer), the
  passkey wallet, and live Vercel, Supabase or RPC behaviour.
