# Pay routes

## Code Review Rules

What `/api/pay/[id]`, `/api/actions/pay/[id]` and `/actions.json` must guarantee. Every bullet has a test in `apps/web/test/pay-*.test.ts` or `adversary-pay-r*.test.ts`.

- Limits are counted in the database (`pay_limit_counters`, functions granted to `service_role` only, RLS on, no policies), never in server memory. Two instances, and a restart, share them.
- Every `GET` and `POST` to `/api/pay/[id]` and `/api/actions/pay/[id]` is counted first, after the configuration check (which reads no database or network): one atomic attempt count before the body is read and before the database or the network is used, so malformed and bad input counts too. A full global attempt limit refuses at once and counts nothing (it only clears time windows that have ended); otherwise the per-client limit is counted first, then, only if that fits, the global attempt limit, all as one decision: a request the global limit refuses never spends its client's allowance. An attempt is never released, whatever the outcome. Exempt, and only these: `/actions.json` and every route's `OPTIONS` (CORS preflight) request, which return fixed responses without the database, the network or signing.
- A request for an invoice the database marks cancelled still reads the chain: if the invoice is paid there, the answer is "already been paid", otherwise "cancelled".
- A display name that draws nothing visible (only invisible, filler or blank characters) counts as no name.
- A transaction is handed out only after a second atomic call counts it against the shared sponsor budget. If that call fails or the budget is reached, no transaction is returned.
- If the database cannot answer, the answer is "Payments are temporarily unavailable. Please try again in a few minutes." and there is no transaction.
- Expired windows are deleted by the same functions, so the counter table stays bounded.
- The client is the host-reported address (`x-real-ip`, then `x-forwarded-for`): an IPv6 client by its /64, an IPv4-mapped address as the IPv4 client. A request with no address counts against one shared "unknown" client, never exempt.
- Before any RPC data is used, the RPC's genesis hash must equal the configured cluster's (checked once per server process for each RPC address; the address is Pawket's own setting). A mismatch answers "unavailable" and never shows the RPC URL.
- Refusal order: the invoice and its on-chain amount, then the payer's funds, then the goal scan.
- For a USD invoice the stored total in base units (6 decimals, exact) must equal the on-chain amount, otherwise "being updated, try again shortly". Non-USD invoices are not compared.
- The routes read the chain at "confirmed": a payer is refused as soon as a cancellation is confirmed. A transaction handed out earlier fails on chain once the cancellation lands.
- The wallet message and the Action card always name the recipient: the display name, or the wallet address as first 4 + "…" + last 4 characters when the name is missing or empty after sanitising.
- An off-curve (smart wallet) payer is refused with the compatible-wallet message, after the invoice checks (a paid or cancelled invoice says so first). No wallet is named. The payer must sign directly.
- The payer's token accounts are listed for the configured mint only. More than 100 accounts, or a list that cannot be read in full, answers "We couldn't check your balance right now. Try again in a moment." and never "not enough dollars".
- Insufficient funds with several accounts says no single account holds enough and gives the largest usable (not frozen) account's amount, not the wallet total.
- The goal-scan bound says the owner has too many past goals for this link to pay right now, not a network error.
- Both pay routes export `maxDuration = 60`, and one request's budget (body wait, two limit calls, the work budget) stays under 55 s.
- The sponsor signs only through `signAsSponsor`: one `pay_invoice`, an optional compute limit, the sponsor as fee payer and the payer as the only other signer.
- Nothing in a response, log line or error carries the RPC URL, a key or a secret.
- The session proxy (`src/proxy.ts`) does not run on `/api/pay/*`, `/api/actions/*` or `/actions.json`: nothing reaches the network before a pay request is counted.
- Known limits (to fix after 15 Dec, Codex Pay page round 1): a Pay page left open can still claim test dollars for an invoice that has since been paid, cancelled or repriced on chain (the grant checks the database row), and announces the amount the page showed; an invoice issued before its owner links another wallet is looked up under the new wallet, so its link stops working; the sample invoice (`/pay/INV-...`) still passes through the session proxy, so a signed-in visitor's request asks Supabase Auth once; a non-USD invoice past about 9 billion dollars compares amounts as floating-point numbers.
- Known limit (to fix after 15 Dec, Codex Pay page round 2): an invoice already paid by someone else, or reloaded after
  paying, shows "Already paid" with Save receipt and a generic Explorer link, though the page has no transaction of its own.
- Since Codex Pay page round 2 the page never says a payment expired: a payment not seen after the whole wait is "check
  your wallet", because the browser's node can lag the one that took it. Only the wallet's standard user-rejected code
  (4001) is "nothing left your wallet".
