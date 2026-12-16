# Episode 94 — When spending stops the heartbeat

Expected length: about 10 minutes.

## Goal

By the end of the episode a task stopped by spending says why. If waiting for the next day or month is enough, nobody
disturbs the owner. If the spending will never fit until the owner changes something, the Telegram alert arrives and the
page says what to do.

## Optimised prompts

### Prompt 1 — Telling the spending reasons apart

Source: open point of episode 92 in `docs/DECISIONI.md`; baseline, sections 6 and 26; rules 1, 3, 6 and 9; the owner's
choice of 16/12/2026, "Heartbeat stopped by spending".

> The heartbeat skips a task with `BUDGET_EXHAUSTED` for five different `decideBudget` denials. Two clear by themselves
> (daily and monthly caps), three do not: the maximum cost of one update exceeds the per-call cap, or it cannot be computed
> (currency without an exchange rate, route without an output cap). And `AGENT_BUDGET_REACHED` hides a similar case: an
> agent cap above zero but below the cost of a single update does not clear even at the start of the month, and the spending
> thresholds never alert.
>
> 1. **Three new skip reasons**: `CALL_BUDGET_EXCEEDED`, `COST_NOT_COMPUTABLE`, `AGENT_BUDGET_TOO_LOW`. `BUDGET_EXHAUSTED`
>    stays for day and month; `AGENT_BUDGET_REACHED` for a used-up cap and for a zero cap, which is the owner's choice. A
>    single pure rule in core turns the denial into the reason, and a new denial code does not compile until classified.
> 2. **The alerts**: the three new reasons belong to the owner (`HEARTBEAT_SKIP_RESOLVER`), so after 60 minutes the usual
>    alert goes out, with the fixed text and the count only. The others stay silent.
> 3. **The database**: a migration widens the allowed skip codes and those accepted by the notifications guard; a test
>    compares the lists in code and database.
> 4. **The interface**: for each reason what happened and what to do, linking to the right page; stale texts corrected (the
>    heartbeat note still said "no Telegram notification"); updated demo.
> 5. No cap changes by itself and no model is called to find out.

## Outline

- **0:00 – 1:30** A task stopped forever, and nobody knows.
- **1:30 – 3:30** Five denials under one label: which clear by themselves and which do not.
- **3:30 – 5:00** The hidden case: an agent cap below the cost of a single update.
- **5:00 – 7:00** One translation, with the compiler standing guard.
- **7:00 – 8:30** The migration and the Telegram alert.
- **8:30 – 10:00** What the owner reads, and the points left open.

## Full script

The heartbeat brings agents back to their tasks without anyone asking. When it cannot, it writes the reason. One of those
reasons was "spending cap reached", and for that one we alerted nobody: tomorrow, or next month, the cap frees up and the
heartbeat starts again on its own.

That was only half true. Under that label there were five different denials. Two really clear by themselves: the daily cap and
the monthly cap. The others do not. If a single update can cost more than the per-call cap, tomorrow will be the same. If the
cost cannot be computed, because the model entry has prices we cannot bound, tomorrow will be the same. The task stayed stopped
forever, in silence.

Reading the code brought out a third case. Each agent can have its own monthly cap. If that cap is below the cost of a single
update, the agent never spends anything. And if it spends nothing, the eighty percent alert never fires. Silence again.

The fix lives in a single pure function. It receives the denial, the maximum cost and the agent cap, and returns the reason. It
has no "otherwise" branch: if we add a new kind of denial tomorrow, the program does not compile until someone decides whether
that denial clears by itself or needs the owner. The compiler reminds us, not our memory.

One distinction is deliberate. A zero cap stops the agent, but it is a choice: whoever writes zero knows what they are doing,
and we send no alert. A ten-cent cap, when an update can cost fifteen, is almost always an oversight.

The database has the same rules. The migration adds the three reasons to the allowed ones and to those for which the
notifications guard accepts an alert. A test reads the lists from the database and compares them with the code: if either
changes alone, it breaks. Skips already written are left alone: on the next round the heartbeat rewrites them with the right
reason.

The Telegram alert is the usual one: it goes out after an hour, says how many tasks have a stopped heartbeat and links to the
page. No title, no amount. On the page each reason has two parts: what happened and what you can do. And raising the cap is
never the only way: a cheaper model almost always comes first.

Three points stay open, written in the decision log. The heartbeat only looks at the primary model, so it can stop even when the
fallback would fit. In a rare case the alert can repeat once a day. And scheduled reports have a similar defect: they are created
even when they do not fit, and are denied later. We found them, wrote them down, and did not quietly fix them in this episode.
