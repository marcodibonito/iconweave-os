# Episode 8 — The first real connection: Fatture in Cloud

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

## Goal

By the end of the episode issued invoices, received invoices and payments arrive from Fatture in Cloud, read-only,
through the Tool Gateway, and unpaid installments show up by themselves in the deadline schedule.

## Optimized prompts

### Prompt 1 — Reading invoices and payments from Fatture in Cloud

Origin: task derived from step 5 of the development order in `CLAUDE.md`, from section 20 of the baseline and from
`docs/proposta-dati-contabile-crm.md`, after checking the service documentation and the owner's go-ahead. Run by an
agent on the Opus 5.5 model.

```text
Connect Fatture in Cloud read-only: import issued invoices, received invoices and payments.

Context: Governor and Tool Gateway exist and are tested with a simulated provider. The `invoices` and
`invoice_payments` tables are a copy of what lives in Fatture in Cloud. The service documentation was checked: every
invoice exposes its installments with id, amount, due date, status and payment date. Read `CLAUDE.md` and the table
design document before starting.

Decisions already made:
- Read-only: the system never writes to Fatture in Cloud.
- Every call goes through the Tool Gateway, on behalf of the finance agent, which must hold the permission granted
  by the owner. Without the permission the import stops and says so.
- The service key lives in `.env` and only the worker reads it. It never appears in logs or in the interface.
- The import is a queued job, repeatable: running it again creates no duplicates. A document already imported is
  updated; an installment gone from the service is marked as removed, not deleted.
- Amounts become exact decimals. No silent rounding.
- Unpaid installments generate collection or payment deadlines; a paid installment closes its deadline.
- No test calls the real service: a fake service answers as the documentation describes.
- The service usage limits are respected, with the waits it indicates.

What to do:
1. The provider for Fatture in Cloud, behind the Tool Gateway interface.
2. The job queue in the worker and the import job, startable by the owner and on a schedule.
3. Matching of customers and suppliers, updating of invoices and installments, generation of deadlines.
4. The log of every import: when, what it read, what it changed, any errors.
5. The routes to start an import, see its outcome and browse invoices and installments.

Constraints: tests before code; no real call in the tests; do not touch the interface.

Verification: typecheck, build, tests and database tests; report the real outcome and what remains to be tried on
the real account.
```

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
