# Episode 20 — How many per page

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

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
