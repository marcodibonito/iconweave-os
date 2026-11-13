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

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
