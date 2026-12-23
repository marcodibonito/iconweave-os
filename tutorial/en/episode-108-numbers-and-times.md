# Episode 108 — The 37 that comes from a timestamp

Expected length: about 10 minutes.

## Goal

By the end of the episode the invented-number check no longer accepts a number just because its digits appear inside a date
or a time in the data sent to the model. Dates and times quoted as such remain allowed.

## Optimized prompts

### Prompt 1 — Invented numbers and times

Origin: open point from episode 99, written in `CLAUDE.md` ("`INVENTED_NUMBER` also allows the digits of instants in the
data sent: a '37%' passes if a time contains 37"), chosen by the owner on 23/12/2026 after reading the real database.
Baseline sections 6 and 26, rules 1 and 11. Follow-up to episode 75 (identifiers).

```text
The `INVENTED_NUMBER` check (`packages/contracts/src/model-comparison-checks.ts`: `extractNumbers`, `numbersOfValue`,
`inventedNumbers`) treats as allowed every number written in the data sent to the model, including the parts of dates and
instants (`2026-12-18T16:59:37.884Z` gives 2026, 12, 18, 16, 59, 37, 884…). So an invented "37%" or "59 invoices" passes if
a time in the data contains those digits. This applies to every agent report and to the model comparison.

Fix it with deterministic code, in the same module, with a single rule:
- in the data, dates (YYYY-MM-DD) and ISO instants no longer yield loose numbers: only date and time readings (in
  Europe/Rome and UTC, in the forms Italian text uses: 18/12/2026, 18/12, 18 dicembre 2026, 16:59, 17:59…);
- in the response, a date or time written as such is compared with those readings; any other number (with or without a
  unit, percentage, currency) is compared only with the real numbers of the data, never with parts of dates and times;
- no loosening: the set of allowed numbers stays a subset of the previous one (test as in episode 75);
- small integers from 0 to 10 and the other exceptions stay as they are.

Deterministic tests that fail with the old rule: "37%" with an instant containing :37, "59 invoices" with 16:59, "884" with
the milliseconds, year and day quoted as quantities; and tests that stay green: dates and times quoted as such, real
numbers from the data. The CEO claim review and the checks of saved reports are computed on read, so an old report may show
one more invented number; say so and test it. No migration, no data rewritten, model instructions unchanged.
```

## Outline

- 0:00 — The defect: an invented "37%" passes the check because a time in the data contains 37.
- 1:30 — How the invented-number check works, briefly.
- 2:45 — Dates and times in the data become date and time readings, not loose numbers.
- 4:15 — Rome time and universal time, with daylight saving.
- 5:30 — In the response: a quoted date counts only if it matches the data.
- 6:45 — No loosening: the subset test and the 2000 generated pairs.
- 8:00 — What happens to reports already written.
- 9:15 — The limits that remain.

## Full script

Every time an agent writes a report, the code checks that the numbers in the text come from the data we sent it. A number
the data doesn't contain is an invented number, and that's a serious error: the report doesn't count.

There was a hole. The data contains many dates and times, written as full instants: year, month, day, hours, minutes,
seconds and milliseconds. The check split them into numbers and treated them all as allowed. So if a time in the data was
sixteen fifty-nine and thirty-seven seconds, a "37%" invented by the model passed without trouble. So did "59 invoices", or
"12 instalments" taken from the month of December.

From this episode, dates and times in the data no longer become loose numbers. They become date and time readings: the
forms in which an Italian text can quote them, like "18/12/2026", "18 dicembre" or "alle 17:59". An instant is read as
written, in universal time and in Rome time, with daylight saving: in summer Rome is two hours ahead, in winter one.

In the model's response, a date or time written as such is compared only with these readings. If they match, fine. Every
other number, meaning percentages, amounts, quantities, is compared only with the real numbers in the data.

The rule doesn't loosen anything that was blocked before: the allowed numbers are a subset of the previous ones. We prove it
by keeping the old rule in the tests and comparing it with the new one on hand-written cases and on two thousand generated
pairs. The only new acceptance is deliberate: a time from the data quoted as a time, even in Rome time, used to be flagged by
mistake.

The checks saved with the reports don't change. The audit review of the CEO's reports and the model comparison checks, on the
other hand, are recalculated every time: for an old report, discrepancies may appear or disappear.

Limits remain: ranges like "08:00-12:00", two-digit years, abbreviated months and "alle 17" without minutes are not
recognised, and are read as numbers, as before.
