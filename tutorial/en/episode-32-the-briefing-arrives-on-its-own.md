# Episode 32 — The briefing arrives on its own

Planned length: about 10 minutes.

## Goal

By the end of the episode the owner can have the CEO's briefing start on its own every morning, and the CTO's report
whenever they like. Scheduling starts off and only the owner turns it on, with time, days and an estimate of the
month's spending. Without a spending cap it cannot be turned on. Each day at most one scheduled report is created per
task, even if the worker restarts. When the report is ready, or fails, a Telegram alert arrives with a fixed text and
the link: the model's text never goes through it.

## Optimized prompts

### Prompt 1 — Scheduled reports: settings, worker, alerts and page

Origin: owner's request of 18/11/2026 ("done, let's go on", after setting the first spending cap). The baseline
foresees the CEO's briefing at 07:30 if confirmed. The detailed design was written by the assistant. Run by an agent on
the Opus 5.5 model.

```text
Have agent reports start on their own, only if the owner turns it on. No real calls during development.

1. Per-task scheduling, versioned, decided by the owner: on or off, time and days in the Europe/Rome time zone. Off at
   first; it cannot be turned on without a spending cap; agents never change it.
2. Worker: a periodic round creates the due report only once a day per task (a database constraint, even after a
   restart or with two workers), along the same road as reports requested by hand. No catching up on missed days; a
   report still in progress skips the turn, said in words.
3. Scheduled reports distinguished from manual ones, in the list and in the card.
4. Telegram alert when a scheduled report is ready or fails: fixed text with the status in words and the link, never
   the model's text; a type that can be turned off.
5. "Reports" page: for each task the scheduling state, the next run and the month's spending estimate; change with
   confirmation.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The spending cap is there: now the briefing can start on its own. But only if the owner turns it on.
- **1:00–3:00** · Versioned scheduling: time, days, author. What blocks it and what is only a warning.
- **3:00–5:00** · The worker's round: the two-hour window, no catching up, one report a day enforced by the database,
  the skipped turn with its reason.
- **5:00–6:30** · The Telegram alert: status in words and link, never the model's text.
- **6:30–9:00** · In the browser: the scheduling panel, the preview with the month's estimate, the confirmation, the
  list with "Scheduled" and "Requested by hand".
- **9:00–10:00** · What is left: actually turning it on, the evening report.

## Full script

In the last episode the owner set the first spending cap. It was the condition for the step we were waiting for: the
CEO's briefing arriving on its own, every morning, without pressing a button.

On its own, however, does not mean without permission. Scheduling starts off and only the owner turns it on, task by
task: at what time and on which days, in the Rome time zone. Every change is a new version with its author. Without a
spending cap, without an assigned model or without the agent it simply cannot be turned on. Other things, like a region
that is not allowed or the daily cap already reached, are only warnings: the report will start and be denied, and we
will see it.

The worker does a round every minute. When the chosen time arrives, it creates the report along the same road as
reports requested by hand: same transaction, same model gate, same spending cap. The turn lasts two hours. If in that
time the report cannot start, because the worker was off, the emergency stop is active or another report is running,
the turn is skipped and the reason stays written. Nothing is caught up the next day: yesterday's briefing is useful to
nobody. And if the worker restarts, or there are two workers? The database allows only one scheduled report a day per
task.

When the report is ready a Telegram alert arrives: "Morning briefing ready: to look at", with the link. The status comes
from a closed list, the text is fixed. What the model wrote stays on the page: Telegram only notifies.

Let's see it in the browser. In "Reports" each task has its panel: on or off, when, the next run in words, the month's
spending estimate and how the last turn went. To change it, you first see the preview computed by the server, then the
confirmation repeats time, days, model, region and estimate. In the list each report says whether it was scheduled or
requested by hand.

What is left? Actually turning it on: 07:30 Monday to Friday is the proposal, the choice is the owner's. And later the
evening report.
