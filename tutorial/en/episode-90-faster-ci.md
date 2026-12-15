# Episode 90 — Faster tests

Expected length: about 10 minutes.

## Goal

By the end of the episode the CI of every pull request takes much less than today's 15 minutes or so, without removing
a single test. Two changes: the tests' throwaway databases are born by copying an already migrated template database,
instead of replaying every migration each time; and the CI starts independent jobs in parallel.

## Optimised prompts

### Prompt 1 — Template database and parallel jobs

Origin: the owner's question of 14/12/2026 ("why does the PR take so long? 25 minutes?") and their choice ("Yes, let's
shorten the CI"); measurement of PR 112's run: 9 min 57 s out of 15 for the PostgreSQL tests; decision D02 (CI on
GitHub Actions), episode 77 (test database cleanup).

> Today `createTestDatabase` (`packages/database/src/testing.ts`) creates an empty database and replays every
> migration from scratch, hundreds of times per run; and the CI does everything in a row in a single job. Make it
> shorter without removing tests and without weakening them.
>
> 1. **Template database**: migrations are applied once to a template database whose name derives from the hash of
>    the migration files (a migration changes ⇒ new template); each throwaway database is born with
>    `create database … template …`. Template creation under an advisory lock, safe with several Vitest processes in
>    parallel; a half-built template is never used. Tests that need to apply migrations themselves (migration journal,
>    startup with missing migrations, load and hostile-text tests if they need it) stay as they are, with an explicit
>    option. The development database is never touched.
> 2. **Cleanup**: `pnpm db:test-cleanup` also recognises templates, with the same anchored naming pattern.
> 3. **Parallel CI**: separate jobs starting together (types and build, tests without database, PostgreSQL tests, split
>    by package if worthwhile), each with its own throwaway PostgreSQL where needed, same least privilege, same
>    commit-pinned actions, `concurrency` unchanged; a final job that fails if any fails, so there is still one check
>    to watch.
> 4. **Measurements**: local `pnpm test:db` times before and after, and an unchanged number of tests per package.
> 5. **Tests**: the template is rebuilt when a migration changes, two racing processes create a single template, a
>    copied database has the same migrations and tables as one migrated from scratch.

## Outline

- **0:00 – 1:30** The question: why does a pull request wait 15 minutes? The time of each step.
- **1:30 – 3:00** The cause: every test database replayed 74 migrations from scratch.
- **3:00 – 5:30** The template database: the hash, the lock, the "ready" mark, the copy.
- **5:30 – 7:00** Who still migrates from scratch, and why; cleaning up templates.
- **7:00 – 8:30** The parallel CI and the single "Esito" check.
- **8:30 – 10:00** Times before and after, and the choices to confirm.

## Full script

This episode comes from a simple question: why does every pull request take a quarter of an hour? Before changing
anything we measured. Type checking and the build take a little over a minute, the tests without a database three
minutes, and the PostgreSQL tests ten. The time, in short, is almost all there.

Why are they slow? Not because there are many. Every test file creates its own throwaway database, so tests do not
disturb each other. But every database was born empty and replayed all the migrations from scratch: seventy-four today,
and each episode may add one. The same work, repeated for every file.

PostgreSQL offers the solution: a database can be born as a copy of another. So migrations are applied once, to a
template database, and every test starts from a copy. The template's name contains a hash of the migrations' content: if
a migration changes, the name changes, and a new template is born. That way the code cannot be tested on an old schema.

There is a delicate detail. Tests run in several processes at once, and all of them might want to create the template at
the same moment. That is why creation happens under a lock: the first one creates, the others wait. And the mark that the
template is ready comes last, after all the migrations. If a process stops halfway, the unmarked template is never used:
it is thrown away and rebuilt. Finally, nobody can connect to the template, so nobody changes it by mistake.

Not everything uses the copy. The migration journal test must really apply them, otherwise it would prove nothing. And
the load test and the hostile-text test create a single database each and promise to leave nothing on the server: they
keep starting from scratch. The template does stay, and the cleanup command now recognises it.

Then the CI. It used to do everything in a row, on a single machine. Now the jobs start together: types and build, tests
without a database, and the PostgreSQL tests split by package, each with its own server. At the end a job called "Esito",
outcome, checks that all of them succeeded. If even one is missing, it fails. It is the only check to look at before
merging.

The times. On the development computer the PostgreSQL tests went from three hundred and sixty-five seconds to two hundred
and nine, without removing a single test. The CI times we will see on this very episode's pull request.

Some technical choices remain to confirm: the maximum waiting times, the two suites that still start from scratch, and
the fact that each CI job rebuilds what it needs on its own.
