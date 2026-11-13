# Episode 9 — The agents' commissions

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

## Goal

By the end of the episode the system computes the sales agents' commissions on its own from agreements and invoices,
tells what has accrued from what is payable, and records payments with their proof.

## Optimized prompts

### Prompt 1 — Agreements, accruals, reversals and payments

Origin: request from the owner ("go ahead with step 6, commissions"), optimized with section 36 of the baseline,
with `docs/proposta-dati-contabile-crm.md` and with the owner's three answers on the calculation base, on when a
commission becomes payable and on reversals. Carried out by an agent running the Opus 5.5 model.

```text
Build the commissions of the human sales agents: agreements, accruals, reversals and recorded payments.

Context: the tables already exist (`commission_agreements`, `commissions`, `commission_payments`,
`commission_payment_items`) but no code uses them. Sales agents are suppliers of the "agent" kind, not AI agents.
Issued invoices and their collections come from Fatture in Cloud and can be linked to a contract or a subscription.
Read `CLAUDE.md`, the decision log and the data model document before starting.

Decisions already made:
- Without an agreement nothing accrues. The agreement states the agent, the scope (one contract, one subscription,
  all invoices of a customer), when it accrues (contract value, invoiced, collected), a percentage or a fixed
  amount, and its validity.
- The percentage applies to the taxable amount, never to VAT. On collections, the taxable share of the instalment.
- A commission accrued on invoicing becomes payable when the invoice is settled; one accrued on collection is
  payable at once. The invoice payment status is the one computed from the instalments.
- Only invoices generate commissions, not credit notes. For a credit note of a customer with commissions the system
  proposes a review: the owner confirms a reversal, full or partial, or closes it with "no effect" and a reason. A
  reversal is a linked negative row, never a deletion.
- Paying an agent is an action for the owner alone, outside the system. The system records the payment afterwards,
  with date, amount, proof and the rows covered, even partially. The open balance is always rebuilt from the rows.
- All computation is deterministic code, with exact decimal amounts and a declared rounding rule.
- Recalculation is repeatable: running it again creates no duplicates and never touches paid or reversed rows.

What to do:
1. The pure computation rules, with no database: what accrues, how much, when it becomes payable.
2. The recalculation on the database, called after every import, after every agreement change and on demand.
3. The endpoints for agreements (create, end, never delete), accruals with a summary per agent, the credit note
   review and reversals, recorded payments.
4. A migration only if a constraint is missing; every new constraint with its test.

Constraints: tests before code; isolation between companies; do not touch the interface; no automatic deadline for
commission payments until frequency and thresholds are decided; report every rule you had to choose.

Verification: typecheck, build, tests and database tests; report the real outcome.
```

### Prompt 2 — Stable ordering of lists

Origin: defect found in review by re-running the tests (one failed only now and then). Carried out by an agent
running the Opus 5.5 model.

```text
An API test fails at random: two payments made on the same day come back in a different order from one run to the
next.

What to do:
1. Fix the cause, not the test: every commission list must have a total order, with a tie-break on a unique key.
2. Check all the other lists the same way, including those that pass today.
3. Write tests where the order depends on the data and not on chance.

Verification: the database tests three times in a row, plus typecheck, build and tests. Report the outcome of each
run.
```

### Prompt 3 — The commissions page

Origin: task derived from step 6 of the development order in `CLAUDE.md` and from `docs/design/stile-dashboard.md`.
Carried out by an agent running the Opus 5.5 model.

```text
Build the Commissions section of the interface on top of the API just written.

Context: the API exposes agreements, accruals with a summary per agent, anomalies, credit note reviews and recorded
payments. The interface computes nothing: it asks and shows. The contracts, deadlines and invoices pages are the
model to follow.

What to do:
1. `/provvigioni`: summary per agent (accrued, payable, paid, reversed, open balance) and the list of rows with
   filters; every row leads to its origin: invoice, instalment or contract.
2. Agreements: list, creation, editing of the allowed fields only, ending with confirmation. The agent is chosen
   among suppliers of the sales agent kind; if there are none, the page says so and links to suppliers.
3. Things to review, highlighted: pending credit notes (full or partial reversal, or "no effect" with a reason) and
   rows with an anomaly.
4. Payments: list and recording of a payment already made, with date, amount, proof and rows covered. The page says
   clearly that the system records, it does not pay.
5. Menu entry, Home card if there is data, links from the agent supplier's record.

Constraints: no invented data; amounts as they come from the API, never recomputed; a negative balance is shown as
an amount the agent must give back; confirmation for what cannot be undone; Italian texts; no new library; do not
touch the API, the worker or the database: if something is missing, report it.

Verification: typecheck, build and tests; try it in the browser on a throwaway database, never on the development
one.
```

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
