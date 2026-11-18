-- Migrazione 0025: rapporti degli agenti pianificati (18/11/2026). Il proprietario accende per un compito di rapporto
-- (briefing del mattino del CEO, rapporto tecnico del CTO) un'ora locale di Roma e i giorni della settimana; il worker,
-- con un giro ogni minuto, crea il rapporto del giorno con la stessa funzione e la stessa transazione di quelli chiesti
-- a mano. Regole dei turni in `report-schedule-rules.ts` di @iconweave/core (finestra di due ore, nessun recupero).
--
-- 1. `agent_report_schedules`: la pianificazione a versioni in sola aggiunta (versione in fila per azienda e compito,
--    imposta dal trigger; nessuna modifica né cancellazione): compito (solo quelli ammessi), acceso/spento, ora locale
--    (minuti dalla mezzanotte di Roma), giorni ISO (1 = lunedì, insieme ordinato senza doppioni, non vuoto se acceso),
--    autore (utente della stessa azienda), motivo facoltativo, data.
-- 2. `agent_reports`: origine (`manual` | `scheduled`) e giorno del turno (`scheduled_for`, solo per i pianificati),
--    con un indice unico (azienda, compito, giorno) sui pianificati: al più un rapporto pianificato al giorno per
--    compito, anche con due worker o dopo un riavvio. Un pianificato nasce solo se l'ultima versione della pianificazione
--    del compito è accesa, e chi lo «chiede» (`requested_by`) è l'autore di quella versione. Origine e giorno non
--    cambiano. Il resto della 0023 (stati, transizioni, un solo rapporto in corso per compito) resta com'è.
-- 3. `agent_report_schedule_turns`: registro leggero dei turni, una riga per azienda, compito e giorno: `created` con il
--    rapporto, oppure `skipped` con il motivo (tetto assente, arresto, rapporto in corso, agente mancante). Dentro la
--    finestra un turno saltato si riprova e la riga si riscrive solo se il motivo cambia o il rapporto nasce: niente
--    righe a ogni minuto. Un turno creato non cambia più; nessuna cancellazione.
-- 4. `audit_events`: tipo `agent_report_schedule_changed`, del proprietario (motivo facoltativo).
-- 5. Notifiche: tipi `agent_report_ready` e `agent_report_failed` (gruppo spegnibile «Rapporti degli agenti»,
--    `agent_reports_enabled`), una chiave per rapporto `agent-report:<id>` qualunque sia l'esito, compito e codice
--    chiuso (stato del rapporto o motivo del mancato rapporto) salvati con l'avviso e immutabili; solo per rapporti
--    pianificati della stessa azienda, finiti con l'esito del tipo. Mai testo del modello.
-- Due tabelle nuove: 50.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Versioni della pianificazione
-- ---------------------------------------------------------------------------------------------------------------

-- Giorni ISO: interi 1–7 strettamente crescenti (quindi senza doppioni), al più sette, nessun null.
create function agent_report_weekdays_valid(weekdays smallint[]) returns boolean language sql immutable as $$
  select weekdays is not null
    and coalesce(array_ndims(weekdays), 1) = 1
    and coalesce(cardinality(weekdays), 0) <= 7
    and not exists (
      select 1 from unnest(weekdays) with ordinality as d(value, position)
      where d.value is null or d.value < 1 or d.value > 7
         or (d.position > 1 and d.value <= weekdays[d.position - 1]))
$$;
--> statement-breakpoint

create table agent_report_schedules (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  task_key        text not null,
  version         integer not null,
  enabled         boolean not null,
  -- ora locale di Roma, in minuti dalla mezzanotte
  run_minute      smallint not null,
  weekdays        smallint[] not null,
  reason          text,
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  constraint agent_report_schedules_organization_id_id_uq unique (organization_id, id),
  constraint agent_report_schedules_version_uq unique (organization_id, task_key, version),
  constraint agent_report_schedules_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  -- compiti di rapporto ammessi (`AGENT_REPORT_TASK_KEYS` di @iconweave/contracts)
  constraint agent_report_schedules_task_key_ck check (task_key in ('ceo.briefing', 'cto.system_report')),
  constraint agent_report_schedules_version_ck check (version >= 1),
  constraint agent_report_schedules_minute_ck check (run_minute between 0 and 1439),
  constraint agent_report_schedules_weekdays_ck check (
    agent_report_weekdays_valid(weekdays) and (not enabled or cardinality(weekdays) >= 1)),
  constraint agent_report_schedules_reason_ck check (reason is null or (btrim(reason) <> '' and char_length(reason) <= 500))
);
--> statement-breakpoint

-- Sola aggiunta: nessuna modifica né cancellazione; la versione nuova è l'ultima del compito + 1 (la prima è 1).
create function agent_report_schedules_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_report_schedules_guard: una versione della pianificazione non si modifica né si cancella';
  end if;
  select coalesce(max(version), 0) into latest from agent_report_schedules
    where organization_id = new.organization_id and task_key = new.task_key;
  if new.version <> latest + 1 then
    raise exception 'agent_report_schedules_guard: la versione nuova è %, non %', latest + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_report_schedules_guard before insert or update or delete on agent_report_schedules
  for each row execute function agent_report_schedules_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Origine dei rapporti
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_reports
  add column origin text not null default 'manual',
  add column scheduled_for date,
  add constraint agent_reports_origin_ck check (
    origin in ('manual', 'scheduled') and (origin = 'scheduled') = (scheduled_for is not null));
--> statement-breakpoint
-- Al più un rapporto pianificato al giorno per azienda e compito.
create unique index agent_reports_scheduled_uq on agent_reports (organization_id, task_key, scheduled_for) where origin = 'scheduled';
--> statement-breakpoint

-- Il guardiano della 0023 con l'origine: un pianificato nasce solo con la pianificazione del compito accesa e a nome
-- dell'autore della sua ultima versione; origine e giorno del turno fanno parte dell'identità del rapporto.
create or replace function agent_reports_guard() returns trigger language plpgsql as $$
declare
  agent_key text;
  schedule agent_report_schedules%rowtype;
begin
  if tg_op = 'DELETE' then
    raise exception 'agent_reports_guard: un rapporto non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'queued' then
      raise exception 'agent_reports_guard: un rapporto nasce queued, non %', new.status using errcode = 'check_violation';
    end if;
    select a.key into agent_key from agents a where a.organization_id = new.organization_id and a.id = new.agent_id;
    if agent_key is null or split_part(new.task_key, '.', 1) <> agent_key then
      raise exception 'agent_reports_guard: il compito % non è dell''agente %', new.task_key, coalesce(agent_key, '?')
        using errcode = 'check_violation';
    end if;
    if new.origin = 'scheduled' then
      select * into schedule from agent_report_schedules
        where organization_id = new.organization_id and task_key = new.task_key order by version desc limit 1;
      if schedule.id is null or not schedule.enabled then
        raise exception 'agent_reports_guard: rapporto pianificato senza una pianificazione accesa' using errcode = 'check_violation';
      end if;
      if schedule.created_by <> new.requested_by then
        raise exception 'agent_reports_guard: un rapporto pianificato è a nome dell''autore della pianificazione in uso'
          using errcode = 'check_violation';
      end if;
    end if;
    return new;
  end if;
  -- Aggiornamento: solo le transizioni ammesse, in avanti.
  if old.status in ('completed', 'failed', 'denied') then
    raise exception 'agent_reports_guard: il rapporto è già finito (%) e non cambia', old.status;
  end if;
  if not ((old.status = 'queued' and new.status in ('running', 'denied', 'failed'))
          or (old.status = 'running' and new.status in ('completed', 'failed', 'denied'))) then
    raise exception 'agent_reports_guard: transizione % → % non ammessa', old.status, new.status;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.agent_id <> old.agent_id
     or new.task_key <> old.task_key or new.requested_by <> old.requested_by or new.requested_at <> old.requested_at
     or new.origin <> old.origin or new.scheduled_for is distinct from old.scheduled_for then
    raise exception 'agent_reports_guard: l''identità del rapporto non cambia';
  end if;
  if old.status = 'running' and (new.started_at is distinct from old.started_at or new.input is distinct from old.input
     or new.input_hash is distinct from old.input_hash) then
    raise exception 'agent_reports_guard: i dati in ingresso non cambiano dopo la presa in carico';
  end if;
  if exists (
       select 1 from unnest(new.model_call_ids) as c(id)
       where not exists (
         select 1 from model_calls m
         where m.organization_id = new.organization_id and m.id = c.id
           and m.agent_id = new.agent_id and m.task_key = new.task_key)) then
    raise exception 'agent_reports_guard: chiamata al modello di un''altra azienda, agente o compito'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Registro dei turni
-- ---------------------------------------------------------------------------------------------------------------
create table agent_report_schedule_turns (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  task_key        text not null,
  -- giorno di Roma del turno
  scheduled_for   date not null,
  -- versione della pianificazione in uso all'ultima scrittura
  schedule_id     uuid not null,
  status          text not null,
  skip_code       text,
  report_id       uuid,
  first_at        timestamptz not null,
  updated_at      timestamptz not null,
  constraint agent_report_schedule_turns_organization_id_id_uq unique (organization_id, id),
  constraint agent_report_schedule_turns_day_uq unique (organization_id, task_key, scheduled_for),
  constraint agent_report_schedule_turns_schedule_id_fkey
    foreign key (organization_id, schedule_id) references agent_report_schedules (organization_id, id),
  constraint agent_report_schedule_turns_report_id_fkey
    foreign key (organization_id, report_id) references agent_reports (organization_id, id),
  constraint agent_report_schedule_turns_status_ck check (status in ('created', 'skipped')),
  -- creato ⇔ rapporto presente; saltato ⇔ motivo presente
  constraint agent_report_schedule_turns_outcome_ck check (
    (status = 'created') = (report_id is not null) and (status = 'skipped') = (skip_code is not null)),
  constraint agent_report_schedule_turns_skip_ck check (
    skip_code is null or skip_code in ('BUDGET_NOT_SET', 'EMERGENCY_STOP', 'REPORT_PENDING', 'AGENT_MISSING')),
  constraint agent_report_schedule_turns_times_ck check (updated_at >= first_at)
);
--> statement-breakpoint
create index agent_report_schedule_turns_recent_idx on agent_report_schedule_turns (organization_id, task_key, scheduled_for desc);
--> statement-breakpoint

-- Nasce saltato o creato; un turno creato non cambia più; da saltato si passa a saltato (motivo nuovo) o creato.
-- Giorno, compito e prima scrittura non cambiano. La versione della pianificazione è dello stesso compito; il rapporto
-- di un turno creato è il pianificato dello stesso compito e dello stesso giorno. Nessuna cancellazione.
create function agent_report_schedule_turns_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'agent_report_schedule_turns_guard: un turno non si cancella';
  end if;
  if tg_op = 'UPDATE' then
    if old.status = 'created' then
      raise exception 'agent_report_schedule_turns_guard: un turno creato non cambia';
    end if;
    if (new.id, new.organization_id, new.task_key, new.scheduled_for, new.first_at)
       is distinct from (old.id, old.organization_id, old.task_key, old.scheduled_for, old.first_at) then
      raise exception 'agent_report_schedule_turns_guard: giorno, compito e prima scrittura del turno non cambiano';
    end if;
  end if;
  if not exists (
       select 1 from agent_report_schedules s
       where s.organization_id = new.organization_id and s.id = new.schedule_id and s.task_key = new.task_key) then
    raise exception 'agent_report_schedule_turns_guard: pianificazione di un altro compito' using errcode = 'check_violation';
  end if;
  if new.report_id is not null and not exists (
       select 1 from agent_reports r
       where r.organization_id = new.organization_id and r.id = new.report_id and r.origin = 'scheduled'
         and r.task_key = new.task_key and r.scheduled_for = new.scheduled_for) then
    raise exception 'agent_report_schedule_turns_guard: il rapporto non è il pianificato di questo compito e giorno'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_report_schedule_turns_guard before insert or update or delete on agent_report_schedule_turns
  for each row execute function agent_report_schedule_turns_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Audit: la pianificazione è un atto del proprietario
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued',
    'reconciliation_requested', 'reconciliation_manual',
    'model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked',
    'model_budget_changed', 'agent_report_schedule_changed')),
  add constraint audit_events_agent_report_schedule_ck check (kind <> 'agent_report_schedule_changed' or actor_kind = 'owner');
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Notifiche: rapporti pianificati pronti o non riusciti
-- ---------------------------------------------------------------------------------------------------------------
alter table notification_settings add column agent_reports_enabled boolean not null default true;
--> statement-breakpoint

alter table notifications
  add column report_task_key text,
  add column report_level text,
  add column report_reason text,
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold',
    'agent_report_ready', 'agent_report_failed')),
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
      -- una sola chiave per rapporto, pronto o non riuscito
      when 'agent_report_ready' then 'agent-report'
      when 'agent_report_failed' then 'agent-report'
    end) || ':' || subject_id::text)),
  -- compito e codice chiuso ci sono tutti e soli sugli avvisi dei rapporti: stato (facoltativo) sul pronto, motivo sul
  -- non riuscito
  add constraint notifications_report_ck check (
    (kind in ('agent_report_ready', 'agent_report_failed')) = (report_task_key is not null)
    and (report_task_key is null or report_task_key in ('ceo.briefing', 'cto.system_report'))
    and (report_level is null or (kind = 'agent_report_ready' and report_level in ('ok', 'attention', 'critical')))
    and ((kind = 'agent_report_failed') = (report_reason is not null))
    and (report_reason is null or report_reason in (
      'budget', 'emergency_stop', 'model', 'region', 'provider', 'output', 'expired', 'input', 'other')));
--> statement-breakpoint

create function notifications_report_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.kind in ('agent_report_ready', 'agent_report_failed') and not exists (
         select 1 from agent_reports r
         where r.organization_id = new.organization_id and r.id = new.subject_id and r.origin = 'scheduled'
           and r.task_key = new.report_task_key
           and ((new.kind = 'agent_report_ready' and r.status = 'completed')
                or (new.kind = 'agent_report_failed' and r.status in ('failed', 'denied')))) then
      raise exception 'notifications_report_guard: l''avviso riguarda un rapporto pianificato finito di questa azienda, con il suo esito'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if (new.report_task_key, new.report_level, new.report_reason)
     is distinct from (old.report_task_key, old.report_level, old.report_reason) then
    raise exception 'notifications_guard: tipo, chiave e conteggi di un avviso non cambiano';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_report_guard before insert or update on notifications
  for each row execute function notifications_report_guard();
