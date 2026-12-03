# Episode 75 — Invented numbers and random identifiers

Expected length: about 10 minutes.

## Goal

By the end of the episode the invented-number check, shared by every agent report, no longer accepts numbers that
happen to appear inside the identifiers of the data sent to the model (UUIDs, hexadecimal hashes). A "450 euro" written
by the model is a serious error even when an identifier happens to contain "450". The worker test that failed every now
and then becomes deterministic.

## Optimized prompts

### Prompt 1 — Allowed numbers from values only, never from identifiers

Source: defect found during episode 74 (the test "CFO with an invented amount and reference" in
`apps/worker/src/agent-reports/initiative-review.db.test.ts` failed once in `pnpm test:db` and then passed); rules 1 and
11 (model text is data, checks are deterministic code); episodes 34–53 (`INVENTED_NUMBER` and `AMOUNT_CLAIM` checks of
the reports); the owner's choice of 3/12/2026, "Yes, fix it".

> Cause: `numbersOfValue` (`packages/contracts/src/model-comparison-checks.ts`) extracts numbers from every string of
> the data sent, including strings that are identifiers. `NUMBER_TOKEN` excludes a number preceded by a letter but not
> one preceded by a hyphen or followed by letters: in a UUID like `…-4508-a…` or `…-450b…` it finds "4508" or "450",
> which become allowed numbers. With random identifiers in every test, the check is right or wrong by chance.
>
> 1. **One rule.** Allowed numbers are collected only from values that are data, never from identifiers: in the strings
>    that numbers are collected from, first remove UUIDs (canonical form, upper or lower case), long hexadecimal hashes
>    (SHA-256 and similar, at least 32 hex digits) and the "T1", "I2", "E3", "F4" references if not already excluded;
>    numeric tokens glued to letters on both sides are not numbers. A single function, used by every check that today
>    collects numbers from the data (find them all: `numbersOfValue`, `extractNumbers`, `inventedNumbersAgainstFacts`,
>    the lead, mail, offer draft and estimate checks, offer review and assessment, evening report, CFO commentary,
>    weekly review, dossier, initiative reviews, task planning, model comparison). Dates, times, amounts, percentages
>    and counts in the data stay allowed as before.
> 2. **Same treatment on the model's side**: a UUID or hash quoted in the answer produces neither invented nor allowed
>    numbers.
> 3. **No loosening**: no check may allow more numbers than before; cases already tested give the same outcome. List
>    every check touched in the report.
> 4. **Tests**, pure and deterministic, without random identifiers: UUIDs with "450", "4508", "0450" in every position,
>    a hash with "2026", a real number in the data next to an identifier, a number quoted by the model equal to a piece
>    of a UUID ⇒ `INVENTED_NUMBER`; one case per check. The initiative worker test uses fixed identifiers containing
>    "450" and must fail with the old rule. No migration, no change to the data sent to models or to the instructions.

## Outline

- **0:00 – 1:30** A test that fails now and then, and why it must not be ignored.
- **1:30 – 3:30** The cause: a "450" hidden inside a random identifier.
- **3:30 – 5:30** One rule: remove UUIDs and hashes, from the data and from the model's text.
- **5:30 – 7:30** No loosening: a subset of the old numbers, and the test that proves it.
- **7:30 – 10:00** Deterministic tests: fixed identifiers containing "450".

## Full script

Last episode, while testing the Go/No-Go dossier, a worker test failed. A test that had nothing to do with it: the CFO's
review of an initiative. Run alone, it passed. Run again in full, it passed. The temptation is to call it flaky and move
on. But a test that fails at random is almost always telling the truth about something.

The test makes the fake model write "we need 450 euro more". That number is not in the data, so the check must flag it
as an invented number, a serious error. The check works like this: it collects every number in the data sent to the
model and looks for the model's numbers among them. The problem was in the collection. The data contains row
identifiers, random UUIDs like "0450a450-4508-…". The number rule discarded a number glued to a letter before it, but not
one after a hyphen or before a letter. So an identifier produced "4508" or "450", and they became allowed numbers. When a
random UUID contained "450", the invented amount passed as valid. Not a defect of the test: a defect of the check, shared
by every agent report.

The fix is one rule. Before looking for numbers, remove identifiers: UUIDs and long hexadecimal hashes with at least one
letter, so a sequence of digits only stays a number. The rule applies to the data and to the model's text: if the model
copies an identifier, it has not invented a number.

There was a risk to avoid. Removing a piece of text, the pieces around it could form a number that was not there before.
So for the data we keep only the readings that already existed with the old rule. The result is always a subset: the
check can only get stricter, never looser. A test compares it with the old rule on many edge cases, and dates, times,
amounts and percentages stay allowed exactly as before.

Finally the tests, made deterministic. Thirty UUIDs with "450", "4508" and "0450" in every position, a hash containing
"2026", one case for each of the thirteen report checks plus the model comparison. With the old rule nineteen out of
twenty-two fail. And the worker test that raised the alarm now uses fixed identifiers containing "450": with the old
rule it would fail every time, with the new one it passes every time.

No migration, no change to the data sent to models or to the instructions. The check is fairer, and the test no longer
depends on chance.
