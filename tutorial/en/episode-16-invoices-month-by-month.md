# Episode 16 — Invoices, month by month

Planned length: about 10 minutes.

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

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | The invoice list as it was, the example image | A small request with four decisions inside |
| 0:50–2:20 | Prompt 1: what the image does not say | Which date, which amount, and the credit notes |
| 2:20–3:50 | The strip: click a month, "Select all", change year | The filter lives in the page address |
| 3:50–5:00 | The test comparing strip and list | Two numbers that must be the same number |
| 5:00–6:20 | Prompt 2: the total at the bottom, across pages | Who adds up? The API, over the whole set |
| 6:20–7:40 | Prompt 3: taxable amount and VAT, the invoice with withholding | Show what arrives, not what adds up |
| 7:40–9:00 | Prompt 4: credit notes in red with a minus | The rows must give the total, by eye |
| 9:00–10:00 | What is left to decide: the negative open amount | A consistent rule can give an odd number |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. Today an episode of touch-ups, all on the same page: the invoice list. I start from an image taken
from another program: a strip with the twelve months, and for each month how many documents and for how much. I click
a month, I see that month. It looks like a ten-minute job. There are four decisions inside.

**What the image does not say (0:50–2:20)**

The image says "February, twenty-three documents, twenty-two thousand euros". It does not say: February by which
date? The document's, the due date's, the payment's? And twenty-two thousand of what: gross or taxable? And does a
credit note count, or is it subtracted?

The assistant did not guess and did not stop me with ten questions. It chose: document date, document total, credit
notes subtracted. And it wrote it down as a choice to confirm.

**The strip (2:20–3:50)**

Here it is, below the tabs. I click February: the list shows February and the title says so. "Select all": the whole
year. At the sides, the year before and the year after.

Look at the page address: year and month are there. That means the back button works, and every column is a real
link, which opens even without scripts running in the browser.

And if I filter by "to collect", the numbers in the strip change: they count only those.

**The same number (3:50–5:00)**

February's total in the strip and the sum of February's invoices in the list are computed in two different places.
They can drift apart. So there is a test that compares them, month by month, for eleven filter combinations. And the
filter conditions live in a single function, used by both.

**The total at the bottom (5:00–6:20)**

Second touch-up: below the list, always, the total. But the list is paginated. Is the total for the page or for
everything?

For everything: and the row says so, "including those on the other pages". That is why the page cannot add it up,
since it sees only twenty-five rows: the API computes it over the whole set. I go to page two: the total does not
change.

**Taxable amount and VAT (6:20–7:40)**

Third: a column with the taxable amount and, in grey brackets, the VAT. Both values already come from Fatture in
Cloud.

Look at this invoice: one thousand taxable, two hundred and twenty VAT, total one thousand and twenty. It does not
add up, because there is a withholding. The temptation is to "fix" it. Instead we show what arrives: we do not derive
one value from the other.

**Red and minus (7:40–9:00)**

Fourth: credit notes. In the total they were subtracted, but on the rows they appeared positive like invoices. Adding
up by eye did not work. Now they have a minus sign and are red.

The data has not changed: in the database a credit note is a positive number, as it arrives. The sign is the way of
showing it, decided in one place only. And it is not only colour: there is the minus, and the label.

**Closing (9:00–10:00)**

One thing stays open. With this rule a credit note also lowers the amount still to collect. In this month the total
open amount is minus four thousand nine hundred euros. The rule is consistent, the number is odd: nobody has to
collect a negative figure. The assistant flagged it instead of hiding it, and the choice is mine.

Four touch-ups, four short prompts, and each time a decision said out loud. See you next time.
