# Episode 99 — Three hundred payments, one decision per group

Expected length: about 10 minutes.

## Goal

By the end of the episode the bank and PayPal payments still to classify are shown in groups. The owner decides once per group,
after seeing which payments seem to be counted somewhere else already. Internal transfers can be confirmed in bulk too.

## Optimised prompts

### Prompt 1 — Payments in groups

Origin: state observed in the database on 19 December 2026 (321 payments to classify, none classified; with the same
description they come down to about fifty groups); baseline, section 36; rules 1 and 11; owner's choice of 19 December 2026,
"Payments in groups".

> There are more than three hundred payments to classify and none has been classified, because going through them one by one is
> a job nobody ever starts. Almost all of them repeat.
>
> 1. **Groups computed by code**: two payments belong together if the counterparty, or the description when there is no
>    counterparty, is equal after removing case, accents, punctuation and words with digits. No model and no guessing: different
>    names stay in different groups. The group is computed on read and never saved. The page address carries a hash, never the
>    name.
> 2. **Duplicates first**: for each payment the code says whether it looks like an internal transfer, whether it seems to be
>    inside a received invoice already (same amount, same supplier, close dates, one invoice for one payment only), or whether
>    it just needs checking (a supplier with invoices, or an equal amount with no other evidence). These are signals, not bans.
> 3. **One decision per group**: a category, or "not an expense" with the reason, for the chosen payments. Nothing is ticked
>    when the page opens. One button picks only those without signals, another only those already in an invoice. The
>    confirmation says how many chosen payments carry a signal.
> 4. **Memory of your choices**: if you already classified payments of the same group, the page reminds you what you chose. It
>    only reminds you: you choose again.
> 5. Every payment stays in its own transaction, with today's rules, errors and cancellation.

### Prompt 2 — Internal transfers in bulk

Origin: state observed in the database on 19 December 2026 (63 pairs between bank and PayPal proposed as internal transfers,
none confirmed); owner's choice of 19 December 2026, "Payments in groups".

> Sixty-three transfers to confirm one at a time block the classification too. Let the owner choose several and confirm them
> together: each pair in its own transaction, a result line by line, one failure does not stop the others. Ambiguous pairs stay
> out of the bulk choice. No box ticked on opening, no automatic confirmation.

## Outline

- **0:00 – 1:30** Three hundred and twenty-one payments and zero decisions.
- **1:30 – 3:00** Same text, same group.
- **3:00 – 5:00** The danger: counting the same cost twice.
- **5:00 – 6:30** Ninety euros at the bank, one hundred and nine on the invoice.
- **6:30 – 8:00** One decision per group, and transfers in bulk.
- **8:00 – 9:00** The test that only fails at 13:37.
- **9:00 – 10:00** The limits.

## Full text

I looked in the database to see what I had really used. And I found this: three hundred and twenty-one bank payments to classify,
and none classified. Zero.

It is not a bug. The page was there and it worked. But faced with three hundred rows to go through one by one, I do not even
start.

Those rows repeat, though. Sixty-nine are the same bank fee. Twenty-four are the cost of a transfer. Then advertising, servers,
subscriptions. If I put together the ones with the same description, there are forty-eight groups.

So now the page shows groups. Code makes them, with a simple rule: it takes the text, removes case, accents, punctuation and words
with numbers, and checks whether it is equal. The whole text, not just the beginning. Two bank transfers start with the same
words, but if the recipient changes, the group changes. No artificial intelligence.

So far it is easy. The problem is that deciding by group is fast even when you are wrong.

Look at the server payments. The money left the account, so they look like expenses. But that supplier's invoice has already
arrived, and the cost is already in the accounts. If I say "it is an expense", I count it twice. The same goes for the sixty
debits to PayPal: they are not expenses, they are money moving from one of my accounts to another.

So before letting me choose, the code adds a signal. "Looks like an internal transfer." "Looks like it is already in an invoice",
and it tells me which one. To say so it wants the same amount, the same supplier and close dates. And each invoice explains one
payment only. Otherwise a fee that is equal every month would make a year of payments disappear with a single invoice.

Trying it on the real data revealed something I had not expected. A foreign subscription: ninety euros leave the bank, the invoice
says one hundred and nine eighty. The difference is VAT, which with a foreign supplier I declare myself and do not pay to them. The
code only looked at the total and did not connect the two. Now it looks at the net amount too, and says so.

The signal says "looks like". It blocks nothing and decides nothing. No box is ticked when the page opens. One button picks the
payments without signals, another picks those already in an invoice. Then I choose the category, or write why it is not an expense.
If I try to call something with a signal an expense, the confirmation tells me. And if I classified that group before, it reminds
me what I chose.

Internal transfers can now be confirmed together too. Each pair on its own: if one fails, the others stay. The doubtful ones, where
a payment has two possible matches, stay out and are checked one at a time.

And then there is the story of 13:37. I rerun every test and one fails that has nothing to do with this: the one with hostile
texts. I try later and it passes. The hostile text invents a discount of thirty-seven percent, and a check must notice that the
number is not in the data. But the time was in the data. And the time was thirteen thirty-seven.

We fixed the test with a number no clock can contain. The real check still has that gap, and we wrote it on the list of things to
do.

The limits. If an invoice is missing from Fatture in Cloud, the code cannot signal it. If the supplier's name is very different from
the one at the bank, there is no signal. That is why the last look is still mine. But now it is forty-eight looks, not three
hundred.
