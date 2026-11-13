# Episode 5 — Customers, suppliers and CRM

Planned length: about 10 minutes.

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

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | The dashboard with empty cards | Today we fill them: customers, suppliers, deals |
| 1:00–2:30 | The API prompt: the decisions already made | No deletions, organization from the session, versioned proposals |
| 2:30–4:00 | The agent's report: five weak points in the schema | A good agent flags what it was not asked about |
| 4:00–5:30 | The second prompt and the migration | Rules that protect data live in the database |
| 5:30–6:30 | The third prompt: the interface | Reuse the rules, do not rewrite them |
| 6:30–8:30 | The live walk-through: lead, customer, deal, proposal, closing | The first part of the product that is actually used |
| 8:30–9:30 | The duplicate VAT number error next to the field | A useful error says where and why |
| 9:30–10:00 | Recap and preview of episode 6 | Contracts, subscriptions and deadlines come next |

## Full script

**Opening (0:00–1:00)**

Welcome back. We have a dashboard with the right style and empty cards. Today we build the first part that is
actually used: customers, suppliers, leads, deals and proposals. There are three prompts, and the second one was not
planned.

**The API decisions (1:00–2:30)**

The first prompt asks for the API. As always, the important part is the decisions made beforehand.

No deletions: a customer is deactivated, a lead is discarded with a reason, a deal is closed as won or lost. In
business software data does not disappear.

The organization always comes from the session, never from the request. Today there is one organization, but the
product will become a service for many, and this rule is cheap now and very expensive later.

And proposals are versioned: a change creates a new version, the old one stays as it was.

**The agent flags five weak points (2:30–4:00)**

The agent delivers the API with its tests, all green. But at the bottom of the report there is a paragraph I had not
asked for: "problems found in the schema".

It says: isolation between organizations is enforced by the API only. The database does not prevent a customer of
one organization from being linked to a deal of another. And four more rules are in the same situation.

It did not fix things on its own, and it did not stay silent. It flagged them. That is the behavior I look for: the
agent does its job and surfaces what it sees.

**The rules in the database (4:00–5:30)**

Hence the second prompt. The decision is mine: the rules that protect the data live in the database, because they
hold for whoever writes. And we do it now, while the tables are almost empty.

The new migration makes it impossible to link records of different organizations, in thirty-nine places, each with
its own test. Plus: a single primary contact per customer, a discarded lead always has a reason, a lost deal always
has a reason.

During the work a defect showed up in the tool that derives the schema from the database. The agent worked around it
and declared it. That goes in the report too.

**The interface (5:30–6:30)**

Third prompt: the pages. The main rule is not to duplicate. The validation rules already exist in a shared package:
the interface reuses them to check a form before sending it, and the API applies them anyway. The look already exists
in the components from the last episode: the new pages are composed from those.

**The live walk-through (6:30–8:30)**

Let us try it from start to finish. I enter a lead: a company that wrote asking for a quote. I mark it as qualified.
I convert it: the customer is created, together with a deal worth four thousand eight hundred euros.

I add a proposal: the deal moves by itself to "proposal". The customer asks for a discount: I create a second
version. The first stays there, as a draft, reminding us where we started. I mark the second as sent, then as
accepted, and I close the deal as won.

Notice what did not happen: the system sent nothing to the customer. It recorded what I did. Real sending will come
later, and it will go through an approval.

**A useful error (8:30–9:30)**

Last test: I enter a customer with a VAT number that already exists. The error appears next to the field: "a
customer with this VAT number already exists". The data I had typed is still there.

Behind it there is a chain: the database rejects the duplicate, the API turns it into a message saying which field,
the interface puts it in the right place. Each layer does one thing.

**Closing (9:30–10:00)**

Let us recap: an API with its rules, a database that enforces them, an interface that reuses them. In the next
episode come contracts, subscriptions and deadlines. See you soon.
