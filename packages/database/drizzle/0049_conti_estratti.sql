-- Migrazione 0049: conti bancari ed estratti conto CAMT.053 caricati dal proprietario (23/11/2026, Sprint 5, puntata 55;
-- `docs/DECISIONI.md`, «Banca, spese, riconciliazione e bilancio gestionale»: estratti da file esportato dall'home banking,
-- nessuna credenziale bancaria, nessun collegamento PSD2; baseline v3.2 sezione 36, Area Contabile).
--
-- Primo passo di un blocco: dopo verranno le spese, la riconciliazione con le fatture, la scrittura su Fatture in Cloud con
-- il consenso e il bilancio gestionale. Qui nulla di tutto questo: i movimenti hanno un `id` stabile e immutabile a cui
-- quelle tabelle si collegheranno con una chiave esterna composta `(organization_id, id)`.
--
-- 1. `bank_accounts`: conti dell'azienda, inseriti a mano (nome, IBAN normalizzato e unico per azienda, solo euro per ora,
--    attivo). Nessuna cancellazione (un conto chiuso si disattiva); IBAN e valuta non cambiano dopo il primo estratto.
-- 2. `bank_statement_imports`: un caricamento per estratto (`Stmt`) di un file. Un file con più estratti (anche di conti
--    diversi, tutti noti) dà più righe, con lo stesso `file_sha256` e `statement_index` 0, 1, 2…: l'unicità è
--    `(organization_id, file_sha256, statement_index)`, così lo stesso file non entra due volte nemmeno in corsa (la riga
--    0 si scontra). Il file NON si salva: si conservano i movimenti, il periodo, i saldi e l'impronta SHA-256 del file,
--    che basta a riconoscerlo; il file originale resta all'home banking e al proprietario (meno dati personali delle
--    controparti tenuti due volte). Immutabile; i conteggi tornano (`entries_new + entries_existing = entries_read`) e i
--    movimenti nuovi collegati al caricamento sono esattamente `entries_new` (controllo a fine transazione);
--    `inserted_xact` (transazione che l'ha inserito, scritta dal trigger) fa sì che un movimento entri solo insieme al
--    suo caricamento, mai dopo.
-- 3. `bank_transactions`: movimenti contabilizzati, col segno (`amount` ≠ 0, `direction` coerente), la controparte,
--    la causale, i riferimenti della banca e la chiave di deduplica (`dedup_key`, unica per azienda e conto: `svcr:` col
--    riferimento della banca, altrimenti `hash:` con l'impronta, regola `bankDedupKeys` di core). `import_id` è il primo
--    caricamento che l'ha portato, dello stesso conto. Immutabili e mai cancellati.
-- Tre tabelle nuove: 67.

create table bank_accounts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  name             text not null,
  iban             text not null,
  currency         char(3) not null default 'EUR',
  active           boolean not null default true,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint bank_accounts_organization_id_id_uq unique (organization_id, id),
  constraint bank_accounts_iban_uq unique (organization_id, iban),
  constraint bank_accounts_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint bank_accounts_name_ck check (btrim(name) <> '' and char_length(name) <= 120),
  -- forma dell'IBAN normalizzato (maiuscole, senza spazi); lunghezza del paese e modulo 97 li controlla l'API (core)
  constraint bank_accounts_iban_ck check (iban ~ '^[A-Z]{2}[0-9]{2}[0-9A-Z]{11,30}$'),
  constraint bank_accounts_currency_ck check (currency = 'EUR')
);
--> statement-breakpoint

create table bank_statement_imports (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id),
  account_id        uuid not null,
  file_name         text not null,
  file_sha256       text not null,
  statement_index   smallint not null,
  statement_count   smallint not null,
  camt_version      text not null,
  message_id        text,
  statement_ref     text,
  period_from       date not null,
  period_to         date not null,
  opening_balance   numeric(14, 2) not null,
  closing_balance   numeric(14, 2) not null,
  currency          char(3) not null default 'EUR',
  entries_read      integer not null,
  entries_new       integer not null,
  entries_existing  integer not null,
  pending_skipped   integer not null,
  uploaded_by       uuid not null,
  uploaded_at       timestamptz not null default now(),
  -- transazione che ha inserito il caricamento (scritta dal trigger, mai dal chiamante): i movimenti entrano solo in quella
  inserted_xact     bigint not null default 0,
  constraint bank_statement_imports_organization_id_id_uq unique (organization_id, id),
  -- serve alla chiave esterna dei movimenti: il caricamento è dello stesso conto del movimento
  constraint bank_statement_imports_account_uq unique (organization_id, id, account_id),
  constraint bank_statement_imports_file_uq unique (organization_id, file_sha256, statement_index),
  constraint bank_statement_imports_account_id_fkey foreign key (organization_id, account_id)
    references bank_accounts (organization_id, id),
  constraint bank_statement_imports_uploaded_by_fkey foreign key (organization_id, uploaded_by)
    references users (organization_id, id),
  -- solo il nome, senza percorso né caratteri di controllo
  constraint bank_statement_imports_file_name_ck check (
    btrim(file_name) <> '' and char_length(file_name) <= 255 and file_name !~ '[/\\[:cntrl:]]'),
  constraint bank_statement_imports_sha_ck check (file_sha256 ~ '^[0-9a-f]{64}$'),
  constraint bank_statement_imports_index_ck check (statement_count between 1 and 1000 and statement_index >= 0 and statement_index < statement_count),
  constraint bank_statement_imports_version_ck check (camt_version in ('001.02', '001.03', '001.04', '001.05', '001.06', '001.07', '001.08')),
  constraint bank_statement_imports_refs_ck check (
    (message_id is null or (btrim(message_id) <> '' and char_length(message_id) <= 140))
    and (statement_ref is null or (btrim(statement_ref) <> '' and char_length(statement_ref) <= 140))),
  constraint bank_statement_imports_period_ck check (period_from <= period_to),
  constraint bank_statement_imports_currency_ck check (currency = 'EUR'),
  constraint bank_statement_imports_counts_ck check (
    entries_read >= 0 and entries_new >= 0 and entries_existing >= 0 and pending_skipped >= 0
    and entries_new + entries_existing = entries_read)
);
--> statement-breakpoint

create table bank_transactions (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id),
  account_id             uuid not null,
  import_id              uuid not null,
  booking_date           date not null,
  value_date             date,
  amount                 numeric(14, 2) not null,
  currency               char(3) not null default 'EUR',
  direction              text not null,
  reversal               boolean not null default false,
  batch_count            integer not null default 1,
  counterparty_name      text,
  counterparty_iban      text,
  remittance             text,
  creditor_reference     text,
  account_servicer_ref   text,
  end_to_end_id          text,
  transaction_id         text,
  bank_transaction_code  text,
  dedup_key              text not null,
  created_at             timestamptz not null default now(),
  constraint bank_transactions_organization_id_id_uq unique (organization_id, id),
  constraint bank_transactions_dedup_uq unique (organization_id, account_id, dedup_key),
  constraint bank_transactions_account_id_fkey foreign key (organization_id, account_id)
    references bank_accounts (organization_id, id),
  constraint bank_transactions_import_id_fkey foreign key (organization_id, import_id, account_id)
    references bank_statement_imports (organization_id, id, account_id),
  constraint bank_transactions_amount_ck check (amount <> 0),
  constraint bank_transactions_direction_ck check (
    direction in ('incoming', 'outgoing') and (direction = 'incoming') = (amount > 0)),
  constraint bank_transactions_currency_ck check (currency = 'EUR'),
  constraint bank_transactions_batch_ck check (batch_count >= 0),
  constraint bank_transactions_counterparty_iban_ck check (
    counterparty_iban is null or counterparty_iban ~ '^[A-Z]{2}[0-9]{2}[0-9A-Z]{11,30}$'),
  constraint bank_transactions_texts_ck check (
    (counterparty_name is null or (btrim(counterparty_name) <> '' and char_length(counterparty_name) <= 200))
    and (remittance is null or (btrim(remittance) <> '' and char_length(remittance) <= 2000))
    and (creditor_reference is null or (btrim(creditor_reference) <> '' and char_length(creditor_reference) <= 140))
    and (account_servicer_ref is null or (btrim(account_servicer_ref) <> '' and char_length(account_servicer_ref) <= 140))
    and (end_to_end_id is null or (btrim(end_to_end_id) <> '' and char_length(end_to_end_id) <= 140))
    and (transaction_id is null or (btrim(transaction_id) <> '' and char_length(transaction_id) <= 140))
    and (bank_transaction_code is null or (btrim(bank_transaction_code) <> '' and char_length(bank_transaction_code) <= 70))),
  -- `BANK_DEDUP_KEY_PATTERN` di core
  constraint bank_transactions_dedup_key_ck check (dedup_key ~ '^(svcr:[^[:space:]].{0,139}|hash:[0-9a-f]{64})$')
);
--> statement-breakpoint

create index bank_transactions_account_booking_idx on bank_transactions (organization_id, account_id, booking_date desc, id);
--> statement-breakpoint
create index bank_transactions_import_idx on bank_transactions (organization_id, import_id);
--> statement-breakpoint
create index bank_statement_imports_account_idx on bank_statement_imports (organization_id, account_id, period_to desc, uploaded_at desc);
--> statement-breakpoint

-- Conti: nessuna cancellazione; azienda, autore e creazione fissi; IBAN e valuta fissi dopo il primo estratto.
create function bank_accounts_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'bank_accounts_guard: un conto non si cancella: si disattiva';
  end if;
  if new.organization_id <> old.organization_id or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'bank_accounts_guard: azienda, autore e data di creazione non cambiano';
  end if;
  if (new.iban <> old.iban or new.currency <> old.currency) and exists (
    select 1 from bank_statement_imports i where i.organization_id = old.organization_id and i.account_id = old.id
  ) then
    raise exception 'bank_accounts_guard: IBAN e valuta non cambiano dopo il primo estratto caricato'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger bank_accounts_guard before update or delete on bank_accounts
  for each row execute function bank_accounts_guard();
--> statement-breakpoint

-- Caricamenti: solo su un conto attivo (letto `for share`: una disattivazione in corsa aspetta); poi immutabili.
create function bank_statement_imports_guard() returns trigger language plpgsql as $$
declare
  is_active boolean;
begin
  if tg_op <> 'INSERT' then
    raise exception 'bank_statement_imports_guard: un caricamento non si modifica né si cancella';
  end if;
  select a.active into is_active from bank_accounts a
    where a.organization_id = new.organization_id and a.id = new.account_id for share;
  if is_active is distinct from true then
    raise exception 'bank_statement_imports_guard: il conto non è attivo' using errcode = 'check_violation';
  end if;
  new.inserted_xact := pg_current_xact_id()::text::bigint;
  return new;
end $$;
--> statement-breakpoint
create trigger bank_statement_imports_guard before insert or update or delete on bank_statement_imports
  for each row execute function bank_statement_imports_guard();
--> statement-breakpoint

-- A fine transazione: i movimenti collegati al caricamento sono esattamente quelli dichiarati nuovi.
create function bank_statement_imports_count_check() returns trigger language plpgsql as $$
declare
  linked integer;
begin
  select count(*) into linked from bank_transactions t
    where t.organization_id = new.organization_id and t.import_id = new.id;
  if linked <> new.entries_new then
    raise exception 'bank_statement_imports_count_check: il caricamento dichiara % movimenti nuovi, collegati %', new.entries_new, linked
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger bank_statement_imports_count_ck after insert on bank_statement_imports
  deferrable initially deferred for each row execute function bank_statement_imports_count_check();
--> statement-breakpoint

-- Movimenti: immutabili e mai cancellati; un movimento nuovo entra solo con il suo caricamento, nella stessa transazione
-- (il caricamento ne conta i nuovi alla fine: un movimento aggiunto dopo, a un caricamento già chiuso, non torna).
create function bank_transactions_guard() returns trigger language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'bank_transactions_guard: un movimento bancario non si modifica né si cancella';
  end if;
  if not exists (
    select 1 from bank_statement_imports i
    where i.organization_id = new.organization_id and i.id = new.import_id
      and i.inserted_xact = pg_current_xact_id()::text::bigint
  ) then
    raise exception 'bank_transactions_guard: un movimento entra solo nella transazione del suo caricamento'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger bank_transactions_guard before insert or update or delete on bank_transactions
  for each row execute function bank_transactions_guard();
