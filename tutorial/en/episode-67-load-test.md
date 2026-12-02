# Episode 67 — Load test

Expected length: about 10 minutes.

## Goal

By the end of the episode there is a command, `pnpm load:test`, that creates a throwaway database, pushes hundreds of
agent actions onto it, duplicate deliveries of the same job, consents decided in a race and an emergency stop halfway,
and writes a capacity report with the measurements: timings, queues, connections, locks, memory and CPU. The rules that
cannot bend (one effect per logical action, one consumption per consent, no L2 action without consent, nothing after the
stop) are checks that fail the test; timings are compared with proposed, not approved, thresholds. No real service is
called and the database with the real data is never touched.

## Optimised prompts

### Prompt 1 — Load test and capacity report

Source: owner's choice of 2/12/2026, "Load test"; baseline section 23 ("Capacity test before expansion": worker latency,
saturation of connections and queue, briefing running alongside ordinary operations; capacity planning report), section
13 (at-least-once delivery, idempotency), section 24 (kill switch), section 27 (T01, T05, T16), section 28 (G4 "replay
without duplicates, 100% of unauthorised L2 cases blocked in the test", G5 "kill switch") and the roadmap, Sprint 6
"stress test".

> The system is tested case by case, but never with a lot of work at once. We need a repeatable test that loads it for
> real and says, with numbers, whether the rules hold and how slow it gets when it is full.
>
> 1. **Where it runs.**
>    - Command `pnpm load:test` (in the worker, built like the other commands): it does not read `.env`, it wants
>      `LOAD_TEST_DATABASE_URL` (a PostgreSQL server with permission to create databases), creates `iw_load_<16 hex>`,
>      applies every migration, works there and always drops it at the end, even after an error. It refuses an address
>      pointing to a database other than the maintenance one (`postgres`) and any name that is not one of its own.
>    - Fake providers only (`FakeProvider`, fake Gmail, calendar, Telegram and models): no network, no secrets.
>    - Two profiles, `piccolo` (a few seconds, also runs in CI inside `pnpm test:db`) and `pieno` (a few minutes, run by
>      the owner), with parameters written in the code: actions, duplicate deliveries, concurrency, duration.
> 2. **Scenarios**, each with its measurements and checks.
>    - **Repeated deliveries**: N logical actions, each delivered K times in parallel to the Tool Gateway ⇒ exactly N
>      provider calls and N ledger rows, no unexplained key conflict.
>    - **L2 without consent**: for every L2 operation in the registry, with no consent, with a consent for a different
>      payload, expired, revoked, rejected, already consumed or from another company ⇒ 100% denied, zero provider calls.
>    - **Racing consents**: M consents approved and executed twice at the same time ⇒ one consumption and one effect each.
>    - **Stop halfway**: during the load the emergency stop is activated ⇒ after activation no new call starts; calls
>      already in flight are counted and remain reconcilable.
>    - **Queue and briefing together**: pg-boss jobs enqueued in bursts while a briefing runs on the fake model ⇒ time
>      from enqueue to pickup and briefing duration.
>    - **Database**: peak connections used, lock waits and deadlocks (from `pg_stat_activity`, `pg_locks`,
>      `pg_stat_database`), sampled during the test.
>    - **Process**: peak memory, CPU time, machine load average.
> 3. **Pure rules** in `packages/core/src/load-test-rules.ts`: exact percentiles (p50, p95, p99, maximum), outcome per
>    scenario `passed|failed` on correctness checks and `within|over` on timing thresholds, proposed thresholds in
>    `PROPOSED_LOAD_THRESHOLDS` never presented as approved; a failed check makes the test fail, an exceeded threshold
>    does not.
> 4. **Capacity report**: a JSON file and a Markdown one in Italian (folder chosen with `--output`, default
>    `docs/capacita/`): date, code version, profile, machine (CPU, memory, system), per scenario measurements, checks and
>    thresholds, then observed sustainable concurrency and conditions for repeating the test. Never the database address
>    with the password, never secrets; exit code 0 only if every check passes.
> 5. **Gates**: no new system evidence, because the test runs outside the real database; in the G4 and G5 minute forms the
>    attestations "unauthorised L2 blocked" and "kill switch in flight" cite the command and the report.

## Outline

- **0:00 – 1:00** Tested case by case, never all at once: why we need a load test.
- **1:00 – 2:30** Where it runs: a throwaway database, fake providers only, never `.env`, never the real data.
- **2:30 – 4:30** The rules that do not bend: repeated deliveries, L2 without consent in eight variants, racing consents.
- **4:30 – 6:00** The stop halfway: hanging calls, uncertain outcomes, reconciliation with evidence.
- **6:00 – 7:30** Queue and briefing together, connections, locks and memory.
- **7:30 – 9:00** Checks and thresholds: what fails the test and what is only a proposed warning.
- **9:00 – 10:00** The capacity report, gates G4 and G5, and the full profile still to be run.

## Full script

So far every rule in the system has its test: an expired consent cannot be used, an uncertain action blocks retries,
the emergency stop denies everything. But each test looks at one case at a time. The baseline, in its capacity section,
asks for something else: load the system for real and measure. Today we build that test.

The first point is where it runs. A real load on the real database would be a risk, and we do not do it. The `pnpm
load:test` command does not even read the `.env` file: it wants an address pointing to PostgreSQL's maintenance
database, and if it points to any other database it refuses. From there it creates a throwaway database with a random
name, applies every migration, does its work and drops it at the end, even if the test breaks or you press Ctrl-C. All
providers are fake: calendar, Gmail, Telegram, models. No network, no secrets.

Then the rules that do not bend. First scenario: repeated deliveries. pg-boss delivers at least once, so the same job can
arrive two, three, four times. We take twenty actions and deliver each four times, in parallel, from two Tool Gateways
with different connections. Only one result is acceptable: twenty provider calls, twenty ledger rows, no duplicate
effect. Second scenario: L2 actions without consent. For each of the six L2 operations we try eight wrong paths: no
consent, consent still pending, different payload, expired, revoked, rejected, already consumed, from another company.
It must stop all of them, and the provider must see nothing. Third: racing consents. Each approved email is executed
twice at the same instant; it must go out once and the consent must be consumed once.

The fourth scenario is the most delicate: the emergency stop in the middle of the load. Some calls to the fake provider
hang past the timeout with the effect already done, as really happens when the network drops after sending. We activate
the stop. From that moment every new action is denied, no new call starts, and the ones left in flight become uncertain
outcomes that close only through reconciliation with evidence. It is the baseline's T16 test, under load.

The fifth scenario looks at timings: hundreds of jobs enqueued in bursts while the CEO prepares the briefing on the fake
model, because the baseline asks precisely to test the briefing alongside ordinary operations. We measure the time
between enqueueing and pickup, and how long the briefing takes. Meanwhile a sampler watches the database every quarter
of a second (connections used, lock waits and deadlocks) and the process (memory and CPU).

Here is the most important distinction of the episode. Correctness checks are law: if one fails, the test fails and
the command exits with an error. Timings, instead, are compared with proposed thresholds, written in the code as
proposed and never as approved: exceeding one is a warning, not a failure. The owner approves the thresholds, looking
at the numbers.

At the end the command writes the capacity report in two forms, JSON and Markdown in Italian, in the `docs/capacita`
folder: the machine, the code version, each scenario with its measurements, checks and thresholds, the observed
sustainable concurrency and when to repeat the test. The database address appears with the password masked. In the G4
and G5 gate minutes, the attestations on blocking L2 actions and on the stop in flight now cite this command and this
report.

The small profile takes six seconds and runs in every CI: thirty-nine checks out of thirty-nine. The full profile takes
a few minutes and I did not run it: the owner runs it on their machine, and it is that report that says how much the
system can take.
