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

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
