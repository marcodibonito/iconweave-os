# Episode 9 — The agents' commissions

Planned length: about 10 minutes.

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

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Title, the empty commission tables | Human agents, not AI agents |
| 0:50–2:10 | The three questions and the answers | Domain rules are decided by the owner, before the code |
| 2:10–3:40 | Prompt 1, the "decisions already made" | Without an agreement nothing accrues |
| 3:40–5:10 | The pure rules: whole cents, two instalments, the remainder | The computation is tested with no database |
| 5:10–6:20 | The recalculation after an import | Accrued, then payable once the invoice is settled |
| 6:20–7:20 | Prompt 2: the test that failed now and then | Re-run the tests, do not trust the report |
| 7:20–9:10 | Prompt 3: `/provvigioni`, agreements, a credit note review, a recorded payment | The system records, it does not pay |
| 9:10–10:00 | What stays open, preview of episode 10 | Payment deadlines and audit |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. Today we talk about commissions. Mind the words: this project has AI agents and sales agents. The
latter are people. In the system they live among suppliers, not among AI agents, and they hold no permission. In
some cases they earn a commission, on a contract or on a customer's invoices. We need to know how much has accrued,
how much can be paid and how much has been paid.

**Three questions before the code (0:50–2:10)**

The tables had existed since the second episode, but no rule was written. Before starting an agent, the assistant
asked me three questions. On which amount is the percentage computed? On the taxable amount, never on VAT. When does
a commission become payable? When the customer has settled the invoice. And if a credit note arrives? The system
proposes the reversal and I confirm.

Three lines, but they change the whole computation. And they are not technical choices: that is why the assistant
did not make them.

**Without an agreement nothing accrues (2:10–3:40)**

The first prompt starts here. An agreement says who the agent is, what it applies to, meaning a contract, a
subscription or all invoices of a customer, and when it accrues: on the contract value, on invoicing or on
collection. Then a percentage or a fixed amount, and a validity period.

Look at the constraints the agent put in the database. Two identical agreements cannot overlap in time. And after
the first commission an agreement can no longer be changed: you end it and open a new one. So a row that has already
accrued never changes meaning.

**The computation, with no database (3:40–5:10)**

The rules live in a single file, with no database and no framework. Amounts are whole cents: no floating point, no
surprise rounding.

Look at this case. An invoice of 1,000 euros plus VAT, paid in two instalments. The commission is on collection.
Each instalment carries its share of the taxable amount, and the last one takes the remainder, so the sum never
exceeds 1,000 euros. It is the kind of case you write in ten lines in a test and discover months later in
production.

**The recalculation (5:10–6:20)**

After every import from Fatture in Cloud a recalculation runs. Here the invoice is issued but not paid: the
commission has accrued. I mark the collection, run the import again: the same row becomes payable. I run the
recalculation a third time: nothing changes. Repeatable, like the import.

And if a collection is undone later? The system does not reverse on its own. It flags the row as an anomaly and
shows it to me.

**The test that failed now and then (6:20–7:20)**

Here is an episode worth the whole video. The agent delivered saying: all tests pass. The assistant re-ran them, as
it always does, and one failed. Two payments made on the same day came back in random order: sometimes the test
passed, sometimes not.

The second prompt does not say "fix the test". It says: fix the cause, check all the other lists, and run the tests
three times in a row. Two more lists with the same defect came out.

**The page (7:20–9:10)**

The third prompt builds the page. At the top the summary per agent: accrued, payable, paid, reversed, open balance.
Below, the rows, each with a link to the invoice or contract it comes from.

I create an agreement: the fields change with the scope and the measure. Then I open "To review": there is a credit
note. I pick the row, reverse 10 euros, confirm. The reversal is a linked negative row; the original stays as it
was.

Finally I record a payment. Agent, date, amount, the proof, and the rows it covers. Read the sentence on the record:
the system has paid nothing. I made the transfer myself, outside. The system records it afterwards. And if I reverse
a row that was already paid, the balance turns negative: an amount the agent must give back.

**Closing (9:10–10:00)**

Two things stay open, and I say so. The system creates no deadlines for paying commissions, because I have not yet
decided how often I pay and above which threshold. And actions on commissions do not yet land in the audit log: who
confirmed what is written on the single record.

In the next episode we connect the mailbox, read only. See you soon.
