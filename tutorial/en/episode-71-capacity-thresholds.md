# Episode 71 — Capacity thresholds approved by the owner

Expected length: about 10 minutes.

## Goal

By the end of the episode the load test thresholds are no longer only "proposed": the owner approves them, one by one,
with a reason, looking at the latest report. Versions live in a file in the repository, append-only, and git keeps the
history. The test still never touches the real database: it reads the latest approved version, and the report says
which version it used, who approved it and when. With no versions, everything stays as before, with the proposed
values stated as such.

## Optimised prompts

### Prompt 1 — Approved thresholds in `docs/capacita/soglie.json`

Source: owner's choice of 3/12/2026, "Capacity thresholds", with thresholds saved in a repository file rather than in
the database; episode 67 (`PROPOSED_LOAD_THRESHOLDS`, "thresholds remain to be approved by the owner"); baseline
section 23 ("Sprint 0 defines representative load, saturation thresholds and safety margin"); rule 6 (loosening is human,
with version, reason and evidence).

> 1. **File** `docs/capacita/soglie.json`, Zod schema in `packages/contracts/src/load-test.ts`:
>    `{ formatVersion: 1, versions: [...] }`, each version with `version` in sequence from 1, `approvedAt` (ISO with
>    offset), `approvedBy` (short free text, for example "owner": never an email), a required `reason` (at most 500
>    characters), an optional `basedOnReport` (name of the report file consulted), `thresholds` with all and only the keys
>    of `LOAD_THRESHOLD_KEYS` and positive integer values within sensible per-key limits. A missing file means "no
>    version"; an unreadable or invalid file stops the test with a message in words (never a silent fallback to the
>    proposed values).
> 2. **Pure rules** in `packages/core/src/load-test-rules.ts`: thresholds in force = latest version, otherwise the
>    proposed ones; `classifyThresholdChange` says for each key whether the new threshold loosens (higher value: a slower
>    system is accepted) or tightens; versions in sequence and non-decreasing dates; the proposed values stay in the code
>    as a reference.
> 3. **Interactive command** `pnpm load:thresholds`, for the owner only, in their own terminal (like the other `*:setup`
>    commands, it refuses when standard input is not a terminal): it shows the version in force, the proposed values and,
>    if present, the latest report in `docs/capacita/` with the observed values; for each threshold it asks for the new
>    value (enter = keep the one in force, or the proposed one the first time); it asks for the reason; it shows a summary
>    with loosening and tightening in words and asks for explicit confirmation; it appends the version at the end of the
>    file with an atomic write (temporary file and rename) and never rewrites earlier versions. It does not read `.env`
>    and touches no database.
> 4. **Test and report**: `pnpm load:test` reads the file; the JSON and Markdown report says "approved thresholds,
>    version N of dd/mm/yyyy, reason …" or "proposed thresholds, not approved"; each threshold carries the value used and,
>    if different, the proposed one. The `piccolo` profile in CI uses the file's thresholds if present.
> 5. **Tests**: schema (valid, missing or extra keys, out-of-range values, versions out of sequence, dates going
>    backwards), pure rules, a write that appends without rewriting (in a temporary folder), the command refusing without a
>    terminal, the report with and without versions. No migration, no change to the test's correctness rules.

## Outline

- **0:00 – 1:00** From episode 67: "proposed, not approved" thresholds, and the full-profile report with wide margins.
- **1:00 – 2:30** Why a file in the repository and not the database: the test stays isolated, git keeps the history.
- **2:30 – 4:30** The file's shape: versions in sequence, required reason, sensible limits, no silent fallback.
- **4:30 – 7:00** The interactive command: observed values alongside, loosens or tightens, confirmation, a write that
  only appends.
- **7:00 – 8:30** The report that says which thresholds it used, with the proposed value alongside when it differs.
- **8:30 – 10:00** The tests, the command refusing without a terminal, and what is left for the owner to do.

## Full script

In episode 67 the load test compared timings with eight thresholds written in the code, and we called them by their
name: proposed, not approved. The full profile, run by the owner, showed wide margins: delivery to the Tool Gateway sits
at a hundred and fifty milliseconds against a threshold of five hundred. A threshold nobody chose says nothing. Today the
owner can approve them.

First question: where do we keep them. Every cap in the system lives in the database, versioned, and is changed from a
tab. Not here, and the owner chose this on purpose: the load test never touches the real database, not even to read, and
it is right that it stays that way. So the thresholds live in a file in the repository, `docs/capacita/soglie.json`,
next to the reports. Every change is a commit, and git keeps the history.

The file has a closed shape. A list of versions, numbered in sequence from one, each with the date and time zone, who
approved it (a short name, never an email address), a required reason and, if present, the report the owner looked at.
All eight thresholds are there, as integers within sensible limits: nobody can approve a ten-minute delivery by mistake.
And if the file is broken, the test does not silently fall back to the proposed values: it stops before even creating
the database and says why.

The file is not written by hand: there is a command, `pnpm load:thresholds`, that the owner runs in their own terminal,
like the other setup commands. If it does not find a real terminal it refuses: no script can approve thresholds on the
owner's behalf. It shows the version in force, the proposed values and those observed in the latest report, and for each
threshold asks for the new limit: enter keeps the current value. Then it asks for the reason and shows the summary,
threshold by threshold: "loosens" if the new value is higher, meaning we accept a slower system, "tightens" if it is
lower. It is rule six: loosening is a human decision, with a version and a reason. It saves only on an explicit "yes",
appends the version at the end of the file and never rewrites the earlier ones.

The load test reads the file. The report now says which thresholds it used: "approved thresholds, version two of the
fourth of December, reason…", or, until there are any, "proposed thresholds, not approved". Where the approved value
differs from the proposed one, it shows it alongside. Correctness rules do not change: a failed check still fails the
test, an exceeded threshold is still a warning.

The tests cover the valid file and the wrong ones in every way, the write that appends without touching the rest, the
command refusing without a terminal. We did not create the real file, though: the owner creates it, with the command,
looking at their own numbers.
