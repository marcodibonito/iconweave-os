# Episode 68 — Queued consents, counted separately

Expected length: about 10 minutes.

## Goal

By the end of the episode the morning briefing, the evening report and the CTO's technical report no longer mix two
different things: consent requests already presented to the owner, which wait for a decision, and those still queued
by the daily cap, which the owner does not need to look at today. The two figures reach the model separately, the
instructions say how to read them, the number checks know them and the report page shows them in words. Reports already
written remain readable.

## Optimised prompts

### Prompt 1 — Presented and queued requests in the report data

Source: open point written in CLAUDE.md in episode 48 ("The briefing and evening report data still count every
`PENDING`, queued ones included"); rule 6 and decision D11 (at most 5 ordinary decisions a day for the owner); owner's
choice of 2/12/2026, "Queued consents counted separately".

> Since episode 48 a consent request can be born queued: it stays `PENDING` but is not yet presented (`presented_at`
> null), and the owner will see it on a later day. The icon badge, the Home, `/approvazioni` and the Telegram alerts
> already count only presented requests. The agents' report data, instead, count every `PENDING`: a briefing can say
> "twelve consents to decide" when five are to be decided today.
>
> 1. **Data** (no migration).
>    - `readBriefingFacts`, `readEveningReportFacts` and `readSystemReportFacts`: `approvals.pending` becomes the number of
>      presented requests still waiting, and the oldest request is measured among those only. `approvals.queued` is
>      added (queued, not yet presented), with the age of the oldest queued request and the expected day for the last,
>      computed with the same rule as `/approvazioni` (cap from the policy in use, proposed value if missing). Never
>      identifiers, agents or operations: counts, hours and dates only.
>    - The closed schemas of the three tasks move to `schemaVersion` 2. A report already saved with version 1 can still
>      be read: the page shows it as before and says that queued requests were not separated back then.
> 2. **Fixed instructions** of the briefing, the evening report and the CTO: "to decide" means presented requests only;
>    queued ones are mentioned as queued, never as the owner's backlog or as a problem to solve today.
> 3. **Checks**: queued numbers are real data for `INVENTED_NUMBER`.
> 4. **Interface**: in `/rapporti/{id}` the data sent say "waiting for your decision" and "queued by the daily cap" with
>    the expected day; demo in `/anteprima-stile`, also at 375 px.
> 5. **Tests**: without a database for the schemas (versions 1 and 2) and labels; on real PostgreSQL for the facts, with
>    presented, queued and decided requests, also with a cap changed in the policy.

## Outline

- **0:00 – 1:30** The problem: a briefing that says "twelve consents to decide" when five are to be decided today.
- **1:30 – 3:30** Presented and queued: what `pending` counts now, and the three new fields.
- **3:30 – 5:00** The expected day, with the same rule as `/approvazioni`, moved to a single place.
- **5:00 – 6:30** The agents' instructions: the queue is not a backlog.
- **6:30 – 8:30** Reports already written: version 1 and version 2, and the note on the page.
- **8:30 – 10:00** The tests, the demo on a phone, and the open point about task planning.

## Full script

In episode 48 we capped the decisions the system asks of the owner each day: five, proposed. A request beyond the cap
does not disappear and does not approve itself: it stays pending, but queued, and is presented on a later day. The icon,
the Home, the approvals page and the Telegram alerts already knew this. The agents' reports did not: the morning
briefing, the evening report and the CTO's technical report counted every pending request, queued ones included. So the
CEO could write "twelve consents to decide" on a day when the owner had five to decide. The number was true, but told
badly.

The fix starts from the data. In the briefing, the evening report and the CTO report, the `pending` field now counts
only presented requests, the ones really waiting for a decision, and the oldest is measured among those only. Three new
fields come alongside: how many are queued, how many hours the oldest queued one has waited, and on which day the last
one is expected. Counts, hours and dates only: never identifiers, agents or operations, as always in data sent to a
model.

We do not invent the expected day: it is the same rule the approvals page uses to say "expected on Thursday". Cap from
the policy in use, or the proposed value if missing; requests already presented today within the cap; position in the
queue. That rule used to live in two places. We moved it to one, the package of pure rules, and the rest re-exports it:
one function, one expected day across the whole system.

Then the agents' fixed instructions. The briefing, the evening report and the CTO now know that "to decide" means
presented requests only. Queued requests can be mentioned, but as queued by the daily cap: never as the owner's backlog,
never as a problem to solve today. The check that looks for invented numbers already knows them, because it allows only
numbers present in the data, and now the queue numbers are there too.

One matter of honesty towards the past remains. Reports already written have version 1 data, where `pending` counted
everything. We do not rewrite them: the schemas become versioned, the new one is version 2, and the page of an older
report shows it as it was, with a note: back then, queued requests were not separated.

The tests cover requests presented within and beyond the cap, queued and already decided, with the proposed cap and with
a cap changed in the policy, and another company that must not appear. The demo on a phone, at 375 pixels, does not
scroll sideways. One point stays open and we say so: the CEO's task planning still uses the old block, so it sees only
presented requests and not the queue. If needed, it will be a small episode of its own.
