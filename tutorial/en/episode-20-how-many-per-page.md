# Episode 20 — How many per page

Planned length: about 10 minutes.

## Goal

By the end of the episode every list in the interface lets you choose how many items to show: 25, 50, 100 or all,
with 50 as the default.

## Optimized prompts

### Prompt 1 — The choice in every list

Origin: owner's request ("on all lists add the number of items 25/50/100/all, default 50"). Run by an agent on the
Opus 5.5 model.

```text
Give every paginated list the choice of how many items to show: 25, 50, 100 or all. Default 50.

Context: the interface has about twenty paginated lists, each with its own page size written in the code. The API
accepts a number of items with a maximum, and does not accept unlimited requests.

Decisions already made:
- One rule and one component for all lists: no page-by-page copies.
- The choice lives in the page address and is kept when changing page, filter, search or order; changing it goes back
  to the first page. A value not allowed in the address counts as the default.
- "All" is not "unlimited": the API has a declared ceiling, the same for all lists. If a list exceeds it, the page
  says so and offers pages, instead of cutting silently.
- Totals and counts that concern the whole filtered set do not change with the choice.
- The short sections inside records, which have no pages, stay as they are.
- The control works from the keyboard and tells a screen reader what it does; on a phone it does not widen the page.

What to do:
1. List all the paginated lists in the interface and, for each, the limit the API accepts today.
2. API: the common maximum and the ceiling for "all", with tests.
3. Interface: the component, the reading of the parameter, and every list using them.

Constraints: tests before code; no list forgotten; no change to what the lists show.

Verification: typecheck, build, tests and database tests; in the browser three different lists with the four choices,
and one list that exceeds the ceiling.
```

### Prompt 2 — The invoice table on tablets

Origin: defect noticed during the tests of episode 19 and requested by the owner ("fix the invoice table on
tablets"). Run by an agent on the Opus 5.5 model.

```text
Fix the invoice table on tablet-sized screens: today it scrolls horizontally inside its card.

Context: the invoice table is the widest in the interface: eight columns, with long amounts. On a wide screen it fits,
on a phone it turns into cards. In between, around 768 pixels, it does not fit: in a customer's record it overflows by
about 127 pixels and scrolls inside the card. The same table is used in the invoice list and in the customer and
supplier records.

What to do:
1. Find at which widths the table does not fit, in each of the three places where it is used, measuring in the
   browser.
2. Make it fit with no horizontal scrolling and without shrinking the type: switch to the card form at a higher
   width, or narrow or stack the less important columns. Pick the way that keeps amounts and status readable, and
   that works for all three places.
3. Check that the total row stays aligned and readable in every form.

Constraints: layout only; the table stays a single shared one; no data hidden without another way to see it.

Verification: typecheck, build and tests; in the browser at 600, 768, 834, 1024 and 1180 pixels, in the three places,
with long amounts and credit notes.
```

### Prompt 3 — When the database is off

Origin: error pasted by the owner on 15/11/2026 after a computer restart (login failed with the database off) and
their request ("fix the login error when the database is off"). Run by an agent on the Opus 5.5 model.

```text
When the database is unreachable the API must say so cleanly, and the log must not contain personal data.

Context: with PostgreSQL off, login answers with a generic server error and the whole error ends up in the log: the
query, its parameters, meaning the owner's email address, and a long trace. The same happens for any API route, and
for any unexpected database error: query and parameters are written in full.

Decisions already made:
- Database unreachable: a "service unavailable" answer with a clear code, the same for all routes. It is not a user
  error and not a code defect: it is a missing service.
- In the log a single line saying what happened and where, with no query, no parameters, no trace repeated on every
  request.
- For any other unexpected database error: the log keeps the information useful to understand it, never the
  parameter values.
- The interface shows "Service unreachable", as it already does when the API itself does not answer, on the login
  page too. No technical detail on screen.
- When the database comes back, everything resumes without restarting the API.

What to do:
1. Recognise database connection errors in one place only, telling them apart from the others.
2. The answer, the log, and the tests with a database that does not respond.
3. The interface: login and one protected page.

Constraints: tests before code; no personal data in test logs; no change to existing domain errors.

Verification: typecheck, build, tests and database tests; by hand, with a test database turned off and then back on.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | A list with twenty rows and "page 1 of 7" | A one-line request touching twenty-one pages |
| 0:50–2:10 | Prompt 1: the inventory first | You cannot change "all lists" without knowing which they are |
| 2:10–3:40 | "All" is not "unlimited": the ceiling and the notice | A promise that cannot be kept has to be stated |
| 3:40–5:10 | One rule only, and the test that counts the lists | How not to forget one, today and tomorrow |
| 5:10–6:50 | The hidden defect: one request per row | A thousand rows showed what twenty were hiding |
| 6:50–8:20 | In the browser: the four choices, filters, back to page one | The choice lives in the address |
| 8:20–9:20 | A thousand customers in a tenth of a second; beyond the ceiling | Measure, do not hope |
| 9:20–10:00 | What stays out and why | The list of what did not change is a result too |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. I open the customer list: twenty rows, page one of seven. To find one I have to leaf through.
Today's request fits in one line: on all lists I want to choose how many items to see. Twenty-five, fifty, a hundred,
all. One line for me. For the system it is twenty-one pages.

**The inventory (0:50–2:10)**

"All lists" is a dangerous phrase. How many are there? I did not know. And the assistant did not take it for granted
either: the first thing the prompt asks for is the list of lists. Page, current size, API limit.

Twenty-one paginated lists came out, all with twenty rows and a maximum of a hundred. And a shorter list of things
that are not paginated lists: the sections inside records, the calendar month, the dropdowns in forms. Those stay as
they are, and the reason is written down.

**"All" is not "unlimited" (2:10–3:40)**

I asked for "all". But an unlimited list, the day it has a hundred thousand rows, freezes the page and the server.
The API today refuses unlimited requests, and that is a good rule.

So "all" asks for a declared ceiling: one thousand. With my numbers today that really is everything. And if one day
a list exceeds it, the page does not cut silently: it says "showing the first thousand of three thousand two
hundred, use the pages to see the rest". The difference between a limit and a lie is one sentence.

**One rule only (3:40–5:10)**

Twenty-one pages to change. The wrong way is to change them one by one, with twenty-one little copies. In a month the
twenty-second list is born and someone forgets.

The prompt asks for a single function and a single component. And one more thing: an inventory test. It looks at the
page sources, and if it finds one with pagination but without the common rule, it fails. It does not check a
calculation: it checks a forgotten step.

**The hidden defect (5:10–6:50)**

This is the part I did not expect. In the contract list, next to each row is the customer's name. That name was read
with one request per row. With twenty rows, twenty requests: you do not notice. With a thousand rows, a thousand
requests.

Nobody asked to look for it. It was in the prompt as a question: with a thousand rows, does any read become heavy?
The agent found it and fixed it: below fifty names it reads as before, above that it reads the whole list at once.
Raising a limit surfaced a defect the low limit was covering.

**In the browser (6:50–8:20)**

Here it is, below the table: items per page, four choices, the active one highlighted. I choose a hundred. Look at the
address: the choice is there. I change a filter: it stays. I search: it stays. I change the choice while on page
three: I go back to page one, because page three of another size means nothing.

I type an absurd value into the address by hand: it counts as fifty, with no error. And if I ask the API for more
than the ceiling, it answers that the maximum is one thousand, naming the field.

The totals at the bottom of invoices do not change: they concern the whole set, not the page.

**Measuring (8:20–9:20)**

A thousand customers on the page: a tenth of a second. A thousand contracts with the names: a little more. I am not
saying it by feel: those are the times measured in the browser, and they are in the report.

With twelve hundred customers, "all" shows the first thousand and the notice. As promised.

**Closing (9:20–10:00)**

What stays out. In the action ledger there is still one read for each row in an uncertain state: they now run in
parallel, but they are there. And the two fixed invoice tabs, issued and received, lose the choice when you switch:
they already did that with the other filters.

The choice is not remembered between visits: it lives in the address. If I want it remembered, that is another
decision. See you next time.
