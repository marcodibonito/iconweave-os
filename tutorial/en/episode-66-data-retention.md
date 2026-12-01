# Episode 66 — Data retention

Expected length: about 10 minutes.

## Goal

By the end of the episode the domain event log, which feeds the real-time updates and grows with every change, no
longer grows without limit: the owner chooses how many days to keep it, and every night the worker removes only what is
older, in small batches, leaving a record of each cleanup. Worker instances that have ended and are no longer referenced
by any run are removed under a fixed technical rule. The registers that serve as evidence (audit, action ledger,
consents, model calls, reports, notifications) are never touched, and the database enforces it.

## Optimised prompts

### Prompt 1 — Retention for domain events and worker instances

Source: open points written in CLAUDE.md in episodes 63 ("`domain_events` has no retention rule yet") and 65
("`worker_instances` … retention is an open point"); baseline section 23 ("Availability and recovery") and section 25;
owner's choice of 1/12/2026: "Data retention".

> Two tables grow without limit: `domain_events` (one row for every change to 18 tables) and `worker_instances` (one row
> for every worker start). Neither is evidence: events only tell the browser "something changed", instances only show
> whether a job was interrupted. They must be pruned, but under strict rules, chosen by the owner and enforced by the
> database as well.
>
> 1. **Retention settings** (migration 0064).
>    - Table `retention_settings_versions`: per company, append-only versions numbered in sequence by a trigger;
>      `domain_events_days` an integer between 1 and 365, optional reason, author from the same company.
>    - With no version there is no cleanup: nothing is deleted until the owner chooses. Proposed value 30 days, shown as
>      "proposed, not approved" and never applied on its own.
>    - Audit type `retention_settings_changed` (by the owner, in the same transaction).
> 2. **Deletion allowed only this way.**
>    - The ban on deleting `domain_events` rows (migration 0061) stays for every path but one: the cleanup function,
>      which sets a transaction-local setting. Even with it, the trigger allows only rows older than the days of the
>      current version of the same company; with no version, nothing. `TRUNCATE` stays forbidden.
>    - `worker_instances` is deleted only when the instance has ended (stop recorded, or heartbeat older than the
>      lost-worker threshold), is older than `WORKER_INSTANCE_RETENTION_DAYS` = 90 days (a technical rule, no company
>      data) and is referenced by no run (reports, comparison items, backups, imports, mail, calendar): the foreign keys
>      stay and the trigger checks again.
>    - Every other table stays as it is. A closed list `RETENTION_TABLES` in the code says which tables the cleanup may
>      touch; a test fails if the cleanup code names any other.
> 3. **Worker cleanup.**
>    - Table `retention_runs`: company (null for the system part), origin `scheduled|manual`, states
>      `queued → running → completed|failed`, cutoff used, settings version, rows removed per table, whether more
>      remain, closed error code, worker instance; finished rows immutable, no deletion; one queued or running run per
>      company.
>    - Queue `retention-tick` every hour (`stately`): one cleanup per day after 03:30 Europe/Rome, only for companies
>      with a version; queue `retention-run` with `retryLimit: 0`, claimed with compare-and-set and a lease, instance
>      recorded as in episode 65.
>    - Deletion in batches of 5000 rows, each in a short transaction under an advisory lock per company, at most 200000
>      rows per run (the rest the next night, stated in the row); never a long-open transaction.
>    - The event stream (SSE) must not silently lose anything: a `Last-Event-ID` older than the first event still kept
>      for the company answers `event: reset`, as it already does beyond 500 events.
>    - The emergency stop does not stop the cleanup: it is not an agent action.
> 4. **API** (under `OwnerSessionGuard`): `GET /retention` (setting in use or missing, count, oldest event and table
>    sizes, last cleanup, next one expected), `GET|PUT /retention/settings` (`expectedVersion`, 409 on version, 422 with
>    the field), `GET /retention/settings/versions`, `GET /retention/runs` and `GET /retention/runs/{id}`,
>    `POST /retention/runs` (202; 409 if one is running or the setting is missing).
> 5. **Interface**: fourteenth Settings tab "Retention" with the state in words, what is removed and what is never
>    touched, the form with the proposed value and a confirmation that says how many rows would be removed today, the
>    versions, the cleanups with their outcome and "Clean up now" with confirmation; a line in the Settings summary and in
>    the Home "To look at" only if the last cleanup failed; demo in `/anteprima-stile`, also at 375 px.

## Outline

- **0:00 – 1:00** Two tables that grow on their own: real-time events and worker starts.
- **1:00 – 2:30** What is pruned and what is never touched: the closed list and the test that reads the sources.
- **2:30 – 4:30** The database has the last word: the transaction setting, the company's days, ended, old and
  unreferenced instances.
- **4:30 – 6:30** The nightly cleanup: small batches, a cap per run, one record per cleanup, recovery as in episode 65.
- **6:30 – 7:30** Real time loses nothing silently: the stream `reset`.
- **7:30 – 10:00** The "Retention" tab: proposed value, preview, confirmation, "Clean up now", and the demo on a phone.

## Full script

In episode 63 we gave the browser real-time updates. Every time a consent, a report, a task or a ledger row changes, the
database writes an event and announces it. It works well, but it has a price: that table grows with every change,
forever. Episode 65 brought the second one: a row for every worker start. In both episodes we wrote the same sentence in
the open points: retention to be decided. Today we decide it.

The first question is what may be removed. Neither events nor worker starts are evidence. Events only tell the browser
"something changed, reload"; the truth stays in the real tables. Starts show whether a job was interrupted. Evidence is
elsewhere: the audit, the external action ledger, consents, model calls, reports, notifications. Those are never
touched, and we do not just say so: the code has a closed list with two names, and a test reads the cleanup sources and
fails if a deletion appears on any other table.

The second question is who decides how long to keep things. Not me and not the code: the owner. Migration 0064 adds
versioned retention settings, like the spending cap and the backups. Until there is a version, the cleanup removes not a
single event. The value we propose is thirty days, labelled "proposed, not approved": it appears in the form only if you
have never chosen, and it never saves itself.

Then there is the database, which has the last word. Since episode 63 a trigger forbade deleting events. The ban stays
for every path but one: the cleanup function, which switches on a local setting for its transaction only. Even with that
setting the trigger re-reads the days the company chose and refuses a more recent event. With no settings, it refuses
everything. For worker starts the rule is technical: an instance is removed only if it has ended, its last sign of life
is more than ninety days old and no run references it. Reports, comparisons, backups, imports, mail, calendar: if any of
them says "that instance took me", the instance stays. Emptying the table in one go remains forbidden.

The worker does the cleanup, at night. Every hour a tick checks whether it is due: after half past three Rome time it
queues a cleanup for each company that has chosen its days, plus a system one for worker starts. The cleanup claims its
work the way we learned in episode 65: compare-and-set, lease, recorded instance. If the worker stops halfway, the
cleanup is closed at once as interrupted. It deletes in batches of five thousand rows, each in a short transaction under
a company lock, at most two hundred thousand rows a night; if more remain it says so and carries on the next night. And
if the owner changes the days while the cleanup is working, the next batch already uses the stricter rule.

One detail matters: real time. When the browser reconnects, it asks for the events after the last one it saw. If the
cleanup has meanwhile removed events newer than that point, the answer would be incomplete without saying so. So every
cleanup remembers the highest identifier it removed, and if the browser resumes from before it, the stream answers
"reset": the page reloads in full instead of silently missing something.

Finally the interface: the fourteenth Settings tab, "Retention". At the top, the state in words: how many events there
are, the oldest, the space, the next cleanup. Then what is removed and what is never touched. Choosing the days takes two
steps: type the number, see how many events would be removed today, confirm. Below are the versions with their reason
and the list of cleanups, each with its outcome; a failed one is red and says why. "Clean up now" asks for confirmation
and touches only your company's events. The Home says nothing while all is well; if the last cleanup fails, a line
appears under "To look at". And the demo, opened at 375 pixels, does not scroll sideways.

One thing remains open, and it is right to say so: I have not chosen the days. Until the owner decides, the system keeps
everything, as before.
