# Home, Activity and Tax reads

## Code Review Rules

- Home and Activity read the same window: every transaction of the last six months (this month and the five before),
  at least 20, at most 200 per load. Whatever Home or the bell names is on Activity's first load.
- With ?month=YYYY-MM Activity also reads back to the start of that month and scrolls to its section.
- "See more" shows the next 20 older transactions from a cursor. Each row appears once, in date order. No transaction
  is skipped: one the node lists but gives back as nothing, without its meta, or (if it succeeded) without its inner
  instructions is asked again, then the read fails in plain English.
- A failed read says so in plain English and can be tried again, never losing rows already shown.
- Tax counts only PaymentSplit events of the current Lagos year: an invoice's or one sorted as work is income, own money,
  refunds and gifts are listed and not taxed, unsorted ones wait. Income is valued at the CBN's official rate for its Lagos
  day; with none, at CoinGecko's, and the page says how many. It never shows sample figures (without ?state=), and refuses
  in plain English (country, year, more history than one load reads) rather than give a part as the whole.
- Server actions do not trust their inputs: a cursor must be a base58 64-byte signature, a month YYYY-MM.

## Known limits (to fix after 15 Dec)

- A load reads at most 200 transactions, so a busier account's older months on Home can be incomplete, and a month
  link older than the first 200 opens at the top of Activity (stored monthly totals come next). Money in bars link
  only months with money, so an empty month has no link.
- Home looks up the price at the time for its newest 8 transaction hours, Activity and Tax for 40; older ones use today's
  rate (on Tax, only payments the CBN has no rate for). Withdrawals and moves share that budget with payments (no screen can make them yet).
- The bell and an Activity page already open load separately: a payment that lands between the two is on Activity's
  next load, not on the open page (Codex step 2, round 1).
- A cursor is checked to be a signature, not to come from this account's own pages: another account's signature only
  pages through this account's own history.
- A transaction with no block time is skipped (its date would be a guess).
