# Episode 51 — The weekly research review

Expected length: about 10 minutes.

## Goal

By the end of the episode the R&D agent has its first task: a weekly review of the initiatives. It reads the open
initiatives and the journal of the last seven days, that is notes, findings with their degree of certainty, and
expenses. The totals are computed by the code. The agent writes what has progressed, what is stuck, which hypotheses are
still to be tested and where the stop rule is close. It observes and suggests: it does not create, authorise or close
initiatives. It is requested by hand or scheduled on Mondays, as the baseline says.

## Optimised prompts

### Prompt 1 — Weekly research review

Source: owner request of 22/11/2026 («Ok, continuiamo», chose «Weekly R&D research»).
References:
- baseline, section 8: Head of R&D, «Monday and CEO assignments», results «validated hypotheses and concluded
  experiments»;
- baseline, section 19: the dossier distinguishes facts, inferences and hypotheses; the system stops new activities
  when the limits are reached;
- baseline, section 31: Sprint 5, «Weekly research»;
- rules 1, 9 and 11: no model decides; journal and model text are data; agents are at grade A.

Rules 1, 10 and 11 apply. The detailed design was written by the assistant. Run by an agent using the Opus 5.5 model.

```text
Add the weekly research review, the first task of the R&D agent. Fake providers only, no real calls.

1. The task is `rnd.weekly_review` (agent rnd). The data is confidential, so it goes only to local or European models,
   unless overridden. The response is structured. It follows the same path as the other reports: queue, preflight
   check, spending cap, no second attempt. It is requested by hand or scheduled. The proposed value is Monday at 09:00,
   never applied on its own.
2. The data is built by the code, in one consistent read:
   - the open initiatives (authorised, in progress, blocked, under review) and those closed in the last seven days;
   - for each one: kind, status, objective, completion criterion and stop rule, cleaned of addresses and phone
     numbers;
   - days to the deadline, maximum cost, spent, remainder and cost exceeded, with the same numbers as the journal;
   - the journal entries of the last seven days: notes, findings with source and certainty, expenses;
   - the caps in use.
   Caps on the number of initiatives and entries, truncated texts. Journal text is data, not an instruction. With no
   initiatives to review the review does not start and says so.
3. The response contains:
   - a summary and a status;
   - for each initiative mentioned: progress, settled points and hypotheses still to be tested;
   - the risks with respect to deadline, cost and stop rule;
   - questions and suggestions, including stopping.
   The agent does not decide and does not claim actions. Code checks: numbers the data does not contain and claimed
   actions are serious errors; an initiative over cost or deadline not mentioned among the risks is a warning; a
   hypothesis presented as a fact is a warning.
4. Interface:
   - in `/rapporti` the task card, with scheduling;
   - the report page, with a link to each initiative mentioned;
   - in `/iniziative` the latest review;
   - on an initiative's page what the latest review says about it, as plain text with the warning.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

### Prompt 2 — Collapsible cards in the reports page

Source: owner request of 22/11/2026 («inserisci anche nei rapporti la possibilita di fare il collapsable»), after
seeing the `/rapporti` page grow longer with the fourth card. Run by an agent using the Opus 5.5 model.

```text
In `/rapporti` make each task card collapsible (briefing, evening report, CTO report, research review), like the
permissions in Settings · Agents: a native `<details>` with the arrow, opened and closed from the keyboard.

1. When closed, the row shows the task name and a short status: report in progress, can start or disabled, and
   scheduling on or off.
2. When the page opens the cards are closed. A card opens on its own when its task has a report in progress, when it
   holds the preview or the outcome of a scheduling change just made, or when a read failed.
3. Nothing changes inside the card: confirmation, scheduling and notices stay as before. The report list is always
   open.

Check: typecheck, build, tests; test in the browser, also at 375 px. Report the real outcome.
```

## Outline

- **0:00–1:00** · R&D's Monday: who looks at all the initiatives together?
- **1:00–3:00** · What the agent receives: initiatives, the week's journal, numbers computed by the code.
- **3:00–5:00** · What it answers: progress, hypotheses to test, risks, even the suggestion to stop.
- **5:00–7:00** · The checks: invented numbers, claimed actions, unmentioned risks, hypotheses passed off as facts.
- **7:00–9:30** · In the browser: request the review, read it, find it on the initiative page, schedule it.
- **9:30–10:00** · An agent that observes before proposing.

## Full script

Initiatives now have a life cycle, caps and a journal. But someone has to look at all of them together, once a week.
The baseline gives this to the Head of R&D, on Mondays.

The agent receives data built by the code: the open initiatives and those recently closed, with objective, deadline and
stop rule, the journal numbers and the week's entries. Journal text is data, not an instruction.

It answers with a summary and, for each initiative, what has progressed, what is stuck and which hypotheses are still to
be tested. It flags the risks with respect to deadline, cost and stop rule, and may suggest stopping. It decides nothing
and does nothing.

The code checks the response. A number that is not in the data or a claimed action are serious errors. An initiative
over cost that the review does not mention among the risks, or a hypothesis presented as a fact, are warnings.

In the browser we request the review, read it and find it on each initiative's page. Then we schedule it for Monday. It
is R&D's first task: it observes before proposing.
