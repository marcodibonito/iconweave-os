# Episode 55 — The accounts and the bank statements

Expected length: about 10 minutes.

## Goal

First episode of a new block: bank, expenses, reconciliation, writing to Fatture in Cloud and the management accounts.
By the end of this episode the owner registers the company's bank accounts and uploads the statement downloaded from
online banking in CAMT.053 format. The system reads it, checks the balances and saves the transactions, only once even
if the same statement is uploaded twice.

## Optimised prompts

### Prompt 1 — Bank accounts and CAMT.053 statements

Source: owner request of 23/11/2026.

> Before going further, besides sent and received invoices, for complete management we also need to save expenses. I
> want to add reading of bank statements and saving expenses, reconciling sent invoices with receipts and received
> invoices with payments so as to enter the payments automatically on Fatture in Cloud. I also want to be able to view
> the balance sheet.

The owner's choices are recorded in `docs/DECISIONI.md`:
- statements from an uploaded file, not from a direct connection;
- CAMT.053 first;
- writing to Fatture in Cloud with consent;
- management accounts.

This episode covers the first step. Rules 1 and 8 apply. The detailed design was written by the assistant. Run by an
agent using the Opus 5.5 model.

```text
Add bank accounts and the upload of bank statements in CAMT.053 format. No external service: the owner uploads the
file.

1. Accounts:
   - name, company IBAN, currency (EUR only for now), active;
   - no deletion;
   - IBAN checked with its check digits and unique per organisation.
2. CAMT.053 reading, versions 001.02 to 001.08:
   - safe XML reader: no external entities or DTD, caps on size and number of transactions;
   - for each transaction: booking date, value date, exact signed amount, currency, counterparty, counterparty IBAN,
     remittance information, bank references;
   - the account is recognised by the file's IBAN; an unknown IBAN is rejected;
   - opening balance plus transactions must equal the closing balance, otherwise the file is rejected with the reason;
   - pure rules with tests, including malformed and hostile files.
3. Saving:
   - the upload has file name, hash, period, balances, counts and author;
   - the same file twice gives a 409 rejection;
   - transactions are deduplicated on the bank references or on a hash of the fields, so two overlapping statements
     create no duplicates;
   - transactions immutable, no deletion.
4. API under the owner's session: accounts, upload, upload history, transactions with filters (account, period, in or
   out, search) and pages with the common rule.
5. Interface:
   - «Banca» item in the Administration group;
   - accounts with the balance from the latest statement;
   - file upload with the outcome in words;
   - transactions with totals of money in and out;
   - upload history;
   - transaction text always as plain text.
   Counterparty IBANs are personal data: never to models or in notifications.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

### Prompt 2 — Statements in CSV and Excel

Source: owner request of 23/11/2026 («also add the ability to upload a CSV and/or Excel»). His bank also exports CSV and
XLSX, and the columns change from bank to bank.

```text
Add the upload of bank statements in CSV and Excel (XLSX), alongside CAMT.053. No external service.

1. Reading profile per account, written by the owner and versioned:
   - header row and rows to skip;
   - separator and encoding for CSV, sheet for Excel;
   - date format, decimal separator;
   - columns for booking date, value date, a single signed amount or debit and credit, remittance information,
     counterparty, reference.
   The owner prepares it looking at a preview of the first rows of his file, which the system reads without saving
   anything.
2. Safe reading:
   - caps on size, rows and columns; protection against inflated compressed archives for Excel;
   - formulas never executed, values only;
   - cells starting with `=`, `+`, `-` or `@` treated as text;
   - exact amounts never in floating point, dates checked;
   - a row that cannot be read stops the upload with the row number and the reason.
3. Same path as CAMT.053:
   - same file twice ⇒ 409;
   - transactions deduplicated with the hash of the fields, immutable;
   - optional closing balance: if the owner states it, the balance must add up.
4. Interface:
   - in «Carica» the choice of format;
   - the account's profile with the column preview and confirmation;
   - outcome in words as for CAMT.053.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:30** · The request: expenses, bank, reconciliation, Fatture in Cloud, accounts. The choices and the order.
- **1:30–3:30** · Why a file and not a direct connection: no bank credentials in the system.
- **3:30–5:30** · CAMT.053: what it contains and how we read it without trusting the file.
- **5:30–7:00** · Balances that add up, repeated files, overlapping statements: no duplicates.
- **7:00–9:30** · In the browser: the account, the upload, the transactions and the totals.
- **9:30–10:00** · Next episode: expenses.

## Full script

Until now the system knew the invoices: issued and received, read from Fatture in Cloud. But a company does not live
on invoices alone. There are bank fees, F24 tax payments, subscriptions paid by card. And above all there is the bank,
which says what really came in and what went out.

The owner asked for a whole block: expenses, bank statements, reconciliation, writing payments to Fatture in Cloud and
the accounts. We do it one step at a time, and today we start from the bank.

First choice: no direct connection. The owner downloads the statement from online banking and uploads it. That way no
bank credential enters the system. The format is CAMT.053, the European standard: each transaction has its references,
the counterparty, the remittance information and the official balances.

But an uploaded file is still external data, so we read it without trusting it. No external entities in the XML, caps
on size, account recognised by its IBAN. And the numbers must add up: opening balance plus transactions equals the
closing balance, otherwise the file is rejected.

The same file uploaded twice is rejected. Two overlapping statements create no duplicates, because each transaction is
recognised by the bank's references.

In the browser we create an account, upload a statement, look at the transactions and the totals. In the next episode
the expenses are born from these transactions.
