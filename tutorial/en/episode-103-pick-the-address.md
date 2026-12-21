# Episode 103 — Two addresses, one click

Expected length: about 10 minutes.

## Goal

By the end of the episode the program says which clients and suppliers have no email and why, and when Fatture in Cloud holds several
addresses the owner picks one with a click.

## Optimised prompts

### Prompt 1 — Picking among the addresses found

Origin: state observed in the database on 21 December 2026 after the first real read of the address book (21 emails filled; 5 records
with several addresses and 2 with only a certified one, merely counted; no email for the two clients with the largest overdue
amounts, €9,760.00 and €6,832.00); episode 102; owner's choice of 21 December 2026, "Pick the address".

> The import says "five records have several addresses", but not which ones. To find out you have to open Fatture in Cloud and search
> by hand. And the two clients who owe the most are still without an address.
>
> 1. **Remember the reason**: for each client and supplier we save what the email field looked like at the last read: several
>    addresses, invalid text, certified email only, empty. With several addresses, the valid ones are saved. The certified email is
>    not saved.
> 2. **One click**: where the email is missing, the record shows the addresses found and the owner picks one. The program recommends
>    none. Only an address that was found can be picked, and only if the field is still empty by then.
> 3. **The list**: clients and suppliers can be filtered by "no email", with the reason next to the name.
> 4. **From the reminders**: clients with overdue instalments and no address appear with the reason, and the choice is made there.
> 5. The same address written twice is not a choice: it counts as one.
> 6. Nothing is sent, nothing is written to Fatture in Cloud, no address goes to the logs or the models.

## Outline

- **0:00 – 1:30** Twenty-one addresses arrived, but not the two I needed.
- **1:30 – 3:00** A count is not information.
- **3:00 – 5:00** Why the program does not choose for me.
- **5:00 – 6:30** One click, and everything behind it.
- **6:30 – 8:00** The same one twice, and an address cut in half.
- **8:00 – 10:00** The reason next to the name.

## Full text

In the last episode the program read the address book of Fatture in Cloud. Twenty-one email addresses filled in five seconds. I was
happy. Then I looked at who owes me money. Four clients. Two of them now have an address: together they make three thousand two hundred
euros. The other two do not. And those two make sixteen thousand five hundred.

The import had left me a warning. It said: five records are still without an email, because there are several addresses in the same
field. True. But which five? It did not say. I had to open the other program and look for them by hand, one by one.

It is a mistake I often make when I write software. The program knows something, sums it up in a number, and throws the rest away. A
number tells me there is a problem. A name tells me where to go.

So, first thing: remember. For each client the program now saves what the field looked like when it read it. Several addresses. Wrong
text. Only a certified email. Or empty. And if there is more than one address, it keeps the valid ones.

Then it shows them to me, and I pick one. Each address has its own button.

I could have let the program choose. Take the first, right? Or the one that starts with "accounts". But the first is first because
someone wrote it first, maybe three years ago. That reminder says how much a company owes me. If it reaches the wrong person, I have
told a client's business to someone who should not know it. So the program shows and does not advise. It says exactly that: it
recommends none.

Behind that click there are two checks. The first: the address must be one of those found. The button is not a door for writing
anything at all. The second: the field must still be empty. Maybe I have two windows open, and in the other one I already typed it by
hand. In that case the one typed by hand wins, and the program tells me.

The odd cases, as always, are the most fun. If the field holds the same address twice, once in capitals and once not, that is not a
choice: it is one address, and it fills itself in. If there is one good address next to a piece of text, the program does not pretend
nothing happened. It shows it to me and says: use it only if it is the right one.

And then one came out that I had not foreseen. The program reads at most a thousand characters of that field. If the cut falls in the
middle of an address, half of it is left. And half an address sometimes looks like a whole one: "dot it" instead of "dot italia". Now
the piece that was cut is thrown away.

I can choose in two places. In the client's record, and on the reminders page. There I see the name, how much they owe me, why the
address is missing, and the buttons. I pick one, and the client joins the list of those I can write to.

And the lists have a new filter: "no email". With the reason under the name. It is the same warning as yesterday, except that
yesterday it said five, and today it says who.

No email was sent, and nothing changed in Fatture in Cloud. If the field there has two addresses, it still has two. I only decided who
I will write to.
