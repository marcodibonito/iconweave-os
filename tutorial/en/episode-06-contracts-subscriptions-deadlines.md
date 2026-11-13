# Episode 6 — Contracts, subscriptions and deadlines

Planned length: about 10 minutes.

## Goal

By the end of the episode the owner records contracts, sold and purchased subscriptions and F24 tax payments, and
finds in a single schedule everything that is about to fall due, generated from the data and not entered by hand.

## Optimized prompts

### Prompt 1 — The API for contracts, subscriptions, deadlines and F24

Origin: task derived from step 3 of the development order in `CLAUDE.md`, from section 36 of the baseline and from
`docs/proposta-dati-contabile-crm.md`, after the owner's go-ahead. Run by an agent on the Opus 5.5 model.

```text
Build the API for contracts, subscriptions, F24 tax payments and the deadline schedule, entered by hand by the owner.

Context: the tables already exist, with constraints and isolation between organizations. The customers, suppliers
and CRM API is the model to follow for structure, errors and tests. Read `CLAUDE.md` before starting.

Decisions already made:
- The schedule is not filled in by hand: deadlines arise from the records, with deterministic rules, in the same
  transaction that writes the record. No AI model decides a date or an amount.
- Repeating the same operation creates no duplicates: generation is repeatable.
- A deadline does not close by itself when the date passes. It is closed with evidence, and who closed it stays on
  record. "Due soon" and "overdue" are computed from the date, not stored.
- The system reminds, it does not execute: signing, cancelling, paying remain the owner's actions, recorded here.
- An F24 is entered with the amount stated by the accountant; the system computes no taxes. It counts as paid only
  with date, receipt and confirmation, and at that moment its deadline closes.
- Subscriptions go two ways: sold to a customer, with a contract, and purchased from a supplier.
- Renewing a subscription is an explicit action: it closes the current deadline and opens the next one.
- No deletions; the organization always comes from the session.

What to do:
1. Contracts: create, update, status transitions; the end or renewal date generates the deadline, with the
   cancellation notice.
2. Subscriptions: create, update, renew, suspend, cancel; the next renewal generates the deadline.
3. F24: create, record the payment, cancel.
4. Schedule: list with filters (from today, due soon, overdue, closed, by kind), manual deadlines, closing with
   evidence, cancelling.
5. Tests on real PostgreSQL, with the clock replaced to test dates.

Constraints: tests before code; validation schemas in the shared package; do not touch the interface.

Verification: typecheck, build, tests and database tests; report the real outcome and every choice made on your own.
```

### Prompt 2 — The interface for contracts, subscriptions, F24 and the schedule

Origin: task derived from step 3 of the development order in `CLAUDE.md` and from `docs/design/stile-dashboard.md`.
Run by an agent on the Opus 5.5 model.

```text
Build the pages for contracts, subscriptions, F24 tax payments and the deadline schedule.

Context: the API exists and is tested; the customers, suppliers and CRM pages are the model to follow for forms,
errors, components and data submission. Read `CLAUDE.md` and the style document before starting.

Decisions already made:
- The schedule is the most important page: at a glance you see what is overdue, what is due soon and what is open.
  The state is computed by the API; the interface shows it.
- From every deadline you can reach the record that generated it.
- Closing a deadline requires evidence; paying an F24 requires date and receipt. Actions that cannot be undone ask
  for confirmation.
- Derived deadlines are not edited from the schedule: you edit the source record.
- No made-up data; the interface holds no domain logic.

What to do:
1. Schedule: views (open, due soon, overdue, closed), filter by kind, manual deadlines, closing with evidence.
2. Contracts: list, page with linked subscriptions and deadlines, create, edit, status transitions.
3. Subscriptions: sold and purchased, with renew, suspend, resume and cancel.
4. F24: list, create, record the payment, cancel.
5. Home page: deadlines card with real data and, in the calendar, the days that have a deadline.

Constraints: do not change the API; narrow screens; keyboard accessible.

Verification: typecheck, build, tests; then a live walk-through on a test database: active contract with an end
date, purchased subscription renewed, F24 entered and paid, manual deadline closed.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | Customers and deals from episode 5 | Time is missing: what falls due, and when |
| 1:00–3:00 | The API prompt: the rules of the schedule | Deadlines arise from data; they do not close by themselves |
| 3:00–4:30 | The tests with the clock moved | How to test something that depends on the date |
| 4:30–5:30 | The defect found in the table design and the migration | Even a reviewed document can hold an error |
| 5:30–6:30 | The interface prompt | "Record the payment", not "Pay" |
| 6:30–8:30 | The live walk-through: contract, subscription, F24, schedule | Everything in one place |
| 8:30–9:30 | The three questions the agent leaves to the owner | An agent does not decide in your place |
| 9:30–10:00 | Recap and preview of episode 7 | Now we need the external connections, and first a checkpoint |

## Full script

**Opening (0:00–1:00)**

Welcome back. We have customers, suppliers and deals. One dimension is missing: time. A contract ends, a
subscription renews, an F24 tax payment is due by a date. Today we build the deadline schedule, and there is one
rule: it is not filled in by hand.

**The rules of the schedule (1:00–3:00)**

Look at the decisions in the prompt. First: deadlines arise from the records. I enter a contract with an end date,
and the deadline exists. Nobody writes it, and no AI model decides a date: it is code, with fixed rules.

Second: repeating the same operation creates no duplicates. It looks like a detail, and it is the difference
between a reliable schedule and one full of repeated rows.

The third is my favorite: a deadline does not close by itself. When the date passes it becomes "overdue" and stays
there. Closing it takes evidence: a receipt, a signed renewal. And who closed it stays on record.

Fourth: the system reminds, it does not execute. It does not pay an F24 and does not cancel a subscription. It
records that I did.

**Testing time (3:00–4:30)**

How do you test a rule that depends on today's date? Not by waiting. In the tests the clock is a replaceable part:
you move it forward and watch what happens.

That is how the agent tested a deadline that becomes "due soon", then "overdue", without ever closing. And the cases
people usually forget: a monthly subscription starting on January thirty-first renews at the end of February, then
goes back to March thirty-first. A yearly one born on February twenty-ninth renews on the twenty-eighth, until a
leap year comes back.

**An error in the table design (4:30–5:30)**

During the work the agent found a defect in the table design, which we had reviewed. If I moved a contract's end
date and then put it back to the previous value, the database refused: the rule against duplicates also counted
cancelled deadlines.

It fixed it with a migration, with its test, and wrote it in the report. Then the document was updated. A reviewed
document is not an infallible document: that is why tests exist.

**The interface (5:30–6:30)**

For the pages there is a decision about words. The button does not say "Pay": it says "Record the payment". It
looks like nitpicking. But a "Pay" button promises something the system does not do and must not do. The words of
the interface say what really happens.

**The live walk-through (6:30–8:30)**

Let us try it. I create a draft contract: no deadline. I record the signature: the contract becomes active and the
deadline for its end date appears. I move the date: the old deadline shows as cancelled, and there is only one new
one.

I enter a purchased subscription, yearly: the invoicing software. I try to renew it without saying why: "required
field". I state the evidence: this year's deadline closes, next year's opens.

I enter an F24. I try to record the payment without a receipt: refused. With the receipt: paid, and the deadline
closes at the same moment.

Now the schedule. Three numbers at the top: overdue, due soon, open. Overdue ones come first, and say by how many
days. From every row you reach the record that generated it. And on the home page the calendar marks the days with a
deadline.

**Three questions for the owner (8:30–9:30)**

At the bottom of the report the agent leaves three questions. If I terminate a contract, its subscriptions stay
active: is that right? Contracts with suppliers do not exist: are they needed? And the specification asks for a
history of every change, but the tables have nowhere to write it.

It did not decide. These are choices about how the company works, and they belong to whoever runs it. An agent
deciding these on its own would be faster and less reliable.

**Closing (9:30–10:00)**

Let us recap: contracts, subscriptions, F24 and a schedule that fills itself and does not forget. So far everything
is entered by hand. In the next episode we prepare the mandatory gateway for connecting the outside world: invoices,
mail and calendar. See you soon.
