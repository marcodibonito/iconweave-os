# Episode 18 — Touch-ups after real use

Planned length: about 10 minutes.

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

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Yesterday's dashboard, two questions from the owner | The best requests come from using the system |
| 0:50–2:20 | "Where do I set the percentage?", "Where do I see payments?" | Sometimes the answer is a page that already exists |
| 2:20–4:00 | Prompt 1: accrued, payable, to pay | An accrued commission is not yet a debt |
| 4:00–5:40 | One rule only: the summary extracted and reused | Two calculations of the same number drift apart sooner or later |
| 5:40–7:00 | The block on the dashboard, next to the commissions page | Same numbers, and who must give back is not netted |
| 7:00–8:40 | Prompt 2: the panel, before and after, at several widths | One colour and one radius, but what relied on them? |
| 8:40–10:00 | The recomputed contrasts, what is left to confirm | The style test did its job |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. Yesterday I set up the dashboard. Today I used it. And using it brought two questions and two
requests. It is my favourite moment: when the system stops being a project and becomes a tool, the requests change
tone.

**Two questions (0:50–2:20)**

First I asked: where do I set an agent's commission percentage? And then: where do I see the payments?

No code was written. The answer was: in the agreements, under Commissions. And the payments on a page next to it. The
assistant also reminded me of three rules I had decided myself weeks ago and had forgotten: without an agreement
nothing accrues, the percentage applies to the taxable amount only, and after the first commission the agreement is
locked.

**Accrued is not debt (2:20–4:00)**

Then the request: on the dashboard I want the commissions to pay.

It sounds like one number. It is at least three. There is the accrued amount: the commission on an issued invoice.
There is the payable amount: that invoice has been paid, so now I owe the agent. And there is what has been paid.
"To pay" is the payable amount not yet covered by a payment.

If I showed accrued as debt, I would be scared by money I do not owe anyone yet.

**One rule only (4:00–5:40)**

The technical point of the episode. The per-agent summary already existed, on the commissions page. The quick way
was to rewrite the sum inside the dashboard. The prompt forbids it: the same rule, not a second one.

So the agent extracted the summary into a function, used by both. And it did more: the dashboard already had a small
read of commissions for expected cash. That was a second calculation. It removed it.

**The block (5:40–7:00)**

Here it is, after receivables and payables. To pay, not yet payable, and a third item I had not asked for: to
recover. That is the agent I paid a commission that was later reversed.

That amount is not subtracted from the total to pay the others. They are different people: they are not netted.

I open the commissions page next to it: same numbers, agent by agent.

**The panel (7:00–8:40)**

Second request, purely visual: the panel light grey, full width, no corners. Three lines of style?

Almost. The question in the prompt is: what relied on the old margin? The menu band, which now touches the window
edge. The bottom bar on phones. The login page. And on a very wide screen the cards would stretch out of
proportion: so the content stays centred, with a maximum width.

**Closing (8:40–10:00)**

Changing the background changes the contrast of every text sitting on it. I did not check them by eye: the style
test recomputed them. All above the threshold, the closest by a small margin.

Two choices are left to confirm: how "to recover" is computed when an agent has both rows to pay and rows paid in
excess, and the maximum width of the content. They are written in the decision log.

Two small touch-ups. But in both the important part was not the change: it was the question asked before it. See you
next time.
