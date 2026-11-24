-- Migrazione 0052: riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (24/11/2026, Sprint 5,
-- puntata 57; segue la 0051, che resta com'era salvo il guardiano dei giroconti, rifatto qui). Il codice propone gli
-- abbinamenti (regole pure di core, calcolate alla lettura e mai salvate); si salvano solo la conferma del proprietario,
-- il suo annullamento e lo scarto di una proposta. Nessuna scrittura su Fatture in Cloud: una rata pagata in banca ma non
-- in Fatture in Cloud resta tale e si segnala (la scrittura, con il consenso L2, arriverà dopo).
--
-- 1. `payment_matches`: l'abbinamento confermato dal proprietario (`confirmed`), con nota facoltativa. Sola aggiunta:
--    l'unica modifica è l'annullamento (`cancelled`, una volta sola) con autore, ora del database e motivo obbligatorio;
--    nessuna cancellazione. Le assegnazioni entrano solo nella transazione che crea l'abbinamento (`inserted_xact`), e
--    alla fine di quella transazione (vincolo differito) l'abbinamento ne ha almeno una, è «un movimento e N rate» o
--    «N movimenti e una rata», con le fatture tutte nello stesso verso.
-- 2. `payment_match_allocations`: quanto di un movimento copre una rata, `amount` > 0 nella valuta della rata (copiata in
--    `currency` e controllata). Immutabili. Il guardiano, sotto il lock consultivo
--    `iconweave:payment-matches:<azienda>` (lo stesso del codice) e con la riga del movimento bloccata, vuole:
--    - movimento lordo (`transaction`, mai una commissione) e fuori da ogni giroconto confermato;
--    - rata non rimossa da Fatture in Cloud e non stornata;
--    - verso coerente: fattura emessa ⇒ movimento in entrata, ricevuta ⇒ in uscita; nota di credito al contrario;
--    - valuta: rata in EUR ⇒ si confronta l'importo in euro del movimento; rata in un'altra valuta ⇒ il movimento ha
--      quella valuta d'origine e si confronta `original_amount`; un movimento si abbina in una valuta sola;
--    - somma delle assegnazioni degli abbinamenti non annullati ≤ |importo confrontabile del movimento| e ≤ importo
--      della rata.
--    Movimento e rata sono della stessa azienda (chiavi esterne composte).
-- 3. `payment_match_discards`: scarto di una proposta (un movimento e da 1 a 5 rate, in ordine e senza ripetizioni) con
--    motivo obbligatorio e autore; sola aggiunta; una proposta scartata non si ripropone (indice unico).
-- 4. Giroconti: il guardiano della 0051 in più rifiuta la conferma di un giroconto su un movimento abbinato a una
--    fattura, con la riga del movimento bloccata (così un abbinamento e un giroconto in corsa sullo stesso movimento non
--    entrano entrambi).
-- Nessun tipo d'audit nuovo: i giroconti non scrivono audit, e nemmeno la riconciliazione.
-- Tre tabelle nuove: 72.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Abbinamenti
-- ---------------------------------------------------------------------------------------------------------------

create table payment_matches (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  status           text not null default 'confirmed',
  note             text,
  confirmed_by     uuid not null,
  confirmed_at     timestamptz not null default now(),
  cancelled_by     uuid,
  cancelled_at     timestamptz,
  cancel_reason    text,
  -- transazione che l'ha creato (scritta dal guardiano): le assegnazioni entrano solo lì
  inserted_xact    bigint not null default 0,
  constraint payment_matches_organization_id_id_uq unique (organization_id, id),
  constraint payment_matches_confirmed_by_fkey foreign key (organization_id, confirmed_by) references users (organization_id, id),
  constraint payment_matches_cancelled_by_fkey foreign key (organization_id, cancelled_by) references users (organization_id, id),
  constraint payment_matches_status_ck check (coalesce(
    (status = 'confirmed' and cancelled_by is null and cancelled_at is null and cancel_reason is null)
    or (status = 'cancelled' and cancelled_by is not null and cancelled_at is not null and cancel_reason is not null),
    false)),
  constraint payment_matches_note_ck check (note is null or (btrim(note) <> '' and char_length(note) <= 500)),
  constraint payment_matches_cancel_reason_ck check (
    cancel_reason is null or (btrim(cancel_reason) <> '' and char_length(cancel_reason) <= 500))
);
--> statement-breakpoint
create index payment_matches_confirmed_idx on payment_matches (organization_id, confirmed_at desc, id);
--> statement-breakpoint

-- Abbinamenti: nascono confermati (nella transazione segnata in `inserted_xact`); poi l'unica modifica è l'annullamento,
-- una volta sola (ora del database); nessuna cancellazione.
create function payment_matches_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payment_matches_guard: un abbinamento non si cancella: si annulla';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'confirmed' then
      raise exception 'payment_matches_guard: un abbinamento nasce confermato' using errcode = 'check_violation';
    end if;
    new.inserted_xact := pg_current_xact_id()::text::bigint;
    return new;
  end if;
  if old.status <> 'confirmed' or new.status <> 'cancelled' then
    raise exception 'payment_matches_guard: si annulla solo un abbinamento confermato, una volta sola' using errcode = 'check_violation';
  end if;
  if new.organization_id <> old.organization_id or new.note is distinct from old.note or new.confirmed_by <> old.confirmed_by
    or new.confirmed_at <> old.confirmed_at or new.inserted_xact <> old.inserted_xact then
    raise exception 'payment_matches_guard: un abbinamento non si modifica: si annulla' using errcode = 'check_violation';
  end if;
  new.cancelled_at := now();
  return new;
end $$;
--> statement-breakpoint
create trigger payment_matches_guard before insert or update or delete on payment_matches
  for each row execute function payment_matches_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Assegnazioni
-- ---------------------------------------------------------------------------------------------------------------

create table payment_match_allocations (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references organizations(id),
  match_id             uuid not null,
  bank_transaction_id  uuid not null,
  invoice_payment_id   uuid not null,
  -- importo assegnato, positivo, nella valuta della rata
  amount               numeric(14, 2) not null,
  currency             char(3) not null,
  created_at           timestamptz not null default now(),
  constraint payment_match_allocations_organization_id_id_uq unique (organization_id, id),
  constraint payment_match_allocations_pair_uq unique (organization_id, match_id, bank_transaction_id, invoice_payment_id),
  constraint payment_match_allocations_match_fkey foreign key (organization_id, match_id)
    references payment_matches (organization_id, id),
  constraint payment_match_allocations_transaction_fkey foreign key (organization_id, bank_transaction_id)
    references bank_transactions (organization_id, id),
  constraint payment_match_allocations_payment_fkey foreign key (organization_id, invoice_payment_id)
    references invoice_payments (organization_id, id),
  constraint payment_match_allocations_amount_ck check (amount > 0),
  constraint payment_match_allocations_currency_ck check (currency ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
create index payment_match_allocations_transaction_idx on payment_match_allocations (organization_id, bank_transaction_id);
--> statement-breakpoint
create index payment_match_allocations_payment_idx on payment_match_allocations (organization_id, invoice_payment_id);
--> statement-breakpoint

-- Assegnazioni: immutabili, solo nella transazione che crea l'abbinamento; i limiti sotto il lock consultivo
-- dell'azienda e con il movimento e la rata bloccati (`for no key update`: i controlli delle chiavi esterne non
-- aspettano, un giroconto o un'altra assegnazione sullo stesso movimento sì).
create function payment_match_allocations_guard() returns trigger language plpgsql as $$
declare
  m_status text;
  m_xact bigint;
  t_amount numeric;
  t_currency text;
  t_kind text;
  t_orig_amount numeric;
  t_orig_currency text;
  p_amount numeric;
  p_currency text;
  p_status text;
  p_removed timestamptz;
  inv_direction text;
  inv_type text;
  expected_sign integer;
  comparable numeric;
  used numeric;
begin
  if tg_op <> 'INSERT' then
    raise exception 'payment_match_allocations_guard: un''assegnazione non si modifica né si cancella: si annulla l''abbinamento';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('iconweave:payment-matches:' || new.organization_id::text, 0));
  select m.status, m.inserted_xact into m_status, m_xact from payment_matches m
    where m.organization_id = new.organization_id and m.id = new.match_id;
  -- abbinamento di un'altra azienda o inesistente: lo rifiuta la chiave esterna
  if m_status is null then
    return new;
  end if;
  if m_status <> 'confirmed' or m_xact <> pg_current_xact_id()::text::bigint then
    raise exception 'payment_match_allocations_guard: le assegnazioni entrano solo nella transazione che crea l''abbinamento'
      using errcode = 'check_violation';
  end if;
  select t.amount, t.currency, t.entry_kind, t.original_amount, t.original_currency
    into t_amount, t_currency, t_kind, t_orig_amount, t_orig_currency
    from bank_transactions t
    where t.organization_id = new.organization_id and t.id = new.bank_transaction_id
    for no key update;
  select p.amount, p.currency, p.status, p.removed_at, i.direction, i.document_type
    into p_amount, p_currency, p_status, p_removed, inv_direction, inv_type
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    where p.organization_id = new.organization_id and p.id = new.invoice_payment_id
    for no key update of p;
  -- movimento o rata di un'altra azienda o inesistenti: lo rifiuta la chiave esterna
  if t_amount is null or p_amount is null then
    return new;
  end if;
  if t_kind <> 'transaction' then
    raise exception 'payment_match_movement_not_allowed: una commissione non si abbina a una fattura'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from internal_transfers x
    where x.organization_id = new.organization_id and x.status = 'confirmed'
      and (x.outgoing_transaction_id = new.bank_transaction_id or x.incoming_transaction_id = new.bank_transaction_id)
  ) then
    raise exception 'payment_match_movement_not_allowed: il movimento è in un giroconto confermato'
      using errcode = 'check_violation';
  end if;
  if p_removed is not null or p_status = 'reversed' then
    raise exception 'payment_match_installment_not_allowed: la rata è rimossa da Fatture in Cloud o stornata'
      using errcode = 'check_violation';
  end if;
  if new.currency <> p_currency then
    raise exception 'payment_match_currency: l''assegnazione non è nella valuta della rata' using errcode = 'check_violation';
  end if;
  -- fattura emessa o nota di credito ricevuta ⇒ entrata; fattura ricevuta o nota di credito emessa ⇒ uscita
  expected_sign := case when (inv_direction = 'issued') = (inv_type = 'invoice') then 1 else -1 end;
  if sign(t_amount) <> expected_sign then
    raise exception 'payment_match_direction: il verso del movimento non è quello della fattura' using errcode = 'check_violation';
  end if;
  if p_currency = t_currency then
    comparable := abs(t_amount);
  elsif t_orig_currency = p_currency then
    comparable := abs(t_orig_amount);
  else
    raise exception 'payment_match_currency: il movimento non è nella valuta della rata' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from payment_match_allocations a
    join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
    where a.organization_id = new.organization_id and a.bank_transaction_id = new.bank_transaction_id
      and m.status = 'confirmed' and a.currency <> new.currency
  ) then
    raise exception 'payment_match_currency: il movimento è già abbinato in un''altra valuta' using errcode = 'check_violation';
  end if;
  select coalesce(sum(a.amount), 0) into used from payment_match_allocations a
    join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
    where a.organization_id = new.organization_id and a.bank_transaction_id = new.bank_transaction_id and m.status = 'confirmed';
  if used + new.amount > comparable then
    raise exception 'payment_match_movement_exceeded: le assegnazioni superano l''importo del movimento'
      using errcode = 'check_violation';
  end if;
  select coalesce(sum(a.amount), 0) into used from payment_match_allocations a
    join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
    where a.organization_id = new.organization_id and a.invoice_payment_id = new.invoice_payment_id and m.status = 'confirmed';
  if used + new.amount > p_amount then
    raise exception 'payment_match_installment_exceeded: le assegnazioni superano l''importo della rata'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger payment_match_allocations_guard before insert or update or delete on payment_match_allocations
  for each row execute function payment_match_allocations_guard();
--> statement-breakpoint

-- Alla fine della transazione che lo crea, l'abbinamento ha almeno un'assegnazione, ha la forma «un movimento e N rate»
-- o «N movimenti e una rata», e le sue fatture sono tutte nello stesso verso.
create function payment_matches_complete() returns trigger language plpgsql as $$
declare
  n integer;
  movements integer;
  installments integer;
  directions integer;
begin
  select count(*), count(distinct a.bank_transaction_id), count(distinct a.invoice_payment_id), count(distinct i.direction)
    into n, movements, installments, directions
    from payment_match_allocations a
    join invoice_payments p on p.organization_id = a.organization_id and p.id = a.invoice_payment_id
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    where a.organization_id = new.organization_id and a.match_id = new.id;
  if n = 0 then
    raise exception 'payment_matches_complete: un abbinamento ha almeno un''assegnazione' using errcode = 'check_violation';
  end if;
  if movements > 1 and installments > 1 then
    raise exception 'payment_matches_complete: un abbinamento è un movimento con più rate o più movimenti con una rata'
      using errcode = 'check_violation';
  end if;
  if directions > 1 then
    raise exception 'payment_matches_complete: le fatture di un abbinamento sono tutte emesse o tutte ricevute'
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger payment_matches_complete after insert on payment_matches
  deferrable initially deferred for each row execute function payment_matches_complete();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Scarti delle proposte
-- ---------------------------------------------------------------------------------------------------------------

create table payment_match_discards (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references organizations(id),
  bank_transaction_id  uuid not null,
  -- rate della proposta, in ordine crescente e senza ripetizioni (da 1 a 5)
  invoice_payment_ids  uuid[] not null,
  reason               text not null,
  created_by           uuid not null,
  created_at           timestamptz not null default now(),
  constraint payment_match_discards_organization_id_id_uq unique (organization_id, id),
  constraint payment_match_discards_transaction_fkey foreign key (organization_id, bank_transaction_id)
    references bank_transactions (organization_id, id),
  constraint payment_match_discards_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint payment_match_discards_ids_ck check (
    cardinality(invoice_payment_ids) between 1 and 5 and array_position(invoice_payment_ids, null) is null),
  constraint payment_match_discards_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 500)
);
--> statement-breakpoint
create unique index payment_match_discards_uq on payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids);
--> statement-breakpoint

-- Scarti: sola aggiunta; le rate in ordine crescente, senza ripetizioni, tutte della stessa azienda.
create function payment_match_discards_guard() returns trigger language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'payment_match_discards_guard: uno scarto non si modifica né si cancella';
  end if;
  if new.invoice_payment_ids is distinct from (
    select array_agg(x order by x) from (select distinct unnest(new.invoice_payment_ids) as x) s
  ) then
    raise exception 'payment_match_discards_guard: le rate dello scarto vanno in ordine crescente e senza ripetizioni'
      using errcode = 'check_violation';
  end if;
  if (select count(*) from invoice_payments p
      where p.organization_id = new.organization_id and p.id = any (new.invoice_payment_ids)) <> cardinality(new.invoice_payment_ids) then
    raise exception 'payment_match_discards_guard: una rata dello scarto non esiste in questa azienda'
      using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger payment_match_discards_guard before insert or update or delete on payment_match_discards
  for each row execute function payment_match_discards_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Giroconti: mai su un movimento abbinato a una fattura
-- ---------------------------------------------------------------------------------------------------------------

-- Come nella 0051 (nasce confermato o scartato, movimenti lordi, uscita e entrata dello stesso importo e valuta; poi solo
-- l'annullamento di una conferma) e in più: la conferma blocca le due righe dei movimenti e rifiuta un movimento con
-- un'assegnazione di un abbinamento non annullato.
create or replace function internal_transfers_guard() returns trigger language plpgsql as $$
declare
  out_amount numeric;
  out_currency text;
  out_kind text;
  in_amount numeric;
  in_currency text;
  in_kind text;
begin
  if tg_op = 'DELETE' then
    raise exception 'internal_transfers_guard: un giroconto non si cancella: si annulla';
  end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'confirmed' or new.status <> 'cancelled' then
      raise exception 'internal_transfers_guard: si annulla solo un giroconto confermato' using errcode = 'check_violation';
    end if;
    if new.organization_id <> old.organization_id or new.outgoing_transaction_id <> old.outgoing_transaction_id
      or new.outgoing_account_id <> old.outgoing_account_id or new.incoming_transaction_id <> old.incoming_transaction_id
      or new.incoming_account_id <> old.incoming_account_id or new.amount <> old.amount or new.currency <> old.currency
      or new.discard_reason is distinct from old.discard_reason or new.created_by <> old.created_by
      or new.created_at <> old.created_at then
      raise exception 'internal_transfers_guard: un giroconto non si modifica: si annulla' using errcode = 'check_violation';
    end if;
    new.cancelled_at := now();
    return new;
  end if;
  if new.status not in ('confirmed', 'discarded') then
    raise exception 'internal_transfers_guard: un giroconto nasce confermato o scartato' using errcode = 'check_violation';
  end if;
  select t.amount, t.currency, t.entry_kind into out_amount, out_currency, out_kind from bank_transactions t
    where t.organization_id = new.organization_id and t.id = new.outgoing_transaction_id;
  select t.amount, t.currency, t.entry_kind into in_amount, in_currency, in_kind from bank_transactions t
    where t.organization_id = new.organization_id and t.id = new.incoming_transaction_id;
  -- movimento di un'altra azienda o di un altro conto: lo rifiuta la chiave esterna
  if out_amount is null or in_amount is null then
    return new;
  end if;
  if out_kind <> 'transaction' or in_kind <> 'transaction' then
    raise exception 'internal_transfers_guard: una commissione non è un giroconto' using errcode = 'check_violation';
  end if;
  if out_amount >= 0 or in_amount <= 0 then
    raise exception 'internal_transfers_guard: serve un movimento in uscita e uno in entrata' using errcode = 'check_violation';
  end if;
  if -out_amount <> new.amount or in_amount <> new.amount then
    raise exception 'internal_transfers_guard: i due movimenti non hanno lo stesso importo del giroconto' using errcode = 'check_violation';
  end if;
  if out_currency <> new.currency or in_currency <> new.currency then
    raise exception 'internal_transfers_guard: i due movimenti non sono nella stessa valuta' using errcode = 'check_violation';
  end if;
  if new.status = 'confirmed' then
    perform 1 from bank_transactions t
      where t.organization_id = new.organization_id and t.id in (new.outgoing_transaction_id, new.incoming_transaction_id)
      order by t.id
      for no key update;
    if exists (
      select 1 from payment_match_allocations a
      join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
      where a.organization_id = new.organization_id and m.status = 'confirmed'
        and a.bank_transaction_id in (new.outgoing_transaction_id, new.incoming_transaction_id)
    ) then
      raise exception 'internal_transfers_matched: un movimento abbinato a una fattura non entra in un giroconto'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
