# Episode 43 — Small fixes

Planned length: about 10 minutes.

## Goal

By the end of the episode four points left open by earlier episodes are closed:
- the "Serious errors" labels wrap and no longer widen the page on a phone;
- the dot next to each offer version is aligned with its line;
- the worker tells the truth at startup about who uses the models;
- Telegram warns the owner when a model override is about to expire.

## Optimized prompts

### Prompt 1 — Four fixes left open

Origin: owner's request of 21/11/2026 ("Ok, let's go on", chose "Small fixes"). The points come from the checks of
episodes 39–42 and from "Left for the second block" in episode 26 (Telegram warning for an override about to expire).
The detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Fix four points left open. No real calls, no real sending.

1. Long labels in the report checks ("Serious errors: …") do not wrap: on a phone they widen the page beyond the screen.
   Make them wrap without changing how short labels look. A test checks the rule.
2. The dot next to each offer version sits higher than the "v2 · amount" line and looks like a leftover list marker.
   Align it with the middle of the first line, at every width.
3. At startup the worker still says that no job uses the models. That is no longer true: fix the sentence and its tests.
4. Telegram warning for model overrides about to expire:
   - one warning per override when it has 7 days or fewer left, that is when it can be renewed;
   - fixed text, with counts only and the link to the overrides page;
   - a new notification group that can be turned off;
   - night-time silence like the other warnings;
   - never the override's reason or the model's name.
   New migration for the kind, the group and the key; the rest like the spending notifications.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · After many new features, an episode to settle the loose ends.
- **1:00–3:00** · The phone: a label that does not wrap widens the whole page. The fix and the test.
- **3:00–4:00** · The version dot: a detail, but it looked like a mistake.
- **4:00–5:00** · The worker must tell the truth at startup too.
- **5:00–8:30** · The Telegram warning for an expiring override: when it goes out, what it says and what it does not
  say.
- **8:30–10:00** · In the browser: phone, versions, notification preferences.

## Full script

In the last episodes we added many features. Each time, during the checks, some detail was left behind. Today we close
them.

The first one shows on a phone. Some of the code's checks show a long label, for example "Serious errors: invented
numbers, claimed actions". The label did not wrap and widened the whole page beyond the screen. Now it wraps, and a test
checks that it stays that way.

The second is small but noticeable. Next to each offer version there is a dot, which sat higher than the version
number. It looked like a forgotten list marker. Now it is aligned with its line.

The third concerns the worker. At startup it said that no job used the models yet. That was true at the beginning, not
today: reports, qualifications, estimates and opinions use them. A system that tells the truth must do so in its service
messages too.

The fourth is the most substantial. An override lets an agent use a model that the data would normally not allow. It
lasts thirty days and can only be renewed in the last week. Until now, if the owner did not think of it, the override
expired and the task stopped. From today Telegram warns them when seven days are left. The message is fixed: how many
overrides are about to expire and the link to the page. It does not say the reason or the model, because Telegram only
notifies. The warning has its own group, which can be turned off, and it respects the night-time silence.

In the browser we check the phone, the offer versions and the new group in the notification preferences.
