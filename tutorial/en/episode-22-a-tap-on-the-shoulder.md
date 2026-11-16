# Episode 22 — A tap on the shoulder

Planned length: about 10 minutes.

## Goal

By the end of the episode the system notifies the owner on Telegram when something is waiting for them, without
saying what and without taking orders: a notice, a link, and nothing else.

## Optimized prompts

### Prompt 1 — Notifying without telling and without obeying

Origin: owner's request ("go ahead with the Telegram notification"), optimized with sections 12 and 15 of the
baseline, rules 3, 5, 7, 8 and 12 of `CLAUDE.md` and the owner's three answers on events, content and timing. Run by
an agent on the Opus 5.5 model.

```text
Build Telegram notifications to the owner: provider, database, worker and API.

Context: the system has things waiting for the owner, and today they find out only by opening the dashboard: consent
requests, actions with an uncertain outcome, connections that fail. The notification operation is already in the
operations registry, and the agent that runs it exists, with no permissions. The rule has been written since day one:
Telegram notifies and nothing else.

Decisions already made:
- Four kinds of notice: a consent request waiting; an action with an uncertain outcome, and again if it still is
  after 24 hours; a connection failing, or the emergency stop turned on or off; a morning summary.
- The message only says something is there and where to look: fixed sentences, counts, a link to the dashboard.
  Never a name, an amount, an address, a subject, a text.
- Right away, grouping what arrives within a few minutes. From 9 pm to 7 am, Rome time, everything waits and leaves
  in a single message in the morning. The emergency stop always leaves.
- The bot does not listen: no command, no reply, no received message is read, except once, during setup, to learn
  which conversation to write to.
- Every send is an action of the notifications agent, evaluated by the Governor and carried by the Tool Gateway. With
  the emergency stop on, it is the only one that goes through.
- Nobody is notified twice for the same thing. A send with an uncertain outcome is not repeated, and does not itself
  become a reason for a notice.
- The bot token is a secret: only the worker reads it.

What to do:
1. The Telegram provider behind the Tool Gateway and the setup command.
2. The pure rules: which notices come from which state, the texts, the night silence, the grouping.
3. The database: the notices with their key, their status, the owner's preferences.
4. The worker: the periodic check that generates notices, the sending, the summary.
5. API: connection status, preferences, list of notices, a test notice.

Constraints: tests before code; no call to the real service; the Governor is never mocked; no domain data in the
texts; do not touch the interface.

Verification: typecheck, build, tests and database tests; the list of what remains to be tried on the real bot.
```

### Prompt 2 — The notifications page

Origin: task derived from the same owner's request and from `docs/design/stile-dashboard.md`, after the delivery of
Prompt 1. Run by an agent on the Opus 5.5 model.

```text
Build the notifications page: connection status, preferences, what was sent and what was not.

Context: the API says whether Telegram is configured, whether the notifications agent has the permission, which
notices have matured and what became of them, and accepts the preferences and a test notice. The page sends nothing
by itself.

Decisions already made:
- A sub-page of Settings, next to the other governance pages.
- The status stated honestly, one step at a time: bot not configured, permission missing, public address missing, to
  be reconfigured, ready. For each missing step, what the owner has to do. Never a value of the token or the chat.
- The preferences: which of the four kinds of notice, the quiet hours, the summary time. They are saved against the
  version the page showed.
- "Send a test notification", disabled when it cannot work, with the reason.
- The list of notices with the status in words: waiting, silent until morning, sent, uncertain outcome, not sent and
  why, no longer needed.
- The page explains what Telegram does not do: nothing is approved, nothing is commanded, the bot does not read.
- A notice with an uncertain outcome links to its ledger row, where it is closed by hand.

What to do:
1. The page with status, preferences, test and list.
2. The labels for the new connection in the governance pages and in the connections status.
3. On Home, only if something is wrong with notifications.

Constraints: no derived status in the interface; existing style and components; readable on a phone and from the
keyboard; do not touch the API, the worker or the database.

Verification: typecheck, build and tests; in the browser with the fake service: test sent, night silence, missing
permission, bot to be reconfigured, uncertain outcome.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Approvals with a request waiting for hours | The system waits for me, and I do not know |
| 0:50–2:10 | The rule written on day one: Telegram notifies and nothing else | The handiest channel is also the least trusted |
| 2:10–3:30 | The three questions: which events, how much to say, when | A Telegram message leaves the system |
| 3:30–5:00 | Prompt 1: fixed sentences, counts only, the bot that does not listen | Notifying without telling, notifying without obeying |
| 5:00–6:20 | Never twice, and never a loop | An uncertain notification cannot generate a notification |
| 6:20–7:30 | The review: the looser permission, the missing signals | Two small things, sent back |
| 7:30–9:10 | Prompt 2: the page, the steps, the test, the silence, the blocked bot | The status said one step at a time |
| 9:10–10:00 | What is not tested: the real bot | Four steps of mine to switch it on |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. This consent request has been here since this morning. The system prepared an email, stopped as it
should, and waits. I did not know, because to find out I have to open the dashboard. A system that waits for my yes
must also be able to tap me on the shoulder.

**An old rule (0:50–2:10)**

In the rules file, since day one, there is a sentence: Telegram notifies and nothing else, no command that approves.

It has been there since before a line of code existed, and the reason is simple. A phone gets lost, a chat is read
over a shoulder, a message is forwarded. If I could approve from Telegram, anyone holding my phone could send an
email in my name. So Telegram tells me something is there. To decide I have to log in, with both factors.

**Three questions (2:10–3:30)**

Which events? All four: a consent request, an action with an uncertain outcome, a failing connection, and a morning
summary. How much should the message say? The minimum: that something is there, and where. No names, no amounts.
When? Right away, but not at night.

The second is the one that matters. A Telegram message leaves my system and passes through someone else's. "A
consent request is waiting for you" tells nobody anything. "Email to Mario Rossi, subject: reminder" tells too much.

**Without telling, without obeying (3:30–5:00)**

In the prompt the texts are not left to chance: they are fixed sentences, with only a number inside. And a test
guarantees it: it fills the database with names and subjects written on purpose to slip in where they should not, and
checks that none shows up in any message.

And then: the bot does not listen. It has no commands, it does not reply, it does not read what I write to it. Only
once, during setup, it looks at which conversation it must write to. Then it stops.

Every message is an action like the others: the Governor evaluates it, the Tool Gateway carries it, it stays in the
ledger. With one peculiarity planned from the start: when I press the emergency stop and everything halts, the
notification is the only thing that can still leave. To tell me everything has halted.

**Never twice, never a loop (5:00–6:20)**

Two traps. The first: notifying me ten times about the same request. Each notice has a key, and the check that
generates them runs every minute without ever repeating itself.

The second is subtler. If a send to Telegram ends with an uncertain outcome, it becomes an action to clear up. And
actions to clear up generate a notice. Which is a send to Telegram. The assistant saw it before writing a line: an
uncertain notification is not repeated and does not itself generate a notification.

**The review (6:20–7:30)**

On delivery, two things were sent back. The notifications agent's permission had to be granted without naming a
resource: looser than all the others. Now it has its own, like mail and calendar.

And the morning summary lacked the dashboard signals, which I had asked for. They were missing for an honest reason:
the calculation lived somewhere the worker cannot reach. It was moved, without changing a comma: the dashboard tests
passed unchanged.

**The page (7:30–9:10)**

The notifications page states the status one step at a time. Bot configured: done, missing, or not yet known.
Permission: missing, and here is which one to grant. Address for links: missing, messages leave without one.

I press "Send a test notification". Leaving, then sent. I set the silence to now: the next notice says "silent
until", with the time. I pretend I blocked the bot: the page turns red, "the bot must be reconfigured", and the Home
page says so too.

**Closing (9:10–10:00)**

All of this with a fake Telegram. Not one message has gone through the real bot. To switch it on four steps of mine
are needed: create the bot, run a command in my terminal, restart the worker, grant the permission.

One limit to state: the links lead to the dashboard, which today runs on my computer. From the phone, away from
home, they do not open. That is the next problem, and it is not a code problem. See you next time.
