# Episode 41 — VAT and discounts

Planned length: about 10 minutes.

## Goal

By the end of the episode offer items have a percentage discount and a VAT rate. The code computes each line's taxable
amount, VAT by rate and the total; email and PDF show taxable amount, VAT and total. The margin stays on the taxable
amount of the work, because VAT is not revenue. No model proposes discounts or rates: the owner chooses them.

## Optimized prompts

### Prompt 1 — Line discount and VAT on offers

Origin: owner's request of 20/11/2026 ("Ok, let's go on", chose "VAT and discounts"). The baseline (section 17, UC 01:
the offer payload includes "price, terms") and rule 1. The detailed design was written by the assistant. Run by an
agent on the Opus 5.5 model.

```text
Add a line discount and VAT to offers, computed by the code. No real calls.

1. Each catalog item has a default VAT rate, chosen from a closed list; a zero rate requires the nature of the
   operation. Each offer line has a percentage discount (zero if not given) and a rate, copied from the catalog or
   chosen by hand.
2. Pure rule in exact cents: line taxable amount = quantity × unit amount minus the discount, rounded to the cent; VAT
   computed per rate on the total taxable amounts; total = taxable + VAT. The database rechecks totals at the end of
   the transaction. The version amount stays the taxable amount.
3. Versions created before stay as they are, without VAT. A draft with lines without a rate cannot be sent, and the
   reason is shown.
4. Email and PDF: discount column when present, summary by rate, taxable amount, VAT and total. The margin stays on the
   taxable amount of the work. The CMO proposes no discounts or rates.
5. Interface: rate in the catalog; discount and rate per line in the new version, with helper totals; summary on the
   deal card and in "Prepare sending".

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · A real offer has discounts and VAT: until now there was only a total.
- **1:00–3:00** · The rule: taxable amount per line, VAT per rate, exact cents. Why VAT is computed on each rate's
  total.
- **3:00–4:30** · Rates from a closed list; with zero, the nature of the operation.
- **4:30–6:00** · What does not change: the margin stays on the taxable amount of the work; old versions stay as they
  are.
- **6:00–9:00** · In the browser: catalog, new version with discount and rate, summary, PDF.
- **9:00–10:00** · What is left: the CEO's assessment.

## Full script

Until now our offers had a single number: the total of the lines. A real offer sometimes has a discount, and always has
VAT. Today we add them, and as always the code does the math.

Each catalog item has a default rate, chosen from a closed list: twenty-two, ten, five, four or zero. With zero, the
nature of the operation must be given, because an offer without VAT must say why. When an item goes into an offer, the
rate is copied into the line, as already happens for the price.

Each line can have a percentage discount. The code computes the line's taxable amount in exact cents, rounded to the
cent. Then it adds up the taxable amounts by rate and computes VAT on each group, as on an invoice. The total is taxable
amount plus VAT. The database rechecks the totals at the end of the transaction.

What does not change? The margin. VAT is not revenue, so the margin stays on the taxable amount of the work lines,
discount included. And versions already created stay as they are: we do not rewrite the past. An old draft without a
rate cannot be sent until it is redone, and the page says so.

The CMO, in its draft, proposes only items and quantities: no discounts and no rates. The owner decides those.

In the browser: the catalog has the rate column. The new version has discount and rate for each line and the helper
totals. The deal card and "Prepare sending" show taxable amount, VAT by rate and total, and the PDF shows the same.

What is left? The last step of the first use case: the CEO's assessment.
