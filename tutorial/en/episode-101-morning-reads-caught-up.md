# Episode 101 — Six in the morning never came

Expected length: about 10 minutes.

## Goal

By the end of the episode the automatic reads of Fatture in Cloud, mail and calendar start even if the computer was asleep at the
planned time, and the pages say when the data they show is old.

## Optimised prompts

### Prompt 1 — Morning reads caught up

Origin: state observed in the database on 19 December 2026 (no scheduled read of Fatture in Cloud or mail in thirty days, invoices
stuck at 9 December); open point of episode 100; baseline, sections 13 and 22; owner's choice of 19 December 2026, "Morning reads
caught up".

> The reads at six, half past six and a quarter past seven only start if the computer is awake in that very minute. It never
> happened. Nobody reported it, and meanwhile the accounts, the dashboard and the reminders used ten-day-old invoices.
>
> 1. **The turn stays due**: for each service the latest planned time counts. If there has been no successful read since then, a
>    manual one included, it starts at the worker's first round. One turn only, never one per missed day. The times stay as
>    configured.
> 2. **The network on waking up**: a computer that has just woken up is often not connected yet. After a passing error it tries
>    again, at most three attempts per turn, a quarter of an hour apart. A refused permission is not retried: it waits for the owner.
> 3. **The order**: the calendar waits for the invoice import, which may create new deadlines.
> 4. **The data says how old it is**: when the last successful read is more than two days old (proposed value), the pages that use
>    that data say so at the top, with the date and a link to refresh it. Above all for reminders: you do not write to a client who
>    may already have paid. The notice blocks nothing.
> 5. No extra Telegram notices, no new writes, no model.

## Outline

- **0:00 – 1:30** Thirty days, zero automatic reads.
- **1:30 – 3:00** A time is not enough: the computer must be awake in that minute.
- **3:00 – 4:30** The turn stays due, and invoices come first.
- **4:30 – 6:30** Awake yes, connected not yet.
- **6:30 – 8:30** The data says how old it is.
- **8:30 – 10:00** The hour that happens twice, and the limits.

## Full text

In the last episode I found out that the automatic backup would never have started, because at three in the morning my laptop is
asleep. And a doubt came to me. What else was supposed to start by itself in the morning?

I looked in the database. Every day at six the program should read the invoices from Fatture in Cloud. At half past six the mail. At a
quarter past seven the calendar. In the last thirty days, the automatic invoice reads were zero. The mail ones, zero. The calendar
started once, and its permission had expired.

The invoices were there, because now and then I pressed the button myself. The last time, ten days earlier. Meanwhile I was looking at
the accounts, the dashboard, the list of clients to remind. All correct, all exact to the cent, and all stuck ten days back. Without a
single page saying so.

This is the kind of mistake that worries me most. Not a red message: a number that looks fine.

The fix for the times is the same as for the backup. The program no longer waits for the exact minute. Every minute it asks: what is
the latest planned time? Has there been a successful read since then? If not, it does it now. One, even if ten days were missed. And if
I already did it by hand, mine is fine.

There is an order. New invoices bring new deadlines, and deadlines go on the calendar. So invoices first, then the calendar. But if the
invoices fail, the calendar does not wait for them forever.

Then there is a problem I did not have with the backup. The backup does not use the network. These reads do. And when I open the
laptop, for a few seconds the network is not there yet. The program is very fast: it wakes up, tries, fails, and the turn would be lost
once more.

So it tries again. After a quarter of an hour, and at most three times. But only if the error is one that passes by itself. If Google
says the permission is no longer valid, trying again is useless: I have to renew it. And the notices: three attempts must not become
three messages on my phone. Only one arrives, if they all go wrong.

Now the part I care about most. If the last successful read is more than two days old, the page says so. At the top, with the date.
"Invoices last read on 9 December, ten days ago." And it says what that means. In the accounts: receivables and payables do not count
what happened since. In the reminders: some clients may already have paid. It repeats it in the confirmation, before I prepare the
email. Because writing "we have no record of your payment" to someone who paid on Monday is not a software mistake. It is embarrassing.

It does not stop me. It tells me, and I decide.

A curiosity. The library that reads the times does not see the clock change the same way looking forward and looking back. On the last
Sunday of October half past two comes twice. Going forward it counts one, going back it could count the other: and I would have had two
reads in the same night. The tests found it before I did.

The limits are the same as last time. With the computer switched off, nothing starts. Two days is a measure I chose, and I may change
it. And as long as the program lives on a laptop, these are workarounds for a simple thing: a server that does not sleep. We will get
there.
