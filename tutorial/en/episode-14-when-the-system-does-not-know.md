# Episode 14 — When the system does not know

Planned length: about 10 minutes.

## Goal

By the end of the episode an action left in an uncertain state has a way out: the owner restarts the check with the
provider and, if that is not enough, closes the case by hand with written proof.

## Optimized prompts

### Prompt 1 — The owner's reconciliation

Origin: owner's request ("go ahead with the owner's manual reconciliation"), optimized with sections 13–15 of the
baseline, rules 4 and 7 of `CLAUDE.md` and the owner's three answers on order, declarable outcomes and proof. Run by
an agent on the Opus 5.5 model.

```text
Give the owner a way to close an action left in an uncertain state.

Context: when a call to an external service does not return a certain outcome, the action stays "uncertain" in the
ledger and nothing retries it: that is the rule that prevents a double effect. Today it leaves that state only if the
worker, during its own job, finds the proof with the provider by itself. The owner sees it in the ledger but can do
nothing. Read `CLAUDE.md` (rules 4, 5, 7, 10) and section 14 of the baseline before starting.

Decisions already made:
- Automatic check first: the owner restarts it from the dashboard. The worker runs it, because only the worker has the
  providers and the credentials; the API queues it.
- Closing by hand opens only if the last check did not conclude or the provider cannot verify.
- By hand you can declare "happened" or "did not happen". A description of what was checked and where is always
  required; for "happened" the reference of the effect at the service; for "did not happen" how a second effect is
  avoided.
- Whatever the outcome, the same logical action is never executed again. No new key to get around the block.
- Only the owner decides, from the session. Every step stays in the audit with who, when and the proof.
- An action uncertain for more than 24 hours is flagged.

What to do:
1. Worker: the job that checks one ledger row, repeatable, recording the outcome even when it does not conclude or
   the provider cannot verify.
2. API: starting the check; closing by hand with the proof; what is allowed for each row; the count of uncertain
   actions and of those beyond 24 hours.
3. After a manual close the features that depend on that action resume correctly: the calendar sync for that deadline
   and a linked consumed consent.
4. Interface: in the action detail the two commands with explanations, the proof form with confirmation, the history
   of checks; in the ledger and on Home the uncertain actions highlighted, with those beyond 24 hours set apart.

Constraints: tests before code, with IDs T05, T06 and T16 from the catalogue; the Governor is never mocked; fake
providers only; ledger transitions stay the ones enforced in the database; the written proof is data and is shown as
plain text.

Verification: typecheck, build, tests and database tests; try the full round in the browser. Report the real outcome
and what is not covered.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Title, an "uncertain" action in the ledger, stuck | The system knows it does not know, and that is good |
| 0:50–2:10 | Why there is no retry: the double effect | Better stopped than twice |
| 2:10–3:30 | The three questions and answers | Machine first, then the human, always with proof |
| 3:30–5:00 | Prompt 1: who can verify, who queues, who decides | Credentials live only in the worker |
| 5:00–6:30 | In the browser: "Close by hand" off, the check, "not verifiable" | Closing by hand has to be earned |
| 6:30–8:00 | The proof form: happened with a reference, did not happen with a strategy | A declaration stays on record |
| 8:00–9:00 | The case where the check finds the proof by itself; the 24 hours | The good case asks for nothing |
| 9:00–10:00 | What stays open | A declaration is not proof from the provider |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. Look at this ledger row: status "uncertain". The system called an external service and got no
answer. Did the effect happen? It does not know. And the right thing it does is say so, and stop. Today we build the
way out.

**Why there is no retry (0:50–2:10)**

The temptation is to retry. But think of an email to a customer: if the first one left and the answer got lost,
retrying means sending it twice. That is why the rule, since episode seven, is that an uncertain outcome blocks. No
retry, and no new key to get around the block. You look for proof.

Until now only the worker could find the proof, by itself. I saw the row and could do nothing.

**Three questions (2:10–3:30)**

Three decisions. In what order? The automatic check first, then by hand: I do not want to declare what the system
can check. Can I also declare that the effect did not happen? Yes, but that is the dangerous declaration: if I am
wrong, the system may do the thing again. So proof and confirmation. And what do I write in the proof? What I checked
and where; if it happened, the reference at the service; if it did not, how I avoid the duplicate.

**Who does what (3:30–5:00)**

The prompt has an architecture detail that matters. Who checks with the provider? The worker, because only the worker
has the credentials. The API does not have them and must not. So the button in the dashboard does not check: it
queues. The worker checks and writes the outcome, always, even when the outcome is "I concluded nothing".

And that written outcome is what opens closing by hand.

**Closing has to be earned (5:00–6:30)**

I open the detail of an uncertain action. "Close by hand" is not there: the page says the check comes first. I press
"Check with the provider". Queued. A few seconds later: "not verifiable", this provider cannot check. Only now does
the form appear.

**A declaration stays on record (6:30–8:00)**

I choose "happened" and submit with empty fields: two errors, next to the fields. I write what I checked and the
reference of the event. Confirm. The row is completed, and below it is my proof, with my name and the time, shown as
text.

On another row I choose "did not happen". The fields change: now it asks how I avoid a second effect. And the
confirmation reminds me. In both cases that action will never be executed again.

**The good case (8:00–9:00)**

Third row: I press check and the provider answers that the event is there. The row goes to completed by itself, with
the service's proof. No form: when the machine knows, the human declares nothing.

And on Home, uncertain actions have their own number. Those stuck for more than a day are in red.

**Closing (9:00–10:00)**

What stays open. Closing as "did not happen" is my declaration, not proof from the provider: it is written in the
decision log, and it will go into the gate report. Today only the calendar can verify. And for actions stuck for a
day no notice arrives outside the dashboard yet.

In my ledger, today, there are no uncertain actions at all. It is a feature I hope to use rarely. See you soon.
