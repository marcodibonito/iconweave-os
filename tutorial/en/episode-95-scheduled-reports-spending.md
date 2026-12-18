# Episode 95 — Scheduled reports that do not fit the spending caps

Expected length: about 10 minutes.

## Goal

By the end of the episode a scheduled report that does not fit the spending caps is no longer created just to be denied: the
turn is skipped, and the page says why and what to do. Telegram alerts once, and only when the owner is needed.

## Optimised prompts

### Prompt 1 — Checking the spending before creating the report

Source: open point of episode 94 in `docs/DECISIONI.md`; baseline, sections 8 and 26; rules 1, 3, 6 and 9; the owner's choice
of 18/12/2026, "Scheduled reports and spending".

> `runScheduledReportTurn` only checks that a spending cap exists, plus the agent's own cap. If the report does not fit the
> per-call, daily or monthly cap it is created anyway, the model gateway denies it and a "failed" alert goes out, at every
> turn. The skip for the agent's cap, instead, alerts nobody even when only the owner can clear it.
>
> 1. **Spending first**: the turn uses `decideBudget` with the task's maximum cost and what is committed right now. It looks at
>    every entry the model gateway would really try, primary and fallback, in the order of `decideModelCall`: the turn is
>    skipped only if none fits, so a report that would run on the fallback is not lost. If the model is refused for a reason
>    other than spending, everything stays as today.
> 2. **The reasons**: the same as episode 94 (`COST_NOT_COMPUTABLE`, `CALL_BUDGET_EXCEEDED`, `BUDGET_EXHAUSTED`,
>    `AGENT_BUDGET_TOO_LOW`, `AGENT_BUDGET_REACHED`), from a single pure translation shared with the heartbeat. Every skip
>    reason is classified: either the owner clears it, or not. A new code does not compile until classified.
> 3. **The alert**: a new kind, `agent_report_skipped`, in the "Agent reports" group, only for the owner's reasons. One per
>    series: while the turns of the same task keep being skipped for the same reason it is not repeated. Fixed text, only the
>    count and the link to `/rapporti`.
> 4. **The database**: a migration widens the turn reasons and the alert kinds, with a guard on the subject; a test compares
>    the lists in code and database.
> 5. **The interface**: for every reason what happened and what to do, with the right link; on the Home page, if today's
>    briefing was skipped, it says so with the reason. Demo updated.
> 6. No catching up on lost turns, no cap that changes by itself, no model called to find out.

## Outline

- **0:00 – 1:30** A report created every morning only to be denied.
- **1:30 – 3:30** Asking first, with the same rules as the real call.
- **3:30 – 5:00** The fallback model: why looking only at the primary would have been a step back.
- **5:00 – 6:30** A single translation for heartbeat and reports.
- **6:30 – 8:30** One alert per series, not one per day.
- **8:30 – 10:00** What the owner reads, and the points that stay open.

## Full text

Scheduled reports start by themselves: the morning briefing, the evening report. In the last episode, while fixing the
heartbeat, we found a similar defect here. If the report does not fit the spending cap, the system creates it, tries to call the
model, gets a no and sends an alert: report failed. The next day, the same again.

The fix looks obvious: check the spending before creating it. But before writing code it pays to look at what the real call
does. When the primary model costs too much, the call tries the fallback. Had the turn looked only at the primary, it would have
skipped reports that run perfectly well today. A fix that takes away something that works is not a fix.

So the turn asks the same question, in the same order and with the same functions: primary, then fallback, maximum cost,
per-call cap, monthly, daily, the agent's own. If at least one fits, the report is created. If none fits, the turn is skipped
and the reason is written down.

The reasons are those of the last episode, and a single function picks them. It used to serve the heartbeat, now it serves
both. If a spending rule changes tomorrow, it changes in one place.

Then there is the alert. A reason that clears by itself disturbs nobody: tomorrow the daily cap is free again. A reason only
the owner can clear must be said, but once. If the briefing is skipped from Monday to Friday for the same reason, five identical
messages only teach people to ignore messages.

That is why we count series. A series starts at the first turn skipped for a reason and goes on while the reason is the same. A
day in the middle skipped for another, passing reason does not break it. It closes when a report starts, or when the owner
changes the schedule. The alert's key is the first turn of the series: the database does not accept two of the same.

The alert goes out right away, because the turn stays valid for two hours. If the owner fixes the cap in that time, the report
starts the same day.

On the reports page every reason says what happened and what you can do. And on the Home page, instead of a generic "no briefing
today", you read that the turn was skipped and why.

Two points stay open. The turn does not know whether the fallback model's route is configured: in that case the report is still
created and denied. And if the cap is fixed after the two hours, an alert held overnight still goes out. Both are written in the
decision log.
