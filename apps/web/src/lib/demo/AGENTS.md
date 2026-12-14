# Demo accounts: Code Review Rules

These rules cover this directory, `apps/web/src/app/api/demo-account/route.ts`, `apps/web/src/app/signin/` (the sign-in
card and page), `signInWithPassword` in `apps/web/src/lib/auth/session.ts`, where a sign-in goes
(`apps/web/src/app/auth/continue/route.ts`, `apps/web/src/lib/auth/entry.ts`, the signed-out guard in
`apps/web/src/proxy.ts`, the site root `apps/web/src/app/page.tsx`), the pages that name the signed-in person or show their wallet (the app shell and its Receive
sheet, setup, Home's greeting and Pawket note, Me, the new-invoice preview), and the migrations `supabase/migrations/20261209130000_demo_accounts.sql` and
`20261212120000_demo_accounts_r2.sql`. Every bullet has a test in `apps/web/test/demo-account.test.ts`
or `adversary-demo-*.test.ts`.

Why: hackathon judges should not have to type their own email into an app they don't know, but a demo must behave like
a real sign-in, not a mock.

- The sign-in page offers Google, "Try a demo account", and a form where a returning judge types the demo email and
  password they saved. It offers no email sign-up or email link. A small line at the bottom of the card says demo
  accounts are for hackathon judges.
- After signing in, the judge is the account Supabase confirms, everywhere: every sign-in (password or Google) goes to
  `/auth/continue`, which sends a set-up account Home and any other to setup (the site root goes there too); a signed-in person whose data could not
  be read is sent to `/signin` with an error that says so, never to the plain sign-in page. Every signed-in page that
  names the person or shows their wallet (the app shell and its Receive sheet, setup, Home's greeting and Pawket note,
  Me, the new-invoice preview) shows the confirmed account and its recorded wallet (or a quiet placeholder while it
  loads, or a plain reason), never a made-up person, wallet, pay link or join date. Sign out ends the Supabase session
  (everywhere when Supabase answers, and this browser's at least). A signed-in page asked for by someone Supabase says
  is signed out goes to `/signin`. The bell on every page tells only the
  welcome until Home reads the account. Out of scope: the locked "Soon" feature sheets (referrals, card, debts), which
  show design samples marked as not yet available, and the body of Home and the other money pages, which still show
  sample data until they read the account (a feature of its own). On Me, that feature also covers the settings rows
  (country, the currency amounts show in, the split and its order); in scope there are the person's name, email and
  wallet.
- Each demo account is a real Supabase user, created by the server with the admin API (service role key, server only,
  never `NEXT_PUBLIC_`), already confirmed, and marked as a demo account (`app_metadata.demo`). The judge signs in with
  it on the page through Supabase's normal password sign-in; nothing about the session is faked.
- Every click makes a fresh account with its own random address (at `demo.pawket.app`, which receives no mail) and a
  random password from a cryptographic source. No two judges share an account.
- The password is a secret: shown only to the judge who asked for it, only in that answer, never stored by Pawket in
  readable form, never logged, never sent to analytics, never cached (`Cache-Control: no-store`). Logs name only the
  kind of failure, never the address or the password. The sign-in card forgets an issued or typed password when it is
  hidden or left (a move inside the app, the browser keeping the page for Back) and once the judge has signed in, an
  answer that arrives after the judge left is dropped, and a sign-in replaces the page in the history.
- The judge is told to save the email and password, because password reset by email cannot work for a demo address.
  Nothing promises that a passkey stays on one device.
- Limits, checked in the database before any user is made, one call at a time: at most 3 demo accounts per client
  (one IP address, or one IPv6 /64; a request with no address is the one shared unknown client) per hour, and at most
  100 in any 24 hours overall, below the 300 a day sign-up test dollar cap. A slot is never given back, even when making
  the user then fails. A refusal says which limit and sends `Retry-After`. The windows, the wait and the slot's time
  are one clock reading taken after the lock.
- Only Pawket's own pages, in a browser, can ask for an account. A request whose `Sec-Fetch-Site` is anything but
  `same-origin` is refused; without that header, a request whose `Origin` is missing or is not exactly this request's
  own origin (scheme, host and port) is refused, before any slot is taken. `Host` and forwarded-host headers are never
  trusted for this. A script outside a browser can write these headers; the limits are what hold it. The session proxy
  does not run on `/api/demo-account`, so nothing reaches Supabase before the limits are checked.
- If the database or the admin API cannot answer, the answer is "Demo accounts aren’t available right now. Try again in
  a few minutes." and no credentials are shown. A user whose slot cannot record it is removed again, and its
  credentials are never shown. A record whose answer was lost is asked again (the same user gets the same answer), so
  an account its slot does record is issued rather than withheld. Each slot keeps its user's address, so a user that was made but never recorded (its
  creation answer was lost, or recording and removing it both failed) is removed by a later request the limits allowed
  (`demo_reap`, for slots older than two minutes, demo-marked users only); its slot stays taken.
- The browser's roles (anon, authenticated) can neither call the demo functions nor read the table.
- Every answer is plain English that is true for the person's situation. Comments describe the code as it is.
