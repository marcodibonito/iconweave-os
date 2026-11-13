# Episode 7 — The Governor and the Tool Gateway

Planned length: about 10 minutes.

## Goal

By the end of the episode there is the mandatory gateway for every action towards the outside: a controller that
decides with fixed rules whether an action may start, and a ledger that prevents running it twice. No external
service is connected yet: everything is tested with a fake provider.

## Optimized prompts

### Prompt 1 — Governor, action ledger and Tool Gateway

Origin: task derived from step 4 of the development order in `CLAUDE.md` and from sections 11–14 and 27 of the
baseline. Run by an agent on the Opus 5.5 model; design decisions are made beforehand and stated in the prompt.

```text
Build the Governor, the external action ledger and the Tool Gateway, in a minimal version but with the full
guarantees. No real external service: test with a simulated provider.

Context: so far everything is entered by hand and nothing leaves the system. Before connecting invoices, mail and
calendar we need the single point every external action goes through. Read `CLAUDE.md` (non-negotiable rules 1–12)
and sections 11–14 and 27 of the baseline.

Decisions already made:
- The Governor is pure, deterministic code: no AI model decides a risk level or whether an action starts.
- Every operation has a level from L0 to L3 and declares whether it reads or produces an effect. Unknown operation
  or missing mandatory attribute: denied.
- L3 is always denied to agents. L2 requires the owner's consent: until the approval engine exists, an L2 action
  stays pending and does not start.
- Without a capability for agent and operation the action is denied, even a read. Granting a capability is an act
  of the owner, with a reason; the policy is versioned and never rewritten.
- Emergency stop: while it is on, the Governor denies everything except the notification.
- Every action with an effect goes through the ledger: one key per logical action, one execution. Same key with
  different content: conflict. Uncertain outcome: UNKNOWN state, no automatic retry.
- No open database transaction during the external call.
- Every refusal is recorded.

What to do:
1. The Governor as a pure package, with its tests without a database.
2. The tables for agents, policy versions, action ledger, audit events and emergency stop.
3. The Tool Gateway with the provider interface and a simulated provider that can fail, time out or answer twice.
4. The owner's routes: stop and resume, read and change the policy, read the audit.
5. The tests from the baseline catalog: T01, T03, T04, T05, T06, T07 and the emergency stop.

Constraints: tests before code; concurrency tests on real PostgreSQL; do not touch the interface.

Verification: typecheck, build, tests and database tests; report the real outcome and every choice made on your own.
```

### Prompt 2 — The governance page and the automated checks

Origin: task derived from section 25 of the baseline (Governance section of the dashboard) and from decision D02 (CI
with GitHub Actions). Run by an agent on the Opus 5.5 model.

```text
Build the page from which the owner governs the system, and add the automated checks on GitHub.

Context: Governor, action ledger and emergency stop exist in the API but have no page. The repository still lacks
the CI the documents describe.

Decisions already made:
- The emergency stop is the most important action on the page: always visible, with confirmation and a reason. The
  stop state is visible from every page.
- Granting a permission to an agent requires a reason and evidence; suspending and revoking require a reason.
- Audit and action ledger are read-only. Actions with an uncertain outcome are highlighted.
- The page clearly says that today no external service is connected.

What to do:
1. Settings page: stop state and command, agents and permissions with grant, suspend and revoke, policy version
   history, audit and action ledger with filters.
2. A notice on every page while the stop is on.
3. CI on GitHub Actions for every pull request and for main: type check, build, tests and tests on real PostgreSQL.

Constraints: do not change the API; no secrets in the CI configuration.

Verification: typecheck, build and tests; a live walk-through on a test database; the CI must be green on the pull
request.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | The pages built so far, all entered by hand | Before connecting the outside world we need a guardian |
| 1:00–3:00 | The prompt: the Governor's rules | Fixed rules, not a model that decides |
| 3:00–4:30 | The action ledger and the uncertain state | Better to stop than to do the same thing twice |
| 4:30–6:00 | The tests: two executors at once, the crash, the timeout | How to prove something happens only once |
| 6:00–7:00 | Mutation testing | Remove a check to see whether anyone notices |
| 7:00–8:30 | The governance page: permissions, history, stop | The owner sees and decides |
| 8:30–9:30 | The CI and what is still missing | Saying what is not there is part of the job |
| 9:30–10:00 | Recap and preview of episode 8 | The first real connection arrives |

## Full script

**Opening (0:00–1:00)**

Welcome back. We have customers, contracts and deadlines, and every piece of data was entered by hand. The next step
is connecting the outside world: invoices, mail, calendar. But first we need a guardian. Today we build it, and we
connect nothing yet.

**The Governor (1:00–3:00)**

The guardian is called the Governor. The most important decision is in the first line: it is pure, deterministic
code. No AI model decides whether an action is risky or whether it may start. A list of rules decides, always in the
same order.

Every operation is declared in advance, with a level. Reading invoices is level zero. Creating a calendar event is
level one. Sending an email is level two: it needs the owner's consent. A payment is level three: an agent never
executes it.

Then there are permissions. Without an explicit permission for that agent and that operation, the action is denied.
Even a read. And only the owner grants permissions, with a reason that stays on record.

Notice the consequence: right after this step, no agent can do anything. That is the right starting point.

**Only once (3:00–4:30)**

The second piece is the action ledger. It solves a boring and serious problem: systems sometimes repeat things. A
request times out, someone retries, and the customer gets two emails.

Here every action has a key. Same key, one execution. Same action with different content: conflict.

And the most delicate case: I called the external service and I do not know how it went. Did it work or not? The
system does not guess and does not retry: it marks the action as uncertain and stops, until there is proof. A
stalled action is better than a doubled one.

**The tests (4:30–6:00)**

How do you test all this without a real service? With a fake provider that, on command, fails, times out or answers
twice.

Two executors start together on the same action, fifty times in a row: always one effect. The program "crashes"
right after acting: on restart the action is uncertain, not repeated. An agent tries to raise its own permissions:
refused, and the policy is identical to before.

These tests have a name in the specification: they are the ones the project must pass before connecting any real
service.

**Removing a check (6:00–7:00)**

There is a technique the agent used that I recommend. It removed a check on purpose, for example the one forbidding
a retry of an uncertain action, and re-ran the tests. Six failed. Then it put the check back.

If you remove a protection and no test fails, that protection is not tested. In two cases something interesting
happened: with the check removed from the code, the database stopped the error. Two defenses instead of one.

**The governance page (7:00–8:30)**

All this needs a page. At the top is the emergency stop: a red button, a mandatory reason. While it is on, a banner
appears on every page.

Below are the agents and their permissions. I grant the finance agent the reading of issued invoices. Without a
reason: refused. With the reason: the policy moves to version one. I suspend it: version two. Every version stays in
the history, with who made it and why.

And there is the audit: every decision, every refusal, with the rule explained in plain words.

**What is missing (8:30–9:30)**

Two things before closing. First: the repository now has automated checks. On every proposed change the type check,
the build and all the tests start by themselves.

Second: the agent wrote a list of what is not there. The approval engine is missing, so today an email cannot be
sent. The way to close an uncertain action by hand is missing. And the page has a box that tells the user so,
instead of showing buttons that do not work.

**Closing (9:30–10:00)**

Let us recap: a guardian with fixed rules, a ledger that prevents duplicates, versioned permissions and an emergency
stop. Nothing is connected yet. In the next episode the first real service arrives, read-only: invoices. See you
soon.
