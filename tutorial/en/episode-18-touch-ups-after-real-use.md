# Episode 18 — Touch-ups after real use

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

## Goal

By the end of the episode the dashboard also shows the commissions to pay and the interface panel spans the full
width: two touch-ups born from actually using the system.

## Optimized prompts

### Prompt 1 — Commissions to pay on the dashboard

Origin: owner's request ("on the dashboard also add the commissions to pay"). Run by an agent on the Opus 5.5 model.

```text
Add to the administration dashboard a block about commissions to pay.

Context: the dashboard already counts payable, unpaid commissions inside expected cash, as a single figure. The owner
wants to see them for what they are: a debt towards the sales agents. The per-agent summary already exists on the
commissions page, computed by the API.

Decisions already made:
- A block of its own, next to payables: how much is to pay now, how much has accrued but is not yet payable, and the
  per-agent detail.
- "To pay" means payable rows not yet covered by a payment. Accrued and payable stay distinct: a commission accrued
  on an uncollected invoice is not yet a debt to settle.
- The numbers must match the summary on the commissions page: the same rule, not a second one.
- A negative balance, meaning an amount the agent must give back, is shown as such and is not netted against other
  agents.
- One of the main numbers at the top of the dashboard also becomes visible for commissions, if there is something to
  pay.
- The system does not pay: the block links to the page where an already made payment is recorded.

What to do:
1. API: the block in the dashboard response, with its calculation basis and links.
2. Interface: the block on the page, in the style of the others.

Constraints: tests before code; exact amounts; no computing in the interface.

Verification: typecheck, build, tests and database tests; in the browser, the block's numbers equal those on the
commissions page.
```

### Prompt 2 — The full-width panel

Origin: owner's request ("change the panel background #f8f9f3 to #f5f5f5, and the panel div must be full width with
no rounded corners"). Run by the same agent.

```text
Change the main panel of the interface: background #f5f5f5, full width, no rounded corners.

Context: today the panel is a box with wide corners, detached from the window edges, on a soft green background. The
owner wants it full width and without corners.

What to do:
1. The panel colour in its variable; the contrast of texts on the new background recomputed by the test.
2. The panel takes the full width and height of the window, with no outer margins and no radius; the menu band stays
   attached to the left edge.
3. Check that nothing relied on the old margin: header, band, bottom bar on phones, login page.

Constraints: variables only; the cards inside the panel stay as they are; the style document updated.

Verification: typecheck, build and tests; in the browser at several widths, with a screenshot before and after.
```
