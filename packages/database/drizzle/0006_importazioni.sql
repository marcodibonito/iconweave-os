-- Importazione da Fatture in Cloud, in sola lettura (Sprint 3): registro delle esecuzioni e adeguamenti delle fatture.
-- 1. Identificativi remoti per verso. In Fatture in Cloud documenti emessi e ricevuti sono archivi distinti, con
--    identificativi propri: lo stesso numero può comparire in entrambi. Una fattura si riconosce da azienda, verso e
--    identificativo remoto; una rata dalla sua fattura e dal suo identificativo remoto.
-- 2. Documento non più restituito dal servizio nella finestra importata: si segna (`missing_since`), non si cancella.
-- 3. Fatture e rate non si cancellano mai: una rata sparita riceve `removed_at`.
-- 4. Registro delle importazioni: una riga per esecuzione, sola aggiunta più l'avanzamento della riga in corso; una
--    sola esecuzione in corso per azienda e origine.
-- Si applica a dati validi già presenti: i vincoli nuovi sono più larghi dei precedenti o riguardano una tabella nuova.

alter table invoices drop constraint invoices_organization_id_fic_document_id_key;
alter table invoices add constraint invoices_organization_id_direction_fic_document_id_uq
  unique (organization_id, direction, fic_document_id);

alter table invoice_payments drop constraint invoice_payments_organization_id_fic_payment_id_key;
alter table invoice_payments add constraint invoice_payments_invoice_id_fic_payment_id_uq
  unique (organization_id, invoice_id, fic_payment_id);

alter table invoices add column missing_since timestamptz;

create function accounting_no_delete() returns trigger language plpgsql as $$
begin
  raise exception '%_no_delete: i record contabili non si cancellano', tg_table_name;
end $$;

create trigger invoices_no_delete before delete on invoices
  for each row execute function accounting_no_delete();
create trigger invoice_payments_no_delete before delete on invoice_payments
  for each row execute function accounting_no_delete();

create table import_runs (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  source              text not null,
  trigger             text not null,
  -- proprietario che l'ha chiesta; null per la pianificazione giornaliera
  requested_by        uuid,
  status              text not null default 'queued',
  outcome_code        text,
  -- codice della regola del Governor, quando ha negato
  rule_code           text,
  message             text,
  window_from         date,
  window_to           date,
  requested_at        timestamptz not null default now(),
  started_at          timestamptz,
  finished_at         timestamptz,
  -- segno di vita dell'esecuzione in corso: senza, dopo un po' la può riprendere un nuovo tentativo del lavoro
  heartbeat_at        timestamptz,
  executor            text,
  documents_read      integer not null default 0,
  documents_created   integer not null default 0,
  documents_updated   integer not null default 0,
  documents_unchanged integer not null default 0,
  documents_skipped   integer not null default 0,
  documents_missing   integer not null default 0,
  payments_removed    integer not null default 0,
  entities_created    integer not null default 0,
  deadlines_created   integer not null default 0,
  deadlines_closed    integer not null default 0,
  deadlines_cancelled integer not null default 0,
  warnings            jsonb not null default '[]'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint import_runs_source_ck check (source in ('fatture_in_cloud')),
  constraint import_runs_trigger_ck check (trigger in ('manual', 'schedule')),
  constraint import_runs_status_ck check (status in ('queued', 'running', 'completed', 'failed', 'skipped')),
  constraint import_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
    'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT', 'SERVER_ERROR',
    'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL')),
  constraint import_runs_requested_by_ck check (
    (trigger = 'manual' and requested_by is not null) or (trigger = 'schedule' and requested_by is null)),
  constraint import_runs_requested_by_fkey
    foreign key (organization_id, requested_by) references users (organization_id, id),
  -- conclusa ⇔ ha la fine; in corso o conclusa con lettura ⇒ ha l'inizio e la finestra
  constraint import_runs_finished_ck check ((status in ('completed', 'failed', 'skipped')) = (finished_at is not null)),
  constraint import_runs_started_ck check (
    status not in ('running', 'completed') or (started_at is not null and window_from is not null)),
  -- non completata o saltata ⇒ esito e messaggio; completata o non conclusa ⇒ nessun esito
  constraint import_runs_outcome_ck check (
    (status in ('failed', 'skipped') and outcome_code is not null and btrim(coalesce(message, '')) <> '') or
    (status not in ('failed', 'skipped') and outcome_code is null and rule_code is null)),
  constraint import_runs_counts_ck check (
    documents_read >= 0 and documents_created >= 0 and documents_updated >= 0 and documents_unchanged >= 0 and
    documents_skipped >= 0 and documents_missing >= 0 and payments_removed >= 0 and entities_created >= 0 and
    deadlines_created >= 0 and deadlines_closed >= 0 and deadlines_cancelled >= 0),
  constraint import_runs_warnings_ck check (jsonb_typeof(warnings) = 'array'),
  constraint import_runs_window_ck check (window_to is null or window_from is null or window_from <= window_to),
  constraint import_runs_organization_id_id_uq unique (organization_id, id)
);
create unique index import_runs_one_running_uq on import_runs (organization_id, source) where status = 'running';
create index import_runs_recent_idx on import_runs (organization_id, requested_at desc);

create function import_runs_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'queued' or new.started_at is not null or new.finished_at is not null then
    raise exception 'import_runs_insert_guard: un''importazione nasce in coda, senza inizio né fine';
  end if;
  return new;
end $$;

create trigger import_runs_insert_guard before insert on import_runs
  for each row execute function import_runs_insert_guard();

-- Transizioni ammesse:
--   queued → running | failed | skipped
--   running → running (avanzamento, segno di vita) | completed | failed
-- completed, failed e skipped sono finali. L'identità dell'esecuzione non cambia.
create function import_runs_transition() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.source <> old.source
     or new.trigger <> old.trigger or new.requested_by is distinct from old.requested_by
     or new.requested_at <> old.requested_at or new.created_at <> old.created_at then
    raise exception 'import_runs_transition: l''identità dell''esecuzione non cambia';
  end if;
  if not (
    (old.status = 'queued' and new.status in ('running', 'failed', 'skipped')) or
    (old.status = 'running' and new.status in ('running', 'completed', 'failed'))
  ) then
    raise exception 'import_runs_transition: transizione % → % non ammessa', old.status, new.status;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger import_runs_transition before update on import_runs
  for each row execute function import_runs_transition();

create trigger import_runs_no_delete before delete on import_runs
  for each row execute function governance_append_only();
