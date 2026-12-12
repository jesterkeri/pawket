# Wallet link

A Pawket account's passkey wallet (a LazorKit wallet: its vault holds the money) is linked to the account only on
proof that the account's passkey controls it. The link decides where the sign-up test dollars go, and which wallet
Pawket shows as the account's. Devnet only.

These rules cover this directory, `apps/web/src/app/api/wallet/`, `supabase/migrations/20261212130000_wallet_links.sql`,
`getWalletAddress` in `apps/web/src/lib/data/wallet.ts`, and the proxy's matcher in `apps/web/src/proxy.ts` as it
applies to the wallet routes.

## Code Review Rules

- A wallet row is written only by `link_wallet`, which only the service role can call, and only after the account's
  passkey signed the account's challenge for that vault. A signed-in browser can only read its own wallet row; it
  cannot insert, change, delete or truncate one, or read or write challenges.
- The proof is LazorKit's `verifyWalletMessage`: the signature is checked against the key stored on chain in an
  Owner authority of the named wallet account for the passkey's credential, never a key the request sends; under
  Pawket's relying party (`NEXT_PUBLIC_WALLET_RP_ID`) and, except on localhost, the page origin `https://<rpId>`; on
  devnet, from a node whose genesis hash is devnet's (any other node is refused as not set up, not as busy); and the
  named wallet account must be a wallet of LazorKit's devnet v2 program (owned by it, its wallet discriminator first)
  whose vault it can spend from (not made yet, or a plain System Program account with no data), as the grant requires
  too, just before it reserves. A chain that cannot be read is not a proof. A challenge this account
  does not have open is refused before the chain is read.
- The signed words are `linkMessage(vault, challenge)`, built by the server from what it issued. A challenge belongs
  to one account and one vault, is used once (only when the link is made), and lasts 5 minutes by the wall clock at
  issue and at the link decision, waits for locks included. An account has at most 5 open challenges. A request that
  names the account it was made for (setup does) is refused, with nothing issued or linked, when another account is
  signed in now.
- The vault must be the vault of the named wallet account (["lk2:vault", account] under LazorKit's devnet v2
  program), both in Solana's canonical text, checked before a challenge is issued and again before the chain is read.
- One vault belongs to one account. A vault linked to another account is refused, and that account's link, its
  grant and its grant eligibility are untouched. The first proven link wins; two at once cannot both win.
- An account may move to another wallet it proves, except while its current vault has a sign-up grant that may still
  land (it is told so, and may try again once that settles); the vault it leaves can then be linked by whoever proves
  control. A move and a sign-up reservation lock the same wallet row. A vault whose account was deleted while a
  sign-up grant to it may still land is not linked by anyone else until that grant settles. Such a refusal, and a
  move held back by the account's own grant, first settles old reservations from the chain (as a grant does), so the
  person's own retry links once the network shows the grant can never land. That settling needs no mint key, so it
  still happens while new grants are switched off.
- Every refusal is plain English that is true for the person's situation, with no em dashes. A vault taken by another
  account says so and says what to do. A wallet the passkey controls that Pawket cannot use is told so, never to wait. No error text, address or key reaches a log.
- Every request ends within 60 seconds (Vercel's limit) and never throws: the session check, the body read (size
  capped), the database and the chain each have a deadline, and the session proxy does not run before these routes.
- Rows saved before this rule were never proven and are removed by the migration; their owners link again in setup.
- Code and migration comments describe the code as it is; a comment that claims more than the code does is a finding.
- Out of scope: the setup UI that asks for the signature, LazorKit's own verification code, and live Vercel, Supabase
  or RPC behaviour.
