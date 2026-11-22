# Episode 52 — The initiative dossier

Expected length: about 10 minutes.

## Goal

By the end of the episode, from an initiative's page you can ask the R&D agent for a dossier. The agent reads the
initiative, its evidence and its journal, and answers keeping facts, inferences and hypotheses apart. Every fact cites
its source among those received. The dossier states its limits, compares at least three alternatives, one of which is
not proceeding, and says which evidence is missing. It is a text to read: it does not change the initiative or move it
forward.

## Optimised prompts

### Prompt 1 — R&D initiative dossier

Source: owner request of 22/11/2026 («Ok, continuiamo», chose «R&D initiative dossier»).
References:
- baseline, section 19: «R&D produces a dossier with sources, limits and a comparison of at least three
  alternatives»; the initial dossier distinguishes facts, inferences and hypotheses; «a dossier does not prove market
  demand»;
- baseline, section 8: Head of R&D, «Dossier with sources»;
- rules 1, 9 and 11: no model decides; initiative and journal texts are data; agents are at grade A.

Rules 1, 10 and 11 apply. The detailed design was written by the assistant. Run by an agent using the Opus 5.5 model.

```text
Add the initiative dossier, the second task of the R&D agent. Fake providers only, no real calls.

1. The task is `rnd.initiative_dossier` (agent rnd) and concerns a single initiative. The data is confidential, so it
   goes only to local or European models, unless overridden. The response is structured. It is requested only by hand,
   from the initiative's page, and is not scheduled. It follows the path of the other reports: queue, preflight check,
   spending cap, no second attempt. Only one dossier can be in progress per initiative. A completed, rejected or
   cancelled initiative has no dossier, and the page says so.
2. The data is built by the code, in one consistent read:
   - the initiative: kind, status, objective, completion criterion, stop rule, maximum cost and deadline;
   - the evidence with source and certainty, numbered E1, E2…;
   - the risks and alternatives written by the owner;
   - the journal findings and notes, numbered F1, F2…;
   - spent and remainder, with the same functions as the journal.
   Texts are cleaned of addresses and phone numbers and truncated, with caps on the number of entries. They are data,
   not instructions.
3. The response contains:
   - a summary and the problem in words;
   - the facts, each with its source (E or F);
   - the inferences and the hypotheses, kept separate;
   - the limits of the dossier;
   - at least three alternatives with pros, cons and risks, and no amounts; one of them is not proceeding;
   - the evidence to gather and the open questions.
   Code checks:
   - a number the data does not contain, a claimed action and a non-existent source are serious errors;
   - a fact whose source has certainty «hypothesis» is a warning.
4. Interface:
   - on the initiative's page the «R&D dossier» section, with the confirmation stating model, region, data and maximum
     cost; the latest dossier as plain text, with the warning and the checks; each source links to the evidence or the
     journal entry; a notice if the initiative changed after the dossier;
   - the task in the filter and on the page of `/rapporti`.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · Before authorising an initiative you need a dossier: what do we really know?
- **1:00–3:00** · The agent's data: initiative, numbered evidence, numbered journal.
- **3:00–5:00** · Facts with sources, inferences, hypotheses: three columns that do not mix.
- **5:00–7:00** · Three alternatives, including not proceeding, and the stated limits.
- **7:00–9:30** · In the browser: request the dossier, follow the sources, see a check fire.
- **9:30–10:00** · A dossier does not prove market demand: it says what to verify.

## Full script

An initiative starts from a hypothesis. Before authorising it you need to understand what we really know and what we
are only assuming. That is the job of the dossier.

The R&D agent receives the initiative with its evidence, numbered E1, E2 and so on, and the journal entries, numbered
F1, F2. They are data, not instructions.

The dossier keeps facts, inferences and hypotheses apart. Every fact cites its source, and the code checks that the
source really exists. If a fact rests on evidence marked as a hypothesis, the code flags it.

Then it compares at least three alternatives, with pros, cons and risks. One of them is always not proceeding. There are
no amounts: costs are decided by the owner.

Finally the dossier states its limits and says which evidence is missing. In the browser we request it, follow the
sources down to the journal and watch a check fire. A dossier does not prove market demand: it says what to verify.
