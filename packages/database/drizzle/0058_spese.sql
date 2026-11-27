-- Migrazione 0058: le spese (27/11/2026, Sprint 5, puntata 59, Prompt 1). Segue la 0057, che resta com'era (le
-- migrazioni 0000–0057 sono applicate e non si toccano: qui si rifanno con `create or replace` solo i guardiani dei
-- giroconti e delle assegnazioni).
--
-- Un solo elenco delle spese, calcolato alla lettura e mai salvato, da tre origini: le fatture e le spese ricevute di
-- Fatture in Cloud, le uscite di banca o PayPal senza fattura classificate dal proprietario, le spese inserite a mano con
-- il riferimento della ricevuta. Le categorie sono quelle dei documenti ricevuti in Fatture in Cloud. Nessuna regola del
-- database sceglie una categoria: la sceglie il proprietario. Nessun audit, come giroconti e abbinamenti.
--
-- 1. `fic_expense_categories`: le categorie lette dall'importazione (`GET /info/received_document_categories`), per
--    azienda, col nome come arriva; prima e ultima lettura; `missing_since` se non arrivano più. Nessuna cancellazione;
--    azienda, nome e prima lettura fissi.
-- 2. `invoices.category`: la categoria del documento ricevuto come arriva (null se manca), solo sulle ricevute.
-- 3. `bank_transaction_classifications`: l'esito del proprietario su un'uscita (`expense` con la categoria e una nota
--    facoltativa, `not_expense` con il motivo) o l'annullamento (`cancelled`, con il motivo), a versioni in fila per
--    movimento (1, 2, 3…): vale l'ultima; sola aggiunta. Il guardiano, con la riga del movimento bloccata (`for no key
--    update`, come i guardiani dei giroconti e delle assegnazioni), rifiuta un esito su un movimento in entrata, in un
--    giroconto confermato, abbinato a una fattura o pagamento di una spesa a mano non annullata, e una categoria sparita
--    da Fatture in Cloud; un annullamento solo se l'ultima versione è un esito.
-- 4. `manual_expenses`: spesa inserita a mano (data non nel futuro a Roma, importo in euro > 0, controparte come testo,
--    categoria non sparita, descrizione, riferimento della ricevuta: almeno uno tra numero, data ed emittente; il file non
--    si conserva) con il movimento di pagamento facoltativo: un'uscita lorda in euro dello stesso importo, senza esito, non
--    abbinata, fuori dai giroconti, non già pagamento di un'altra spesa a mano non annullata (indice unico parziale).
--    Sola aggiunta: l'unica modifica è l'annullamento con motivo (ora del database); una correzione è una spesa nuova.
-- 5. Giroconti e assegnazioni: i guardiani della 0052 e della 0053 in più rifiutano un movimento classificato come spesa
--    (ultima versione `expense`) o pagamento di una spesa a mano non annullata, salvo un annullamento prima.
-- Tre tabelle nuove: 77.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Categorie delle spese di Fatture in Cloud
-- ---------------------------------------------------------------------------------------------------------------
create table fic_expense_categories (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  name             text not null,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  missing_since    timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint fic_expense_categories_organization_id_id_uq unique (organization_id, id),
  constraint fic_expense_categories_name_uq unique (organization_id, name),
  constraint fic_expense_categories_name_ck check (btrim(name) <> '' and char_length(name) <= 200),
  constraint fic_expense_categories_seen_ck check (last_seen_at >= first_seen_at)
);
--> statement-breakpoint
create function fic_expense_categories_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'fic_expense_categories_guard: una categoria non si cancella: si segna non più presente';
  end if;
  if new.organization_id <> old.organization_id or new.name <> old.name or new.first_seen_at <> old.first_seen_at
    or new.created_at <> old.created_at then
    raise exception 'fic_expense_categories_guard: azienda, nome, prima lettura e data di creazione non cambiano'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger fic_expense_categories_guard before update or delete on fic_expense_categories
  for each row execute function fic_expense_categories_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Categoria del documento ricevuto
-- ---------------------------------------------------------------------------------------------------------------
alter table invoices add column category text;
--> statement-breakpoint
alter table invoices add constraint invoices_category_ck check (
  category is null or (direction = 'received' and btrim(category) <> '' and char_length(category) <= 200));
--> statement-breakpoint
create index invoices_category_idx on invoices (organization_id, category) where category is not null;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Classificazione delle uscite
-- ---------------------------------------------------------------------------------------------------------------
create table bank_transaction_classifications (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references organizations(id),
  bank_transaction_id  uuid not null,
  version              integer not null,
  kind                 text not null,
  category_id          uuid,
  note                 text,
  reason               text,
  created_by           uuid not null,
  created_at           timestamptz not null default now(),
  constraint bank_transaction_classifications_organization_id_id_uq unique (organization_id, id),
  constraint bank_transaction_classifications_version_uq unique (organization_id, bank_transaction_id, version),
  constraint bank_transaction_classifications_transaction_fkey foreign key (organization_id, bank_transaction_id)
    references bank_transactions (organization_id, id),
  constraint bank_transaction_classifications_category_fkey foreign key (organization_id, category_id)
    references fic_expense_categories (organization_id, id),
  constraint bank_transaction_classifications_created_by_fkey foreign key (organization_id, created_by)
    references users (organization_id, id),
  constraint bank_transaction_classifications_version_ck check (version >= 1),
  constraint bank_transaction_classifications_kind_ck check (coalesce(
    (kind = 'expense' and category_id is not null and reason is null)
    or (kind = 'not_expense' and category_id is null and note is null and reason is not null)
    or (kind = 'cancelled' and category_id is null and note is null and reason is not null),
    false)),
  constraint bank_transaction_classifications_note_ck check (note is null or (btrim(note) <> '' and char_length(note) <= 500)),
  constraint bank_transaction_classifications_reason_ck check (
    reason is null or (btrim(reason) <> '' and char_length(reason) <= 500))
);
--> statement-breakpoint
create index bank_transaction_classifications_latest_idx
  on bank_transaction_classifications (organization_id, bank_transaction_id, version desc);
--> statement-breakpoint
create index bank_transaction_classifications_category_idx
  on bank_transaction_classifications (organization_id, category_id) where category_id is not null;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Spese inserite a mano
-- ---------------------------------------------------------------------------------------------------------------
create table manual_expenses (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references organizations(id),
  spent_on             date not null,
  amount               numeric(14, 2) not null,
  currency             char(3) not null default 'EUR',
  counterparty         text not null,
  category_id          uuid not null,
  description          text not null,
  receipt_number       text,
  receipt_date         date,
  receipt_issuer       text,
  bank_transaction_id  uuid,
  status               text not null default 'active',
  created_by           uuid not null,
  created_at           timestamptz not null default now(),
  cancelled_by         uuid,
  cancelled_at         timestamptz,
  cancel_reason        text,
  constraint manual_expenses_organization_id_id_uq unique (organization_id, id),
  constraint manual_expenses_category_fkey foreign key (organization_id, category_id)
    references fic_expense_categories (organization_id, id),
  constraint manual_expenses_transaction_fkey foreign key (organization_id, bank_transaction_id)
    references bank_transactions (organization_id, id),
  constraint manual_expenses_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint manual_expenses_cancelled_by_fkey foreign key (organization_id, cancelled_by) references users (organization_id, id),
  constraint manual_expenses_amount_ck check (amount > 0),
  constraint manual_expenses_currency_ck check (currency = 'EUR'),
  constraint manual_expenses_texts_ck check (
    btrim(counterparty) <> '' and char_length(counterparty) <= 200
    and btrim(description) <> '' and char_length(description) <= 500
    and (receipt_number is null or (btrim(receipt_number) <> '' and char_length(receipt_number) <= 100))
    and (receipt_issuer is null or (btrim(receipt_issuer) <> '' and char_length(receipt_issuer) <= 200))),
  constraint manual_expenses_receipt_ck check (
    receipt_number is not null or receipt_date is not null or receipt_issuer is not null),
  constraint manual_expenses_status_ck check (coalesce(
    (status = 'active' and cancelled_by is null and cancelled_at is null and cancel_reason is null)
    or (status = 'cancelled' and cancelled_by is not null and cancelled_at is not null and cancel_reason is not null),
    false)),
  constraint manual_expenses_cancel_reason_ck check (
    cancel_reason is null or (btrim(cancel_reason) <> '' and char_length(cancel_reason) <= 500))
);
--> statement-breakpoint
create unique index manual_expenses_transaction_active_uq on manual_expenses (organization_id, bank_transaction_id)
  where status = 'active' and bank_transaction_id is not null;
--> statement-breakpoint
create index manual_expenses_spent_idx on manual_expenses (organization_id, spent_on desc, id);
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Condizioni comuni sul movimento (chiamate dai guardiani con la riga già bloccata)
-- ---------------------------------------------------------------------------------------------------------------

-- Il movimento è in un giroconto confermato.
create function bank_transaction_in_transfer(org uuid, tx uuid) returns boolean language sql stable as $$
  select exists (
    select 1 from internal_transfers x
    where x.organization_id = org and x.status = 'confirmed'
      and (x.outgoing_transaction_id = tx or x.incoming_transaction_id = tx))
$$;
--> statement-breakpoint

-- Il movimento ha un'assegnazione di un abbinamento confermato a una fattura.
create function bank_transaction_matched(org uuid, tx uuid) returns boolean language sql stable as $$
  select exists (
    select 1 from payment_match_allocations a
    join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
    where a.organization_id = org and a.bank_transaction_id = tx and m.status = 'confirmed')
$$;
--> statement-breakpoint

-- Ultimo tipo di versione della classificazione del movimento (null se mai classificato).
create function bank_transaction_classification_kind(org uuid, tx uuid) returns text language sql stable as $$
  select c.kind from bank_transaction_classifications c
  where c.organization_id = org and c.bank_transaction_id = tx
  order by c.version desc limit 1
$$;
--> statement-breakpoint

-- Il movimento è il pagamento di una spesa a mano non annullata.
create function bank_transaction_pays_manual_expense(org uuid, tx uuid) returns boolean language sql stable as $$
  select exists (
    select 1 from manual_expenses e
    where e.organization_id = org and e.bank_transaction_id = tx and e.status = 'active')
$$;
--> statement-breakpoint

-- Classificazioni: sola aggiunta; la versione nuova è l'ultima del movimento + 1 (la prima è 1). Un esito solo su
-- un'uscita fuori da giroconti, abbinamenti e spese a mano, con una categoria non sparita; un annullamento solo dopo
-- un esito. La riga del movimento resta bloccata fino alla fine della transazione: un giroconto, un'assegnazione o una
-- spesa a mano in corsa sullo stesso movimento aspettano e poi vedono questa versione.
create function bank_transaction_classifications_guard() returns trigger language plpgsql as $$
declare
  t_amount numeric;
  latest integer;
  latest_kind text;
  c_missing timestamptz;
  c_found boolean;
begin
  if tg_op <> 'INSERT' then
    raise exception 'bank_transaction_classifications_guard: una classificazione non si modifica né si cancella: se ne scrive una nuova';
  end if;
  select t.amount into t_amount from bank_transactions t
    where t.organization_id = new.organization_id and t.id = new.bank_transaction_id
    for no key update;
  -- movimento di un'altra azienda o inesistente: lo rifiuta la chiave esterna
  if t_amount is null then
    return new;
  end if;
  select coalesce(max(c.version), 0) into latest from bank_transaction_classifications c
    where c.organization_id = new.organization_id and c.bank_transaction_id = new.bank_transaction_id;
  if new.version <> latest + 1 then
    raise exception 'bank_transaction_classifications_version: la versione nuova è %, non %', latest + 1, new.version
      using errcode = 'check_violation';
  end if;
  latest_kind := bank_transaction_classification_kind(new.organization_id, new.bank_transaction_id);
  if new.kind = 'cancelled' then
    if latest_kind is null or latest_kind = 'cancelled' then
      raise exception 'bank_transaction_classifications_not_classified: si annulla solo un esito'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if t_amount >= 0 then
    raise exception 'bank_transaction_classifications_not_allowed: si classifica solo un movimento in uscita'
      using errcode = 'check_violation';
  end if;
  if bank_transaction_in_transfer(new.organization_id, new.bank_transaction_id) then
    raise exception 'bank_transaction_classifications_not_allowed: il movimento è in un giroconto confermato'
      using errcode = 'check_violation';
  end if;
  if bank_transaction_matched(new.organization_id, new.bank_transaction_id) then
    raise exception 'bank_transaction_classifications_not_allowed: il movimento è abbinato a una fattura: la spesa è la fattura'
      using errcode = 'check_violation';
  end if;
  if bank_transaction_pays_manual_expense(new.organization_id, new.bank_transaction_id) then
    raise exception 'bank_transaction_classifications_not_allowed: il movimento è il pagamento di una spesa inserita a mano'
      using errcode = 'check_violation';
  end if;
  if new.kind = 'expense' then
    select true, c.missing_since into c_found, c_missing from fic_expense_categories c
      where c.organization_id = new.organization_id and c.id = new.category_id;
    -- categoria di un'altra azienda o inesistente: la rifiuta la chiave esterna
    if c_found and c_missing is not null then
      raise exception 'bank_transaction_classifications_category: la categoria non è più in Fatture in Cloud'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger bank_transaction_classifications_guard before insert or update or delete on bank_transaction_classifications
  for each row execute function bank_transaction_classifications_guard();
--> statement-breakpoint

-- Spese a mano: nascono attive, con il giorno non nel futuro (Europe/Rome), la categoria non sparita e, se c'è, il
-- movimento di pagamento ammesso (riga bloccata come nei guardiani di giroconti e assegnazioni); poi l'unica modifica è
-- l'annullamento, una volta sola (ora del database); nessuna cancellazione.
create function manual_expenses_guard() returns trigger language plpgsql as $$
declare
  t_amount numeric;
  t_currency text;
  t_kind text;
  c_missing timestamptz;
  c_found boolean;
  latest_kind text;
begin
  if tg_op = 'DELETE' then
    raise exception 'manual_expenses_guard: una spesa non si cancella: si annulla';
  end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'active' or new.status <> 'cancelled' then
      raise exception 'manual_expenses_guard: si annulla solo una spesa attiva, una volta sola' using errcode = 'check_violation';
    end if;
    if (to_jsonb(new) - 'status' - 'cancelled_by' - 'cancelled_at' - 'cancel_reason')
      is distinct from (to_jsonb(old) - 'status' - 'cancelled_by' - 'cancelled_at' - 'cancel_reason') then
      raise exception 'manual_expenses_guard: una spesa non si modifica: si annulla e se ne inserisce una nuova'
        using errcode = 'check_violation';
    end if;
    new.cancelled_at := now();
    return new;
  end if;
  if new.status <> 'active' then
    raise exception 'manual_expenses_guard: una spesa nasce attiva' using errcode = 'check_violation';
  end if;
  if new.spent_on > (now() at time zone 'Europe/Rome')::date then
    raise exception 'manual_expenses_date: il giorno della spesa è nel futuro' using errcode = 'check_violation';
  end if;
  select true, c.missing_since into c_found, c_missing from fic_expense_categories c
    where c.organization_id = new.organization_id and c.id = new.category_id;
  if c_found and c_missing is not null then
    raise exception 'manual_expenses_category: la categoria non è più in Fatture in Cloud' using errcode = 'check_violation';
  end if;
  if new.bank_transaction_id is not null then
    select t.amount, t.currency, t.entry_kind into t_amount, t_currency, t_kind from bank_transactions t
      where t.organization_id = new.organization_id and t.id = new.bank_transaction_id
      for no key update;
    -- movimento di un'altra azienda o inesistente: lo rifiuta la chiave esterna
    if t_amount is null then
      return new;
    end if;
    if t_kind <> 'transaction' or t_amount >= 0 or t_currency <> 'EUR' or -t_amount <> new.amount then
      raise exception 'manual_expenses_payment: il pagamento è un''uscita lorda in euro dello stesso importo della spesa'
        using errcode = 'check_violation';
    end if;
    if bank_transaction_in_transfer(new.organization_id, new.bank_transaction_id) then
      raise exception 'manual_expenses_payment: il movimento è in un giroconto confermato' using errcode = 'check_violation';
    end if;
    if bank_transaction_matched(new.organization_id, new.bank_transaction_id) then
      raise exception 'manual_expenses_payment: il movimento è abbinato a una fattura' using errcode = 'check_violation';
    end if;
    latest_kind := bank_transaction_classification_kind(new.organization_id, new.bank_transaction_id);
    if latest_kind is not null and latest_kind <> 'cancelled' then
      raise exception 'manual_expenses_payment: il movimento è già classificato: annulla prima la classificazione'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger manual_expenses_guard before insert or update or delete on manual_expenses
  for each row execute function manual_expenses_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Giroconti e assegnazioni: mai su un movimento che è già una spesa
-- ---------------------------------------------------------------------------------------------------------------

-- Come nella 0052 e in più: la conferma rifiuta un movimento classificato come spesa o pagamento di una spesa a mano.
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
    if bank_transaction_classification_kind(new.organization_id, new.outgoing_transaction_id) = 'expense'
      or bank_transaction_classification_kind(new.organization_id, new.incoming_transaction_id) = 'expense'
      or bank_transaction_pays_manual_expense(new.organization_id, new.outgoing_transaction_id)
      or bank_transaction_pays_manual_expense(new.organization_id, new.incoming_transaction_id) then
      raise exception 'internal_transfers_expense: un movimento classificato come spesa non entra in un giroconto: annulla prima la classificazione'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

-- Come nella 0053 e in più: rifiuta un movimento classificato come spesa o pagamento di una spesa a mano.
create or replace function payment_match_allocations_guard() returns trigger language plpgsql as $$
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
  p_invoice uuid;
  inv_direction text;
  inv_type text;
  inv_missing timestamptz;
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
  select p.amount, p.currency, p.status, p.removed_at, p.invoice_id, i.direction, i.document_type, i.missing_since
    into p_amount, p_currency, p_status, p_removed, p_invoice, inv_direction, inv_type, inv_missing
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
  if bank_transaction_classification_kind(new.organization_id, new.bank_transaction_id) = 'expense'
    or bank_transaction_pays_manual_expense(new.organization_id, new.bank_transaction_id) then
    raise exception 'payment_match_movement_not_allowed: il movimento è classificato come spesa: annulla prima la classificazione'
      using errcode = 'check_violation';
  end if;
  if p_removed is not null or p_status = 'reversed' then
    raise exception 'payment_match_installment_not_allowed: la rata è rimossa da Fatture in Cloud o stornata'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from invoice_payments q
    where q.organization_id = new.organization_id and q.invoice_id = p_invoice
      and q.status = 'reversed' and q.removed_at is null
  ) then
    raise exception 'payment_match_installment_not_allowed: il documento è stornato in Fatture in Cloud'
      using errcode = 'check_violation';
  end if;
  if p_status <> 'not_paid' then
    raise exception 'payment_match_installment_not_allowed: la rata è già pagata in Fatture in Cloud'
      using errcode = 'check_violation';
  end if;
  if inv_missing is not null then
    raise exception 'payment_match_installment_not_allowed: il documento non è più presente in Fatture in Cloud'
      using errcode = 'check_violation';
  end if;
  if p_amount <= 0 then
    raise exception 'payment_match_installment_not_allowed: la rata non ha un importo da incassare o da pagare'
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
