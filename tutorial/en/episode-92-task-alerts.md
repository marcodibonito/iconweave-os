# Episode 92 — Task alerts on Telegram

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner no longer has to open the dashboard to find out that an agent is waiting for them.
When there is a task to accept, a closure to decide, a question to answer or a stopped heartbeat, a Telegram alert
arrives: a fixed sentence, a number and a link. The decision is always taken in the dashboard.

## Optimised prompts

### Prompt 1 — Say that someone is waiting, without saying what for

Origin: the owner's choice of 15/12/2026 ("Telegram alerts for tasks", towards Paperclip-like autonomy); baseline
sections 6 and 16; episodes 22 (notifications), 62 (tasks and heartbeat), 87 (conversation), 88 (subtasks) and 91
(proposed closure); rules 1, 3, 5, 8, 9 and 11 ("Telegram only notifies").

> The agents work on their own between heartbeats, but when they need the owner they say so only in the dashboard. Add
> task alerts to the existing notifications, with the same rules.
>
> 1. **Four alerts**, in a new group "Agent tasks", on by default and possible to switch off:
>    - a task proposed by the CEO waiting for a decision (once per task);
>    - a proposed closure waiting for a decision (once per proposal);
>    - an agent's questions left unanswered: once per round, meaning a single alert until the owner writes in the task,
>      even if the heartbeat produces more updates with more questions;
>    - a task's heartbeat stopped for at least one hour (proposed) for a reason only the owner can remove: no model
>      assigned, inactive agent, task cap reached, no spending cap, delegation no longer valid. Other skips raise no
>      alert: they either clear by themselves or already have their own alert.
> 2. **One rule for each fact**: pending closures from the episode 91 function, proposals from the task status, skips from
>    the heartbeat row. The open questions rule is new and pure, and the tasks page uses it too, with a mark and a filter,
>    so the link in the alert leads to where the questions can be seen.
> 3. **The message**: fixed sentences with only the count and a link. Never the task title, the agent's name, the text of
>    the questions or of the proposal. Several alerts of the same kind become one line.
> 4. **Only if still true**: an alert waiting for the end of the night silence that has been decided meanwhile is not sent.
> 5. **In the database**: kinds, keys and subject checked by constraints; the alert always concerns a task, a proposal or
>    a skip of the same company.
> 6. **Interface**: the group in the preferences with the confirmation when switching it off, kinds in words in the list,
>    demo in `/anteprima-stile`.
> 7. **Tests**: pure rules, constraints, worker with the fake Telegram (once only, silence, outdated alerts, group off,
>    other company), API, interface and the hostile text suite (hostile titles and questions never reach the message).

## Outline

- **0:00 – 1:30** The problem: the agent is waiting, and nobody knows.
- **1:30 – 3:00** The four alerts, and the ones that do not exist.
- **3:00 – 4:30** Questions: one alert per round, not one per heartbeat.
- **4:30 – 6:00** The stopped heartbeat: who can restart it?
- **6:00 – 7:30** The message: a fixed sentence, a number, a link.
- **7:30 – 8:45** The defences: outdated alerts, the database, hostile texts.
- **8:45 – 10:00** The pages and the choices to confirm.

## Full script

Over the last episodes the agents have learned to work on their own. They receive a task, the heartbeat wakes them, they
write an update, ask questions, propose to close. But there is a moment when they stop: when it is the owner's turn. Until
today, that moment was visible only by opening the dashboard. If I did not open it for two days, a task could sit still for
two days on a ten-second question.

The channel to warn me already exists: Telegram. It already has its rules, and today we reuse them all. There are four new
alerts. First: the CEO has proposed a task and is waiting for me to accept or reject it. Second: an agent proposes to close
a task. Third: an agent has asked questions and got no answer. Fourth: a task's heartbeat has stopped. They belong to one
group, "Agent tasks", which I can switch off.

The hard part of notifications is not sending them. It is not sending too many, because after a week of useless messages
nobody looks any more. Take the questions. The heartbeat can wake an agent every hour, and each time the agent may repeat
the same question. One alert per update would mean twenty-four alerts a day for a single question. So we think in rounds. A
round starts with the first question after my last message, and ends when I write. One round, one alert. And if the same
task already has a closure to decide, only that one counts.

The stopped heartbeat needs a different line of thought. A task can be skipped for eleven reasons. Some clear by
themselves, for example when there is nothing new. Others already have their own alert, like the emergency stop. Five are
left that only I can remove: there is no model, the agent is not active, the task has used up its cap, there is no spending
cap, the delegation is no longer valid. Only these raise an alert, and only after one hour. In the code every reason is
classified in a table. If I add one tomorrow and forget to classify it, the program does not compile.

What does the message say? Very little. "A proposed closure is waiting for your decision", and a link. No task title, no
agent name, no question. Telegram is an external service, and a model's text can contain anything. The sentences were
written in the code, and only the number changes. If there are three closures, it is still one line: "three proposed
closures are waiting for your decision". And nothing can be approved from the message: the link leads to the dashboard, and
the decision is taken there.

Then there are the awkward cases. An agent asks a question at eleven in the evening: the night silence is on, so the alert
waits until seven. But at midnight I answer from the dashboard. At seven the alert would say something false, so it is not
sent. The system checks every waiting alert again before sending it, and the dashboard records that it was no longer needed.

The database does its part too. An alert must concern a task, a proposal or a skip that exists, in the same company, and of
the right kind. And the key is unique: the same fact cannot raise two alerts, even if the program restarts halfway through.
In the hostile text suite we added titles and questions that try to slip into the message. They never get there, because the
code that writes the message does not read them.

There is also something new on the tasks page. The link in the alert must lead to where the thing can be seen, and open
questions had no place of their own. Now there is a mark, "Unanswered questions", and a filter. The same function that
decides the alert decides them, so they cannot say two different things.

Some choices are still to be confirmed. One hour before reporting a stopped heartbeat is a proposed value. And there is an
open point I would rather mention. When the spending cap is used up, the heartbeat stops without this alert, because it
restarts by itself the next day or month. But the same reason also covers a case that does not clear: a call that costs more
than the cap for a single call. There the task can stay still in silence, and it will have to be told apart.

So from today the agents can work while I do something else. When they need a decision from me, they tell me. With a
sentence, a number, and nothing more.
