# Demo accounts: Code Review Rules

These rules cover this directory, `apps/web/src/app/api/demo-account/route.ts`, `apps/web/src/app/signin/` (the sign-in
card and page), `signInWithPassword` in `apps/web/src/lib/auth/session.ts`, and
`supabase/migrations/20261209130000_demo_accounts.sql`. Every bullet has a test in `apps/web/test/demo-account.test.ts`
or `adversary-demo-*.test.ts`.

Why: hackathon judges should not have to type their own email into an app they don't know, but a demo must behave like
a real sign-in, not a mock.

- The sign-in page offers Google, "Try a demo account", and a form where a returning judge types the demo email and
  password they saved. It offers no email sign-up or email link. A small line at the bottom of the card says demo
  accounts are for hackathon judges.
- Each demo account is a real Supabase user, created by the server with the admin API (service role key, server only,
  never `NEXT_PUBLIC_`), already confirmed, and marked as a demo account (`app_metadata.demo`). The judge signs in with
  it on the page through Supabase's normal password sign-in; nothing about the session is faked.
- Every click makes a fresh account with its own random address (at `demo.pawket.app`, which receives no mail) and a
  random password from a cryptographic source. No two judges share an account.
- The password is a secret: shown only to the judge who asked for it, only in that answer, never stored by Pawket in
  readable form, never logged, never sent to analytics, never cached (`Cache-Control: no-store`). Logs name only the
  kind of failure, never the address or the password.
- The judge is told to save the email and password, because password reset by email cannot work for a demo address.
  Nothing promises that a passkey stays on one device.
- Limits, checked in the database before any user is made, one call at a time: at most 3 demo accounts per client
  (one IP address, or one IPv6 /64; a request with no address is the one shared unknown client) per hour, and at most
  100 in any 24 hours overall, below the 300 a day sign-up test dollar cap. A slot is never given back, even when making
  the user then fails. A refusal says which limit and sends `Retry-After`.
- Only Pawket's own sign-in page can ask for an account. A browser request whose `Sec-Fetch-Site` is anything but
  `same-origin` is refused; without that header, an `Origin` that is not exactly this request's own origin (scheme, host
  and port) is refused. `Host` and forwarded-host headers are never trusted for this. The
  session proxy does not run on `/api/demo-account`, so nothing reaches Supabase before the limits are checked.
- If the database or the admin API cannot answer, the answer is "Demo accounts aren’t available right now. Try again in
  a few minutes." and no credentials are shown. A user whose slot cannot record it is removed again, and its
  credentials are never shown.
- The browser's roles (anon, authenticated) can neither call the demo functions nor read the table.
- Every answer is plain English that is true for the person's situation. Comments describe the code as it is.
