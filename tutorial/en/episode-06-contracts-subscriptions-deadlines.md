# Episode 6 — Contracts, subscriptions and deadlines

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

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

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
