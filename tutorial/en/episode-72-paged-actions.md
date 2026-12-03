# Episode 72 — The actions list paged in the database

Expected length: about 10 minutes.

## Goal

By the end of the episode the Settings › Actions page no longer reads the whole company audit to show fifty rows: the
database filters, sorts, counts and returns only the page, and the full state composition in TypeScript runs on the rows
shown. The state computed by the database is proven equal, case by case, to that of `composeAction`, which remains the
single source of the rules. An index by event kind also makes fast the emergency stop reads used by gate G5.

## Optimised prompts

### Prompt 1 — Filters, order and pages of logical actions in the database

Source: open points written in CLAUDE.md in episode 70 ("index `audit_events (organization_id, kind, created_at)` for
stop activations and database-side pagination of the Actions list at higher volumes"); episode 61 (logical actions,
`composeAction` the single rule for list and detail); baseline sections 15 (`GET /api/v1/actions`) and 23 (capacity);
owner's choice of 3/12/2026, "Actions list paged in the DB".

> Today `GET /actions` reads every logical action of the company with all its events in one statement, then in
> TypeScript composes each one's state, filters, sorts and cuts the page: 57 ms on 180000 events, growing with the audit.
>
> 1. **State in the database, equal to the code's.** A SQL expression (a `stable` function or CTE in
>    `packages/database/src/logical-actions.ts`, or a view in migration 0066) computes for each logical action the same
>    fields the list and API filter and sort on: closed state `ACTION_STATES`, operation, agent, level, read or effect,
>    start day in Rome, first and last event. `composeAction` in `packages/contracts/src/actions.ts` remains the single
>    source of the rules and still runs on the page's rows; a test on real PostgreSQL builds every combination of facts
>    `composeAction` distinguishes (those of the existing tests and generated ones: no event, decision only, consent in
>    every state, ledger row in every state, manual closure, outcomes without a row, operation no longer in the registry)
>    and checks the database state is identical. If a case cannot be expressed identically in SQL, the database only
>    narrows (filters on certain facts) and `composeAction` decides the rest, and the report says which.
> 2. **Page in the database**: filters `state`, `operation`, `agent`, `level`, `effect`, `from`, `to` in SQL; order equal
>    to `compareActions` (uncertain first, then most recent, then identifier); `limit`/`offset` and total
>    (`count(*) over ()` or a second read in the same `repeatable read, read only` transaction). The common list rule does
>    not change (25, 50, 100, "all" up to 1000). API responses identical to before, field by field: a test compares the
>    old path and the new one on the same data.
> 3. **Migration 0066** (no new table): index `audit_events (organization_id, kind, created_at)`; it serves reads by
>    kind (stop activations and releases in the gates, decisions and results per action). No `concurrently`, instant
>    with today's volumes.
> 4. **Measurements** on a throwaway database with the volume of episode 70 (200000 audit events, 50000 ledger rows):
>    `GET /actions` before and after, first page, page 100, state filter, and the G5 read; timings in the report.
> 5. **Tests**: state equivalence, response equivalence, filters and order, total with and without filters, another
>    company never visible, the index used by the plan; the load test run again. No domain rule changes.

## Outline

- **0:00 – 1:00** The open point from episode 70 and a number that did not tell the whole truth.
- **1:00 – 3:00** Safety net first: the test comparing the old path with the new one.
- **3:00 – 5:30** The state in SQL branch by branch, milliseconds and `now` included, with `composeAction` still the
  source.
- **5:30 – 7:00** The measurement surprise: a ten-second regular expression.
- **7:00 – 8:30** The index by event kind and the stop reads.
- **8:30 – 10:00** Final measurements and what remains open.

## Full script

In episode 70 we wrote: the actions list reads the whole company audit, fifty-seven milliseconds on a hundred and
eighty thousand events, and at higher volumes it will need database-side pagination. Today we do it, and we discover that
number told only half the story.

The risk of this work is clear. A logical action's state, meaning denied, awaiting consent, executed, uncertain, closed by
hand, is decided by a single function, `composeAction`. If the database has to filter and sort by state, it has to compute
it too, and two copies of the same rule diverge sooner or later. So before touching the code we wrote the safety net: a
test that loads about six hundred and eighty actions in every combination `composeAction` distinguishes, and checks that
the state computed by the database is identical, one by one. Then it compares the API responses with those of the old
path, field by field.

The SQL state repeats the function branch by branch, in the same order. Details matter: JavaScript compares instants to
the millisecond, PostgreSQL to the microsecond, so we truncate. A consent's expiry is measured with the API's time,
passed as a parameter, not with the database clock. And identifier ordering uses the binary collation, the same as
JavaScript string comparison. We tried removing each of these: the test fails every time. `composeAction` remains the
source: the state shown on the page is still computed by it, on the page's rows only.

Then the measurements, and the surprise. On a database with two hundred thousand events the old list did not take
fifty-seven milliseconds: it took eleven seconds. The fifty-seven measured only the grouping. The culprit was an innocent
filter, a regular expression checking the shape of identifiers: with a repetition of up to two hundred characters,
PostgreSQL's engine spends tens of microseconds per string, and on two hundred thousand rows that makes ten seconds. We
replaced it with a length check and a character class: the same set of strings, derived from the same rule, with a test
in case the rule changes shape.

Finally migration 0066 adds an audit index by event kind. The actions list does not need it, since it must summarise
everything anyway, but the G5 gate reads do: finding stop activations goes from ten milliseconds to three hundredths.

The result: the list drops from eleven seconds to under four hundred milliseconds, with the same responses as before. One
point remains open, stated plainly: the page still summarises the whole company audit. Going lower would need a saved
summary per action, updated by triggers, and that choice belongs to the owner.
