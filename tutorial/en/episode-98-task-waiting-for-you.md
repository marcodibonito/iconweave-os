# Episode 98 — The same five questions

Expected length: about 10 minutes.

## Goal

By the end of the episode an agent that asked the owner questions waits for the answer instead of repeating itself. The owner
answers question by question in a single form, and the heartbeat resumes at the next round.

## Optimised prompts

### Prompt 1 — The task waiting for you

Origin: behaviour observed in real use (task "Analisi di mercato Banqueting": the same five questions in the updates of 12, 14,
15 and 18 December 2026, no answer, deadline passed on 1 December); baseline, sections 6, 16 and 26; rules 1, 3, 9 and 11;
owner's choice of 18 December 2026, "The task waiting for you".

> An agent asks five questions. Nobody answers. The heartbeat asks for another update and the agent repeats the same five
> questions: the model works, the log grows and the task does not move.
>
> 1. **The heartbeat waits**: with open questions (the rule that already drives the badge and the alert) the round skips the task
>    with its own reason, even after 24 hours. Only an owner's message or a change to the task restarts it. An update requested
>    by hand is always allowed. No extra alert: the one about questions already exists.
> 2. **Answer question by question**: at the top of the task, a box with the questions of the latest update and one field each;
>    one filled field is enough. The server rereads the questions from the saved report, never from the form. The result is a
>    single message, composed by code, which also says which questions were left unanswered.
> 3. **The answer arrives whole**: in the data sent to the agent, answers are not lost to a length cut, and the task is due at
>    the next round, within every other brake.
> 4. **Say it where people look**: a row in Home and a signal in Team for tasks with open questions; a badge, a filter and a row
>    for active tasks past their deadline, with a link to change the date.
> 5. The text of the questions stays data: plain text, never in Telegram, no decision taken by reading it.

## Outline

- **0:00 – 1:30** Four updates, the same five questions.
- **1:30 – 3:00** Why the agent repeated itself: twenty-four hours and off again.
- **3:00 – 4:30** Waiting is a decision made by code.
- **4:30 – 6:30** Answering question by question.
- **6:30 – 8:00** The answer cut at eight hundred characters.
- **8:00 – 9:00** The deadline that had passed, and where it shows.
- **9:00 – 10:00** The limits.

## Full text

I gave the research agent a market analysis. It worked on it, then asked me five questions. Which sources to use, which
customers to look at, whether to include competitors. Sensible questions.

I did not answer. Two days later it asked me again. The same ones. Then the next day. Then once more. Four updates, the same
five questions.

It is not the model's fault. It is our heartbeat, the part that sends agents back to work. It had a rule: if nothing has
changed, wait twenty-four hours. After that, ask anyway. But if the agent is waiting for me, asking again is useless. The model
receives the same information and gives the same answer.

So now the heartbeat stops. If the latest update asks questions and I have not answered, it skips the task. Not for a day: until
I do something. It resumes if I write a message or change the task. And if I want an update right away, I can always ask for one
by hand.

Code takes this decision, by counting. It does not read the questions or try to understand them. It only checks that there are
some, and that nobody has answered.

Stopping is not enough, though. Answering has to be easy. At the top of the task there is now a box with the questions, and a
field under each one. I can answer all of them, or just one. The program puts together a single message, with the questions, my
answers, and a clear note where I did not answer.

A security detail. The form does not send the text of the questions to the server, only their number. The server rereads the
text from the saved report. So nobody can make me answer a question the agent never asked.

While working on this we found a problem we were not looking for. My messages reached the agent cut at eight hundred characters.
With five questions and five answers, the last ones would have disappeared. The agent would have asked again, and it would have
been right. Now the answers arrive whole. If there is too much data, the oldest updates are dropped, never the latest answer.

And when I answer, the task resumes at the next round, without waiting the full hour.

There was something else written in every update, and nobody was looking at it. The deadline had passed on the first of December.
Now Home says so, with one row for the tasks waiting for an answer and one for those past their deadline. A passed deadline
stops nothing: I decide whether to move it or close the task.

The limits. Any message I write in the task counts as an answer, even if I talk about something else, because the code does not
read the text to judge it. And we do not know yet whether the model, with the answers in hand, will really stop repeating itself.
The instructions tell it so. We will see it in the real data.
