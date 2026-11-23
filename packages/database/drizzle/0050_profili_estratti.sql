-- Migrazione 0050: estratti conto in CSV ed Excel con un profilo di lettura per conto e formato (23/11/2026, Sprint 5,
-- puntata 56; segue la 0049, che resta com'è). Le banche esportano i movimenti anche come CSV o come cartella di Excel,
-- con colonne diverse da banca a banca: il proprietario scrive per ogni conto e formato un profilo (riga delle
-- intestazioni, righe da saltare, separatori, formato della data, colonne); la lettura la fa il codice (regola pura di
-- core `readBankFileRows`), mai un modello.
--
-- 1. `bank_import_profiles`: profili a versioni in sola aggiunta per azienda, conto e formato (`csv`|`xlsx`), versioni in
--    fila imposte dal trigger (sotto un lock consultivo per conto e formato, lo stesso dell'API), configurazione `jsonb`
--    con la forma essenziale controllata qui (le regole tra i campi le controlla l'API con Zod), autore della stessa
--    azienda; nessuna modifica né cancellazione.
-- 2. `bank_statement_imports`: `format` (`camt053` per le righe di prima e per i file XML, `csv`, `xlsx`), `profile_id`
--    (obbligatorio per CSV ed Excel, vietato per CAMT; chiave esterna composta con conto e formato: il profilo è di quel
--    conto e di quel formato) e `declared_balances` (quali saldi ha scritto il proprietario). Per CSV ed Excel la versione
--    CAMT è nulla, un file è un solo estratto, nessun identificativo del messaggio né dell'estratto, nessun movimento in
--    attesa; i saldi sono entrambi nulli (non scritti) o entrambi presenti (uno scritto e l'altro ricavato dai movimenti,
--    o tutti e due scritti e verificati dall'API). Il guardiano chiede anche che il profilo sia l'ultima versione.
-- Una tabella nuova: 68.

create table bank_import_profiles (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  account_id       uuid not null,
  format           text not null,
  version          integer not null,
  config           jsonb not null,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  constraint bank_import_profiles_organization_id_id_uq unique (organization_id, id),
  -- serve alla chiave esterna dei caricamenti: il profilo è dello stesso conto e dello stesso formato
  constraint bank_import_profiles_account_format_uq unique (organization_id, id, account_id, format),
  constraint bank_import_profiles_version_uq unique (organization_id, account_id, format, version),
  constraint bank_import_profiles_account_id_fkey foreign key (organization_id, account_id)
    references bank_accounts (organization_id, id),
  constraint bank_import_profiles_created_by_fkey foreign key (organization_id, created_by)
    references users (organization_id, id),
  constraint bank_import_profiles_format_ck check (format in ('csv', 'xlsx')),
  constraint bank_import_profiles_version_ck check (version >= 1),
  -- forma essenziale: un oggetto non troppo grande, dello stesso formato, con le colonne, la data dell'operazione e
  -- l'importo, i valori chiusi ammessi; il resto (intestazioni e lettere, dare ≠ avere, separatori diversi) lo controlla
  -- l'API. Ogni chiave mancante fa fallire il controllo (coalesce a false).
  constraint bank_import_profiles_config_ck check (coalesce(
    jsonb_typeof(config) = 'object'
    and octet_length(config::text) <= 16384
    and config->>'format' = format
    and jsonb_typeof(config->'columns') = 'object'
    and jsonb_typeof(config->'columns'->'bookingDate') = 'object'
    and jsonb_typeof(config->'columns'->'amount') = 'object'
    and config->'columns'->'amount'->>'mode' in ('single', 'debit_credit')
    and jsonb_typeof(config->'headerRow') in ('null', 'number')
    and jsonb_typeof(config->'skipTop') = 'number'
    and jsonb_typeof(config->'skipBottom') = 'number'
    and config->>'dateFormat' in ('dd/mm/yyyy', 'dd-mm-yyyy', 'dd.mm.yyyy', 'yyyy-mm-dd', 'dd/mm/yy', 'excel_serial')
    and config->>'decimalSeparator' in (',', '.')
    and config->>'thousandsSeparator' in ('none', '.', ',', ' ', '''')
    and (format <> 'csv' or (
      config->>'delimiter' in (';', ',', E'\t', '|')
      and config->>'encoding' in ('utf-8', 'windows-1252', 'iso-8859-1')))
    and (format <> 'xlsx' or (
      jsonb_typeof(config->'sheet') = 'object'
      and config->'sheet'->>'kind' in ('index', 'name'))),
    false))
);
--> statement-breakpoint

-- Profili: sola aggiunta, versioni in fila per azienda, conto e formato.
create function bank_import_profiles_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'bank_import_profiles_guard: un profilo non si modifica né si cancella: se ne scrive una versione nuova';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    'iconweave:bank-import-profile:' || new.organization_id::text || ':' || new.account_id::text || ':' || new.format, 0));
  select coalesce(max(p.version), 0) into latest from bank_import_profiles p
    where p.organization_id = new.organization_id and p.account_id = new.account_id and p.format = new.format;
  if new.version <> latest + 1 then
    raise exception 'bank_import_profiles_guard: versione % fuori fila (ultima %)', new.version, latest
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger bank_import_profiles_guard before insert or update or delete on bank_import_profiles
  for each row execute function bank_import_profiles_guard();
--> statement-breakpoint

alter table bank_statement_imports add column format text not null default 'camt053';
--> statement-breakpoint
alter table bank_statement_imports add column profile_id uuid;
--> statement-breakpoint
alter table bank_statement_imports add column declared_balances text;
--> statement-breakpoint
alter table bank_statement_imports alter column camt_version drop not null;
--> statement-breakpoint
alter table bank_statement_imports alter column opening_balance drop not null;
--> statement-breakpoint
alter table bank_statement_imports alter column closing_balance drop not null;
--> statement-breakpoint
alter table bank_statement_imports drop constraint bank_statement_imports_version_ck;
--> statement-breakpoint
alter table bank_statement_imports add constraint bank_statement_imports_profile_id_fkey
  foreign key (organization_id, profile_id, account_id, format)
  references bank_import_profiles (organization_id, id, account_id, format);
--> statement-breakpoint
-- CAMT: versione ammessa, nessun profilo, saldi del file. CSV ed Excel: profilo, un solo estratto, nessuna versione né
-- riferimento del messaggio, nessun movimento in attesa; saldi entrambi nulli o entrambi presenti con quelli scritti.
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
      or (opening_balance is not null and closing_balance is not null and declared_balances in ('opening', 'closing', 'both')))),
  false));
--> statement-breakpoint
create index bank_statement_imports_profile_idx on bank_statement_imports (organization_id, profile_id) where profile_id is not null;
--> statement-breakpoint

-- Caricamenti: come nella 0049 (solo su un conto attivo, poi immutabili) e, per CSV ed Excel, solo con l'ultima versione
-- del profilo del conto e del formato (un profilo cambiato mentre si caricava ⇒ rifiuto, l'API lo dice).
create or replace function bank_statement_imports_guard() returns trigger language plpgsql as $$
declare
  is_active boolean;
  used_version integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'bank_statement_imports_guard: un caricamento non si modifica né si cancella';
  end if;
  select a.active into is_active from bank_accounts a
    where a.organization_id = new.organization_id and a.id = new.account_id for share;
  if is_active is distinct from true then
    raise exception 'bank_statement_imports_guard: il conto non è attivo' using errcode = 'check_violation';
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
