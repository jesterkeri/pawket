# @pawket/tax

Tax estimate engine for Pawket, a wallet for Nigerian freelancers paid in USDC on Solana.

WARNING: every 2026 figure here comes from SECONDARY sources (Big-4 and law-firm summaries). None has been checked against the gazetted Act or the NRS circular text. Check every rate, band and citation in `rules/NG/2026.json` against the gazetted Act before anyone relies on the output.

The output is always an estimate: `disclaimer: "This is an estimate, not tax advice."`.

## Design

- No network, no database, no clock reads. `asOf` is an input. `estimate` reads its input and changes nothing. The rules `getRules` returns are deeply frozen: writing to them throws, so one caller cannot change the rules another caller's estimate uses. To test other figures, pass a copy (e.g. `structuredClone(getRules(...))`) as `estimate`'s second argument.
- No runtime dependencies. Money is `bigint` in integer minor units, with exact decimal parsing. Ledger amounts and rates must be plain decimals with no surrounding whitespace; naira the user types (`otherIncomeNgn`, `annualRentNgn`) is trimmed first. USDC on Solana has 6 decimals, so an amount with more decimal places is refused as a misread. No floats.
- Tax rules are data in `rules/<country>/<year>.json`, loaded by `getRules(country, year)`. Logic never hardcodes a rate or band. A new year is a new JSON file plus one line in `src/rules.ts`.
- A later primary-source pass only edits the JSON: change `citation`, `url`, `confidence` and `verifiedOn`, and any number that turns out wrong.

## API

- `estimate(input: EstimateInput): EstimateResult`
- `stampDutyNotice(rules)` returns `{ status: "requires_review", ratePct, borneBy, message, ruleId, source }`, or `{ status: "refused", reasons, disclaimer }` when the rules it is given cannot be read. It never throws and never computes a naira amount. A rule whose source is not an https link is refused. `borneBy` and the notice's words come from the rule file (`stampDuty.borneBy` and `stampDuty.notice`, with `{ratePct}` where the rate goes), so correcting the rule there corrects the notice.
- `getRules(country, year)` returns the rules or `null`

Types are in `src/types.ts`.

### Input

`{ country: "NG", taxYear, asOf, entries, accounts, profile: { annualRentNgn?, incomeScope }, staleAfterHours? }`

- Entry: `id`, `accountId` (must be one of `accounts`), `txHash`, `transferIndex`, `occurredAt`, `direction`, `kind`, `asset`, `amount`, `fx: { statutory, economic }`, each quote an `FxQuote` (see below).
- `txHash` and `transferIndex` together name one token transfer. `transferIndex` is a whole number from 0: the transfer's position among the transaction's token transfers (outer and inner instructions, in execution order), as the ledger derives it. Two transfers of the same amount in one transaction have different positions and are two payments. A transfer has one sender and one receiver, so it appears at most once as `out` and once as `in`: a transfer between two linked accounts is an `out` entry on the sender's account and an `in` entry on the receiver's, with the same `txHash`, `transferIndex`, asset and amount. When both ends are linked accounts, its `in` entry is never income: between two different accounts one marked `income` is refused, and back to the same account it is not counted.
- Account: `id`, `label`, `lastSyncedAt`, `coverageFrom` (the instant from which its history is complete), optional `openedAt` (when the account came into existence), `gaps`.
- `incomeScope` is required: `{ allIncomeInLinkedAccounts: true }`, or `{ allIncomeInLinkedAccounts: false, otherIncomeNgn, otherIncomeNote? }`. `otherIncomeNote` is text of at most 200 characters (Unicode code points, spaces included); a blank note counts as none.
- Size limits, checked before any other work: at most 20,000 entries, 50 accounts, 1,000 gaps per account and 1,000,000 values in all (a list counts by its length, filled or not); no string longer than 512 characters (UTF-16 code units, as JavaScript counts them), no field name longer than 64, no object with more than 64 fields, and no object or list nested more than 5 levels below the input (`entries[i].fx.statutory` is 4). A decimal string longer than 48 characters is refused when the estimate reads it (a rate on an entry that is not counted is never read).
- Every instant (`asOf`, `occurredAt`, `lastSyncedAt`, `coverageFrom`, `openedAt`, gap `from` and `to`) must end in `Z` or a numeric offset like `+01:00`. Without an offset, JavaScript reads the time in the host's timezone, so a New Year's Eve payment could land in a different tax year depending on where the code runs. Every instant is validated field by field (real month and day, leap years, hour 0-23, minute and second 0-59, offset `Z` or up to +/-14:00) and the epoch is computed from those parts, never with `Date.parse`, so `2026-02-30T12:00:00Z` is refused instead of becoming 2 March. Instants are compared exactly to the microsecond (the finest Postgres stores), which is why an instant's year must be 1900 to 2199 (past about 2255 a double can no longer hold every microsecond); a fraction of a second with a non-zero digit past the sixth is refused, and `staleAfterHours` is taken as the exact decimal it is written as. Quote dates are plain `YYYY-MM-DD`, checked the same way, with the same years.
- `estimate(input, rulesOverride?)`: the second argument is for tests only. A rules copy missing a cited rule, or whose cited source lacks an id, a citation, an https link or a valid `confidence`, or an income tax band, rent relief or stamp duty figure that is not a valid decimal (or a band with no id, or a stamp duty rule that does not say whether the transferee or the transferor bears it), is refused, and so is one whose income tax bands do not run from 0 upwards with no gap or overlap and the last one open (boundaries compared exactly, and each a whole number of kobo), whose valuation rule lacks its basis, note, asset note, valued assets or official rate providers (each with an id, a name and an https address), or whose list of things not modelled is missing or has an entry with no title or reason, or whose time zone offset (such as +01:00) or three-letter currency is missing. Each such refusal says the tax rules could not be used.

Only entries with `kind: "income"`, `direction: "in"` and `occurredAt` inside the tax year count. `own_transfer`, `split_internal`, `cashout` and `refund` are never income. An in-year incoming `other` entry is not ignored: it makes the estimate refuse until the user classifies it. The tax year runs from 1 January 00:00 to 31 December 24:00 in the rules' timezone (Nigeria, +01:00).

### FX quote

`FxQuote = { provider, base, quote: "NGN", date: "YYYY-MM-DD", ngnPerUnit, sourceUrl, retrievedAt }`. `retrievedAt` is an instant with an offset. There is no free-form `source` label.

The statutory quote is checked against `valuation` in the rules: `provider` must be one of `statutoryProviders` (today only `CBN`, Central Bank of Nigeria), `sourceUrl` must be an https URL without spaces that starts with that provider's `urlPrefix`, `quote` must be `NGN`, the entry's asset must be in `assetBase` and `base` must equal `assetBase[asset]`, `retrievedAt` must be a valid instant not after `asOf`, and `date` must pass the same day rule. The engine cannot prove provenance cryptographically. The quote must come from Pawket's rate adapter, and the engine only checks the provider, pair, date and URL, never a free-form label.

USDC assumption: `assetBase` maps `USDC` to `USD`. USDC income is valued at the CBN official USD/NGN rate on the assumption that 1 USDC = 1 USD (Circle redeems USDC 1:1 for USD). That is an assumption Pawket makes, not a rule in the law (see `assetBaseNote`). Any other asset, such as SOL, refuses: only USDC can be valued today.

The economic (market) quote has the same structure, except `provider` may be any non-empty id and `sourceUrl` any https URL. Every https URL or link the engine checks (quotes, rules sources, providers) must be written in printable ASCII with no spaces: an internationalised host is given in its `xn--` form. Its `base` must also match `assetBase[asset]`.

### Output (status "ok")

`grossIncomeNgn`, `reliefs`, `taxableIncomeNgn`, `bands` (each with `ruleId`), `totalTaxNgn`, `effectiveRate`, `historyComplete`, `incomeLines`, `declaredIncomeLines`, `informational`, `sources`, `disclaimer`.

`historyComplete` is `{ from, until, wholeYear }`: the span of history the estimate is proven complete for. `from` is the start of the tax year. When every account was synced after the year ended, `until` is the end of the year (the first instant of the next one) and `wholeYear` is true. Otherwise (an open year) `until` is the earliest account's `lastSyncedAt` as written, and `wholeYear` is false. If that sync is before the year began, `until` is the start of the year and no income from the accounts is counted at all, since that account's history proves nothing about the year; the note says so (income the person declared is still counted, and the note says that too). The estimate is one snapshot: income is counted up to `until` and no further, even on an account synced later, because the other accounts' history is not proven past it. An `informational` note of kind `history_cutoff` says so and how many later payments are not included yet. An entry dated after its own account's sync is refused, never silently left out. Freshness is bounded: `staleAfterHours` defaults to 24 when it is missing and must otherwise be a number more than 0 and at most 72 (`null` is refused).

Every number traces to a rule: bands, reliefs and income lines carry a `ruleId`, and `sources` lists the citation, url and `confidence` of each rule used, so the UI can badge secondary sources. Every legal note in `informational` (stamp duty and each not-modelled rule) has its id in `sources` too. A `valuation_basis` or `asset_assumption` note's id is its rule's id followed by `:` (e.g. `NG-2026-VA-VALUATION:basis`), and that rule is in `sources`. Quotes (`fx`) are read only for entries that count as income; an entry that does not count (outgoing, another kind, another year or after `until`) needs no rate. A relief is shown as applied: never more than the gross income it is taken from, so gross income less the reliefs is the taxable income.

Each income line carries the assumptions that qualify its naira value: `valuationBasis` (how the valuation rule applies, `analogy` for professional fees today) and `assumptionIds`, which point to `informational` notes of kind `valuation_basis` (the rules' valuation note) and `asset_assumption` (the asset's base, e.g. that 1 USDC is taken as 1 USD). Those notes appear once whenever there is at least one income line. A UI that shows a line's naira value must show these notes with it.

Each income line has the statutory rate (`ngnPerUnit`) and where it came from: `rateProvider` (the provider's full name), `ratePair`, `rateDate` and `rateSourceUrl`, so the UI never has to invent the word "official". If an economic (market) quote is present and dated the same Lagos day as the payment, the line also has `economicNgnValue`, `fxGapPct` and `economicQuote` (`provider`, `pair`, `date`, `ngnPerUnit`, `sourceUrl`), so both figures can be recomputed from the result. If the market quote is from another day, the estimate does not refuse (the market quote does not change tax); the line leaves out `economicNgnValue` and `fxGapPct`, and an `informational` note of kind `fx_gap_omitted`, with id `fx_gap:<entry id>`, names the entry and the quote date. The gap is (economic rate - statutory rate) / statutory rate, in percent, 2 dp, computed from the rates themselves so it does not depend on the amount. Positive means the market value is higher than the official value.

Income the user declares through `incomeScope` appears in `declaredIncomeLines` as `{ label, amountNgn, source: "declared by you" }`, is added to gross income, and an `informational` note says it was not verified on chain.

### Rounding

Naira values are decimal strings with 2 dp. Rounding is half up, to the kobo. Each income line (amount times rate) is rounded once, and gross income is the sum of the rounded lines. Each band's tax is rounded once. `effectiveRate` is total tax divided by gross income, as a fraction with 4 dp ("0.1234"), and "0.0000" when there is no income.

## Refusal rules

The result is `{ status: "refused", reasons: [...], disclaimer }` with no numbers when any of these hold. At most 50 reasons are listed; past that, a last line says how many more there are.

- The input is not the documented structure: it is not an object, `accounts` or `entries` is not a list, an account, gap or entry is not an object, an account has no non-empty `id` or shares its `id` with another account, an account has no non-empty string `label` or no `gaps` list, an entry has no non-empty string `id`, `txHash` or `asset`, no whole-number `transferIndex` from 0, an `amount` that is not a plain decimal with at most 6 places, or no `fx` object, or `profile` is not an object. Every entry's fields are checked, whether or not it counts as income (an outgoing entry or one from another year too), and each reason names the entry and the field. Malformed JSON is refused with a reason, never thrown. An object anywhere in the input with its own `toString` or `valueOf` field is refused, since it could make reading the input throw.
- The input breaks a size limit (see Input).
- `otherIncomeNote` is present but not text, or longer than 200 characters.
- An in-year income entry has no statutory naira rate (`null` or missing), or its rate is not a valid number or is zero; each has its own reason. A statutory quote that is present but not an object (a list is not an object) is called malformed.
- A statutory quote has a provider not in `statutoryProviders`, a `sourceUrl` that is not an https URL without spaces or is outside that provider's `urlPrefix`, a quote currency other than NGN, a `base` that does not match the asset, a `retrievedAt` that is invalid or after `asOf`, a date that is not a real `YYYY-MM-DD`, or a date that fails the rate date rule (see below).
- An in-year income entry's asset is not in `assetBase` (only USDC today).
- `fx.economic` is present (anything other than `null` or missing, including `0`, `""` or `false`) but malformed, has a zero or invalid rate, an empty provider, a non-https `sourceUrl`, a wrong pair, a bad `retrievedAt` or a bad date. A well-formed market quote from another day is not a refusal (see Output). It is never silently dropped.
- A quote's `retrievedAt` is before the start of its own `date` (Lagos calendar day, the rules' `timezoneOffset`). This applies to statutory and economic quotes.
- A quote's `ngnPerUnit` has more than 18 decimal places (`MAX_RATE_DP`), statutory or economic. Rates are used exactly at any precision up to that; the bound only limits work.
- `asOf` is at or after the end of the tax year but an account's `lastSyncedAt` is before the year end: income from the end of the year may be missing.
- `asOf` is before the start of the tax year (the tax year has not started).
- An entry is dated before its account's `openedAt`.
- An entry's `kind` or `direction` is not one of the allowed values (`income`, `own_transfer`, `cashout`, `split_internal`, `refund`, `other`; `in`, `out`). This is checked for every entry before any filtering, and the reason names the entry.
- The rules file names a `valuation.rateDateRule` other than `"same_day"`.
- An account's `lastSyncedAt` is older than `staleAfterHours` (default 24) before `asOf`, or after `asOf`, or `staleAfterHours` is not a number more than 0 and at most 72.
- An account's `coverageFrom` is later than the later of the tax year start and its `openedAt`. Being synced today proves nothing about last March.
- An account's chronology is inconsistent: `openedAt` after `asOf`, `coverageFrom` after `asOf`, `lastSyncedAt` before `openedAt`, or `lastSyncedAt` before `coverageFrom`. Each reason names the account and the field.
- An account has a gap that overlaps the tax year, or a gap whose `from` is after its `to`. A gap is `[from, to)`: `to` is the instant history resumes, the same meaning as `coverageFrom`, so a gap that only touches the year at one end, or an empty gap (`from` equal to `to`), does not overlap it.
- Two entries name the same transfer (`txHash`, ignoring surrounding spaces but not case, since Solana signatures are case-sensitive, and `transferIndex`) but disagree on its asset or amount (compared as numbers, so `10000` and `10000.0` match) or on when it happened (compared as instants, so the same moment written with another offset matches), or both list it in the same direction: the same transfer listed twice.
- A transfer's `in` entry is marked `income` while its `out` entry sits on another linked account: money between the person's own accounts.
- There are no linked accounts.
- An entry's `accountId` is not one of the linked accounts, or an entry id appears twice.
- An in-year incoming entry has `kind: "other"` (not classified yet).
- `incomeScope` is missing, or says income arrives elsewhere without a valid `otherIncomeNgn`.
- Any instant (including quote `retrievedAt`) has no `Z` or numeric offset, or is not a real date and time.
- An entry is dated after its own account's `lastSyncedAt`: that sync cannot have seen it. The reason names the entry and the account.
- `incomeScope` has `allIncomeInLinkedAccounts: true` together with any other field (`otherIncomeNgn`, `otherIncomeNote`, anything), or has unknown extra keys.
- A naira amount the person typed (`otherIncomeNgn`, `annualRentNgn`) has more than 2 decimal places (`MAX_NAIRA_INPUT_DP`, kobo). It is refused, never rounded.
- There are no rules for the country and year, or the profile rent is not a valid amount.

An empty ledger is a valid input. With every account proven complete for the year it returns zero income and zero tax.

## Rate date rule and income scope

`valuation.rateDateRule` is data in the rules JSON. The only supported value is `"same_day"`: the statutory quote's date must equal the receipt's calendar date in Lagos time (the rules' `timezoneOffset`). A quote from any other day refuses. There is no lookback window because no source we have read allows one, and guessing a window would put a confident but unsourced number on screen. If a source later allows a lookback, add a new rule name and engine support for it together.

Income scope: the ledger only sees linked accounts. The user must say whether all their income for the year arrives there. If not, they give the naira amount that arrives elsewhere. It is taxed as declared and labelled as unverified, so the result never pretends to cover income it cannot see.

## Sources and confidence

| Rule | Confidence |
| --- | --- |
| PIT bands (NG-2026-PIT) | secondary |
| Rent relief, 20% capped at N500,000 (NG-2026-RELIEF-RENT) | secondary |
| Professional fees in virtual assets are income (NG-2026-VA-INCOME) | secondary |
| Valuation at the official rate (NG-2026-VA-VALUATION) | secondary, basis "analogy" |
| Stamp duty 1.5% (NG-2026-STAMP-CONVERSION) | secondary |

Valuation: the circular states the conversion rule explicitly for gains and for employment income, but not for professional fees. Pawket applies the official rate on the receipt date by analogy. The rate must be dated the same day as the payment (Nigeria time), otherwise the estimate refuses.

Stamp duty is information only. The cited rule says the transferee (the party receiving the tokens) bears it, and on a cash-out that is the buyer, not the user. So Pawket shows a sourced notice and deducts nothing. It is never added to the tax total.

## Not modelled

Listed in the rules as `notModelled` and surfaced in `informational`:

Each carries its own citation, url and confidence in the rules, and its id appears in `sources`.

- Withholding tax on professional fees paid in crypto (NG-2026-NM-WHT-PROFESSIONAL-FEES, secondary: KPMG, PwC). It applies to payments for services made in virtual assets, but neither source states the rate for professional fees, so it is not calculated.
- Gains on selling or swapping tokens (NG-2026-NM-DISPOSAL-GAINS, secondary: KPMG, PwC). They are taxed separately; the estimate covers income received only.

## Tests

`pnpm -C packages/tax test` (single fork) and `pnpm -C packages/tax typecheck`.
