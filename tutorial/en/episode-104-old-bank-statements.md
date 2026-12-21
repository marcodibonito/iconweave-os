# Episode 104 — What if they have already paid?

Expected length: about 10 minutes.

## Goal

By the end of the episode the pages say up to which day the bank movements go, and a reminder is no longer prepared for an instalment
that is already paid according to the bank.

## Optimised prompts

### Prompt 1 — Up to which day we can see the bank

Origin: state observed in the database on 21 December 2026 (Intesa movements stop at 5 November and PayPal ones at 17 November; four of
the five instalments to collect fall due after 5 November); a reading of the reminders code, which ignores confirmed matches; baseline,
section 36; owner's choice of 21 December 2026, "Old bank statements".

> Reminders are almost ready to leave, but the program sees the bank only up to 5 November. If a client paid later, it cannot know. And
> an instalment already matched to a bank movement can still be chased, if it is open in Fatture in Cloud.
>
> 1. **How far we can see**: for each active account we say the last day covered by the statements uploaded. Beyond thirty days
>    (proposed value) the statement is old.
> 2. **Where it matters**: reminders, management accounts, reconciliation and bank say so at the top; the Home page lists it among the
>    things to look at. A warning, never a block.
> 3. **In the reminders, client by client**: we say whether the bank covers the due date. If not, a payment cannot be seen, and the
>    confirmation repeats it.
> 4. **Already paid at the bank**: an instalment with a confirmed match, even a partial one, is not chased and is not in the total.
>    This holds when preparing and again before sending. If there is an incoming payment that might settle it, we say so.
> 5. Nothing is written to Fatture in Cloud, no extra Telegram notices, no model.

## Outline

- **0:00 – 1:30** Chasing someone who has already paid.
- **1:30 – 3:00** An instalment paid at the bank, open in the books.
- **3:00 – 5:00** Up to which day can I see?
- **5:00 – 7:00** One due date, several accounts, and the gap in between.
- **7:00 – 8:30** Warning without accusing.
- **8:30 – 10:00** What no program can know.

## Full text

Reminders are almost ready. I have the addresses, I have the text. Only one thing is missing, the most ordinary one: being sure the
money has not already arrived.

Because there is something worse than not asking for your money. It is asking someone who has already paid you.

So I looked at what the program knows about my bank. It knows what I give it: I download the statement and upload it. The last one from
Intesa stops at 5 November. Today is 21 December. Of the five invoices I am waiting for, four fall due after 5 November. So for four
invoices out of five the program knows nothing. And it did not tell me.

Then, reading the code, I found something worse. Say the bank transfer has arrived and I have linked it to the invoice, in here. I
confirmed it myself, with my own click. But I have not marked it in Fatture in Cloud yet, and there the invoice is still open. Well:
the program let me chase that client anyway. Two parts of the same program, and one was not talking to the other.

That is the first thing I fixed. If an instalment is linked to a bank movement, even only in part, it is not chased. And the check runs
several times. When I open the list. When I prepare the email. And a moment before sending it, because between my yes and the moment it
leaves an hour can go by, and in that hour I may have linked the transfer. In that case the email stops, and my consent is not used up.

The second thing: telling me up to which day I can see. For each account, the last day covered. If more than thirty days have gone by,
the pages say so at the top, and the home page reminds me.

It sounds easy, but there is an interesting case. I have two accounts: the bank and PayPal. A client can pay into either. If I can see
the bank up to today and PayPal up to mid November, up to when can I see? Mid November. The one I see least is what counts.

And then the gaps. I have the October statement and the December one, and I forgot November. The last day I can see is in December, all
good? No. If the invoice fell due in November, the payment may be right there. So the program starts from the due date and goes on until
it finds a gap. And there it stops.

This is exactly why, when it asks me for a new statement, it also tells me from which day to download it: from the last one it already
has, included. It recognises duplicate movements and does not count them twice.

Words matter here. The program never writes "the client has not paid". It cannot know. It writes: "the bank is visible up to 5
November, a payment after that day does not appear". And if it sees an incoming payment that looks like that invoice, it does not say
"they have paid". It says "there is an incoming payment that might settle it", and takes me to look at it.

It blocks nothing. I can chase anyway, if I know what I am doing. But before the confirmation it repeats it, with the names.

And there is one thing no program can know: whether the client phoned me yesterday to say they will pay on Friday. For that there is my
yes, one for each email. And that is why, as long as it is up to me, that yes stays.
