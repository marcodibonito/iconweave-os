# Episode 19 — Invoices inside the records

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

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
