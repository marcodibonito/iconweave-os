-- Migrazione 0054: i dettagli dell'operazione dei movimenti (25/11/2026, Sprint 5, puntata 57, Prompt 4; segue la 0053,
-- che resta com'era). Molti estratti in Excel o CSV hanno, oltre alla descrizione breve, una colonna di dettagli lunga
-- con la causale vera (ordinante, «SALDO FT 42»…): finiva nel riferimento, che tiene 140 caratteri. Ora ha la sua
-- colonna, si legge intera, si conserva e si usa nella riconciliazione.
--
-- 1. `bank_transactions.details`: testo, al più 2000 caratteri (`BANK_DETAILS_MAX_LENGTH` di core), non vuoto se c'è.
--    I dettagli non entrano nella chiave di deduplica: lo stesso file letto con il profilo nuovo riconosce i movimenti
--    già caricati.
-- 2. Arricchimento: un movimento già presente senza dettagli li riceve una volta sola, quando un file successivo li porta.
--    È l'unica modifica ammessa sui movimenti, imposta dal guardiano: `details` da null a un valore, insieme a
--    `details_import_id` (il caricamento che li ha portati, dello stesso conto, inserito nella stessa transazione); ogni
--    altra colonna resta com'era, un movimento con i dettagli non si arricchisce più, nessuna cancellazione. All'inserimento
--    `details_import_id` resta nullo: i dettagli di un movimento nuovo vengono dal suo caricamento.
-- 3. `bank_statement_imports.entries_enriched`: quanti movimenti già presenti il caricamento ha arricchito (tra i già
--    presenti); a fine transazione i movimenti con `details_import_id` uguale al caricamento sono esattamente quelli,
--    come per i nuovi. I caricamenti di prima valgono 0.
-- 4. Profili di lettura: la colonna facoltativa `columns.details`, se c'è, è un oggetto o null (come le altre, la forma
--    esatta la controlla lo schema dei contratti).
-- Nessuna tabella nuova: 72. Gli IBAN e i nomi nei dettagli sono dati personali: mai nei log, nelle notifiche o verso i
-- modelli.

alter table bank_transactions add column details text;
--> statement-breakpoint
alter table bank_transactions add column details_import_id uuid;
--> statement-breakpoint
alter table bank_transactions add constraint bank_transactions_details_ck check (
  details is null or (btrim(details) <> '' and char_length(details) <= 2000));
--> statement-breakpoint
-- il caricamento dell'arricchimento è dello stesso conto del movimento e non è il suo caricamento
alter table bank_transactions add constraint bank_transactions_details_import_fkey
  foreign key (organization_id, details_import_id, account_id)
  references bank_statement_imports (organization_id, id, account_id);
--> statement-breakpoint
alter table bank_transactions add constraint bank_transactions_details_import_ck check (
  details_import_id is null or (details is not null and details_import_id <> import_id));
--> statement-breakpoint
create index bank_transactions_details_import_idx on bank_transactions (organization_id, details_import_id)
  where details_import_id is not null;
--> statement-breakpoint

alter table bank_statement_imports add column entries_enriched integer not null default 0;
--> statement-breakpoint
alter table bank_statement_imports add constraint bank_statement_imports_enriched_ck check (
  entries_enriched >= 0 and entries_enriched <= entries_existing);
--> statement-breakpoint

alter table bank_import_profiles add constraint bank_import_profiles_details_ck check (coalesce(
  not (config->'columns' ? 'details') or jsonb_typeof(config->'columns'->'details') in ('object', 'null'),
  false));
--> statement-breakpoint

-- Movimenti: come nella 0051 (solo nella transazione del loro caricamento, commissione collegata a un lordo) e in più
-- l'arricchimento come unica modifica.
create or replace function bank_transactions_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'bank_transactions_guard: un movimento bancario non si modifica né si cancella';
  end if;
  if tg_op = 'UPDATE' then
    -- unica modifica ammessa: i dettagli da null a un valore, con il caricamento che li porta, il resto invariato
    if old.details is not null or old.details_import_id is not null then
      raise exception 'bank_transactions_details_once: il movimento ha già i dettagli dell''operazione'
        using errcode = 'check_violation';
    end if;
    if new.details is null or new.details_import_id is null
      or (to_jsonb(new) - 'details' - 'details_import_id') is distinct from (to_jsonb(old) - 'details' - 'details_import_id') then
      raise exception 'bank_transactions_guard: un movimento bancario non si modifica né si cancella';
    end if;
    if not exists (
      select 1 from bank_statement_imports i
      where i.organization_id = new.organization_id and i.id = new.details_import_id and i.account_id = new.account_id
        and i.inserted_xact = pg_current_xact_id()::text::bigint
    ) then
      raise exception 'bank_transactions_details_import: i dettagli arrivano solo con il caricamento che li porta, nella sua transazione'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.details_import_id is not null then
    raise exception 'bank_transactions_details_import: un movimento nuovo prende i dettagli dal suo caricamento'
      using errcode = 'check_violation';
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

-- A fine transazione: i movimenti nuovi collegati al caricamento sono quelli dichiarati nuovi (0049) e i movimenti
-- arricchiti dal caricamento sono quelli dichiarati arricchiti.
create or replace function bank_statement_imports_count_check() returns trigger language plpgsql as $$
declare
  linked integer;
  enriched integer;
begin
  select count(*) into linked from bank_transactions t
    where t.organization_id = new.organization_id and t.import_id = new.id;
  if linked <> new.entries_new then
    raise exception 'bank_statement_imports_count_check: il caricamento dichiara % movimenti nuovi, collegati %', new.entries_new, linked
      using errcode = 'check_violation';
  end if;
  select count(*) into enriched from bank_transactions t
    where t.organization_id = new.organization_id and t.details_import_id = new.id;
  if enriched <> new.entries_enriched then
    raise exception 'bank_statement_imports_count_check: il caricamento dichiara % movimenti arricchiti, arricchiti %', new.entries_enriched, enriched
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
