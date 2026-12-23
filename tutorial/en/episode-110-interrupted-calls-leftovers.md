# Episode 110 — Interrupted calls, all the way

Expected length: about 10 minutes.

## Goal

By the end of the episode a model call closed as "interrupted" (episode 106) is recognised as such wherever it appears: on
the page of a model comparison, next to the amount charged, and in the data the CTO receives for the system report, with
its own code instead of "other".

## Optimised prompts

### Prompt 1 — What is left of interrupted calls

Origin: open points of episode 106 ("the comparison page does not say '(interrupted)' yet; in the CTO report data the
code ends up as `OTHER`"), chosen by the owner on 23/12/2026 after reading the real database (one real `INTERRUPTED`
call, from 18/12/2026). Baseline sections 23 and 26, rules 1 and 11.

```text
Since episode 106 a model call that stays open is closed `failed` with `error_code = 'INTERRUPTED'`, charged the full
reservation. The call log, the agent cost page and the outcome page already say so in words. Two points remain:
1. the page of a model comparison (`/impostazioni/modelli/confronto/{id}`) shows the rows' costs and calls without saying
   that a call was interrupted and that its charge is the whole reservation;
2. in the CTO system report data (`readSystemReportFacts`, closed set `SYSTEM_REPORT_CODES`) the `INTERRUPTED` code is not
   in the model error list and becomes `OTHER`.

Fix:
- `INTERRUPTED` joins the closed set of model error codes in the CTO data; reports already saved are read as before
  (adding a value does not break the schema; if the data schema must be versioned, do it as in episodes 68 and 73); check
  whether other data sent to models (briefing, evening report, planning) reduce call errors to `OTHER` and treat them the
  same way;
- the CTO's fixed instructions say an interrupted call was closed by the system, not repeated, charged the reservation;
  never suggest repeating it automatically;
- on the comparison page, before and after names are revealed, a row with an interrupted call says "interrupted" and the
  charge as in the call log ("(interrotta)", same function), without revealing the entry or times before the reveal (rules
  of `comparison-view.ts`); the comparison summary counts interrupted calls as the agent cost page does;
- no migration unless needed; no real model calls.

Deterministic tests: code read `INTERRUPTED` ⇒ `INTERRUPTED` in the CTO data, an unknown code stays `OTHER`; a report saved
before still readable; comparison page with an interrupted row before and after the reveal; no new data exposed before the
reveal. Demo in `/anteprima-stile`.
```

## Outline

- 0:00 — Where we were: episode 106 closes calls left open as "interrupted".
- 1:00 — The two leftovers: the silent comparison page and the CTO reading "other".
- 2:30 — The CTO: one more code in the closed set, no change of shape, old reports still read.
- 4:00 — The CTO's instructions: closed by the system, not repeated, never suggest redoing it on its own.
- 5:00 — The blind comparison: what can be said without revealing which model is which.
- 6:45 — After the reveal: the amount with "(interrotta)" and the summary "of which N interrupted calls".
- 8:15 — The tests: a real reserved call, the row closed, the trigger closing it as interrupted.
- 9:15 — Open point and choices to confirm.

## Full script

In episode 106 we closed a gap: a model call that stayed open forever is now closed as "interrupted", charged the full
reservation. The call log, the agent costs and the outcome page already said so. Two places still did not show it.

The first is the CTO's system report. The data the CTO receives use a closed set of codes: anything not on the list becomes
"other". And "interrupted" was not there. So the CTO saw a generic error instead of understanding that the system had closed
a stalled call. Now the code is on the list. We added a value without changing the shape of the data: reports already written
are read as before, and a test checks it.

We also added a line to the CTO's fixed instructions: an interrupted call was closed by the system, was not repeated and used
the whole reservation. And the CTO must never suggest repeating it automatically. A report observes; it does not decide.

The second place is the model comparison page. There is a delicate rule here: until the owner reveals the names, the page must
not let anyone tell which answer comes from which model. No costs, no times, no calls. But the amount of an interrupted call is
the reservation, and the reservation depends on the model's prices: showing it would give the name away. So, while blind, the
page only says "interrupted, charged the whole reservation", and that the amount comes after the reveal. After the reveal the
row shows the amount with "(interrotta)", using the same function as the call log, and the summary says how many interrupted
calls there are and how much they weigh, already included in the amount charged.

The tests start from a real call reserved in the database: we close the comparison row as stopped by the worker, and the
trigger from episode 106 closes the call as interrupted. Then we check the API response field by field, before and after the
reveal: while blind, no amount, no identifier, no call code.

One open point remains: there is no database test yet of the CTO data read with a real interrupted call; the rule is tested on
the function that read applies. And one choice to confirm: the amount hidden before the reveal.
