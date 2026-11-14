# Episode 17 — The CFO's dashboard

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

## Goal

By the end of the episode the Administration section opens with a dashboard that says how the company is doing, where
it is heading and where to look, with numbers computed by the system and never by a model.

## Optimized prompts

### Prompt 1 — The dashboard numbers

Origin: owner's request ("in the administrative section add a dashboard, and now, acting as CFO, decide what is most
useful to show to assess the company's situation and trend and where it could improve"), optimized with the data the
system really has and with the rule that commissions, balances and reconciliations are computed by deterministic
code. Run by an agent on the Opus 5.5 model.

```text
Build the numbers of the administration dashboard: pure rules and one API route.

Context: the system has issued and received invoices with taxable amount, VAT, instalments, due dates and payments;
F24 tax payments; sold and purchased subscriptions; contracts; commissions; deals. It does not have the bank balance,
nor the costs that do not go through invoices. A dashboard that promises more than the data knows is worse than no
dashboard.

Decisions already made:
- Nine blocks: revenue and cost trend; receivables; payables; expected cash; VAT estimate; customer and supplier
  concentration; recurring; incoming sales; signals.
- Revenue and costs are taxable amounts, by document date, with credit notes subtracted. The margin is their
  difference and is called "from invoices".
- Receivables and payables are read from valid instalments: overdue, ageing buckets, average collection and payment
  times. An average with too little data is not shown: it says the data is not enough.
- Expected cash adds up what falls due in the next 30, 60 and 90 days. It is not a balance.
- The VAT estimate is indicative and says so.
- Signals are rules with declared thresholds, not opinions: each signal carries the number and the threshold.
- Euros only in the aggregates; the rest is counted apart, with no conversion. "Today" is in the Rome time zone.
- No AI model, anywhere.

What to do:
1. The pure rules: buckets, averages, changes, shares, signals, with thresholds as named constants.
2. Reading from the database, with a few aggregated reads.
3. The API route for a chosen year, with every number accompanied by what is needed to understand it: period, how
   many documents, what is excluded.

Constraints: tests before code; exact amounts; isolation between companies; every number on the dashboard must be
traceable in the lists that already exist.

Verification: typecheck, build, tests and database tests, with the real outcome and what the data cannot tell.
```

### Prompt 2 — The dashboard page

Origin: task derived from the same owner's request and from `docs/design/stile-dashboard.md`, after the delivery of
Prompt 1. Run by an agent on the Opus 5.5 model.

```text
Build the administration dashboard page on the numbers the API already computes.

Context: the API answers with nine blocks, each with its calculation basis, what it excludes and the links to the
lists. The page does not compute: it shows. The reader is the owner, who in one minute must understand how the
company is doing, where it is heading and where to look.

Decisions already made:
- The dashboard is the first entry of the Administration group.
- Signals on top, then the main numbers, then the detail: the order follows the questions, not the API's order.
- Every number leads to the list it comes from. Every block says in small print what it counts and what it excludes.
- Missing data is stated: "not enough data", with the reason, never a zero in its place.
- The limits are read where they matter: the margin is "from invoices", expected cash is not a balance, VAT is an
  estimate.
- Charts are drawn by hand, without libraries, and make sense without colour; each chart has its numbers in a table
  for those who cannot see it.
- A signal shows the measured value and the threshold, not a judgement.

What to do:
1. The page, with the year choice in the address.
2. The signals, and what was not evaluated with the reason.
3. The blocks: trend with the comparison to the previous year, receivables and payables with the buckets, expected
   cash, VAT by quarter, concentration, recurring, incoming sales.
4. The menu entry and a line on the Home page.

Constraints: no computing in the interface beyond chart proportions; existing style and variables; readable on a
phone and from the keyboard; Italian texts.

Verification: typecheck, build and tests; in the browser with rich test data and with an empty company. Report the
real outcome and what you could not try.
```
