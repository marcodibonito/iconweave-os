-- Migrazione 0064: conservazione degli eventi di dominio e delle istanze del worker (01/12/2026, Sprint 6, Prompt 1 della
-- puntata 66; punti aperti delle puntate 63 e 65, baseline sezioni 23 e 25). Due tabelle crescono senza limite e nessuna
-- delle due è una prova: `domain_events` (una riga per ogni cambiamento di 18 tabelle, serve solo a dire al browser «è
-- cambiato qualcosa») e `worker_instances` (una riga per ogni avvio del worker, serve solo a capire se un lavoro è stato
-- interrotto). Si potano con regole strette, scelte dal proprietario e imposte anche qui.
--
-- 1. `retention_settings_versions`: per azienda, versioni in sola aggiunta (versione in fila dal trigger), giorni da
--    tenere degli eventi di dominio tra 1 e 365, motivo facoltativo, autore della stessa azienda. Nessun valore
--    predefinito: senza versione nessuna pulizia, nulla si cancella. Il valore proposto (30 giorni) vive nel codice, detto
--    «proposto, non approvato», e non si salva mai da solo.
-- 2. Cancellazione ammessa solo così:
--    - `domain_events`: il divieto di cancellare (0061) resta per ogni strada tranne la funzione di pulizia, che imposta
--      per la sola transazione `iconweave.retention_cleanup = on` (`set_config(..., true)`). Anche così il trigger ammette
--      solo righe più vecchie dei giorni della versione in uso della STESSA azienda, calcolati qui su `now()`; senza
--      versione, niente. `TRUNCATE` resta vietato. La modifica resta vietata sempre;
--    - `worker_instances`: solo dalla pulizia, solo un'istanza chiusa (arresto registrato, oppure battito più vecchio di
--      60 secondi, la soglia del worker perso), con l'ultimo segno di vita più vecchio di 90 giorni
--      (`WORKER_INSTANCE_RETENTION_DAYS` di @iconweave/core: regola tecnica, nessun dato d'azienda) e non citata da
--      nessuna esecuzione (rapporti, righe dei confronti, backup, importazioni, posta, calendario, pulizie). Le chiavi
--      esterne restano e il trigger lo ricontrolla. `TRUNCATE` resta vietato.
--    Ogni altra tabella resta com'è (`RETENTION_TABLES` di core è l'elenco chiuso; una prova legge i sorgenti).
-- 3. `retention_runs`: una riga per pulizia. Azienda nulla per la parte di sistema (istanze del worker, una al giorno),
--    altrimenti gli eventi dell'azienda; origine `scheduled|manual` (a mano solo per un'azienda); stati
--    `queued → running → completed|failed` e `queued → failed` dal trigger; data limite usata, versione delle
--    impostazioni, righe tolte per tabella (contatori che crescono soltanto), identificativo più alto tolto (serve al
--    flusso degli eventi per dire `reset` a chi riprende da prima), se ne restano altre, codice d'errore chiuso, istanza
--    del worker. Righe finite immutabili, nessuna cancellazione; una sola pulizia in coda o in corso per azienda (e una per
--    il sistema); al più una pianificata al giorno.
-- 4. Indici su `worker_instance_id` di ogni tabella che la cita (anche fuori dalle esecuzioni in corso): li usano il
--    controllo della chiave esterna alla cancellazione e il trigger.
-- 5. Audit: tipo `retention_settings_changed`, del proprietario.
-- 6. Eventi di dominio: argomento `retention` su pulizie (solo d'azienda) e impostazioni.
-- L'arresto di emergenza NON ferma la pulizia: non è un'azione degli agenti né verso l'esterno.
-- Due tabelle nuove: 91.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Impostazioni a versioni
-- ---------------------------------------------------------------------------------------------------------------
create table retention_settings_versions (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  version             integer not null,
  domain_events_days  integer not null,
  reason              text,
  created_by          uuid not null,
  created_at          timestamptz not null default now(),
  constraint retention_settings_versions_organization_id_id_uq unique (organization_id, id),
  constraint retention_settings_versions_version_uq unique (organization_id, version),
  constraint retention_settings_versions_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint retention_settings_versions_version_ck check (version >= 1),
  constraint retention_settings_versions_days_ck check (domain_events_days between 1 and 365),
  constraint retention_settings_versions_reason_ck check (reason is null or (btrim(reason) <> '' and char_length(reason) <= 500))
);
--> statement-breakpoint

-- Sola aggiunta; la versione nuova è l'ultima dell'azienda + 1 (la prima è 1).
create function retention_settings_versions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'retention_settings_versions_guard: una versione delle impostazioni di conservazione non si modifica né si cancella';
  end if;
  select coalesce(max(version), 0) into latest from retention_settings_versions where organization_id = new.organization_id;
  if new.version <> latest + 1 then
    raise exception 'retention_settings_versions_guard: la versione nuova è %, non %', latest + 1, new.version
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger retention_settings_versions_guard before insert or update or delete on retention_settings_versions
  for each row execute function retention_settings_versions_guard();
--> statement-breakpoint
create trigger retention_settings_versions_no_truncate before truncate on retention_settings_versions
  for each statement execute function governance_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Esecuzioni della pulizia
-- ---------------------------------------------------------------------------------------------------------------
create table retention_runs (
  id                            uuid primary key default gen_random_uuid(),
  -- nulla per la parte di sistema (istanze del worker)
  organization_id               uuid references organizations(id),
  origin                        text not null,
  status                        text not null default 'queued',
  -- chi l'ha chiesta (solo `manual`)
  requested_by                  uuid,
  -- giorno di Roma del turno (solo `scheduled`)
  scheduled_for                 date,
  -- versione delle impostazioni in uso alla richiesta (solo per un'azienda)
  settings_version_id           uuid,
  queued_at                     timestamptz not null default now(),
  started_at                    timestamptz,
  finished_at                   timestamptz,
  lease_until                   timestamptz,
  -- data limite usata: si tolgono le righe più vecchie (scritta alla presa in carico, poi fissa)
  cutoff_at                     timestamptz,
  domain_events_deleted         integer not null default 0,
  worker_instances_deleted      integer not null default 0,
  -- identificativo più alto degli eventi tolti (il flusso degli eventi lo confronta con `Last-Event-ID`)
  domain_events_max_deleted_id  bigint,
  -- finita con il tetto di righe raggiunto e righe ancora da togliere (la notte dopo)
  more_remaining                boolean,
  error_code                    text,
  worker_instance_id            uuid references worker_instances(id),
  created_at                    timestamptz not null default now(),
  constraint retention_runs_requested_by_fkey foreign key (organization_id, requested_by) references users (organization_id, id),
  constraint retention_runs_settings_version_fkey
    foreign key (organization_id, settings_version_id) references retention_settings_versions (organization_id, id),
  constraint retention_runs_origin_ck check (origin in ('scheduled', 'manual')),
  constraint retention_runs_status_ck check (status in ('queued', 'running', 'completed', 'failed')),
  constraint retention_runs_origin_fields_ck check (
    (origin = 'manual' and organization_id is not null and requested_by is not null and scheduled_for is null)
    or (origin = 'scheduled' and requested_by is null and scheduled_for is not null)),
  -- un'azienda ha sempre la sua versione delle impostazioni; il sistema mai
  constraint retention_runs_scope_ck check ((organization_id is null) = (settings_version_id is null)),
  constraint retention_runs_counts_ck check (
    domain_events_deleted between 0 and 200000 and worker_instances_deleted between 0 and 200000
    and (organization_id is not null or domain_events_deleted = 0)
    and (organization_id is null or worker_instances_deleted = 0)),
  constraint retention_runs_max_deleted_ck check (
    (domain_events_deleted = 0) = (domain_events_max_deleted_id is null)
    and (domain_events_max_deleted_id is null or domain_events_max_deleted_id > 0)),
  constraint retention_runs_status_times_ck check (
    (status = 'queued' and started_at is null and finished_at is null and lease_until is null and cutoff_at is null)
    or (status = 'running' and started_at is not null and finished_at is null and lease_until is not null and cutoff_at is not null)
    or (status = 'completed' and started_at is not null and finished_at is not null and lease_until is null and cutoff_at is not null)
    -- non riuscita anche prima di partire (coda scaduta, impostazioni mancanti)
    or (status = 'failed' and finished_at is not null and lease_until is null)),
  constraint retention_runs_order_ck check (
    (started_at is null or started_at >= queued_at) and (finished_at is null or finished_at >= coalesce(started_at, queued_at))),
  constraint retention_runs_more_ck check ((status = 'completed') = (more_remaining is not null)),
  constraint retention_runs_error_ck check (
    (status = 'failed') = (error_code is not null)
    and (error_code is null or error_code in (
      'SETTINGS_MISSING', 'CLEANUP_FAILED', 'LEASE_EXPIRED', 'QUEUE_EXPIRED', 'WORKER_STOPPED', 'WORKER_LOST'))),
  constraint retention_runs_worker_instance_ck check (worker_instance_id is null or started_at is not null)
);
--> statement-breakpoint
-- Una sola pulizia in coda o in corso per azienda; il sistema conta come una sua «azienda» (identificativo zero).
create unique index retention_runs_active_uq
  on retention_runs ((coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  where status in ('queued', 'running');
--> statement-breakpoint
-- Al più una pulizia pianificata al giorno, per azienda e per il sistema.
create unique index retention_runs_scheduled_uq
  on retention_runs ((coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid)), scheduled_for)
  where origin = 'scheduled';
--> statement-breakpoint
create index retention_runs_organization_idx on retention_runs (organization_id, queued_at desc);
--> statement-breakpoint
create index retention_runs_max_deleted_idx on retention_runs (organization_id, domain_events_max_deleted_id)
  where domain_events_max_deleted_id is not null;
--> statement-breakpoint
create index retention_runs_worker_instance_idx on retention_runs (worker_instance_id) where status = 'running';
--> statement-breakpoint

create function retention_runs_guard() returns trigger language plpgsql as $$
declare
  settings retention_settings_versions%rowtype;
  latest integer;
  identity_columns text[] := array['id', 'organization_id', 'origin', 'requested_by', 'scheduled_for',
    'settings_version_id', 'queued_at', 'created_at'];
  running_columns text[] := array['lease_until', 'domain_events_deleted', 'worker_instances_deleted',
    'domain_events_max_deleted_id'];
begin
  if tg_op = 'DELETE' then
    raise exception 'retention_runs_guard: una pulizia non si cancella';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'queued' or new.domain_events_deleted <> 0 or new.worker_instances_deleted <> 0 then
      raise exception 'retention_runs_guard: una pulizia nasce in coda, senza righe tolte' using errcode = 'check_violation';
    end if;
    if new.organization_id is not null then
      -- senza impostazioni nessuna pulizia: la versione è quella in uso dell'azienda
      select * into settings from retention_settings_versions
        where organization_id = new.organization_id and id = new.settings_version_id;
      select coalesce(max(version), 0) into latest from retention_settings_versions where organization_id = new.organization_id;
      if settings.id is null or settings.version <> latest then
        raise exception 'retention_runs_guard: una pulizia chiede la versione in uso delle impostazioni di conservazione'
          using errcode = 'check_violation';
      end if;
    end if;
    return new;
  end if;

  -- UPDATE: l'identità non cambia mai
  if (to_jsonb(new) - array(select k from jsonb_object_keys(to_jsonb(new)) k where not (k = any (identity_columns))))
     <> (to_jsonb(old) - array(select k from jsonb_object_keys(to_jsonb(old)) k where not (k = any (identity_columns)))) then
    raise exception 'retention_runs_guard: azienda, origine, richiesta, turno e impostazioni non cambiano'
      using errcode = 'check_violation';
  end if;
  if old.status in ('completed', 'failed') then
    raise exception 'retention_runs_guard: una pulizia finita non cambia' using errcode = 'check_violation';
  end if;
  -- le righe tolte si contano soltanto in avanti
  if new.domain_events_deleted < old.domain_events_deleted or new.worker_instances_deleted < old.worker_instances_deleted
     or (old.domain_events_max_deleted_id is not null
         and (new.domain_events_max_deleted_id is null or new.domain_events_max_deleted_id < old.domain_events_max_deleted_id)) then
    raise exception 'retention_runs_guard: le righe tolte non tornano indietro' using errcode = 'check_violation';
  end if;
  if old.status = 'queued' then
    if new.status not in ('queued', 'running', 'failed') then
      raise exception 'retention_runs_guard: da in coda si passa a in corso o a non riuscita' using errcode = 'check_violation';
    end if;
    if new.status in ('queued', 'failed') and (new.domain_events_deleted <> 0 or new.worker_instances_deleted <> 0) then
      raise exception 'retention_runs_guard: senza presa in carico nessuna riga tolta' using errcode = 'check_violation';
    end if;
    if new.status = 'queued' and to_jsonb(new) <> to_jsonb(old) then
      raise exception 'retention_runs_guard: una pulizia in coda non cambia finché non parte' using errcode = 'check_violation';
    end if;
  end if;
  if old.status = 'running' then
    if new.status not in ('running', 'completed', 'failed') then
      raise exception 'retention_runs_guard: una pulizia in corso non torna in coda' using errcode = 'check_violation';
    end if;
    if new.started_at is distinct from old.started_at or new.cutoff_at is distinct from old.cutoff_at
       or new.worker_instance_id is distinct from old.worker_instance_id then
      raise exception 'retention_runs_guard: inizio, data limite e istanza non cambiano' using errcode = 'check_violation';
    end if;
    -- in corso: solo il lease e i contatori
    if new.status = 'running'
       and (to_jsonb(new) - running_columns) <> (to_jsonb(old) - running_columns) then
      raise exception 'retention_runs_guard: durante la pulizia cambiano solo il lease e le righe tolte'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger retention_runs_guard before insert or update or delete on retention_runs
  for each row execute function retention_runs_guard();
--> statement-breakpoint
create trigger retention_runs_no_truncate before truncate on retention_runs
  for each statement execute function governance_append_only();
--> statement-breakpoint
-- Istanza del worker: regola comune della 0063 (nasce nulla, si scrive alla presa in carico, non torna nulla).
create trigger retention_runs_worker_instance_guard before insert or update on retention_runs
  for each row execute function execution_worker_instance_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Eventi di dominio: cancellazione solo dalla pulizia, solo oltre i giorni dell'azienda
-- ---------------------------------------------------------------------------------------------------------------
drop trigger domain_events_append_only on domain_events;
--> statement-breakpoint
create trigger domain_events_append_only before update on domain_events
  for each row execute function governance_append_only();
--> statement-breakpoint
create function domain_events_delete_guard() returns trigger language plpgsql as $$
declare
  days integer;
begin
  if coalesce(current_setting('iconweave.retention_cleanup', true), '') <> 'on' then
    raise exception 'domain_events_append_only: registro in sola aggiunta; un evento si toglie solo dalla pulizia della conservazione'
      using errcode = 'check_violation';
  end if;
  select domain_events_days into days from retention_settings_versions
    where organization_id = old.organization_id order by version desc limit 1;
  if days is null then
    raise exception 'domain_events_delete_guard: l''azienda non ha impostazioni di conservazione, nessun evento si toglie'
      using errcode = 'check_violation';
  end if;
  if old.occurred_at >= now() - make_interval(days => days) then
    raise exception 'domain_events_delete_guard: l''evento % è più recente dei % giorni da tenere', old.id, days
      using errcode = 'check_violation';
  end if;
  return old;
end $$;
--> statement-breakpoint
create trigger domain_events_delete_guard before delete on domain_events
  for each row execute function domain_events_delete_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Istanze del worker: cancellazione solo dalla pulizia, solo se chiuse, vecchie e non citate
-- ---------------------------------------------------------------------------------------------------------------
create index agent_reports_worker_instance_ref_idx on agent_reports (worker_instance_id) where worker_instance_id is not null;
--> statement-breakpoint
create index model_comparison_items_worker_instance_ref_idx on model_comparison_items (worker_instance_id) where worker_instance_id is not null;
--> statement-breakpoint
create index backup_runs_worker_instance_ref_idx on backup_runs (worker_instance_id) where worker_instance_id is not null;
--> statement-breakpoint
create index import_runs_worker_instance_ref_idx on import_runs (worker_instance_id) where worker_instance_id is not null;
--> statement-breakpoint
create index mail_runs_worker_instance_ref_idx on mail_runs (worker_instance_id) where worker_instance_id is not null;
--> statement-breakpoint
create index calendar_sync_runs_worker_instance_ref_idx on calendar_sync_runs (worker_instance_id) where worker_instance_id is not null;
--> statement-breakpoint
create index retention_runs_worker_instance_ref_idx on retention_runs (worker_instance_id) where worker_instance_id is not null;
--> statement-breakpoint
create index worker_instances_closed_idx on worker_instances (last_seen_at);
--> statement-breakpoint

-- Il guardiano della 0063 con la cancellazione della pulizia. 90 giorni = `WORKER_INSTANCE_RETENTION_DAYS` di core;
-- 60 secondi = `WORKER_LOST_AFTER_MS` (una prova confronta i valori).
create or replace function worker_instances_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('iconweave.retention_cleanup', true), '') <> 'on' then
      raise exception 'worker_instances_guard: un''istanza del worker si toglie solo dalla pulizia della conservazione'
        using errcode = 'check_violation';
    end if;
    if old.stopped_at is null and old.last_seen_at >= now() - interval '60 seconds' then
      raise exception 'worker_instances_guard: l''istanza % è ancora in funzione', old.id using errcode = 'check_violation';
    end if;
    if greatest(old.last_seen_at, coalesce(old.stopped_at, old.last_seen_at)) >= now() - interval '90 days' then
      raise exception 'worker_instances_guard: l''istanza % non ha ancora 90 giorni', old.id using errcode = 'check_violation';
    end if;
    if exists (select 1 from agent_reports where worker_instance_id = old.id)
       or exists (select 1 from model_comparison_items where worker_instance_id = old.id)
       or exists (select 1 from backup_runs where worker_instance_id = old.id)
       or exists (select 1 from import_runs where worker_instance_id = old.id)
       or exists (select 1 from mail_runs where worker_instance_id = old.id)
       or exists (select 1 from calendar_sync_runs where worker_instance_id = old.id)
       or exists (select 1 from retention_runs where worker_instance_id = old.id) then
      raise exception 'worker_instances_guard: l''istanza % è citata da un''esecuzione e resta', old.id
        using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.stopped_at is not null then
      raise exception 'worker_instances_guard: un''istanza nasce in funzione, senza arresto' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.started_at <> old.started_at or new.code_version is distinct from old.code_version
     or new.host_hash is distinct from old.host_hash then
    raise exception 'worker_instances_guard: identità, avvio, versione e host non cambiano' using errcode = 'check_violation';
  end if;
  if old.stopped_at is not null then
    raise exception 'worker_instances_guard: un''istanza ferma non cambia più' using errcode = 'check_violation';
  end if;
  if new.last_seen_at < old.last_seen_at then
    raise exception 'worker_instances_guard: il battito non torna indietro' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Audit
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued', 'approval_presented',
    'reconciliation_requested', 'reconciliation_manual',
    'model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked',
    'model_budget_changed', 'agent_report_schedule_changed',
    'model_comparison_created', 'model_comparison_revealed', 'model_comparison_cancelled',
    'internal_cost_changed',
    'agent_report_verdict', 'manual_baseline_changed',
    'gate_decision_recorded',
    'backup_settings_changed',
    'retention_settings_changed')),
  add constraint audit_events_retention_settings_ck check (
    kind <> 'retention_settings_changed' or (actor_kind = 'owner' and actor_user_id is not null));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Eventi di dominio
-- ---------------------------------------------------------------------------------------------------------------
alter table domain_events
  drop constraint domain_events_topic_ck,
  add constraint domain_events_topic_ck check (topic in (
    'approvals', 'reports', 'tasks', 'ledger', 'mail', 'imports', 'calendar', 'notifications', 'comparisons', 'company',
    'initiatives', 'backups', 'retention'));
--> statement-breakpoint
-- La parte di sistema non ha un'azienda: nessun evento.
create trigger retention_runs_domain_event after insert or update on retention_runs
  for each row when (new.organization_id is not null) execute function domain_event_emit('retention', 'retention_run');
--> statement-breakpoint
create trigger retention_settings_versions_domain_event after insert or update on retention_settings_versions
  for each row execute function domain_event_emit('retention', 'retention_settings');
