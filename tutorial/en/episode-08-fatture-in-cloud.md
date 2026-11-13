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

### Prompt 2 — Payment status is computed from the instalments

Origin: defect reported by the agent when delivering Prompt 1 and decided in review. Carried out by an agent running
the Opus 5.5 model.

```text
Fix how the payment status of invoices is computed: it must come from the instalments, not from the document total.

Context: the `invoice_balances` view compares the amount paid with the gross invoice total. With withholding tax or
split payment the customer pays less than the gross amount, by law: those invoices would stay "partial" forever,
even once settled. The instalments coming from Fatture in Cloud say instead how much is really to be collected or
paid.

Rule decided (valid instalments = not removed and not reversed):
- paid = sum of the paid instalments; open = sum of the unpaid instalments;
- "paid" if there is at least one paid instalment and nothing open;
- "partial" if there is at least one paid instalment and something is still open;
- "unpaid" in every other case;
- with no valid instalment the invoice is "unpaid" and the open amount is the document total;
- the view also exposes the amount due (sum of the valid instalments, or the total if there are none).

What to do:
1. A new migration that redefines the view. Do not change the migrations already written.
2. Regenerate the typed schema and adapt the API and contracts that read the view.
3. Tests, written first: settled invoice with withholding tax, settled split payment, two instalments with one
   paid, reversed instalment, removed instalment, invoice with no instalments, amounts with cents.

Constraints: deterministic code, exact amounts, no deletions. Credit notes stay out: do not offset them against
invoices, only report how they behave under the new rule.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

### Prompt 3 — The invoices and imports page

Origin: task derived from step 5 of the development order in `CLAUDE.md` and from `docs/design/stile-dashboard.md`.
Carried out by an agent running the Opus 5.5 model.

```text
Build the Invoices section of the interface: today it shows "Coming soon", it must show what the import has read.

Context: the API exposes invoices, instalments, the computed balance, imports and the connection status. The
interface holds no domain logic: it asks the API and shows. Style and shared components already exist; the other
pages (deadlines, contracts) are the model to follow.

What to do:
1. `/fatture`: two views, issued and received, with search, a payment status filter and pagination. For each
   invoice: number, date, counterparty, total, amount due, open amount, status, next due date.
2. Invoice detail: document data, instalments with status and dates, balance, link to a contract or a subscription
   (the only change allowed), links to the generated deadlines and to the customer or supplier record.
3. Imports: an "Import now" button, the list of imports with outcome, counts and errors, the detail of one import.
   While an import is running the button is disabled and the status refreshes.
4. Connection status, stated honestly: key not configured, permission not granted (with a link to the agents page
   in Settings), ready. Never a value of the key, not even partially.
5. Home: the invoices card with real data, if there is any.

Constraints: no invented data; payment status always from the API, never recomputed; documents no longer present in
the service are flagged, not hidden; amounts shown as they arrive, with no rounding; Italian texts; no new library;
do not touch the API, the worker or the database: if something is missing, report it.

Verification: typecheck, build and tests; then try it in the browser with the API and the interface on free ports
and test data loaded into the development database only if you remove it at the end. Report the real outcome.
```

### Prompt 4 — From the deadline to the invoice

Origin: gaps reported by the agent when delivering Prompt 3 and decided in review. Carried out by an agent running
the Opus 5.5 model.

```text
Close three gaps that surfaced while building the invoices page.

Context: the rule is that every deadline leads to the record it comes from. Deadlines born from instalments have the
instalment as their origin, not the invoice, so the deadline list does not lead to the document.

What to do:
1. The deadlines API also returns, for those born from an instalment, the invoice identifier; the deadline list,
   the Home page and the calendar lead to the invoice detail. No schema change if one more read is enough.
2. In the title of these deadlines a credit note is called a credit note, not an invoice. This applies to new
   deadlines and to those regenerated by the import; do not rewrite the existing ones by hand.
3. The invoice search also finds by counterparty name, not only by number.

Constraints: tests before code; isolation between companies unchanged; no call to the real service.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
