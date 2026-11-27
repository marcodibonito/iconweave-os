# Episode 59 — The expenses

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner sees every company expense in one list, counted only once. The list joins three
sources:

- the invoices and expenses received, read from Fatture in Cloud;
- the outgoing bank or PayPal movements without an invoice, which the owner classifies;
- the expenses entered by hand with a receipt reference.

The categories are the ones the owner already uses in Fatture in Cloud, read by the import. The code never picks a
category on its own and sends nothing to a model. This is the step missing before the management accounts.

## Optimised prompts

### Prompt 1 — Expenses to classify, manual expenses and Fatture in Cloud categories

Source: the owner's decision of 23/11/2026 in `docs/DECISIONI.md`, section «Banca, spese, riconciliazione e bilancio
gestionale». Expenses come from bank movements (outflows without an invoice, to be classified), from manual entry with
the receipt, and from received invoices read from Fatture in Cloud, counted without duplicates.

The owner's choices of 27/11/2026:

- expenses before the management accounts;
- categories taken from Fatture in Cloud;
- for a manual expense only a receipt reference is kept, without the file.

API checked against the documentation of the official Fatture in Cloud JavaScript SDK: `GET
/c/{company_id}/info/received_document_categories` returns `{data: [<string>, …]}`; a received document has the
optional field `category` (string).

> The owner wants one list of expenses, by month and by category, without duplicates. The categories are those of the
> received documents in Fatture in Cloud. No rule picks a category on its own: the owner picks it. No model sees this
> data: counterparties and IBANs are personal data.
>
> 1. **Categories from Fatture in Cloud.**
>    - New operation in the registry, `fic.received_document_categories.list` (L0, read, agent `cfo`, resource
>      `fic:azienda-configurata`), with the checked copy in the interface. The usual read-only provider,
>      `FattureInCloudProvider`, runs it.
>    - The import reads it through the Tool Gateway, as it does for payment accounts. Without the capability ⇒ warning
>      `EXPENSE_CATEGORIES_NOT_READ` naming the operation, and the import goes on.
>    - Categories are stored per company in a new table: the name as received, first and last read, and
>      `missing_since` when it no longer arrives. No deletion.
>    - A received document now also carries `category`. It is stored on the received invoice as text (null when
>      missing), and the category enters the list even if the Fatture in Cloud list does not contain it.
>    - The system never writes a category to Fatture in Cloud.
> 2. **Classifying outflows.**
>    - A `transaction` outflow of a bank or PayPal account, or a `fee`, can be classified.
>    - Excluded are movements in a confirmed internal transfer and those matched to a received invoice: there the
>      invoice is the expense.
>    - Two outcomes:
>      - `expense`, with a category chosen among the Fatture in Cloud ones not gone missing, plus an optional note;
>      - `not_expense`, with a mandatory reason (for example a withdrawal, a loan repayment, or a tax payment counted
>        elsewhere).
>    - Append-only, with versions in sequence per movement: the latest counts, and changing one's mind is a new
>      version. Cancelling with a reason brings the movement back to «to classify».
>    - The database guard refuses classifying:
>      - an incoming movement;
>      - a movement in a confirmed internal transfer;
>      - a movement matched to a received invoice;
>      - a movement of another company.
>
>      The guards of internal transfers and matches in turn refuse a movement classified as an expense, unless it is
>      cancelled first.
>    - Batch classification: 1 to 50 movements, one category or one reason, outcome per item. Each runs in its own
>      transaction, and one that fails does not stop the others.
> 3. **Manual expenses.**
>    - Content: date, amount in euro greater than zero, counterparty as text, category, description.
>    - Receipt reference (number, date, issuer), with no file.
>    - Optional payment movement: an outflow of the same amount, not classified and not matched. If set, that movement
>      can no longer be classified on its own, and the expense counts once.
>    - Append-only: cancelled with a reason, never deleted. A correction is a new expense.
> 4. **One list computed on read**, never stored, with pure rules in `packages/core`:
>    - received invoices and expenses (credit notes subtracted; reversed and missing documents excluded, as in the
>      dashboard), with net, VAT and total as they arrive;
>    - outflows classified as expenses (absolute amount, VAT unknown);
>    - manual expenses;
>    - classified `fee` movements.
>
>    Each row has source, date, counterparty, category («To classify» for invoices without a category), amount and the
>    link to the source record. Totals are by month and category, in exact cents and in euro only (other currencies
>    counted apart). A test checks that the same euro never appears twice.
>
>    Shown apart, «To classify»: outflows with no outcome, not matched and outside internal transfers, with count and
>    sum.
> 5. **API** (under `OwnerSessionGuard`, another company ⇒ 404; schemas in `packages/contracts/src/expenses.ts`):
>    - `GET /expenses/categories`;
>    - `GET /expenses` with year, month, category, source and search filters, the common list rule and `totals`;
>    - `GET /expenses/summary?year=` with the twelve months by category;
>    - `GET /expenses/unclassified`;
>    - `POST /bank-transactions/{id}/classification` and `/classification/cancel`;
>    - `POST /bank-transactions/classification/batch`;
>    - `POST /manual-expenses`, `GET /manual-expenses/{id}`, `POST /manual-expenses/{id}/cancel`.
>
>    Errors carry `field` and `EXPENSE_*` codes. No audit, as for internal transfers and matches.
> 6. **Interface.**
>    - «Spese» item in the Administration group.
>    - `/spese` (list with the month band, totals in `<tfoot>`, filters and links).
>    - `/spese/da-classificare` (checkboxes, none ticked on opening, choice of category or reason, confirmation, outcome
>      row by row).
>    - `/spese/nuova` and `/spese/{id}`.
>    - In the movement page: the classification state with «Classifica» and «Annulla».
>    - In the received invoice page: the category.
>    - With no categories read: the notice saying which permission to grant the CFO.
>    - Demos in `/anteprima-stile`, also checked at 375 px.
> 7. **Tests**: the guard, the duplicates (matched movement, internal transfer, manual expense with its movement), the
>    versions, the batch, importing categories with the fake provider, and the warning without the capability.

### Prompt 2 — PayPal fees and selecting all shown

Source: the owner's report of 27/11/2026, after applying 0058 to the real data. The «Commissioni» filter shows nothing,
«but there are Commissioni e spese ADUE». Read-only look at the database:

- 71 outflows of the Intesa account with «commission» in the remittance, for −57.50 €, all `transaction` movements;
- no `fee` movement;
- no classification written yet.

The filter only takes the `fee` source, meaning the fees PayPal splits from the payment, while its explanation said
«bank or PayPal fees». The owner's choice: a clear name plus selecting the ones shown. No recognition from the text.

> 1. The `fee` source is called «Commissione PayPal», and the filter «Commissioni PayPal». The explanation says these
>    are the fees PayPal splits from the payment and that the owner classified as an expense. Bank fees are outflows like
>    any other: they are classified in «Da classificare» and appear among the «Uscite senza fattura» with the chosen
>    category. This applies wherever the label appears: list, filters, pages, demos and tests.
> 2. In `/spese/da-classificare` the «Seleziona tutte quelle mostrate» command ticks the outflows on the page, filter and
>    search included, up to the batch cap (`EXPENSE_BATCH_MAX` = 50). Beyond the cap it ticks 50 and says so in words.
>    There is also «Togli la selezione».
>
>    No box is ticked on opening. The confirmation repeats how many outflows and the sum; the outcome stays row by row.
>    No classification starts without the owner's click, and no rule picks the category.
> 3. Tests: labels, selection with the cap, none ticked on opening, demos also checked at 375 px.

## Outline

- **0:00 – 1:00** Where we are: bank, PayPal, internal transfers, reconciliation, writing to Fatture in Cloud. The
  simplest question is still missing: how much do I spend, and on what?
- **1:00 – 2:30** Three sources and one risk: counting the same euro twice. A received invoice paid at the bank, an
  internal transfer, a manual expense with its movement.
- **2:30 – 4:00** The Fatture in Cloud categories: one more read in the import, a new permission for the CFO, the
  warning when it is missing.
- **4:00 – 5:30** Classifying an outflow: expense or not, append-only versions, cancelling, the batch of 50.
- **5:30 – 6:30** The manual expense: only the receipt reference, the optional payment movement.
- **6:30 – 8:00** The database as the last line of defence: the new guards, and those of transfers and matches redone.
- **8:00 – 9:00** The single list: computed on read, by month and category, euro only, and «To classify» apart.
- **9:00 – 10:00** The defect found at 375 px, the bank fees in the real data, the tests and the next step.

## Full script

In the last episodes we brought into Iconweave OS the bank, the PayPal account, internal transfers, the reconciliation
of instalments and, last, writing receipts to Fatture in Cloud with consent. But the simplest question of all, «how
much do I spend, and on what?», the system could not answer yet. Today we fix that.

A small company's expenses come from three places. There are the invoices and expenses received, which Fatture in Cloud
already knows. There are account outflows that have no invoice: fees, a subscription paid by card, a refund. And there
are expenses paid out of pocket, with a receipt. Joining three sources carries one risk: counting the same euro twice.
If a received invoice has been matched to the transfer that pays it, the expense is the invoice, not the transfer. If
an outflow is an internal transfer to PayPal, it is not an expense at all. If a manual expense says «I paid it with
this movement», that movement is not counted again.

Let's start with categories. The owner did not want to invent a new list: he already uses them in Fatture in Cloud. So
the import makes one more read, the list of categories of received documents, and on each received document it also
stores its category. It is a new read-only operation in the registry, and as always it does not run without the CFO's
permission: the import goes on and leaves a warning saying which permission to grant. The system never writes a
category to Fatture in Cloud.

Then the outflows. Every outflow that is not matched and not in an internal transfer is «to classify». The owner says
whether it is an expense, with a category, or not, with a reason: a cash withdrawal, a loan instalment, a tax payment
already counted elsewhere. Classification is append-only, in versions: changing one's mind writes a new version,
cancelling brings the movement back among those to classify. It works on one movement or on fifty at once, with the
outcome row by row. And no rule picks the category for him: only whoever knows the expense does.

The manual expense is deliberately simple: date, amount, counterparty, category, description and the receipt
reference, meaning number, date or issuer. Not the file: the owner keeps it. If the expense was paid with an account
movement, it is linked; from then on that movement leaves «to classify».

As always, the database is the last line of defence. The new migration adds three tables and their guards: a
classification cannot be written on an inflow, on a confirmed internal transfer, on a movement matched to an invoice or
one that pays a manual expense. It also works the other way round: we redid the guards of internal transfers and
matches, exact copies of the applied ones with a single extra check, so a movement that is already an expense enters
neither a transfer nor a match until its classification is cancelled. The same euro cannot sit in two places.

The expense list is not stored: it is computed on read, like the dashboard. Received invoices with net and VAT as they
arrive, credit notes subtracted, reversed documents excluded; classified outflows with the amount and VAT «unknown»;
manual expenses. Totals by month and by category, in exact cents, euro only. And apart, always in sight, how many
outflows are still waiting for an answer.

One last thing, found by trying the page at 375 pixels: in the total card the label «Imponibile (IVA) delle fatture»
ended up on top of the number, because it inherited the values' no-wrap rule. The same had been happening, from
before, to the bank account balance. The fix is general and has its test.

And one in the real data. With the migration applied, the owner filters «Commissioni» and finds nothing, yet the Intesa
account has seventy-one «Commissioni e spese ADUE» rows. The filter only took the fees PayPal splits from the payment;
bank fees are outflows like any other, and until you classify them they are not expenses. We do not recognise them from
the text: we rename the filter «Commissioni PayPal» and add «Seleziona tutte quelle mostrate», fifty at a time. Search
«commissioni», pick the category, confirm: two passes. The next episode uses all of this for the management accounts.
