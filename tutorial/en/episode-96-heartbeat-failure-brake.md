# Episode 96 — The heartbeat that fails eleven times in a row

Expected length: about 10 minutes.

## Goal

By the end of the episode an update that keeps failing is not repeated forever: the heartbeat waits longer after each error,
stops at the third, says why and alerts the owner once.

## Optimised prompts

### Prompt 1 — A brake on repeated errors

Source: an error seen in real use on 13 and 14/12/2026 (eleven `TIMEOUT`s in a row of `rnd.task_update`, 15–20 minutes each,
with a local model); baseline, sections 6, 24 and 26; rules 1, 3, 4 and 9; the owner's choice of 18/12/2026, "Brake on errors".

> The heartbeat asks for an update at every interval even if all the previous ones failed. Nothing stops it and nobody is told.
> With a paid model, every call with an uncertain outcome charges the whole reservation against the spending cap.
>
> 1. **Counting errors**: a pure rule over a task's finished updates, most recent first. Those that failed or were denied for a
>    reason that would repeat count (timeout, invalid answer, model not connected or not allowed…); worker interruptions and
>    denials that already have their own skip reason neither count nor break the run. Every outcome code is classified: a new
>    one does not compile until it is.
> 2. **Waiting longer**: after the first error the normal interval applies, after the second twice that, never more than 24
>    hours beyond normal. At the third the heartbeat stops on that task with the reason `UPDATES_FAILING`.
> 3. **Starting again**: a successful update, a message from the owner, or a change to the task, to the agent's model or to the
>    heartbeat resets the count. "Ask for an update now" is always available: if it succeeds, the heartbeat resumes.
> 4. **Saying so**: the reason belongs to the owner, so the usual `task_heartbeat_stopped` alert applies. The page says how many
>    errors, what the last one was and what to do, with a link to the report.
> 5. No immediate retry, no test call, no external action: rule 4 does not change.

## Outline

- **0:00 – 1:30** Eleven errors in one night, seen in the real data.
- **1:30 – 3:00** Why repeating is not always wrong, and when it becomes so.
- **3:00 – 5:00** What an error is: every code has its place.
- **5:00 – 6:30** Wait twice as long, then stop.
- **6:30 – 8:30** What makes the heartbeat start again.
- **8:30 – 10:00** One reading for everyone, and the points that stay open.

## Full text

This episode comes from a bad night. I was about to build something else, but first we looked at the real data. Between the
evening of the thirteenth and the morning of the fourteenth of December the heartbeat asked the research agent for the same
update eleven times. Eleven times the model did not answer in time. Each attempt lasted more than a quarter of an hour. The
next time, with the same data, it answered in under a minute.

The model runs on the Mac, and the Mac was probably asleep. We cannot prove it, and it does not matter: tomorrow the cause will
be another one. The real defect is that nobody was counting.

Trying again is not wrong. Errors happen, and an hour later it may work. What is wrong is trying forever in the same way
without learning anything. Here the model was free. With a paid one, every timed-out call counts in full against the spending
cap, because we do not know whether the provider charged for it.

First question: what is an error? If I restart the worker while the agent is working, that update closes, but the agent did
nothing wrong. If the spending cap is used up, another reason already says so. So every outcome code has its place: it counts,
or it is neutral. And if we add one tomorrow, the program does not compile until we decide.

Then the rule. After the first error we try again on the normal round. After the second we wait twice as long. At the third we
stop. With a one-hour heartbeat that night would have had three attempts instead of eleven.

Stopping is easy. Starting again is the delicate part. The count resets when an update succeeds, or when the owner does
something that may have removed the cause: writes a message, changes the task, changes the model. And the owner can always ask
for an update by hand. If it succeeds, the heartbeat resumes by itself. If it fails, it stays stopped, and does not send
another eleven requests.

The number of errors is not stored anywhere. A single function computes it, from the reports that already exist. The heartbeat
round, the final check before creating the request, the Telegram alert and the page all use it. They say the same number
because it is the same calculation.

The task page now shows how many errors there were, what the last one was and when the next attempt is. After an hour stopped an
alert arrives, just one.

One limit remains, written in the decision log. If you simply switch the model back on, the system does not know. It takes a
gesture from you. We prefer it this way: better a heartbeat that waits than one that insists all night.
