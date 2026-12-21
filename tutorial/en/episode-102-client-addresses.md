# Episode 102 — Nineteen thousand euros and no address

Expected length: about 10 minutes.

## Goal

By the end of the episode the import from Fatture in Cloud also brings the email addresses of clients and suppliers, so reminders
can be prepared, always with the owner's consent.

## Optimised prompts

### Prompt 1 — Client and supplier addresses from Fatture in Cloud

Origin: state observed in the database on 21 December 2026 (five issued invoices overdue and unpaid for €19,794.50, no address for
those clients; no email for 29 clients out of 30 and 23 suppliers out of 23); baseline, sections 13 and 22; owner's choice of 21
December 2026, "Client emails from FIC".

> Reminders have been ready for weeks and not one has ever left: almost every address is missing from our records. Fatture in Cloud
> may have them, but the import only reads documents, which do not carry them.
>
> 1. **Read the contacts**: after the documents, the import reads the clients and suppliers of Fatture in Cloud, read-only, through
>    the Tool Gateway, with two new operations and two new permissions. Only identifier, email and certified email are requested.
> 2. **Fill only what is empty**: records are matched by their Fatture in Cloud identifier, never by name. An address written by the
>    owner never changes; one the owner removed does not come back by itself. No new client is created here.
> 3. **No guessing**: an invalid address, or several addresses in one field, is not used. The certified email is never used for
>    writing: we only say that it is the only one there. Cases are counted, and no address goes into the logs.
> 4. **If the permission is missing** the invoices are imported anyway, and a warning says what to grant.
> 5. **You can see where it comes from**: the record says "from Fatture in Cloud", and says so if the two addresses differ. The
>    reminders page says how many clients have no address and what to do.
> 6. Nothing is sent, nothing is written to Fatture in Cloud, no address goes to the models.

## Outline

- **0:00 – 1:30** Nineteen thousand euros to collect, zero reminders.
- **1:30 – 3:00** A perfect feature with one column missing.
- **3:00 – 5:00** Fill only what is empty.
- **5:00 – 6:30** The address I removed must not come back.
- **6:30 – 8:00** Certified email, two addresses, and no guessing.
- **8:00 – 10:00** Small permissions, and what I do not know yet.

## Full text

I have five overdue invoices. Together they make nineteen thousand seven hundred and ninety-four euros and fifty cents. And I have a
program that can prepare reminders: it works out what is missing, writes the text, asks for my approval and sends it. It has been
working for weeks. Reminders sent: zero.

I thought I was the lazy one. Then I looked in the database. How many of those clients have an email address on record? None. Out of
thirty clients, twenty-nine have none. Among suppliers, all twenty-three.

The program had created them by reading the invoices. And an invoice tells you the name, the VAT number, the amount. Not the email. I
had built the postman, the envelope and the stamp. The address on the envelope was missing.

Now, Fatture in Cloud also has an address book. So, after the invoices, the import reads that too. And it asks for only three things:
the identifier, the email, and whether there is a certified one. Not the phone, not the bank details, not the notes. What I do not
ask for, I do not have to protect.

The interesting part is deciding when to write. The rule is: only if the field is empty. If I wrote the address, mine wins, always. If
Fatture in Cloud has a different one, the record shows it to me and nothing more.

But there is a nasty case. Say an address is wrong, and I delete it. The field is now empty. Tomorrow at six the import finds it empty
and fills it. With the same wrong address. I delete it again, and the next day it is back.

That is why the program remembers the last address it read. If it is the same as before and the field is empty, I removed it, and it
leaves it empty. If a new one appears in Fatture in Cloud, then yes, it writes it.

Then, no guessing. If there are two addresses in the field, which one do I take? The first? What if the first is the accountant's? I
take neither, and I say: there are two here, you choose. If there is only a certified email, I do not use it. In Italy certified email
has legal value, a kind reminder does not. And if the text is not an address, I say so and move on.

The program counts these cases, but it does not write the addresses in the logs. They are people's data. One test uses recognisable
fake addresses, runs everything, and then looks for them in the warnings, the logs and the history. They must not be there.

There is also a bonus I like. In the morning the program reads the mail and looks for possible new clients. Now that it knows the
clients' addresses, it no longer mistakes an email from an old client for a new contact.

The permission is new and I have to grant it. Without it the invoices arrive anyway, and a warning tells me what is missing. Reading
the address book must never put the accounts at risk.

And now what I do not know. I do not know whether those addresses are in Fatture in Cloud at all. Maybe the field is empty there too,
because I have always sent the invoices by hand. Then the program will tell me, client by client, and I will write them myself. Five
addresses, two minutes. But at least I will know that those two minutes stood between me and nineteen thousand euros.

And no reminder leaves by itself. For each one I read the text, look at who it goes to, and say yes.
