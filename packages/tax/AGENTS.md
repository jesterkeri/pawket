# Tax estimator

`estimate(input)` turns a ledger of on-chain transfers and linked accounts into a 2026 Nigerian personal income tax
estimate for the Pawket Tax page. `README.md` in this directory is the specification: every sentence in it is a
claim the code must keep.

## Code Review Rules

- Any wrong naira figure (income line, gross, relief, taxable amount, band tax, total) is P0. Money uses exact
  decimals; each income payment is valued at the official CBN naira rate for its Lagos day; bands and reliefs come
  from `rules/NG/2026.json`, and every figure carries a cited source with an https link and a valid confidence.
- Income counted twice, a payment wrongly left out, or the person's own money (moving between, or back to, their
  linked accounts) counted as income is P0.
- Income is counted only where the history proves it complete: a stale, gapped or incomplete history is refused or
  cut off exactly as the README says, never estimated over.
- Anything the estimator cannot prove is refused with plain, true and short reasons. A reason or note that says
  something untrue about the person's situation (including blaming their input for a fault in a rules copy) is a
  finding.
- It never throws, never hangs, and each warm call finishes in under 1 second on any input within the documented
  limits. Rules and results cannot be mutated by a caller to change a later answer.
- `stampDutyNotice(rules)` never throws.
- A README sentence or code comment that the code contradicts is a finding.
- Tax figures are estimates with sources, not advice; the primary-source accuracy of the 2026 rules file is out of
  scope (it is checked separately against the cited sources).
