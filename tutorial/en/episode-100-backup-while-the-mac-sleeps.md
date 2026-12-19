# Episode 100 — The backup that slept with the computer

Expected length: about 10 minutes.

## Goal

By the end of the episode a daily backup that was missed, because the computer was asleep or the worker was off, starts as soon
as the worker is back. A backup that is too old is shown and reported even when the schedule is off.

## Optimised prompts

### Prompt 1 — Catching up the missed backup and warning about an old one

Origin: state observed in the database on 19 December 2026 (last backup on 10 December, schedule never turned on, worker off
from 05:06 until the afternoon); baseline, section 23 "Availability and recovery"; owner's choice of 19 December 2026, "Backup
even if the Mac sleeps".

> The automatic backup is only valid for two hours from the chosen time. On a computer that sleeps at night that turn is always
> lost and nobody catches it up. And with the schedule off, the system never says that the last backup is old.
>
> 1. **The turn stays due** until there is a successful backup after its time, or an attempt for that turn. If the worker comes
>    back at nine, the three o'clock backup starts at nine. Only the latest turn is caught up: ten missed nights make one backup,
>    not ten. A manual backup made after the time of the turn is enough.
> 2. **The restore test follows the backup**, also when the turn is caught up. At most one a day, as today.
> 3. **No extra attempts**: a failed turn stays a failed turn, with its own notice.
> 4. **No false alarms on waking up**: if the due backup is about to start or is running, the "old backup" notice waits. A notice
>    already queued and overtaken by a new backup is not sent.
> 5. **Old backup with the schedule off**: after seven days (proposed value) the Home page, Settings and Telegram say so, once
>    per backup. Turning the schedule on is still the owner's choice.
> 6. The interface says when a backup was caught up, and that the schedule also works on a computer that sleeps.

## Outline

- **0:00 – 1:30** Nine days without a backup.
- **1:30 – 3:00** A two-hour window, at night, on a laptop.
- **3:00 – 5:00** The turn stays due, but only one.
- **5:00 – 7:00** The alarm that must not ring on waking up.
- **7:00 – 8:30** The old backup when you never turned anything on.
- **8:30 – 10:00** Twenty-eight thousand milliseconds, and the limits.

## Full text

This is episode one hundred. And I am spending it on the most boring thing there is: backups.

As always, I looked in the database first. The last backup was nine days old. The automatic backup has existed for more than thirty
episodes, and I have never turned it on. Nobody told me anything.

Then I looked closer, and found that turning it on would not have been enough. The backup started at three in the morning, with two
hours of tolerance. At five the turn was lost, and nothing caught it up. My server, for now, is a laptop. At three in the morning
it is asleep. So I would have turned the schedule on, felt safe, and not had a single backup.

For a morning report the window makes sense: a seven-thirty briefing read at four in the afternoon is useless. A late backup, on
the other hand, is very useful.

So the rule changes. The turn stays due until there is a successful backup made after its time. I open the laptop at nine, the
program wakes up, sees that the three o'clock backup is missing and makes it. Usually within a minute.

Only the latest turn, though. If I am away for ten days I do not need ten identical backups: one is made. And if I already made one
by hand after that time, that one is fine. Right after, if it is time, the restore test starts too. Because a backup you have never
tried to open is just a file.

Now the hard part: the alarm. The rule said "if the last backup is more than twenty-four hours old, warn". On waking up the last
backup is always more than twenty-four hours old. So every morning I would have received an alarm, and a minute later the backup
would have started. An alarm that rings every morning is one you stop reading after a week.

So on waking up the notice waits. But not forever. If the program has been awake for an hour and the backup has not started, then
something really is wrong, and it tells me. Awake for an hour, mind you, not running for an hour: a sleeping laptop has the program
running but frozen. The code notices because it checks every minute, and if more than five minutes pass between two checks, it was
asleep.

And if the schedule is off, like mine? Silence, until now. Now, after seven days, the Home page, Settings and Telegram tell me.
Once per backup. It does not turn itself on: that is still my choice.

While reviewing, a mistake came up that had been there from the start. The restore test page said "one minute out of a maximum of
one minute". The maximum should have been eight hours. The time was saved in seconds, and the page read it as milliseconds. The test
was right, the number shown was not. Fixed.

The limits. If the laptop is switched off, nothing starts: no rule can wake a computer that is off. If it falls asleep right in the
middle of a backup, that turn is lost and we wait for the next one. And above all, the backup is still on the same computer. If I
lose it, I lose both. That needs a copy somewhere else, and it is a decision I still have to make.

I have not yet seen this happen with a real sleeping laptop: in the tests we move the clock ourselves. Tonight I close it, and
tomorrow morning I look.
