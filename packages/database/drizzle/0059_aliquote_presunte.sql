-- Migrazione 0059: aliquote presunte delle spese per categoria (27/11/2026, Sprint 5, puntata 60, Prompt 1: il bilancio
-- gestionale). Segue la 0058, che resta com'era (le migrazioni 0000–0058 sono applicate e non si toccano).
--
-- Le spese di banca, quelle a mano e le commissioni non hanno l'IVA separata: il bilancio gestionale ne scorpora un
-- imponibile presunto (lordo ÷ (1 + aliquota), half-up, calcolato alla lettura e mai salvato). Il proprietario indica per
-- una categoria delle spese l'aliquota presunta, una di quelle ammesse nelle offerte (22, 10, 5, 4, 0); senza indicazione
-- vale il 22%, valore proposto e detto «presunto». Le commissioni `fee` valgono 0% per natura e non leggono questa tabella;
-- le fatture ricevute hanno imponibile e IVA veri.
--
-- `expense_category_vat_rates`: a versioni in fila per azienda e categoria (1, 2, 3…), vale l'ultima; aliquota, motivo
-- facoltativo, autore della stessa azienda, ora. Sola aggiunta: nessuna modifica né cancellazione; nessun audit (come
-- giroconti, abbinamenti e classificazioni delle spese). Il guardiano tiene la fila sotto un lock consultivo per azienda
-- e categoria, così due cambi in corsa non scrivono la stessa versione.
-- Una tabella nuova: 78.

create table expense_category_vat_rates (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  category_id      uuid not null,
  version          integer not null,
  vat_rate         numeric(4,2) not null,
  reason           text,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  constraint expense_category_vat_rates_organization_id_id_uq unique (organization_id, id),
  constraint expense_category_vat_rates_version_uq unique (organization_id, category_id, version),
  constraint expense_category_vat_rates_category_fkey foreign key (organization_id, category_id)
    references fic_expense_categories (organization_id, id),
  constraint expense_category_vat_rates_created_by_fkey foreign key (organization_id, created_by)
    references users (organization_id, id),
  constraint expense_category_vat_rates_version_ck check (version >= 1),
  -- le stesse aliquote di `VAT_RATES` dei contratti (e di `service_catalog_items_vat_rate_ck`, 0035)
  constraint expense_category_vat_rates_rate_ck check (vat_rate in (22, 10, 5, 4, 0)),
  constraint expense_category_vat_rates_reason_ck check (
    reason is null or (btrim(reason) <> '' and char_length(reason) <= 500))
);
--> statement-breakpoint
create index expense_category_vat_rates_latest_idx
  on expense_category_vat_rates (organization_id, category_id, version desc);
--> statement-breakpoint

create function expense_category_vat_rates_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'expense_category_vat_rates_guard: un''aliquota presunta non si modifica né si cancella: se ne scrive una versione nuova';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    'iconweave:expense-category-vat-rate:' || new.organization_id::text || ':' || new.category_id::text, 0));
  select coalesce(max(r.version), 0) into latest from expense_category_vat_rates r
    where r.organization_id = new.organization_id and r.category_id = new.category_id;
  if new.version <> latest + 1 then
    raise exception 'expense_category_vat_rates_version: versione % fuori fila (ultima %)', new.version, latest
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger expense_category_vat_rates_guard before insert or update or delete on expense_category_vat_rates
  for each row execute function expense_category_vat_rates_guard();
