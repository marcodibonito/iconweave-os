# Episode 2 — The database: accounting, CRM and deadlines

Planned length: about 10 minutes.

## Goal

By the end of the episode there is a PostgreSQL database with all the accounting, customer and deadline tables,
created by repeatable migrations, and a set of tests showing that the most important rules are enforced by the
database itself.

## Optimized prompts

### Prompt 1 — The database and the tables

Origin: request from the owner ("merge and move on to the database"), optimized with
`docs/proposta-dati-contabile-crm.md` and section 9 of the baseline. Status: done.

```text
Create the project database with the tables described in `docs/proposta-dati-contabile-crm.md`.

Context: a pnpm repository with three minimal applications and no data yet. The database is PostgreSQL 16, the tool
for schema and migrations is Drizzle. The SQL for the tables is already written and reviewed in the document.

What to do:
1. Add a local PostgreSQL with Docker Compose, on a configurable port.
2. Create the `packages/database` package with the migrations: first the base tables (organizations and users), then
   the accounting, CRM and deadline tables taken from the document, in the order that respects the references
   between tables.
3. Apply the migrations to a real database and derive the typed schema for the code from it.
4. Write tests that run on real PostgreSQL and prove the constraints: no duplicates, forbidden combinations
   rejected, payment status computed from the movements, a deadline that cannot be closed without evidence.
5. Add the commands to start the database, apply the migrations and run the tests.

Constraints:
- No real credentials in the repository: the local database ones are development values in an example file.
- Tests create a throwaway database and drop it: they never touch the development database.
- If the SQL in the document contains an error, fix it in the migration and in the document too, and tell me.

Verification: run migrations and tests and report the real outcome. Apply the migrations a second time to show that
they do no harm.

Expected result: a database created from scratch with one command, a typed schema available to API and worker, green
tests.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | The three applications from episode 1 | Today we give them a place to keep data |
| 1:00–2:30 | The table design document | The tables were decided earlier, in a document |
| 2:30–4:00 | The prompt, read line by line | Three constraints: no real credentials, throwaway tests, fix the document too |
| 4:00–5:30 | Docker Compose and the two migrations | A database created from scratch with one command |
| 5:30–6:30 | The schema derived from the database | SQL is the source, the typed code derives from it |
| 6:30–8:30 | The tests: duplicate VAT number, payment status, deadline without evidence | The database enforces the rules |
| 8:30–9:30 | The install-script surprise | Allow only what is needed |
| 9:30–10:00 | Recap and preview of episode 3 | We have the data, we lack who may get in |

## Full script

**Opening (0:00–1:00)**

Welcome back. In the first episode we created three applications that start and talk to each other, but they know
nothing yet: they have no place to keep data. Today we create the database, with all the accounting, customer and
deadline tables.

**The tables were already decided (1:00–2:30)**

Before writing the prompt, look at this document. It holds the table designs: eighteen tables and one view, with
fields and rules. We wrote and discussed it before touching the code. That is where we decided, for example, that
invoices are a copy of those in the invoicing software, that payments are read from there, and that a deadline never
closes by itself.

This changes the assistant's job: it does not have to invent a schema, it has to build one that was already reviewed.

**The prompt (2:30–4:00)**

The prompt asks for five things: a local PostgreSQL, the migrations, the typed schema, the tests and the commands.

Look at the constraints. First: no real credentials in the repository. Second: tests create a throwaway database and
drop it, so they never touch development data. Third, the most interesting one: if the SQL in the document contains
an error, it must be fixed in the migration and in the document too. Otherwise document and code start saying
different things, and a month later you no longer know which one to trust.

**Database and migrations (4:00–5:30)**

Here is the result. A Docker Compose file starts PostgreSQL. There are two migrations: the first creates
organizations and users, the second all the accounting tables. The assistant took the SQL from the document and only
changed the order, because a table cannot refer to one that does not exist yet.

One command, and the database is born from scratch. I run it again: nothing happens, because migrations already
applied are not repeated.

**The typed schema (5:30–6:30)**

The code needs to know the tables. Instead of writing them by hand a second time, the schema is derived from the
database we just created. So there is a single source: the SQL of the migrations. Everything else derives from it.

**The tests (6:30–8:30)**

This is my favorite part. There are eighteen tests, and they run on a real PostgreSQL.

First example: I insert two customers with the same VAT number. The second is rejected, and it is the database that
rejects it, not the code. Second example: a thousand-euro invoice. With no payments it shows as unpaid. I record a
four-hundred installment: it shows as partial, with six hundred still open. I pay the second one: it shows as paid.
Nobody wrote that status: a view computes it, so it cannot be wrong with respect to the movements.

Third example: I try to close a deadline without saying why. Rejected. I close it stating the evidence: accepted.

Putting these rules in the database means they hold for whoever writes the data, today and a year from now, people
or agents alike.

**A surprise (8:30–9:30)**

During installation the package manager blocked the scripts of some components. It is a safeguard: a package cannot
run code on your computer without permission. The assistant did not allow everything: it allowed only the package
that was needed. It is a detail, but it is the kind of choice you want to see.

**Closing (9:30–10:00)**

Let us recap: database, migrations, typed schema and eighteen green tests. The data now has a home, but anyone could
walk in. In the next episode we build the owner's sign-in. See you soon.
