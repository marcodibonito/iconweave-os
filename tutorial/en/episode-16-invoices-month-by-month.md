# Episode 16 — Invoices, month by month

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

## Goal

By the end of the episode the invoices page has a strip with the twelve months of the year: for each month how many
documents and for what amount, and one click to see only that month.

## Optimized prompts

### Prompt 1 — The month strip

Origin: owner's request, with an example image ("in invoices I want to add, after the issued, received and imports
options, the section as in the attached image: if I click a month it filters that month's invoices and if I click
select all it must select all the invoices of the year"). Run by an agent on the Opus 5.5 model.

```text
Add to the invoices page a strip with the months of the year, as in the example image.

Context: the page has two views, issued and received, with search, filters and pagination. The list can already
filter by date range; there is no per-month summary. The interface does no computing: the numbers in the strip must
come from the API.

Decisions already made:
- The strip sits below the issued, received and imports tabs, and applies to the chosen view.
- For each month: number of documents and total amount. At the sides, the previous and the next year with their
  totals: one click changes year.
- Clicking a month shows only that month's invoices; "Select all" shows all those of the year. The chosen month stays
  highlighted and lives in the page address, so you can go back and share it.
- The month is the one of the document date.
- The strip respects the other active filters (document type, payment status, search), so its numbers always match
  the list you see.
- Amounts are document totals, exact. Credit notes count as documents and their amount is subtracted. Different
  currencies are never added together.
- The style is ours, not the image's: the image says what is there and how it behaves.

What to do:
1. API: the per-month summary of a year, with the previous and next year, per direction and with the same filters as
   the list.
2. Interface: the strip, with a soft bar proportional to the month's amount, the chosen month highlighted, "Select
   all", and the list filtered accordingly. Readable on a phone and usable from the keyboard.

Constraints: tests before code; amounts in exact decimals; isolation between companies; no invented data.

Verification: typecheck, build, tests and database tests; in the browser, a month's total must match the sum of the
list filtered on that month.
```

### Prompt 2 — The total below the list

Origin: owner's request ("below the invoice list always show the total"). Run by the same agent as Prompt 1, on the
Opus 5.5 model.

```text
Below the invoice list always show a total row.

Context: the list is paginated and has three amount columns: total, due and open. Above it there is already a line
with the number of documents and the total for the period. The owner wants the total at the bottom of the table,
always.

Decisions already made:
- The total covers all the documents matching the filters, not only those on the visible page: the row says so in
  words.
- One sum for each of the three amount columns, computed by the API with the same rules as the strip: exact decimals,
  credit notes subtracted, currencies never added together.
- The row is always there, even with a single page and even when the list is empty, with zeros.

What to do:
1. API: the totals of the filtered set together with the list, without a second request from the page.
2. Interface: the row at the bottom of the table, aligned to the columns, distinct from the document rows.

Constraints: tests before code; the totals must match the strip for the same period.

Verification: typecheck, build, tests and database tests; in the browser, with a list spanning several pages, the
total does not change when moving from one page to another.
```

### Prompt 3 — Taxable amount and VAT on every row

Origin: owner's request ("in the rows also add Net (VAT) with the amount without VAT and, in grey brackets, the
VAT", then: "Taxable amount instead of Net"). Run by the same agent, on the Opus 5.5 model.

```text
Add the "Taxable amount (VAT)" column to the invoice list.

Context: the taxable amount and VAT of each document already come from Fatture in Cloud and are in the database. The
list today shows total, due and open.

Decisions already made:
- On every row: the amount without VAT and, in brackets and in grey, the VAT. They are the two values read from
  Fatture in Cloud, not a subtraction done by us.
- The column sits before the total, so it reads net, VAT, total.
- The total row at the bottom also has the sum of net and VAT, with the same rules as the other sums.
- The grey of the VAT must stay readable: measured contrast.

What to do:
1. API: net and VAT in the rows, if they are not there already, and the two sums in the totals.
2. Interface: the column in the list and in the total row, and the same two values in the invoice detail if missing.

Constraints: tests before code; exact amounts; on a phone the row stays readable.

Verification: typecheck, build, tests and database tests; in the browser, an invoice where net plus VAT does not
equal the total must show the three values as they arrive, without correcting them.
```

### Prompt 4 — Credit notes in red, with a minus

Origin: owner's request ("show credit notes in red and with a negative sign"), added to the same agent while it was
working on Prompt 3.

```text
In the invoice list show credit notes in red and with a minus sign.

Context: in the total row credit notes are subtracted, but on the rows their amounts appear positive like those of
invoices: adding up the rows by eye does not give the total.

Decisions already made:
- Every amount on a credit note row has a minus sign and is red.
- The API does not change: the sign on the page depends on the document type, and is decided in one place only.
- Colour is not the only signal: there is the sign, and the "Credit note" label stays.
- The same in the credit note detail.

What to do:
1. The function that decides sign and colour, with its tests: invoice, credit note, zero, already negative amount.
2. List, phone row and detail.

Constraints: red from a variable with measured contrast; screen reader users must hear the sign.

Verification: in a month with a credit note, adding up the rows by eye must give the total at the bottom.
```
