# Episode 19 — Invoices inside the records

Planned length: about 10 minutes.

## Goal

By the end of the episode a customer's record and a supplier's record show their invoices, with totals, and the
invoice list can be filtered by counterparty.

## Optimized prompts

### Prompt 1 — Invoices in the customer and supplier records

Origin: owner's request ("in the records area, in the customer and supplier detail, also add the related invoices").
Run by an agent on the Opus 5.5 model.

```text
Show, in a customer's record and in a supplier's record, the invoices that concern them.

Context: invoices come from Fatture in Cloud already linked to the customer or supplier. The list API can filter by
counterparty and returns the totals of the filtered set; the invoices page, however, does not offer that filter, which
is why some dashboard links today lead to an approximate list, searched by name.

Decisions already made:
- In the customer's record, the invoices issued to them; in the supplier's, the invoices received from them. For a
  sales agent, who is a supplier, their received invoices as for the others.
- The most recent ones are shown, with the same columns and rules as the invoice list: taxable amount and VAT, total,
  due, open, status, credit notes in red with a minus. And the total row over all the counterparty's invoices, not
  only those shown.
- A link leads to the full invoice list already filtered on that counterparty, by identifier and not by name. The
  month strip and the other filters stay available there.
- The record does not compute: totals and statuses come from the API.
- Whoever has no invoices says so in words, without an empty table.

What to do:
1. The invoices page accepts the customer or supplier filter, shows it clearly with the name, and it can be removed;
   month strip, totals and list respect it.
2. The invoices section in the two records, with the link to the filtered list.
3. Dashboard links towards a customer's or supplier's invoices use the exact filter.

Constraints: reuse the list components, not a second table written from scratch; no API change if what is needed is
already there; isolation between companies; readable on a phone.

Verification: typecheck, build, tests and database tests if you touch the API; in the browser, the total in a
customer's record equals the one in the list filtered on them.
```

### Prompt 2 — Deals and contracts side by side

Origin: owner's request ("in the records, deals and contracts on the same row"). Run by an agent on the Opus 5.5
model.

```text
In the customer's record put the Deals and Contracts sections on the same row, side by side.

Context: today they sit one below the other, each full width, and the record is long. They are two short lists.

What to do:
1. On a wide screen the two sections sit side by side, at the same height; on narrow screens they go back to one
   below the other.
2. The content of each stays readable at half width: if a table does not fit, narrow the less important columns or
   switch to the card form, with no horizontal scrolling.
3. The other sections of the record do not change.

Constraints: layout only, no change to what the sections show or do; existing classes and variables.

Verification: typecheck, build and tests; in the browser at several widths, with empty and full lists.
```

### Prompt 3 — From supplier to sales agent, and back

Origin: owner's request ("in the supplier or sales agent edit form also add the type, so as to switch from supplier
to sales agent and vice versa"). Run by an agent on the Opus 5.5 model.

```text
In the supplier edit form allow changing its type: supplier or sales agent.

Context: sales agents are suppliers of a particular type, and only they can have commission agreements and deals they
follow. Invoices imported from Fatture in Cloud always create suppliers as plain suppliers: if one of them is really
an agent, today there is no way to say so from the interface. The API contract already accepts the type on update; the
form does not show it.

Decisions already made:
- From supplier to agent is always allowed: it takes nothing away.
- From agent to supplier only if nothing that belongs to an agent remains: commission agreements, accrued or paid
  commissions, deals they follow. Otherwise the change is refused and the message says what prevents it and where to
  look. Nothing is deleted or unlinked to let the change through.
- The rule lives in the API and, where it makes sense, in the database: not only in the form.
- Changing the type asks for confirmation, because it changes what the record shows and what can be done with that
  supplier.

What to do:
1. Check what happens today when the type is changed through the API, and which constraints already exist.
2. The rule and its tests: both directions, each impediment, isolation between companies.
3. The field in the edit form, with the explanation and the error next to the field.

Constraints: tests before code; no deletion; if a database constraint is needed it is a new migration with its test.

Verification: typecheck, build, tests and database tests; in the browser both directions and a refused change.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | A customer's record: contacts, deals, contracts, and no invoices | The data was there, the path to it was missing |
| 0:50–2:10 | A surprise: the database off after a restart | Read the error before hunting for the defect |
| 2:10–3:40 | Prompt 1: what the API already has, what the page lacks | The small request hides a more useful one |
| 3:40–5:10 | The table extracted and reused | A second table would have been a second rule |
| 5:10–6:40 | The record: ten rows, the total over all | The total tells the truth even when the table is short |
| 6:40–8:20 | "See all": the filtered list, and the question of the year | Two numbers that must match decide the behaviour |
| 8:20–9:20 | The dashboard: links that are now exact | A limit declared yesterday, closed today |
| 9:20–10:00 | What is left to confirm | Isolation between companies has one more test |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. I open a customer's record. I see the contacts, the deals, the contracts. Not their invoices. To
see them I have to go to the invoice list and search by name. The data is there: ever since we import from Fatture in
Cloud, every invoice knows whose it is. Only the path was missing.

**A surprise (0:50–2:10)**

First, though, an aside, because it really happened. This morning I could not log in. In the terminal, a long,
threatening error with a query inside.

I pasted it to the assistant. It did not look for a defect in the code: it read the last line. Connection refused on
the database port. After the computer restarted, the program that runs the database had not come back up. Two
commands, and the data was all there.

And it noticed something I had not seen: that error writes my email address into the log. Not serious, but it should
not. It is noted.

**What is already there (2:10–3:40)**

Back to the invoices. Before writing the prompt, a check: the list API can already filter by customer and by
supplier, and returns the totals of the filtered set. It is the page that does not offer that filter.

So my request, "put the invoices in the record", was hiding a more useful one: giving the invoices page the
counterparty filter. Without it, the "see all" link would have had nowhere to go.

**One table only (3:40–5:10)**

The quick way was to copy the list's table into the record. The prompt forbids it: reuse the components.

Because that table is not just columns. It is the minus sign on credit notes, the VAT in brackets, the total row.
Rules decided in past episodes. Copying it meant having two places to fix next time. The agent extracted it from the
page and now three places use it: the list, the customer's record, the supplier's.

**The record (5:10–6:40)**

Here it is. The ten most recent invoices, with the credit note in red. And at the bottom: "Total of twenty-three
documents, including those not shown here".

Ten rows, but the total covers twenty-three. The API computes it over all the customer's invoices. A total of the
visible rows only would have been easier and wrong.

A customer with no invoices does not get an empty table: they get a sentence.

**The question of the year (6:40–8:20)**

I click "See all invoices". And here was a problem I had not foreseen. The invoice list opens on the current year.
The record has just told me twenty-three documents. If I arrive and see seventeen, I think something is broken.

I left the choice to the agent, with one constraint: the two numbers must match. It chose this: when the counterparty
filter is on, the period is "all years". The month strip shows the year of the latest invoice, and a button says
which period I am in. Twenty-three documents there, twenty-three here.

**The dashboard (8:20–9:20)**

There is a good side effect. In episode seventeen I stated a limit: some dashboard links led to a list searched by
name, and the page said so. Now that the filter exists, those links are exact and the notice is gone. Where the
filter is not yet precise, it stayed.

**Closing (9:20–10:00)**

Not a line of the API was touched. But it has three more tests, and one matters to me: another company's customer,
used as a filter, returns nothing. That test was missing.

Still to confirm: where the section sits in the record, and whether the link to the list should always appear or only
when there are more than ten invoices. See you next time.
