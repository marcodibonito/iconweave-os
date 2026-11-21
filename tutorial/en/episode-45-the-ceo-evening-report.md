# Episode 45 — The CEO's evening report

Planned length: about 10 minutes.

## Goal

By the end of the episode the CEO, besides the morning briefing, prepares the evening report: what happened today,
what is still open and what to look at tomorrow. It can be requested by hand or scheduled, at a proposed 19:00 that is
never switched on by itself. The code prepares the data, counts only; the CEO observes and suggests, it decides
nothing.

## Optimized prompts

### Prompt 1 — CEO evening report

Origin: owner's request of 21/11/2026 ("Ok, let's go on", chose "CEO evening report"). References: the baseline
(section 8, CEO AI: "Briefing 07:30, report 19:00"; Sprint 2: "The CEO A prepares the 07:30 briefing and the 19:00
report if these cadences have been confirmed"), rules 1, 9 and 11. The detailed design was written by the assistant.
Run by an agent on the Opus 5.5 model.

```text
Add the CEO's evening report, twin of the morning briefing. No real calls.

1. A new CEO task, confidential data: local or European models only, unless overridden. Structured response. Requested
   by hand or scheduled like the briefing; proposed value 19:00 Monday to Friday, never switched on by itself. Same road
   as the reports: preflight, queue, model gateway, spending cap, no second attempt.
2. The code prepares the data, only for today in the Rome time zone and only as counts, codes and sums:
   - deadlines closed today, overdue ones still open, tomorrow's;
   - consents requested and decided today, emails sent, failed or uncertain, ledger actions by outcome;
   - today's connector reads and syncs with their outcome;
   - leads and candidates arrived, deals closed won or lost;
   - agent reports completed and today's model spending against the daily cap.
   Never names, emails, subjects, document amounts or free text.
3. The response includes summary, status, what happened, what is still open, what to look at tomorrow and suggestions.
   The code's checks treat as serious errors any numbers that are not in the data and any actions claimed as done.
4. In /rapporti a card for the evening report with its schedule; on the Home page the link to the latest evening
   report. The model's text never goes to Telegram: there, only the notice that the report is ready.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The CEO opens the day with the briefing; today it learns to close it.
- **1:00–3:30** · What it receives: the day in numbers, prepared by the code, without names.
- **3:30–5:00** · What it answers and how the code checks the answer.
- **5:00–7:00** · Scheduling at 19:00: proposed, never switched on by itself, within the spending cap.
- **7:00–9:00** · In the browser: request the report, read it, switch on the schedule.
- **9:00–10:00** · Telegram only notifies: the text stays in the dashboard.

## Full script

The CEO already has a fixed task: the morning briefing, which says what lies ahead. The baseline gives it a second
one: the 19:00 report, which says how it went. Today we add it.

The code prepares the data, as always. It is today in numbers: deadlines closed and those left overdue, consents
requested and decided, emails sent or left uncertain, the mail, invoice and calendar reads with their outcome, the leads
that arrived, the deals closed, the agents' reports and how much was spent on models against the daily cap. No names,
no addresses, no text.

The CEO answers with a summary, a status and three lists: what happened, what is still open, what to look at tomorrow.
The code checks that it does not invent numbers and does not claim to have done anything: the CEO is at autonomy A, it
observes and suggests.

The report can be requested by hand or scheduled. The proposal is 19:00 Monday to Friday, but it stays a proposal: the
owner switches the schedule on, and every report goes through the spending cap.

In the browser we request the first evening report, read it and look at the schedule. Telegram only receives the notice
that it is ready: the text stays in the dashboard.
