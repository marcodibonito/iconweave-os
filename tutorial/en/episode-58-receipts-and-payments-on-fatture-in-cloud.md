# Episode 58 — Receipts and payments on Fatture in Cloud

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner records, from the invoice page, a receipt, a payment or the reversal of an
instalment. With one click they can also record an instalment that is already paid at the bank but not yet in Fatture
in Cloud. The change never starts on its own:
- it becomes an L2 action on the exact content;
- the owner gives consent;
- the worker writes it to Fatture in Cloud through the Tool Gateway and the ledger;
- only when Fatture in Cloud confirms does the instalment change in Iconweave OS too.

It is the first write to Fatture in Cloud.

## Optimised prompts

### Prompt 1 — Recording receipts, payments and reversals with consent

Origin: the owner's request of 25/11/2026 ("I want to be able to enter a receipt, a payment or a reversal on invoices,
and update Fatture in Cloud as well as the Iconweave OS database"). Their choices:
- reversal means a reversed instalment;
- the record starts from the invoice page and from the reconciliation;
- the local update happens only after Fatture in Cloud confirms.

It follows the decision of 23/11/2026 in `docs/DECISIONI.md`: every write to Fatture in Cloud goes through the Tool
Gateway as an L2 action. Recording a receipt or a payment that already happened is not executing a payment; that stays
L3 and the system never does it.

The API was checked against Fatture in Cloud's public OpenAPI spec (`fattureincloud/openapi-fattureincloud`):
- `PUT /c/{company_id}/issued_documents/{document_id}`, scope `issued_documents.invoices:a`, plus
  `issued_documents.credit_notes:a` for credit notes;
- `PUT /c/{company_id}/received_documents/{document_id}`, scope `received_documents:a`;
- request body `{data: {payments_list}}`, where each instalment has `id`, `amount`, `due_date`, `status`
  (`not_paid|paid|reversed`), `paid_date` (only when paid) and `payment_account` (`{id}`);
- payment accounts come from `GET /c/{company_id}/info/payment_accounts`.

> The owner records a receipt on an instalment of an issued invoice, a payment on an instalment of a received invoice,
> or marks an instalment as reversed. Fatture in Cloud and Iconweave OS must stay aligned, and no write starts without
> their consent.
>
> 1. **Operations in the registry** (`OPERATIONS` in `packages/core`, a checked copy in the interface):
>    - `fic.payment_accounts.list` (L0, read);
>    - `fic.document.get` (L0, read of a document with its instalments, used by the write and by verification);
>    - `fic.issued_invoice.payment.update` and `fic.received_invoice.payment.update` (L2, effect, on the resource
>      `fic:azienda-configurata`, agent `cfo`).
>
>    The payload carries the document, the instalment (Fatture in Cloud id), the action `paid|reversed`, the payment
>    date and the Fatture in Cloud account (only for `paid`), and the instalment amount and due date as Iconweave OS
>    knows them. Without the capability the request is never created (422 with `ruleCode`).
> 2. **Pure rules** in `packages/core/src/fic-payment-rules.ts`:
>    - only an instalment that is open according to `isInstallmentOpen` (episode 57) can be recorded;
>    - the date is not in the future (Europe/Rome) and not before the issue date;
>    - the account is required only for `paid`;
>    - no partial payments: the instalment is recorded in full, otherwise a block in words;
>    - `planPaymentsListUpdate` takes the instalments read from Fatture in Cloud and returns the whole `payments_list`
>      with only that instalment changed. The other instalments stay identical, field by field. If the instalment is
>      missing, or its amount, due date or status are not the expected ones, the write is blocked
>      (`FIC_DOCUMENT_CHANGED`) and nothing is written.
> 3. **Provider** `FattureInCloudWriteProvider` in `packages/integrations/src/fatture-in-cloud/`:
>    - separate token `FIC_WRITE_ACCESS_TOKEN`, read only by the worker, which registers the provider only when the
>      token is present;
>    - execution: read the document, plan, `PUT` with only `payments_list`, then re-read to check the instalment;
>    - error handling:
>      - 429 ⇒ wait for `Retry-After`, with a cap;
>      - a certain 4xx ⇒ `FAILED` with the code;
>      - 5xx, network error or unreadable response ⇒ `UNKNOWN`, never a second send;
>    - `verify` reads the document:
>      - instalment in the requested state ⇒ `found`;
>      - instalment unchanged ⇒ `absent`;
>      - anything else ⇒ `inconclusive`.
>
>    `FakeFattureInCloud` in `@iconweave/integrations/testing` handles writes too.
> 4. **Fatture in Cloud accounts**: the import also reads the payment accounts (L0, through the Gateway) and saves them
>    in a table. The owner links each Iconweave OS bank or PayPal account to a Fatture in Cloud account, and the form
>    proposes that link automatically. Account IBANs never appear in logs.
> 5. **Database**, new migration 0056:
>    - `fic_payment_accounts`;
>    - `bank_accounts.fic_payment_account_id`;
>    - `invoice_payment_updates`: the record request, with instalment, action, date, account, origin `manual|match`
>      with the match, consent and logical action `fic:payment:<id>`.
>
>    `invoice_payment_updates` is append-only:
>    - a row is created only in the transaction that creates the `PENDING` consent, and is never deleted;
>    - at most one per instalment is pending or running;
>    - its state is never stored: it is computed from the consent and the ledger row, as for emails
>      (`invoicePaymentUpdateState`).
>
>    When the write is `COMPLETED`, a trigger updates the local instalment (`status`, `paid_on`) in the same
>    transaction. It is the only path besides the import, which later finds the same values.
> 6. **Gateway preconditions**, at reservation and at claim:
>    - the request equals the consent;
>    - the instalment is still open locally;
>    - the document is present;
>    - the account is still linked.
>
>    If one fails, the consent is not consumed and the request goes back to "not recorded" with the reason.
> 7. **API** (under `OwnerSessionGuard`):
>    - `POST /invoice-payment-updates`, from the instalment or from a confirmed match; with a match, date and account
>      come from the movement;
>    - `GET /invoice-payment-updates` with filters, and `GET /invoice-payment-updates/{id}`;
>    - `GET /fic/payment-accounts`;
>    - `PUT /bank-accounts/{id}/fic-payment-account`;
>    - `GET /fic/write-connection`.
>
>    The decision stays `POST /approvals/{id}/decision`, and the daily consent cap applies here too.
> 8. **Interface**:
>    - On the invoice page, every open instalment has "Record the receipt" (issued), "Record the payment" (received)
>      and "Mark as reversed". The form has date, Fatture in Cloud account and note. The confirmation says what will
>      change in Fatture in Cloud, then the page goes to `/approvazioni/{id}?esito=fic-preparata`.
>    - The instalment shows its state in words: awaiting consent, queued, being written, recorded, not recorded with
>      the reason, or uncertain outcome with a link to reconciliation.
>    - On `/banca/riconciliazione/da-guardare` ("paid at the bank, not in FIC"), every instalment has "Record in
>      Fatture in Cloud", with date and account taken from the movement.
>    - The consent request page shows instalment, action, date, account and document.
>    - The bank account page lets the owner choose the Fatture in Cloud account.
>    - The honest state of the write connection appears in Settings and in `/fatture/importazioni`.
>    - Demos in `/anteprima-stile`, phone width included.
> 9. **Tests**, with invented fixtures and no real calls:
>    - pure rules: every block, and a plan that leaves the other instalments identical;
>    - provider with the fake: success, changed document, 4xx, 5xx ⇒ uncertain, verification;
>    - Gateway with consent: approval, rejection, expiry, uncertain outcome and reconciliation, failed preconditions;
>    - the trigger updates the instalment only on `COMPLETED`;
>    - API and interface.
>
> No payment executed (L3), no credit note issued, no model. The owner creates the write token.

### Prompt 2 — The "reversed" status in the list and filters

Origin: the owner's request of 26/11/2026 ("as a status, in the filters and in the list too, add the reversed status,
which is already shown on the invoice"), with these choices: a document is reversed only if all its valid instalments
are reversed; amount due and open amount are zero. Situation on the real data, read only: 6 documents (3 invoices and 3
credit notes) whose only instalment is reversed show as "unpaid", with the whole total as the open amount.

> A document's payment status gets a fourth value, `reversed` ("Reversed"), next to `unpaid`, `partial`, `paid`.
>
> 1. **Rule**: a document is `reversed` when it has at least one non-removed instalment and all its non-removed
>    instalments are reversed. A document with reversed instalments and paid or unpaid ones stays as today: the reversed
>    ones do not count. A document with no instalments at all stays `unpaid` with the total as amount due, as today.
> 2. **Amounts**: for a `reversed` document the amount due (`due_amount`) and the open amount (`open_amount`) are 0; the
>    paid amount stays that of the paid instalments, i.e. 0. The `GET /invoices` totals (`totals.byCurrency`) and the
>    month band count it among the documents but not as open.
> 3. **Database**: new migration 0057 recreating the `invoice_balances` view with the rule (same columns, only the
>    calculation changes; no new table: 74). Tests in `packages/database/test/` with invoices and credit notes fully
>    reversed, partly reversed and with no instalments.
> 4. **Contracts and API**: `reversed` in `INVOICE_PAYMENT_STATUSES` and in the `paymentStatus` filters of the list,
>    totals and monthly summary; error messages updated. Check every consumer of the status (dashboard, reminders,
>    commissions, Home, agent reports) and say what changes: none may treat a reversed document as still to collect.
> 5. **Interface**: "Reversed" in the `/fatture` filter (and on the client and supplier pages), in the list's status
>    column and on the document page, with a neutral label distinct from "Unpaid"; open amounts at zero as the API sends
>    them. Demo in `/anteprima-stile`.
>
> The reconciliation rule does not change: there a single reversed instalment is enough for the document not to be
> matched (episode 57). No model, no write to Fatture in Cloud.

### Prompt 3 — Removing the operation that does nothing

Origin: the owner's request of 26/11/2026 ("do number 2": remove `fic.payments.list` from the registry and the
catalogue), after twice granting `fic.payments.list` ("Reading instalments and payments") by mistake instead of
`fic.payment_accounts.list` ("Reading payment accounts"). The owner has already revoked the CFO's permission: the
current policy (version 26) no longer mentions it, but versions 14 and 20 of the history do.

> `fic.payments.list` is run by no provider: instalments arrive inside the documents. Remove it.
>
> 1. Out of `OPERATIONS` in `packages/core/src/operations.ts`, out of the interface copy
>    (`apps/web/src/lib/governance-labels.ts`) and out of every test or fixture that uses it.
> 2. Policy: a capability on an operation no longer in the registry can no longer be granted (refused in words by
>    `planPolicyChange` and by the API). If a saved policy contains one, the Governor ignores it and denies it as it
>    denies an unknown operation today; reading the policy must not break. Tests that cover it (rule 10).
> 3. Policy history and audit: old versions that mention it still show, with the operation code as text and "operation
>    no longer in the registry" in place of the label, without errors.
>
> No migration: the policy history is append-only and is not rewritten.

## Outline

- **0:00–1:30** · The problem: the bank says "paid", Fatture in Cloud does not yet.
- **1:30–3:30** · The new operations: two L0 reads and two L2 writes by the CFO.
- **3:30–5:30** · The plan: the whole instalment list sent back with one instalment changed, and the block when the document has changed.
- **5:30–7:30** · Consent, Tool Gateway, ledger, and the local instalment that changes only when Fatture in Cloud confirms.
- **7:30–9:30** · In the browser: from the invoice page and from reconciliation to consent, states in words.
- **9:30–10:00** · What is left to try for real: the write token and the first recording.

## Full script

Last episode, reconciliation found instalments paid at the bank and still open in Fatture in Cloud. Today we write them
to Fatture in Cloud: the first time Iconweave OS changes anything there.

Recording a receipt that already happened is not making a payment. Payments stay L3 and the owner makes them; here we
only record a fact. But it is a write to an external service, so it is an L2 action: it starts only with consent, on the
exact content.

The operation registry has four new entries. Two reads, the payment accounts and one document with its instalments. Two
writes, the payment of an issued invoice and of a received one, both by the CFO agent and behind a capability the owner
grants.

Fatture in Cloud has no "pay this instalment" command: you send the document back with its instalment list. So the code
first reads the document, checks the instalment is still the one we know, same amount, same due date, still unpaid, and
sends every other instalment back unchanged, field by field. If anything changed, it stops and writes nothing.

After sending, the provider reads the document again. A certain error closes the action as failed; a network or server
error leaves it uncertain, and it is never sent twice: it is reconciled with proof, by reading the document.

The instalment in Iconweave OS changes only when the write is completed, through a trigger in the same transaction as
the ledger. So the two copies never drift apart.

In the browser: on the invoice page "Record the receipt", "Record the payment" or "Mark reversed"; from reconciliation
"Record in Fatture in Cloud", with date and account taken from the movement. Each instalment says in words where it
stands. The bank account is linked to its Fatture in Cloud account.

Finally, a touch-up the owner asked for: a document whose instalments are all reversed is now called "Reversed", in the list and in the filters, and no longer counts as still to collect: amount due and open amount are zero.

And a registry operation that did nothing, `fic.payments.list`, is gone: its name was almost the same as the payment-accounts read and confused whoever grants permissions. A permission left on a removed operation can now only be revoked, and the Governor never uses it.

One step is still missing for real: the owner creates the write token. Then the first recording will tell us whether
Fatture in Cloud accepts the instalment list as it is.
