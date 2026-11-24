-- Migrazione 0051: PayPal come conto, commissioni distinte e giroconti tra conti dell'azienda (23/11/2026, Sprint 5,
-- puntata 56; segue la 0049 e la 0050, che restano com'erano). Nell'estratto della banca compare solo «PAYPAL»: la spesa
-- vera è il pagamento dentro PayPal. PayPal diventa un conto con l'estratto da file (CSV o Excel delle attività scaricato
-- dal proprietario, letto con il profilo); nessuna API di PayPal, nessuna credenziale. Le spese e la riconciliazione con
-- le fatture verranno dopo: i giroconti confermati qui servono a escludere dopo, con una sola condizione, i soldi che
-- passano da un conto all'altro dell'azienda (non sono né spese né incassi).
--
-- 1. `bank_accounts`: `kind` `bank|paypal` (i conti di prima sono `bank`), fisso dalla creazione. L'IBAN è obbligatorio
--    per `bank` e vietato per `paypal`; un conto PayPal si riconosce dal nome (l'etichetta scelta dal proprietario, per
--    esempio «PayPal aziendale»), unico tra i conti PayPal dell'azienda senza badare a maiuscole e spazi ai bordi, e
--    dall'identificativo del conto commerciante facoltativo (`provider_account_ref`, solo lettere e cifre: mai l'email,
--    che non serve), unico anch'esso; fisso come l'IBAN dopo il primo caricamento.
-- 2. `bank_statement_imports`: il CAMT.053 solo su un conto `bank` (guardiano); `skipped_rows` (righe del file saltate per
--    motivo: stato non completato, valuta non convertita, …) e `skipped_statuses` (le righe con uno stato non completato,
--    per testo dello stato come nel file), oggetti di conteggi, vuoti per il CAMT.053; `declared_balances` ammette anche
--    `file` (saldi ricavati dal saldo progressivo del file).
-- 3. `bank_transactions`:
--    - `entry_kind` `transaction|fee`: la commissione di PayPal è un movimento a sé (`fee`), collegato con
--      `parent_transaction_id` (chiave esterna composta con il conto: stesso conto, stessa azienda) al movimento lordo,
--      che è sempre un `transaction`; importo = commissione col segno, così la somma dei movimenti torna col saldo di
--      PayPal (lordo + commissione = netto). I movimenti di prima sono `transaction`.
--    - `original_amount` e `original_currency`: importo e valuta d'origine (mai EUR) di un pagamento in un'altra valuta
--      convertito da PayPal; solo informazione, il movimento resta in euro.
--    - `provider_transaction_id`, `provider_reference_id`, `provider_type`: codice della transazione, codice di
--      riferimento e tipo di PayPal, come nel file.
--    - chiave di deduplica `txid:<codice>` (e `txid:<codice>:fee` per la commissione) accanto a `svcr:` e `hash:`.
-- 4. `internal_transfers`: giroconti tra due conti dell'azienda, un movimento in uscita e uno in entrata (chiavi esterne
--    composte con il conto), su conti diversi, stesso importo in valore e stessa valuta, mai una commissione. Le proposte
--    non si salvano (le calcola il codice alla lettura); si salvano la conferma (`confirmed`) e lo scarto di una coppia
--    (`discarded`, così non si ripropone). Sola aggiunta: una conferma si annulla passando a `cancelled` con autore, ora e
--    motivo (l'unica modifica ammessa); nessuna cancellazione. Un movimento sta al più in un giroconto confermato: indice
--    unico parziale su ciascun lato; il caso incrociato (lo stesso movimento in uscita in un giroconto e in entrata in un
--    altro) non può darsi perché il guardiano vuole l'uscita negativa e l'entrata positiva.
-- Una tabella nuova: 69.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Conti: tipo
-- ---------------------------------------------------------------------------------------------------------------

alter table bank_accounts add column kind text not null default 'bank';
--> statement-breakpoint
alter table bank_accounts add column provider_account_ref text;
--> statement-breakpoint
alter table bank_accounts alter column iban drop not null;
--> statement-breakpoint
alter table bank_accounts add constraint bank_accounts_kind_ck check (coalesce(
  (kind = 'bank' and iban is not null and provider_account_ref is null)
  or (kind = 'paypal' and iban is null),
  false));
--> statement-breakpoint
alter table bank_accounts add constraint bank_accounts_provider_ref_ck check (
  provider_account_ref is null or provider_account_ref ~ '^[A-Z0-9]{5,32}$');
--> statement-breakpoint
create unique index bank_accounts_paypal_name_uq on bank_accounts (organization_id, lower(btrim(name))) where kind = 'paypal';
--> statement-breakpoint
create unique index bank_accounts_paypal_ref_uq on bank_accounts (organization_id, provider_account_ref)
  where kind = 'paypal' and provider_account_ref is not null;
--> statement-breakpoint

-- Conti: come nella 0049 (nessuna cancellazione; azienda, autore e creazione fissi; IBAN e valuta fissi dopo il primo
-- estratto) e in più il tipo fisso dalla creazione e l'identificativo PayPal fisso dopo il primo caricamento.
create or replace function bank_accounts_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'bank_accounts_guard: un conto non si cancella: si disattiva';
  end if;
  if new.organization_id <> old.organization_id or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'bank_accounts_guard: azienda, autore e data di creazione non cambiano';
  end if;
  if new.kind <> old.kind then
    raise exception 'bank_accounts_guard: il tipo del conto non cambia dopo la creazione' using errcode = 'restrict_violation';
  end if;
  if (new.iban is distinct from old.iban or new.currency <> old.currency
      or new.provider_account_ref is distinct from old.provider_account_ref) and exists (
    select 1 from bank_statement_imports i where i.organization_id = old.organization_id and i.account_id = old.id
  ) then
    raise exception 'bank_accounts_guard: IBAN e valuta non cambiano dopo il primo estratto caricato'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Caricamenti: righe saltate e CAMT.053 solo per i conti bancari
-- ---------------------------------------------------------------------------------------------------------------

alter table bank_statement_imports add column skipped_rows jsonb not null default '{}'::jsonb;
--> statement-breakpoint
alter table bank_statement_imports add column skipped_statuses jsonb not null default '{}'::jsonb;
--> statement-breakpoint
-- conteggi per motivo (codici di core) e per stato (testo del file, al più 120 caratteri): oggetti piccoli di numeri
-- interi positivi; il CAMT.053 non ne ha (i movimenti in attesa restano in `pending_skipped`)
create function bank_counts_valid(value jsonb, key_pattern text) returns boolean language sql immutable as $$
  select jsonb_typeof(value) = 'object'
    and octet_length(value::text) <= 8192
    and not exists (
      select 1 from jsonb_each(value) e
      where e.key !~ key_pattern or char_length(e.key) > 120 or jsonb_typeof(e.value) <> 'number'
        or (e.value)::text !~ '^[1-9][0-9]{0,8}$')
$$;
--> statement-breakpoint
alter table bank_statement_imports add constraint bank_statement_imports_skipped_ck check (coalesce(
  bank_counts_valid(skipped_rows, '^[A-Z][A-Z_]{0,59}$')
  and bank_counts_valid(skipped_statuses, '^[^[:cntrl:]]*[^[:space:][:cntrl:]][^[:cntrl:]]*$')
  and (format <> 'camt053' or (skipped_rows = '{}'::jsonb and skipped_statuses = '{}'::jsonb)),
  false));
--> statement-breakpoint
-- Saldi di un CSV o Excel: oltre a quelli scritti dal proprietario (`opening`, `closing`, `both`) anche `file`, ricavati
-- dal saldo progressivo del rapporto delle attività (PayPal), controllato riga per riga.
alter table bank_statement_imports drop constraint bank_statement_imports_format_ck;
--> statement-breakpoint
alter table bank_statement_imports add constraint bank_statement_imports_format_ck check (coalesce(
  (format = 'camt053'
    and camt_version in ('001.02', '001.03', '001.04', '001.05', '001.06', '001.07', '001.08')
    and profile_id is null and declared_balances is null
    and opening_balance is not null and closing_balance is not null)
  or (format in ('csv', 'xlsx')
    and camt_version is null and profile_id is not null
    and statement_index = 0 and statement_count = 1
    and message_id is null and statement_ref is null and pending_skipped = 0
    and ((opening_balance is null and closing_balance is null and declared_balances is null)
      or (opening_balance is not null and closing_balance is not null and declared_balances in ('opening', 'closing', 'both', 'file')))),
  false));
--> statement-breakpoint

-- Caricamenti: come nella 0050 (conto attivo, poi immutabili; per CSV ed Excel l'ultima versione del profilo) e in più il
-- CAMT.053 solo su un conto bancario: un conto PayPal non ha IBAN e si carica solo da CSV o Excel con il profilo.
create or replace function bank_statement_imports_guard() returns trigger language plpgsql as $$
declare
  is_active boolean;
  account_kind text;
  used_version integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'bank_statement_imports_guard: un caricamento non si modifica né si cancella';
  end if;
  select a.active, a.kind into is_active, account_kind from bank_accounts a
    where a.organization_id = new.organization_id and a.id = new.account_id for share;
  if is_active is distinct from true then
    raise exception 'bank_statement_imports_guard: il conto non è attivo' using errcode = 'check_violation';
  end if;
  if new.format = 'camt053' and account_kind <> 'bank' then
    raise exception 'bank_statement_imports_camt_kind: il CAMT.053 si carica solo su un conto bancario'
      using errcode = 'check_violation';
  end if;
  if new.profile_id is not null then
    select p.version into used_version from bank_import_profiles p
      where p.organization_id = new.organization_id and p.id = new.profile_id
        and p.account_id = new.account_id and p.format = new.format;
    -- profilo di un altro conto, formato o azienda (versione nulla): lo rifiuta la chiave esterna
    if used_version is not null and exists (
      select 1 from bank_import_profiles p
      where p.organization_id = new.organization_id and p.account_id = new.account_id and p.format = new.format
        and p.version > used_version
    ) then
      raise exception 'bank_statement_imports_profile_stale: il profilo di lettura non è l''ultima versione'
        using errcode = 'check_violation';
    end if;
  end if;
  new.inserted_xact := pg_current_xact_id()::text::bigint;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Movimenti: commissioni, valuta d'origine, riferimenti PayPal
-- ---------------------------------------------------------------------------------------------------------------

alter table bank_transactions add column entry_kind text not null default 'transaction';
--> statement-breakpoint
alter table bank_transactions add column parent_transaction_id uuid;
--> statement-breakpoint
alter table bank_transactions add column original_amount numeric(14, 2);
--> statement-breakpoint
alter table bank_transactions add column original_currency char(3);
--> statement-breakpoint
alter table bank_transactions add column provider_transaction_id text;
--> statement-breakpoint
alter table bank_transactions add column provider_reference_id text;
--> statement-breakpoint
alter table bank_transactions add column provider_type text;
--> statement-breakpoint
-- serve alle chiavi esterne della commissione e dei giroconti: il movimento è di quel conto
alter table bank_transactions add constraint bank_transactions_account_uq unique (organization_id, id, account_id);
--> statement-breakpoint
alter table bank_transactions add constraint bank_transactions_parent_fkey
  foreign key (organization_id, parent_transaction_id, account_id)
  references bank_transactions (organization_id, id, account_id);
--> statement-breakpoint
alter table bank_transactions add constraint bank_transactions_entry_kind_ck check (coalesce(
  (entry_kind = 'transaction' and parent_transaction_id is null)
  or (entry_kind = 'fee' and parent_transaction_id is not null and parent_transaction_id <> id),
  false));
--> statement-breakpoint
alter table bank_transactions add constraint bank_transactions_original_ck check (coalesce(
  (original_amount is null and original_currency is null)
  or (original_amount is not null and original_amount <> 0
      and original_currency ~ '^[A-Z]{3}$' and original_currency <> 'EUR'),
  false));
--> statement-breakpoint
alter table bank_transactions add constraint bank_transactions_provider_ck check (
  (provider_transaction_id is null or provider_transaction_id ~ '^[^[:space:]:]{1,120}$')
  and (provider_reference_id is null or provider_reference_id ~ '^[^[:space:]:]{1,120}$')
  and (provider_type is null or (btrim(provider_type) <> '' and char_length(provider_type) <= 120)));
--> statement-breakpoint
alter table bank_transactions drop constraint bank_transactions_dedup_key_ck;
--> statement-breakpoint
-- `BANK_DEDUP_KEY_PATTERN` di core: riferimento della banca, impronta, codice della transazione (PayPal) e sua commissione
alter table bank_transactions add constraint bank_transactions_dedup_key_ck check (
  dedup_key ~ '^(svcr:[^[:space:]].{0,139}|hash:[0-9a-f]{64}|txid:[^[:space:]:]{1,120}(:fee)?)$');
--> statement-breakpoint
create index bank_transactions_parent_idx on bank_transactions (organization_id, parent_transaction_id)
  where parent_transaction_id is not null;
--> statement-breakpoint

-- Movimenti: come nella 0049 (immutabili, solo nella transazione del loro caricamento) e in più la commissione collegata
-- solo a un movimento lordo (`transaction`), mai a un'altra commissione.
create or replace function bank_transactions_guard() returns trigger language plpgsql as $$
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
  if new.parent_transaction_id is not null and not exists (
    select 1 from bank_transactions p
    where p.organization_id = new.organization_id and p.id = new.parent_transaction_id and p.entry_kind = 'transaction'
  ) then
    raise exception 'bank_transactions_fee_parent: una commissione si collega solo a un movimento lordo'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Giroconti
-- ---------------------------------------------------------------------------------------------------------------

create table internal_transfers (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null references organizations(id),
  outgoing_transaction_id  uuid not null,
  outgoing_account_id      uuid not null,
  incoming_transaction_id  uuid not null,
  incoming_account_id      uuid not null,
  -- importo in valore (positivo): l'uscita è −amount, l'entrata +amount
  amount                   numeric(14, 2) not null,
  currency                 char(3) not null default 'EUR',
  status                   text not null,
  -- motivo facoltativo dello scarto (solo `discarded`)
  discard_reason           text,
  created_by               uuid not null,
  created_at               timestamptz not null default now(),
  cancelled_by             uuid,
  cancelled_at             timestamptz,
  cancel_reason            text,
  constraint internal_transfers_organization_id_id_uq unique (organization_id, id),
  constraint internal_transfers_outgoing_fkey foreign key (organization_id, outgoing_transaction_id, outgoing_account_id)
    references bank_transactions (organization_id, id, account_id),
  constraint internal_transfers_incoming_fkey foreign key (organization_id, incoming_transaction_id, incoming_account_id)
    references bank_transactions (organization_id, id, account_id),
  constraint internal_transfers_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint internal_transfers_cancelled_by_fkey foreign key (organization_id, cancelled_by) references users (organization_id, id),
  constraint internal_transfers_accounts_ck check (outgoing_account_id <> incoming_account_id),
  constraint internal_transfers_amount_ck check (amount > 0),
  constraint internal_transfers_currency_ck check (currency = 'EUR'),
  constraint internal_transfers_status_ck check (coalesce(
    (status in ('confirmed', 'discarded') and cancelled_by is null and cancelled_at is null and cancel_reason is null)
    or (status = 'cancelled' and cancelled_by is not null and cancelled_at is not null and cancel_reason is not null),
    false)),
  constraint internal_transfers_discard_reason_ck check (
    discard_reason is null or (status = 'discarded' and btrim(discard_reason) <> '' and char_length(discard_reason) <= 500)),
  constraint internal_transfers_cancel_reason_ck check (
    cancel_reason is null or (btrim(cancel_reason) <> '' and char_length(cancel_reason) <= 500))
);
--> statement-breakpoint
create unique index internal_transfers_outgoing_confirmed_uq on internal_transfers (organization_id, outgoing_transaction_id)
  where status = 'confirmed';
--> statement-breakpoint
create unique index internal_transfers_incoming_confirmed_uq on internal_transfers (organization_id, incoming_transaction_id)
  where status = 'confirmed';
--> statement-breakpoint
create unique index internal_transfers_discarded_uq on internal_transfers (organization_id, outgoing_transaction_id, incoming_transaction_id)
  where status = 'discarded';
--> statement-breakpoint
create index internal_transfers_created_idx on internal_transfers (organization_id, created_at desc, id);
--> statement-breakpoint

-- Giroconti: all'inserimento confermato o scartato, i due movimenti sono lordi (mai una commissione), l'uscita negativa e
-- l'entrata positiva, uguali in valore all'importo e nella stessa valuta. Poi l'unica modifica è l'annullamento di una
-- conferma (ora del database); nessuna cancellazione.
create function internal_transfers_guard() returns trigger language plpgsql as $$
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
  return new;
end $$;
--> statement-breakpoint
create trigger internal_transfers_guard before insert or update or delete on internal_transfers
  for each row execute function internal_transfers_guard();
