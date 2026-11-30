-- Migrazione 0062: backup cifrati e prova di ripristino (30/11/2026, Sprint 6, Prompt 1 della puntata 64; baseline
-- sezione 23, prova T12, gate G5). Il worker copia l'INTERO database con `pg_dump`, cifra la copia (AES-256-GCM) in una
-- cartella fuori dal repository e prova davvero a ripristinarla su un database usa e getta, mai su quello in uso. Qui si
-- registra soltanto: nessun file, nessuna chiave, nessun percorso, nessun messaggio d'errore dei comandi.
--
-- 1. `backup_runs`: una riga per copia (`backup`) o prova di ripristino (`restore_test`), chiesta a mano o pianificata.
--    `organization_id` è l'azienda che l'ha chiesta o la cui pianificazione l'ha fatta partire, ma la copia è di TUTTO il
--    database (punto aperto per il SaaS: con più aziende servirà una copia per azienda o un'esecuzione di sistema).
--    Stati `queued → running → completed | failed` e `queued → failed` (lease o coda scaduti, configurazione mancante),
--    imposti dal trigger; finita ⇒ immutabile, salvo il segno `file_removed_at` che la rotazione mette UNA volta su una
--    copia riuscita. Nessuna cancellazione. Una sola esecuzione in coda o in corso per TUTTO il database
--    (`backup_runs_active_uq`), al più un turno pianificato per azienda, tipo e giorno. La prova punta a una copia riuscita
--    della stessa azienda, il cui file non è stato tolto. I controlli della prova sono solo numeri (jsonb, forma chiusa):
--    una prova riuscita li ha tutti superati.
-- 2. `backup_settings_versions`: impostazioni a versioni in sola aggiunta (accesa, ora di Roma `HH:MM`, copie da tenere
--    1–90, prova di ripristino ogni 1–90 giorni, motivo facoltativo, autore). Nessun valore predefinito: finché il
--    proprietario non salva, la pianificazione è spenta.
-- 3. `backup_status`: dichiarazione del worker all'avvio, per azienda (configurato sì o no, problemi a codici chiusi,
--    impronta della chiave). Mai la chiave, la cartella o i comandi.
-- 4. `audit_events`: tipo `backup_settings_changed`, del proprietario.
-- 5. Notifiche: tipo `backup_failed` (chiave `backup-failed:<soggetto>`: l'esecuzione non riuscita, la copia diventata
--    troppo vecchia o, se non c'è mai stata una copia, la versione delle impostazioni) e gruppo spegnibile `backups`.
-- 6. Eventi di dominio: argomento `backups` su esecuzioni, impostazioni e stato.
-- L'arresto di emergenza NON ferma i backup: una copia non è un'azione verso l'esterno e serve proprio nei guai.
-- Tre tabelle nuove: 88.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Impostazioni a versioni
-- ---------------------------------------------------------------------------------------------------------------
create table backup_settings_versions (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null references organizations(id),
  version                  integer not null,
  enabled                  boolean not null,
  -- ora di Roma della copia giornaliera
  daily_time               text not null,
  keep_count               integer not null,
  restore_test_every_days  integer not null,
  reason                   text,
  created_by               uuid not null,
  created_at               timestamptz not null default now(),
  constraint backup_settings_versions_organization_id_id_uq unique (organization_id, id),
  constraint backup_settings_versions_version_uq unique (organization_id, version),
  constraint backup_settings_versions_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint backup_settings_versions_version_ck check (version >= 1),
  constraint backup_settings_versions_time_ck check (daily_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint backup_settings_versions_keep_ck check (keep_count between 1 and 90),
  constraint backup_settings_versions_every_ck check (restore_test_every_days between 1 and 90),
  constraint backup_settings_versions_reason_ck check (reason is null or (btrim(reason) <> '' and char_length(reason) <= 500))
);
--> statement-breakpoint

-- Sola aggiunta; la versione nuova è l'ultima dell'azienda + 1 (la prima è 1).
create function backup_settings_versions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'backup_settings_versions_guard: una versione delle impostazioni dei backup non si modifica né si cancella';
  end if;
  select coalesce(max(version), 0) into latest from backup_settings_versions where organization_id = new.organization_id;
  if new.version <> latest + 1 then
    raise exception 'backup_settings_versions_guard: la versione nuova è %, non %', latest + 1, new.version
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger backup_settings_versions_guard before insert or update or delete on backup_settings_versions
  for each row execute function backup_settings_versions_guard();
--> statement-breakpoint
create trigger backup_settings_versions_no_truncate before truncate on backup_settings_versions
  for each statement execute function governance_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Esecuzioni: copie e prove di ripristino
-- ---------------------------------------------------------------------------------------------------------------
create table backup_runs (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references organizations(id),
  kind                 text not null,
  origin               text not null,
  status               text not null default 'queued',
  -- chi l'ha chiesta (solo `manual`)
  requested_by         uuid,
  -- giorno di Roma del turno e versione delle impostazioni in uso (solo `scheduled`)
  scheduled_for        date,
  settings_version_id  uuid,
  -- copia provata (solo `restore_test`)
  source_backup_id     uuid,
  queued_at            timestamptz not null default now(),
  started_at           timestamptz,
  finished_at          timestamptz,
  lease_until          timestamptz,
  error_code           text,
  -- copia riuscita: nome del file (mai il percorso), dimensione, SHA-256 del file cifrato, impronta della chiave,
  -- migrazioni e tabelle del database copiato
  file_name            text,
  size_bytes           bigint,
  file_sha256          text,
  key_fingerprint      text,
  migrations_count     integer,
  tables_count         integer,
  -- file tolto dalla rotazione: l'unica modifica di una copia finita
  file_removed_at      timestamptz,
  -- prova: controlli `[{code, ok, expected, found}]`, solo numeri
  checks               jsonb,
  created_at           timestamptz not null default now(),
  constraint backup_runs_organization_id_id_uq unique (organization_id, id),
  constraint backup_runs_requested_by_fkey foreign key (organization_id, requested_by) references users (organization_id, id),
  constraint backup_runs_settings_version_fkey
    foreign key (organization_id, settings_version_id) references backup_settings_versions (organization_id, id),
  constraint backup_runs_source_backup_fkey foreign key (organization_id, source_backup_id) references backup_runs (organization_id, id),
  constraint backup_runs_kind_ck check (kind in ('backup', 'restore_test')),
  constraint backup_runs_origin_ck check (origin in ('manual', 'scheduled')),
  constraint backup_runs_status_ck check (status in ('queued', 'running', 'completed', 'failed')),
  constraint backup_runs_origin_fields_ck check (
    (origin = 'manual' and requested_by is not null and scheduled_for is null and settings_version_id is null)
    or (origin = 'scheduled' and requested_by is null and scheduled_for is not null and settings_version_id is not null)),
  constraint backup_runs_source_ck check ((kind = 'restore_test') = (source_backup_id is not null)),
  constraint backup_runs_status_times_ck check (
    (status = 'queued' and started_at is null and finished_at is null and lease_until is null)
    or (status = 'running' and started_at is not null and finished_at is null and lease_until is not null)
    or (status = 'completed' and started_at is not null and finished_at is not null and lease_until is null)
    -- non riuscita anche prima di partire (coda scaduta, configurazione mancante)
    or (status = 'failed' and finished_at is not null and lease_until is null)),
  constraint backup_runs_order_ck check (
    (started_at is null or started_at >= queued_at) and (finished_at is null or finished_at >= coalesce(started_at, queued_at))),
  constraint backup_runs_error_ck check (
    (status = 'failed') = (error_code is not null)
    and (error_code is null or error_code in (
      'KEY_MISSING', 'DIR_MISSING', 'COMMAND_MISSING', 'DUMP_FAILED', 'ENCRYPTION_FAILED', 'FILE_MISSING',
      'FILE_TAMPERED', 'KEY_MISMATCH', 'RESTORE_FAILED', 'CHECK_FAILED', 'LEASE_EXPIRED', 'QUEUE_EXPIRED'))),
  -- il file c'è solo per una copia riuscita, e allora tutto è presente
  constraint backup_runs_file_ck check (
    (kind = 'backup' and status = 'completed'
      and file_name ~ '^iconweave-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}\.iwbk$'
      and size_bytes > 0
      and file_sha256 ~ '^[0-9a-f]{64}$'
      and key_fingerprint ~ '^[0-9a-f]{16}$'
      and migrations_count >= 0
      and tables_count > 0)
    or (not (kind = 'backup' and status = 'completed')
      and file_name is null and size_bytes is null and file_sha256 is null and key_fingerprint is null
      and migrations_count is null and tables_count is null)),
  constraint backup_runs_removed_ck check (file_removed_at is null or (kind = 'backup' and status = 'completed')),
  -- controlli solo per una prova finita: array non vuoto di oggetti con i soli campi ammessi; riuscita ⇒ tutti superati
  constraint backup_runs_checks_ck check (
    (checks is null and not (kind = 'restore_test' and status = 'completed'))
    or (kind = 'restore_test' and status in ('completed', 'failed') and checks is not null
      and jsonb_typeof(checks) = 'array' and jsonb_array_length(checks) between 1 and 20
      and not jsonb_path_exists(checks, '$[*] ? (@.type() != "object")')
      and not jsonb_path_exists(checks, '$[*] ? (@.ok.type() != "boolean")')
      and not jsonb_path_exists(checks, '$[*] ? (!(@.code like_regex "^[A-Z][A-Z_]{1,39}$"))')
      and (status = 'failed' or not jsonb_path_exists(checks, '$[*] ? (@.ok != true)'))))
);
--> statement-breakpoint
-- Una sola esecuzione in coda o in corso per TUTTO il database: due `pg_dump` o ripristini insieme non servono.
create unique index backup_runs_active_uq on backup_runs ((true)) where status in ('queued', 'running');
--> statement-breakpoint
create unique index backup_runs_scheduled_uq on backup_runs (organization_id, kind, scheduled_for) where origin = 'scheduled';
--> statement-breakpoint
create index backup_runs_organization_idx on backup_runs (organization_id, queued_at desc);
--> statement-breakpoint
create index backup_runs_source_idx on backup_runs (organization_id, source_backup_id) where source_backup_id is not null;
--> statement-breakpoint

create function backup_runs_guard() returns trigger language plpgsql as $$
declare
  settings backup_settings_versions%rowtype;
  latest integer;
  identity_columns text[] := array['id', 'organization_id', 'kind', 'origin', 'requested_by', 'scheduled_for',
    'settings_version_id', 'source_backup_id', 'queued_at', 'created_at'];
begin
  if tg_op = 'DELETE' then
    raise exception 'backup_runs_guard: un''esecuzione dei backup non si cancella';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'queued' then
      raise exception 'backup_runs_guard: un''esecuzione nasce in coda' using errcode = 'check_violation';
    end if;
    if new.kind = 'restore_test' and not exists (
         select 1 from backup_runs b
         where b.organization_id = new.organization_id and b.id = new.source_backup_id
           and b.kind = 'backup' and b.status = 'completed' and b.file_removed_at is null) then
      raise exception 'backup_runs_guard: si prova solo una copia riuscita della stessa azienda, con il file ancora presente'
        using errcode = 'check_violation';
    end if;
    if new.origin = 'scheduled' then
      select * into settings from backup_settings_versions
        where organization_id = new.organization_id and id = new.settings_version_id;
      select coalesce(max(version), 0) into latest from backup_settings_versions where organization_id = new.organization_id;
      if settings.id is null or settings.version <> latest or not settings.enabled then
        raise exception 'backup_runs_guard: un turno pianificato chiede la versione in uso delle impostazioni, accesa'
          using errcode = 'check_violation';
      end if;
    end if;
    return new;
  end if;

  -- UPDATE: l'identità non cambia mai
  if (to_jsonb(new) - array(select k from jsonb_object_keys(to_jsonb(new)) k where not (k = any (identity_columns))))
     <> (to_jsonb(old) - array(select k from jsonb_object_keys(to_jsonb(old)) k where not (k = any (identity_columns)))) then
    raise exception 'backup_runs_guard: tipo, origine, azienda, copia provata e richiesta non cambiano'
      using errcode = 'check_violation';
  end if;

  if old.status in ('completed', 'failed') then
    -- finita: solo il segno della rotazione, una volta, su una copia riuscita
    if old.file_removed_at is null and new.file_removed_at is not null
       and (to_jsonb(new) - 'file_removed_at') = (to_jsonb(old) - 'file_removed_at') then
      return new;
    end if;
    raise exception 'backup_runs_guard: un''esecuzione finita non cambia (solo il file tolto dalla rotazione, una volta)'
      using errcode = 'check_violation';
  end if;

  if new.file_removed_at is not null then
    raise exception 'backup_runs_guard: il file si toglie solo da una copia riuscita' using errcode = 'check_violation';
  end if;

  if old.status = 'queued' and new.status not in ('queued', 'running', 'failed') then
    raise exception 'backup_runs_guard: da in coda si passa a in corso o a non riuscita' using errcode = 'check_violation';
  end if;
  if old.status = 'queued' and new.status = 'queued' and to_jsonb(new) <> to_jsonb(old) then
    raise exception 'backup_runs_guard: un''esecuzione in coda non cambia finché non parte' using errcode = 'check_violation';
  end if;
  if old.status = 'running' then
    if new.status not in ('running', 'completed', 'failed') then
      raise exception 'backup_runs_guard: un''esecuzione in corso non torna in coda' using errcode = 'check_violation';
    end if;
    if new.started_at is distinct from old.started_at then
      raise exception 'backup_runs_guard: l''inizio non cambia' using errcode = 'check_violation';
    end if;
    -- in corso: solo il rinnovo del lease
    if new.status = 'running' and (to_jsonb(new) - 'lease_until') <> (to_jsonb(old) - 'lease_until') then
      raise exception 'backup_runs_guard: durante l''esecuzione cambia solo il lease' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger backup_runs_guard before insert or update or delete on backup_runs
  for each row execute function backup_runs_guard();
--> statement-breakpoint
create trigger backup_runs_no_truncate before truncate on backup_runs
  for each statement execute function governance_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Stato dichiarato dal worker
-- ---------------------------------------------------------------------------------------------------------------
create table backup_status (
  organization_id  uuid primary key references organizations(id),
  configured       boolean not null,
  -- problemi della configurazione (`BACKUP_CONFIG_ISSUES` di @iconweave/core), mai i valori
  issues           text[] not null default '{}',
  -- impronta della chiave (i primi 8 byte di SHA-256), mai la chiave
  key_fingerprint  text,
  declared_at      timestamptz not null,
  constraint backup_status_issues_ck check (issues <@ array[
    'KEY_MISSING', 'KEY_INVALID', 'DIR_MISSING', 'DIR_NOT_ABSOLUTE', 'DIR_INSIDE_PROJECT', 'DUMP_COMMAND_MISSING',
    'RESTORE_COMMAND_MISSING', 'COMMAND_INVALID']::text[]),
  constraint backup_status_configured_ck check (configured = (cardinality(issues) = 0)),
  constraint backup_status_fingerprint_ck check (
    (configured and key_fingerprint ~ '^[0-9a-f]{16}$') or (not configured and (key_fingerprint is null or key_fingerprint ~ '^[0-9a-f]{16}$')))
);
--> statement-breakpoint
create function backup_status_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'backup_status_guard: lo stato dei backup non si cancella';
  end if;
  if new.organization_id <> old.organization_id then
    raise exception 'backup_status_guard: l''azienda non cambia';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger backup_status_guard before update or delete on backup_status
  for each row execute function backup_status_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Audit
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
    'backup_settings_changed')),
  add constraint audit_events_backup_settings_ck check (
    kind <> 'backup_settings_changed' or (actor_kind = 'owner' and actor_user_id is not null));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Notifiche
-- ---------------------------------------------------------------------------------------------------------------
alter table notification_settings add column backups_enabled boolean not null default true;
--> statement-breakpoint
alter table notifications
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold',
    'agent_report_ready', 'agent_report_failed', 'model_override_expiring', 'backup_failed')),
  drop constraint notifications_key_ck,
  add constraint notifications_key_ck check (
    (kind = 'digest' and subject_id is null and key ~ '^digest:[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (kind = 'model_budget_threshold' and subject_id is not null and budget_month is not null and budget_threshold is not null
        and key = 'model-budget:' || budget_month || ':' || budget_threshold::text || ':' || subject_id::text)
    or (kind not in ('digest', 'model_budget_threshold') and subject_id is not null and key = (case kind
      when 'approval_pending' then 'approval'
      when 'action_uncertain' then 'uncertain'
      when 'action_uncertain_24h' then 'uncertain-24h'
      when 'import_failed' then 'import-failed'
      when 'mail_failed' then 'mail-failed'
      when 'calendar_failed' then 'calendar-failed'
      when 'emergency_stop_activated' then 'emergency-stop'
      when 'emergency_stop_released' then 'emergency-stop'
      when 'test' then 'test'
      when 'agent_report_ready' then 'agent-report'
      when 'agent_report_failed' then 'agent-report'
      when 'model_override_expiring' then 'model-override-expiring'
      -- un avviso per esecuzione non riuscita, per copia diventata troppo vecchia o (mai una copia) per impostazioni
      when 'backup_failed' then 'backup-failed'
    end) || ':' || subject_id::text));
--> statement-breakpoint
create function notifications_backup_guard() returns trigger language plpgsql as $$
begin
  if new.kind = 'backup_failed' and not exists (
       select 1 from backup_runs r
       where r.organization_id = new.organization_id and r.id = new.subject_id and r.status in ('completed', 'failed'))
     and not exists (
       select 1 from backup_settings_versions s
       where s.organization_id = new.organization_id and s.id = new.subject_id) then
    raise exception 'notifications_backup_guard: l''avviso riguarda un''esecuzione finita o le impostazioni dei backup di questa azienda'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_backup_guard before insert on notifications
  for each row execute function notifications_backup_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Eventi di dominio
-- ---------------------------------------------------------------------------------------------------------------
alter table domain_events
  drop constraint domain_events_topic_ck,
  add constraint domain_events_topic_ck check (topic in (
    'approvals', 'reports', 'tasks', 'ledger', 'mail', 'imports', 'calendar', 'notifications', 'comparisons', 'company',
    'initiatives', 'backups'));
--> statement-breakpoint
create trigger backup_runs_domain_event after insert or update on backup_runs
  for each row execute function domain_event_emit('backups', 'backup_run');
--> statement-breakpoint
create trigger backup_settings_versions_domain_event after insert or update on backup_settings_versions
  for each row execute function domain_event_emit('backups', 'backup_settings');
--> statement-breakpoint
create trigger backup_status_domain_event after insert or update on backup_status
  for each row execute function domain_event_emit('backups', 'backup_status');
