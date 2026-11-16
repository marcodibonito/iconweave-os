# Episode 22 — A tap on the shoulder

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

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
