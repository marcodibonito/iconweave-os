# Episode 17 — The CFO's dashboard

Planned length: about 10 minutes.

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

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | The request: "act as CFO, you decide" | Delegating a choice does not mean delegating it to a model |
| 0:50–2:20 | The three questions, the nine blocks | How we are, where we are heading, where to look |
| 2:20–3:40 | What the data does not know: bank, payroll, real VAT | A dashboard that promises too much is worse than none |
| 3:40–5:10 | Prompt 1: pure rules, named thresholds | A signal is a rule, not an opinion |
| 5:10–6:20 | Missing data: "not enough data" | Zero and "I don't know" are different things |
| 6:20–8:00 | Prompt 2: the page, top to bottom; a number and its list | Every number must be traceable |
| 8:00–9:10 | The real case: payments not recorded | The dashboard also says when not to trust itself |
| 9:10–10:00 | The denied read, the thresholds to confirm | A no from the system is not worked around |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. Today I made an unusual request. I did not say what I wanted: I said "act as a chief financial
officer and decide what to show". A dashboard to understand how the company is doing, where it is heading and where
it could improve.

It is a real delegation. But mind what I delegated: the choice of contents. Not the calculations. No model does
those.

**Three questions, nine blocks (0:50–2:20)**

The answer started from three questions. How we are: receivables, payables, expected cash. Where we are heading:
revenue and costs month by month against the year before, how much revenue is recurring, what is coming from deals.
Where to look: the signals.

Nine blocks in all. Each built only with data the system really has.

**What the data does not know (2:20–3:40)**

And this is the part I liked most. Before promising, the list of what cannot be said. The system does not know the
bank account: so "expected cash", not "balance". It does not see payroll and taxes: so "margin from invoices", not
profit. It does not know the VAT rules of each document: so "estimate".

These limits are not in a footnote: they are written next to the number.

**A rule, not an opinion (3:40–5:10)**

"Where to improve" is the easiest question to get wrong. A model would say sensible, unverifiable sentences. Here a
signal is a rule: overdue exceeds twenty percent of receivables. The top customer weighs more than thirty percent.
Costs grow faster than revenue by more than ten points.

Each threshold is a named constant in the code. And the signal carries the measured value and the threshold: not
"the situation is worrying", but "eighty-two point five, threshold twenty".

The assistant proposed the thresholds. I confirm or change them.

**Zero is not "I don't know" (5:10–6:20)**

A detail worth the episode. The average collection time is computed on paid instalments. And if there are only two
paid instalments? An average over two cases is a false number that looks like a real one.

So below five instalments the value is not there: it says "not enough data", with the reason. And a signal that
depends on that value does not fire: it ends up among the "not evaluated".

**The page (6:20–8:00)**

The second prompt builds the page. Signals on top. Then four numbers. Then the detail, with hand-drawn charts and the
same numbers in a table.

I click March's revenue: it takes me to March's invoice list, and the sum is the same. It is a rule in the prompt:
every number on the dashboard must be traceable in a list. Where the link does not filter exactly, the page says so.

And the page computes nothing: the only operation it does is the proportion needed to draw a bar.

**When not to trust it (8:00–9:10)**

Now my real case. I have not recorded payments yet: for the system nobody has ever paid me. A naive dashboard would
tell me everything is overdue and that I collect in infinite time.

This one has a dedicated signal: "payments not recorded". And above the receivables block it writes "data not
reliable". A dashboard that can say when not to trust itself.

**Closing (9:10–10:00)**

Two things to close. I had asked to read my real data to see today's numbers. The permission system said no, because
the command went through the secrets file. The agent stopped, and the assistant did not do it in its place. A no is
not worked around: I see the numbers myself, by opening the page.

And the thresholds stay "proposed values" until I confirm them. The dashboard tells me where to look. Deciding stays
with me. See you next time.
