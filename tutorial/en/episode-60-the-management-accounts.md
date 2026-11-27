# Episode 60 — The management accounts

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner opens `/bilancio`, picks the year and sees:

- the accrual and the cash income statements, month by month;
- the comparison with the previous year;
- the account balances at month end;
- the open receivables and payables.

Each number leads to the list that makes it up, and everything downloads as a CSV file for the accountant. It is not
the statutory financial statement: the page says so, and so does the file. It is the last step of the bank, expenses
and reconciliation block.

## Optimised prompts

### Prompt 1 — Accrual, cash, balances, receivables and payables, with the file

Source: the owner's decision of 23/11/2026 in `docs/DECISIONI.md`, section «Banca, spese, riconciliazione e bilancio
gestionale». The management accounts include the accrual and cash income statements, account balances, and open
receivables and payables, by month and by year. They are not the statutory financial statements, which stay with the
accountant.

The owner's choices of 27/11/2026:

- **VAT of expenses without separate VAT.** Ordinary bank charges and fees are exempt (art. 10, paragraph 1, no. 1,
  D.P.R. 633/1972); everything else is at 22%.
- **Cash from the movements** of bank and PayPal.
- **View**: a year with twelve months, plus a file to download.

> The owner wants the year's management accounts: by month and in total, on an accrual and on a cash basis, with the
> balances and the open receivables and payables. He wants them readable on one page and downloadable as CSV for the
> accountant.
>
> Everything is computed on read by code and never stored (rule 1); no model sees this data. Amounts are in exact cents
> with half-up rounding, and in euro only: other currencies are counted apart and never converted. The rules live in
> `packages/core`, pure; the reads in `packages/database`, in a `repeatable read, read only` transaction; the schemas
> in `packages/contracts/src/management-accounts.ts`.
>
> 1. **Presumed rate of expenses per category.**
>    - The owner sets the presumed rate for an expense category: 22, 10, 5, 4 or 0, like `VAT_RATES`. Without a
>      setting 22% applies, a proposed value called «presumed».
>    - PayPal `fee` movements are 0% by nature, with no setting and without reading the text.
>    - New append-only table, versioned per company and category: rate, optional reason, author, time. The latest
>      counts. No deletion, no audit.
>    - The pure rule `presumedNet(gross, ratePercent)` gives the presumed net as gross ÷ (1 + rate), in half-up cents.
>      The presumed VAT is the difference.
>    - It applies only to bank expenses, manual ones and fees. Received invoices have real net and VAT, as they arrive.
> 2. **Accrual income statement**, by month of the document or expense date:
>    - **revenue**: the net of issued invoices, with issued credit notes subtracted;
>    - **costs**: the net of received invoices, with received credit notes subtracted, plus the presumed net of
>      classified expenses, manual ones and fees;
>    - reversed and missing documents excluded and counted apart, as in the expenses;
>    - **result** = revenue − costs; **margin %** with one half-up decimal, null on zero or negative revenue;
>    - costs split by category. «To classify» means received invoices with no category; outflows still to classify do
>      not enter costs, they are counted apart and stated.
>    - Every presumed value is labelled as such, with the count of presumed rows.
> 3. **Cash income statement**, from bank and PayPal movements by month of booking date, confirmed internal transfers
>    excluded. Inflows and outflows are split by source:
>    - receipts matched to issued invoices;
>    - other inflows;
>    - payments matched to received invoices;
>    - classified expenses and manual expenses with their movement, by category;
>    - fees;
>    - «not an expense», by reason;
>    - to classify.
>
>    A partly matched movement counts the matched part in its source, and the rest in «other inflows» or «to classify».
>    The month's net balance = inflows − outflows.
>
>    **Coverage**: for each account and month, it says whether the period is covered by an uploaded statement. An
>    uncovered month is stated in words and never passed off as zero.
> 4. **Account balances at month end**, per account and in total.
>    - The balance at a date comes from an upload with balances that covers that date: the upload's closing balance
>      minus the later movements up to the end of its period.
>    - Without an upload covering the date the balance is null, with the reason.
>    - The total is given only if every account has a balance; otherwise it says which are missing.
> 5. **Open receivables and payables**, today in Europe/Rome: the residual of the open instalments of issued and
>    received invoices (view `invoice_balances`, reversed ones excluded), with the overdue part (the due day is not
>    overdue) and the count of documents.
> 6. **Comparison with the previous year**: the same totals for the previous year, with the change and the share (null on
>    a zero or negative base).
> 7. **API** (under `OwnerSessionGuard`, company from the session):
>    - `GET /management-accounts?year=YYYY` (years 2000–2099, otherwise 400 with `field`; default the current year in
>      Rome);
>    - `GET /management-accounts/export.csv?year=YYYY`: separator `;`, decimal comma, UTF-8 with BOM, a header with
>      company, year, generation time and the sentence «Bilancio gestionale, non civilistico»; one row per item and one
>      column per month plus the total. No cell starts with `=`, `+`, `-` or `@`: texts are protected with an
>      apostrophe, negative amounts are numbers. No counterparty name or IBAN in the file;
>    - `GET|PUT /expenses/categories/{id}/vat-rate` (`expectedVersion`, 409 on conflict, 422 with `field`).
> 8. **Interface.**
>    - «Bilancio» item in the Administration group and page `/bilancio?anno=YYYY` with the previous and next year.
>    - Sections: accrual, cash, month-end balances, open receivables and payables, comparison, «How to read these
>      numbers».
>    - Tables with one column per month and the total, in `.ui-card-table` (card form on the phone); negative amounts in
>      red with the minus.
>    - Each number leads to the list that makes it up: `/fatture`, `/spese` with month and category,
>      `/banca/movimenti` with the period.
>    - «Scarica il CSV» through a forward-only route (GET only, cookie forwarded, no cache, no logic), like the routes of
>      the offer PDF.
>    - Presumed rate editable per category in `/spese/categorie`, with confirmation.
>    - Demos in `/anteprima-stile`, also checked at 375 px.
> 9. **Tests**: the net-out rule; accrual and cash on the same data with no duplicates (partial match, internal
>    transfer, manual expense with its movement); coverage and balances; the CSV (BOM, separator, formula protection);
>    another company ⇒ 404.

### Prompt 2 — Collapsible sections in the management accounts

Source: the owner's request of 27/11/2026, «anche nel bilancio inserisci il collapsable». It is the same collapsible
card already used in `/rapporti` (episode 51, `CollapsibleCard`) and in the initiative reviews (episode 53).

> In `/bilancio` the six sections become collapsible cards with `CollapsibleCard`: accrual, cash, month-end balances,
> open receivables and payables, comparison with the previous year, «How to read these numbers».
>
> 1. On opening the cards are closed. The closed row shows the title and a short status, taken from the API numbers
>    without recomputing them:
>    - accrual: the year's result;
>    - cash: the net balance, with «incomplete statements» if a month is uncovered;
>    - balances: the accounts' total at the last closed month, or which accounts are missing;
>    - receivables and payables: the open residual and the overdue part;
>    - comparison: the change in the result;
>    - «How to read these numbers»: no status.
> 2. An address anchor pointing inside a card opens it, as in `/rapporti`. The notices that must not be missed stay
>    outside the cards, always visible:
>    - the «not statutory» disclaimer;
>    - the year with its links;
>    - «Scarica il CSV».
> 3. The `/anteprima-stile` demos use the cards too. Tests:
>    - each section's short status;
>    - the fact that the cards are closed on opening;
>    - the disclaimer outside the cards;
>    - the page also checked at 375 px.

## Outline

- **0:00 – 1:00** What it is and what it is not: management accounts, not the accountant's statements.
- **1:00 – 2:30** VAT on expenses without an invoice: bank fees exempt, the rest at 22%, a presumed rate per category
  set by the owner.
- **2:30 – 4:00** Accrual: revenue and costs at net, by month, with presumed expenses labelled as such.
- **4:00 – 5:30** Cash: the real money of the movements, split by source, with partial matches.
- **5:30 – 6:30** Coverage: a month without a statement is not a zero month.
- **6:30 – 7:30** Month-end balances from the statements, open receivables and payables, the previous-year comparison.
- **7:30 – 8:30** The CSV for the accountant: separator, comma, BOM and protection against formulas.
- **8:30 – 10:00** The tests, the demo at 375 px and the end of the bank block.

## Full script

With this episode we close the block we opened with bank statements: bank, PayPal, internal transfers, reconciliation,
writing to Fatture in Cloud, expenses. What is missing is the overall picture, the management accounts. First, what it
is not: it is not the statutory financial statement, which stays with the accountant. The page says so, and so does the
file we download. It is the tool the owner uses to see how the company is doing, month by month.

The first problem is VAT. Received invoices have net and VAT apart, but an expense paid at the bank without an invoice
does not: there is only the gross. The owner gave the rule: bank charges and fees are exempt, everything else pays 22%.
We do not apply it by reading the movement's text, which would get it wrong: each expense category has a presumed rate,
set by him and stored in versions, and until he sets one 22% applies. The fees PayPal splits from the payment are fees
by nature, so zero. The net-out is a pure rule: gross divided by one plus the rate, to the cent. And every number that
comes out of it is labelled «presumed».

Accrual looks at the document date: revenue from issued invoices, costs from received invoices and expenses, all at
net, credit notes subtracted, reversed documents out. The result is the difference, the margin its share of revenue.
Outflows the owner has not yet classified do not enter costs: the page counts them and says so, instead of guessing.

Cash, instead, looks at real money: bank and PayPal movements, internal transfers excluded, split by source. Receipts
matched to invoices, other inflows, matched payments, expenses by category, fees, non-expenses, to classify. A transfer
matched in part counts the matched part in its source and the rest among other inflows or outflows to classify. The
same euro never appears twice: we reuse the expense rules.

There is a subtle risk: a month with no uploaded statement looks like a zero month. So for each account and month we say
whether it is covered, partly covered, without a statement or not yet arrived. Same for month-end balances: we derive
them from a statement covering that day, starting from the closing balance and removing the later movements. If no
statement covers it there is no balance, and the page says why. The accounts' total appears only when all are there.

The page ends with today's open receivables and payables, with the overdue part, and the comparison with the previous
year. Every number leads to the list that makes it up: invoices, the month's and category's expenses, the period's
movements.

And the file for the accountant. The API generates it, the interface only forwards it. Semicolon as separator, comma
for decimals, the BOM mark so Excel reads accented letters correctly. And a protection people often forget: a cell
starting with equals, plus, minus or at becomes a formula when you open it. Texts are quoted with an apostrophe in front,
negative amounts stay numbers. The file contains no counterparty names and no IBANs.

The tests cover the net-out, accrual and cash on the same data without duplicates, coverage and balances, the CSV; the
demos are checked on the phone too.

A last touch, asked by the owner: the page is long, and the six sections become collapsible cards like those of the
reports. Closed on opening, each shows its key number in the row: the result, the net balance with «incomplete
statements» when needed, the accounts' total, receivables and payables with the overdue part, the change on the previous
year. The disclaimer and the file stay always in sight. With this the bank block is complete.
