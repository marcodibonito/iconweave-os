# Episode 30 — The CEO's briefing

Planned length: about 10 minutes.

## Goal

By the end of the episode the owner can ask the CEO for the morning briefing: a summary of the company's day
(deadlines, collections and payments, cash, sales, mail, pending approvals and actions to clarify) with suggested
priorities. The code prepares the data, which is confidential but holds no personal data, and the task only accepts
models in Europe or running locally. The briefing is only read: it decides and starts nothing, and it does not go
through Telegram.

## Optimized prompts

### Prompt 1 — CEO briefing: data, worker, API and pages

Origin: owner's request of 18/11/2026 ("Let's go on", "CEO briefing" chosen). The detailed design was written by the
assistant. Run by an agent on the Opus 5.5 model.

```text
Add the CEO's morning briefing, along the same road as the CTO's technical report. Manual only, no scheduling, no
real calls during development.

1. Task ceo.briefing: confidential data (only local or European models, unless overridden), structured response.
2. Data built by code in a single read-only transaction, closed shape: deadlines for today, overdue and in the next 7
   days by type, overdue and upcoming receivables and payables, expected cash, dashboard signals, leads and deals,
   mail candidates and F24 drafts, commissions to pay, pending approvals, uncertain actions, state of the latest
   imports. Counts, codes and exact euro sums; never names, emails, subjects, document numbers or free text.
3. Fixed instructions in Italian: the CEO observes and suggests, does not decide; uses only the numbers received; says
   when the data is not enough. Response checked against a schema: summary, status, priorities, points to watch,
   suggestions.
4. API and the "Reports" page: one card per task with its own confirmation, list filtered by task, briefing card with
   the data sent in words. On Home, the summary of today's latest briefing, as plain text. The model's text never goes
   to Telegram.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · From the CTO's report to the CEO's briefing: same road, different data.
- **1:00–3:00** · A task registry: for each task, data, response schema and instructions. The CTO does not change.
- **3:00–5:00** · The briefing data: deadlines, receivables, cash, sales, mail, approvals. Exact sums yes, names never.
- **5:00–6:30** · Confidential data: only models in Europe or local. Why the CTO's ChatGPT entry is not enough here.
- **6:30–9:00** · In the browser: two cards in "Reports", the region block explained, the briefing with priorities and
  points to watch, the "Today's briefing" card on Home.
- **9:00–10:00** · What is left: a European model for the CEO, the spending cap, the evening report.

## Full script

In the last episode the CTO wrote the first report. Today it is the CEO's turn, with what a managing director wants to
see as soon as the computer is on: the morning briefing.

The road is the same: it is requested by hand, the code prepares the data, the model writes, the response is checked
against a schema and read. But the data is different, and so are the instructions. So, instead of adding conditions
here and there, we built a task registry: for each task, which data is read, what shape the response must have and
which instructions the model receives. The CTO's report stayed exactly as it was.

What does the CEO see? Deadlines that are overdue, due today and this week, by type and with sums. Overdue receivables
by bucket and the upcoming ones, payables, expected cash. The dashboard signals. Leads and deals. Candidates from the
mailbox and F24 drafts. Commissions to pay, pending approvals, uncertain actions, the state of the latest connections.
All read in a single transaction, so the numbers agree with each other.

There are real amounts here, so the data is confidential. But there is no personal data: no customer names, no
emails, no subjects, no invoice numbers, no VAT numbers. The closed shape of the data guarantees it, and the tests check
it by putting names and emails in the database on purpose and verifying they never come out.

Confidential data means a precise rule: only models in Europe or on our own computer. The ChatGPT entry used by the CTO
processes data in the United States: not good for the CEO. The owner can pick a European model, a local one with LM
Studio, or override with a reason, for thirty days.

Let's see it in the browser. "Reports" now has two cards: the CEO's briefing and the CTO's report. If the CEO has an
entry in the United States, the card says so in words: this data is processed only in Europe or locally, here is how.
A completed briefing has the summary, the day's priorities, the points to watch with their severity and the
suggestions, always as plain text and with the warning that a model wrote it. And on Home there is the "Today's
briefing" card, with the summary of this morning's briefing.

And Telegram? No: a model's text never goes through it, notifications stay fixed texts.

What is left? Give the CEO a European or local model. Then the spending cap, before the briefing starts on its own every
morning, and the evening report.
