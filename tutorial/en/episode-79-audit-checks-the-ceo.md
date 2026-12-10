# Episode 79 — The audit that checks the CEO

Expected length: about 10 minutes.

## Goal

By the end of the episode every CEO report has a cross-check made by code: which numbers in the text are in the data that
was sent, and where; which are not; whether the saved data is intact; and whether the day's counts agree with the audit
trail. A new gate evidence makes the Go/No-Go item "Audit able to verify the CEO's claims" measurable; until now it was
"not measured".

## Optimized prompts

### Prompt 1 — Cross-check of CEO reports, evidence and page

Origin: the baseline's acceptance checklist, section 28 ("audit able to verify the CEO's claims"), left "not measured" in
episode 74; rules 1, 9 and 11 (no LLM decides, the CEO is an observer, no agent is the only check on its own work);
owner's choice of 10/12/2026, "Audit that checks the CEO".

> CEO reports (`ceo.*` in `AGENT_REPORT_TASK_KEYS`) save the data sent, its hash and the answer. Almost all have
> deterministic checks in `output_checks`; the morning briefing does not. Nothing compares the data sent with an
> independent source.
>
> 1. **Pure cross-check**, computed on read and never saved, for every completed CEO report:
>    - **Integrity:** the hash recomputed on the saved data equals the saved one.
>    - **Numbers:** for each number cited in the texts, where it is in the data, or "not found". The shared
>      `INVENTED_NUMBER` rule applies and is not loosened.
>    - **Actions:** sentences in which the CEO claims to have done or decided something, with the existing checks.
>
>    The briefing thus gets the same checks as the others, including for reports already saved. A number that is found
>    does not prove the sentence true: the texts say so.
> 2. **Comparison with the audit trail** for the evening report: the day's counts that the append-only audit can rebuild
>    at the instant of the data (consents requested, approved, rejected, revoked, expired, consumed) are counted again
>    from `audit_events`, not from the table they came from. Outcome per item: matches, differs, or cannot be rebuilt,
>    with the reason. What the audit does not record is not guessed.
> 3. **System evidence `CEO_CLAIMS_CHECKED`** in gate G4, on CEO reports completed in the last 30 days (proposed value).
>    - No reports ⇒ not assessable.
>    - A report with a discrepancy that the owner has not judged "rework" or "rejected" ⇒ not met.
>    - Otherwise met.
>
>    Facts are counts only. The checklist item is tied to this evidence; signed records stay readable.
> 4. **API and interface.** The cross-check in `/rapporti/{id}` for a CEO report, and a `/rapporti/riscontri` page with
>    the reports in the window, open discrepancies first. The evidence links there. Model text is always plain text; no
>    verdict words. Demo in `/anteprima-stile`, checked at 375 px.
> 5. **Tests**, pure and on real PostgreSQL: invented number in the briefing, altered data, claimed action, count that
>    differs from the audit, event on the Rome day boundary and across the clock change, data of earlier versions,
>    another company, a verdict that closes a discrepancy. No migration, no call to a model or a service.

## Outline

- **0:00 – 1:30** The CEO writes a report: who checks what it says?
- **1:30 – 3:30** The cross-check: intact data, numbers with the place they come from, claimed actions.
- **3:30 – 4:30** The morning briefing, the only CEO report still without checks.
- **4:30 – 6:30** The evening report counted again from the audit, and what the audit cannot rebuild.
- **6:30 – 8:00** The evidence in gate G4, and the discrepancy only the owner can close.
- **8:00 – 10:00** The report page, the cross-checks page and the limits.

## Full script

The CEO of Iconweave OS is a model that reads data and writes reports. It decides nothing and starts nothing. But the
owner reads those reports and forms a picture of the day from them. The baseline asks for an audit able to verify the
CEO's claims. In the Go/No-Go dossier that item said "not measured". Today we measure it.

The check is made by code. Asking another model whether the first one told the truth would only move the problem.

For every report we keep three things: the data sent, its hash and the answer. The cross-check starts from the hash. It
recomputes it on the saved data and compares it with the original. If it differs, the data has changed and the report has
a discrepancy.

Then the numbers. For each number written in the text, the code looks for the place in the data where it appears, and
shows it. If it is not there, it says so. Sometimes a number is only the length of a list, "three priorities" for
example: that is stated too.

Finally, the actions. The CEO is an observer. If it writes "I approved the request", it claims something it cannot have
done.

Almost all CEO reports already had similar checks. One did not: the morning briefing, the first one read every day. The
cross-check is computed when the page opens and is not saved. That is why it also covers briefings already written, with
no migration.

So far we have compared the text with the data sent. But was the data right? For the evening report we go one step
further. The day's consents, requested, approved, rejected, revoked, expired and consumed, are counted from the consents
table. The cross-check counts them again from another source, the audit trail, which can only be added to.

One detail needs care. The instant of the data comes from the application's clock, the events from the database's. An
event a few seconds from the boundary could fall on either side. In that case the page says neither "matches" nor
"differs": it says "cannot be rebuilt", and explains why. The proposed margin is ten seconds.

The same goes for what the audit does not record, such as closed deadlines or model spending. We could read the same
table again and find the same number, but that would not be an independent check. So we leave it as not rebuildable.

The result becomes an evidence of gate G4. It looks at the CEO reports of the last thirty days, a proposed window. With
no reports it is not assessable. With an open discrepancy it is not met. A report that cannot be read counts as open too.

How is a discrepancy closed? By the owner's verdict. If the latest verdict is "rework" or "rejected", the owner has seen
the problem and that report does not count. If the report was accepted, or nobody judged it, the discrepancy stays open.

In the interface the cross-check is on the page of every CEO report. A new page, "Riscontri del CEO", collects those in
the window, open discrepancies first.

One limit must be stated clearly, and the page states it. Finding a number in the data does not prove the sentence true.
The CEO can take a correct number and use it in the wrong place. A small number, like two, is found almost everywhere. The
cross-check catches what certainly does not add up, and shows where to look for the rest. Reading and judging remain the
owner's job.
