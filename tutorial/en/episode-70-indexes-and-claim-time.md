# Episode 70 — Indexes for high volumes and the claim time

Expected length: about 10 minutes.

## Goal

By the end of the episode three reads that today scan whole tables use an index: a logical action's history in the
audit, the action ledger by date and the latest verdict of each report. The action ledger remembers when each row was
last claimed, so the G5 gate evidence on calls in flight during the stop is no longer an estimate. Timings are measured
before and after, on a throwaway database with a volume of years of work.

## Optimised prompts

### Prompt 1 — Indexes and `claimed_at` in the action ledger

Source: open points written in CLAUDE.md in episode 61 ("At high volumes an index `(organization_id, logical_action_id)`
on `audit_events` will be needed") and in episode 69 ("the claim time is not stored… at high volumes indexes
`(organization_id, created_at)` on the ledger and on verdicts per report will be needed"); baseline sections 13 (ledger),
23 (capacity) and 28 (G5); owner's choice of 3/12/2026, "Indexes and claim time".

> 1. **Migration 0065** (no new table).
>    - Index on `audit_events (organization_id, logical_action_id, created_at)` for rows with a logical action, if the
>      column exists; otherwise on the expression the logical-action reads really use (read the code of
>      `packages/database/src/logical-actions.ts`).
>    - Index on `external_action_ledger (organization_id, created_at)`.
>    - Index on `agent_report_verdicts (organization_id, report_id, version desc)` only if the latest-verdict reads are not
>      already served by the existing unique index; otherwise no index and the reason in the report.
>    - Column `external_action_ledger.claimed_at` (`timestamptz`, nullable): the time of the latest claim, written only
>      by the Tool Gateway claim in the same statement that moves the row to `EXECUTING`; never backwards; null for rows
>      never claimed and for rows created before the migration. A trigger prevents writing it any other way or changing it
>      without a new claim.
>    - Indexes created in a way compatible with Drizzle migrations (inside a transaction: no `concurrently`); with
>      today's volumes it is instant, and we say so.
> 2. **G5 evidence** `KILL_SWITCH_IN_FLIGHT_RECONCILED`: for rows with `claimed_at`, in flight means claimed before the
>    activation and with no outcome before it; for rows without (created before 0065) the `attempt_count` approximation
>    remains, and the counts keep them apart.
> 3. **Interface**: on a ledger row's page, "Claimed" with the time; for older rows "not recorded (row older than
>    3/12/2026)".
> 4. **Measurements**: on a throwaway database with a synthetic volume (for example 200000 audit events, 50000 ledger
>    rows, 20000 verdicts), `EXPLAIN (ANALYZE, BUFFERS)` of the affected reads before and after the migration, with the
>    timings in the report; a test on real PostgreSQL checks that the plan uses the new indexes on a small volume with
>    up-to-date statistics.
> 5. **Tests**: the claim writes `claimed_at`, a new claim after the lease moves it forward, no other path changes it,
>    the G5 evidence separates rows with and without the time; no domain rule changes.

## Outline

- **0:00 – 1:00** Two open points written in episodes 61 and 69: indexes for high volumes and a time the ledger did not
  store.
- **1:00 – 3:00** Measure first: a throwaway database with two hundred thousand audit events and fifty thousand actions.
- **3:00 – 5:00** Two indexes yes, one no: why the latest verdict is already served by the existing unique index.
- **5:00 – 7:30** `claimed_at`: who writes it, with which clock, and the trigger that refuses every other path.
- **7:30 – 9:00** The G5 evidence without estimates for new rows, and the ledger page.
- **9:00 – 10:00** The measurements afterwards, the load test run again and the points still open.

## Full script

In recent episodes we left two promises written in the open points. In episode 61, when we built the history of logical
actions: at high volumes the audit will need an index. In episode 69, when gate G5 started looking for calls in flight
during the stop: the ledger does not store the claim time, so we estimate it. Today we keep both.

Before adding an index you have to measure, otherwise you add a cost to every write without knowing whether it helps. We
created a throwaway database and filled it as if it held years of work: two hundred thousand audit events, fifty thousand
ledger rows, twenty thousand verdicts. Then we asked PostgreSQL to explain, with real timings, how it reads the pages we
care about. A logical action's history read the whole audit: ten milliseconds and more than five thousand pages to find
four. The first page of the ledger: twenty-two milliseconds to show fifty rows.

So migration 0065 adds two indexes. The first on the audit, by company, logical action and time: an action's history
drops to two hundredths of a millisecond. The second on the ledger, by company and date, with the identifier at the end
because that is exactly the list's order: the first page drops to four hundredths. We do not create the third proposed
index, on a report's latest verdict: the existing unique index already serves it, the planner does not pick the new one
and timings do not change. An unused index is only a cost, so no.

Then the claim time. The new column is called `claimed_at` and only one statement writes it: the one with which the Tool
Gateway moves a row from "reserved" to "executing". It uses the database clock, the same as the audit, because that is
what it will be compared with. A trigger does the rest: a reservation is born without a time, the time changes only when
entering execution, never backwards, never in the future, never empty again. Rows created before the migration stay
without one: we do not invent a time we do not have.

An honest detail: the prompt asked to test that a new claim after the lease expires moves the time forward. But in our
ledger that path does not exist: when the lease expires the row becomes uncertain and is never picked up again on its
own. We did not change that rule to make a test pass: we tested that it stays that way.

With the time stored, the G5 gate evidence stops estimating. A row is in flight if it was claimed before the stop and had
no outcome yet. For older rows the earlier estimate remains, and the counts keep them apart, so the minute says how many
are measured and how many approximated. On a ledger row's page, "Claimed" appears with the time, or "not recorded" for
older rows.

We ran the load test again, because the Gateway changed: thirty-nine checks out of thirty-nine. Two things remain open,
in writing: an index to find stop activations quickly, and database-side pagination for the actions list, once volumes
are really high.
