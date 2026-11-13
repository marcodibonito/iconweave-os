# Episode 5 — Customers, suppliers and CRM

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

## Goal

By the end of the episode the owner can enter and browse customers, contacts, suppliers, leads, deals and proposals.
It is the first part of the product that is actually used.

## Optimized prompts

### Prompt 1 — The API for master data and CRM

Origin: task derived from step 2 of the development order in `CLAUDE.md` and from
`docs/proposta-dati-contabile-crm.md`, after the owner's go-ahead. Run by an agent on the Opus 5.5 model; design
decisions are made beforehand and stated in the prompt.

```text
Build the API for customers, contacts, suppliers, leads, deals and proposals, entered by hand by the owner.

Context: the tables already exist in `packages/database`, with their constraints. The API has the owner's sign-in and
a reusable guard for restricted routes. Read `CLAUDE.md` before starting.

Decisions already made:
- Every route is restricted to the owner. The organization always comes from the session, never from what arrives in
  the request: nobody must be able to read or write another organization's data.
- No deletions: a customer or supplier is deactivated, a lead is discarded with a reason, a deal is closed as won or
  lost (lost requires the reason).
- A modified proposal is a new version: the previous version is not rewritten.
- The statuses that depend on approval (pending approval, approved) cannot be set by hand: they will arrive with the
  approval engine.
- Validation schemas live in a shared package, `packages/contracts`, used by API and interface.
- A database constraint error (for example a VAT number already present) becomes a clear answer in Italian, not a
  generic error.

What to do:
1. Create `packages/contracts` with the Zod schemas for requests and responses, including format checks on VAT
   number, tax code, recipient code, postal code and province.
2. In the API: list with search, filters and pagination, detail, creation and update for each entity; conversion of
   a lead into a customer; status transitions of deals and proposals.
3. Tests on real PostgreSQL for each entity, including isolation between two organizations.

Constraints: tests before code; no new dependency unless essential; do not touch the interface.

Verification: typecheck, build, tests and database tests; report the real outcome and every choice made on your own.
```

### Prompt 2 — Hardening the schema on the points the agent flagged

Origin: schema problems flagged by the agent in its report on prompt 1; decision made in review. Run by the same
agent (Opus 5.5).

```text
In your report you flagged five rules that today only the API enforces, not the database. Move them into the
database with a new migration.

Decision: the rules that protect the data live in the database, because they hold for whoever writes, today and in
the future. The tables are still almost empty: doing it now is cheap, doing it later is expensive.

What to do:
1. Isolation between organizations: a record must not be able to point to a record of another organization. Apply it
   to all the accounting, CRM, deadline and sign-in tables.
2. A single primary contact per customer.
3. A converted lead always has the customer; a discarded lead always has the reason; a lost deal always has the
   reason.
4. A supplier's VAT number is unique within the organization, as for customers.

Constraints: the migration must also apply to a database that already holds valid data; one test per constraint,
seen failing first; regenerate the typed schema; existing tests must keep passing.

Verification: typecheck, build, tests and database tests; report the real outcome.
```

### Prompt 3 — The interface for customers, suppliers and CRM

Origin: task derived from step 2 of the development order in `CLAUDE.md` and from `docs/design/stile-dashboard.md`.
Run by an agent on the Opus 5.5 model.

```text
Build the pages to browse and enter customers, contacts, suppliers, leads, deals and proposals.

Context: the API exists and is tested; validation schemas are in `packages/contracts`; the style and the shared
components are in `apps/web/src/components/`. Read `CLAUDE.md` and the style document before starting.

Decisions already made:
- The interface holds no domain logic: it asks the API and shows. Validation rules are those of the shared package,
  not rewritten.
- Use the existing components and style variables; if a new component is needed, it joins the shared ones.
- No made-up data. An empty list shows an empty state with the action to add the first item.
- API errors are shown next to the field they refer to, in Italian.
- No deletions: the actions are deactivate, discard, close, as in the API.

What to do:
1. Customers: list with search and filter, customer page with contacts, create and edit.
2. Suppliers: list, page, create and edit, with the "sales agent" type.
3. CRM: leads (create, qualify, discard with a reason, convert into a customer) and deals (create, versioned
   proposals, close as won or lost).
4. Update the navigation and, on the home page, the customers card with real data.
5. Tests for the logic that can be isolated.

Constraints: do not change the API; it must work on narrow screens; keyboard accessible.

Verification: typecheck, build, tests and database tests; then, with API and interface running on a test database
with test secrets, walk through a full case: new lead, conversion into a customer, deal, proposal, closing.
```

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
