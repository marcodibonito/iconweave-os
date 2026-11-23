# Episode 56 — The PayPal account

Expected length: about 10 minutes.

## Goal

By the end of the episode PayPal is an account like the bank: the owner uploads PayPal's activity CSV, fees stay
separate and top-ups from the bank are recognised as internal transfers. The code proposes the pairs between the
«PAYPAL» transaction on the bank statement and the top-up in PayPal, and the owner confirms them. So in the next
episodes expenses are not counted twice and each PayPal payment can be matched to its invoice.

## Optimised prompts

### Prompt 1 — PayPal as an account, fees and internal transfers

Source: owner question of 23/11/2026.

> In the bank statement I have payment transactions linked to PayPal; to match the PayPal payment to the received
> invoice I also need the PayPal statement. How can we solve it?

The owner chose the assistant's proposal, «Yes, PayPal first»: PayPal as an account, with the statement from a file as
for the bank, before expenses. Rules 1 and 8 apply. The detailed design was written by the assistant. Run by an agent
using the Opus 5.5 model.

```text
Add PayPal as an account, alongside bank accounts. No external service: the owner downloads and uploads the activity
CSV.

1. Account type «bank» or «PayPal»:
   - the PayPal account has no IBAN and is recognised by a label chosen by the owner;
   - CAMT.053 is for banks only.
2. Reading PayPal's activity CSV:
   - a proposed PayPal profile, which the owner confirms looking at the preview of his file;
   - gross, fee and net, with the fee as a separate linked transaction;
   - transaction id and reference transaction id, also used for deduplication;
   - completed transactions only, the others skipped and counted;
   - in other currencies the euro conversion row counts, with the original amount as information;
   - running balance checked when present.
3. Internal transfers:
   - a top-up from the bank into PayPal and a withdrawal to the bank are internal transfers;
   - the code proposes pairs with the opposite bank statement transaction: same amount, opposite sign, close dates;
   - the owner confirms or discards them, never automatically;
   - a transaction belongs to one internal transfer only;
   - confirmed pairs will be neither expenses nor income.
4. Interface:
   - accounts grouped by type;
   - the proposed PayPal profile;
   - transactions with fee and original currency;
   - the «Giroconti» page with proposals and confirmed pairs, with confirmation.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:30** · The problem: the bank only shows «PAYPAL», the real expense is inside PayPal.
- **1:30–3:30** · PayPal as an account: no IBAN, an activity CSV, a proposed profile to confirm.
- **3:30–5:30** · Gross, fee, net; other currencies; duplicates.
- **5:30–7:30** · Internal transfers: proposals by the code, confirmation by the owner.
- **7:30–9:30** · In the browser: PayPal account, upload, internal transfers.
- **9:30–10:00** · Next episode: expenses, without counting twice.

## Full script

On the bank statement there is a «PAYPAL» line of a few dozen euros. But which invoice did it pay? The bank does not
know: it only topped up PayPal. The real payment happened inside PayPal, to a supplier.

The solution is to treat PayPal as an account. The owner downloads the activity CSV and uploads it, as he does with the
bank. To read it there is a proposed profile, which the owner confirms looking at the preview of his file.

PayPal has three peculiarities. It separates gross, fee and net, and the fee becomes a separate transaction. It pays in
other currencies, and then the euro conversion row counts. And it has top-ups from the bank, which are not expenses:
they are internal transfers between two company accounts.

The code proposes the pairs: the «PAYPAL» transaction at the bank and the top-up in PayPal, same amount, opposite sign,
close dates. The owner confirms them. From then on those two transactions count neither as an expense nor as income.

In the browser we create the PayPal account, upload the file and confirm an internal transfer. In the next episode the
expenses are born, without duplicates.
