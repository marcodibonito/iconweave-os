# Episode 105 — The CEO asks to pay

Expected length: about 10 minutes.

## Goal

By the end of the episode the code discards, with the reason, the CEO's proposals that ask for an action only the owner may
take, that contain a redacted value or that repeat a task already open. Proposals already waiting say so in words, so the
owner knows what to reject.

## Optimised prompts

### Prompt 1 — Clean CEO proposals

Origin: the owner's request ("Clean CEO proposals", 22/12/2026), after reading the real proposals in the database. Of the
CEO's four proposals of 30/11 and 10/12, one asks to "start the payment" and to "send the payment", one to "start the
payment procedure"; one has "[importo omesso]" in its title, the placeholder the system uses to strip amounts before sending
them to the model; two are about the same late payment. Baseline sections 6 and 16, rules 1, 2, 9 and 11. Before the CEO
is given a delegation (level B), its proposals must be clean.

```text
The CEO's task proposals (`ceo.task_planning`, and the subtasks it proposes in the update of one of its tasks) are today
discarded only for an exact duplicate title, an unknown reference, failed checks, an inactive agent or the cap. Add three
deterministic checks, no model:

1. Owner-only action: the title, description or reason asks to carry out an L3 action (pay, start or order a payment or a
   transfer, sign or cancel a contract, issue an invoice or send it to SDI, file an F24, answer a PEC, turn a client down).
   Checking, preparing, verifying or clarifying is fine; negated phrases ("without paying") do not count. Discard reason
   `OWNER_ONLY_ACTION`.
2. Redacted value: a text contains a `redactForModel` placeholder ("[importo omesso]", "[indirizzo omesso]", "[numero
   omesso]") or an empty or similar square bracket. Reason `REDACTED_TEXT`.
3. Similar task: same agent and a title very close to an unfinished task or to an earlier proposal in the same answer, with
   a rule on significant words and a proposed threshold. Reason `SIMILAR_TASK`.

The rules are pure, in a core module, with a fixed order of reasons and tests on real and hostile examples (negations,
capitals, accents). They apply before the delegation: a discarded proposal uses neither the delegation nor the cap. A
migration widens the reasons allowed in the database. The CEO's instructions state the three rules. Proposals already
waiting do not change by themselves: the task list and the task page say in words what is wrong with them, and the owner
decides. In a report's proposal outcomes the new reasons are in words. Demo in `/anteprima-stile`.
```

## Outline

- **0:00 – 1:30** The CEO asks to pay.
- **1:30 – 3:00** Why telling it is not enough.
- **3:00 – 5:00** What "doing" means, and what "preparing" means.
- **5:00 – 6:30** The copied placeholder.
- **6:30 – 8:00** Two tasks in different words.
- **8:00 – 10:00** Before the delegation, and the proposals already waiting.

## Full text

Yesterday I asked myself how far the agents' autonomy has come. To go up one step, the CEO would open by itself the tasks it
proposes. So I went and read what it proposes.

Four proposals. One says: "Confirm and start the late payment to suppliers". The description ends with "proceed to send the
payment". Another talks about "starting the payment procedure". There it is: the CEO asks to pay.

And paying, in this system, is an L3 action: only the owner does it, always. An agent can prepare, check, verify. It cannot
pay.

No harm done, because those proposals were never accepted. But imagine the CEO allowed to open its own tasks. A task "start
the payment" given to the CFO would pay nothing, but it would be the wrong work from its very title.

I could write it in the instructions, and I did. But instructions are read by a model, and a model sometimes does not
follow them. So the rule holds in the code too: before a proposal becomes a task, the code reads it, and if it asks to pay,
sign or cancel a contract, issue an invoice, file an F24, answer a PEC or turn a client down, it discards it and says why.

The hard part is the difference between doing and preparing. "Prepare the transfer" is fine. "Check whether the client has
paid" is fine. "Check and pay the supplier" is not: the first half is fine, the second is not. The rule looks at each part of
the sentence on its own, and negated phrases, like "without paying", do not count. When I had to choose, I chose precision:
a good proposal thrown away by mistake is harm too.

Second finding, almost funny. One proposal has "[importo omesso]", "amount omitted", in its title. It is the placeholder the
system puts in place of amounts before sending texts to the model. The model copied it word for word. A task with a missing
value cannot be read, so this is discarded too.

Third: two proposals about the same late payment, in different words. "Check and manage" on one side, "Confirm and start"
on the other. The duplicate check only looked at identical titles. Now it removes the words that do not say what the task is
about, check, manage, start, and compares what is left. If it is too close, and for the same agent, the proposal is
discarded.

The order matters: these rules come before the delegation. A discarded proposal does not use the delegation and does not
use up the day's proposal cap. They also apply to the subtasks the CEO proposes inside one of its tasks.

And the proposals already there, waiting? I do not touch them. The code does not decide for me. But now the task page tells
me: this one asks to start a payment, this one has a redacted value, this one looks like a task already open. Then I decide.
