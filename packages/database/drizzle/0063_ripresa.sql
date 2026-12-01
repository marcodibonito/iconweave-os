-- Migrazione 0063: istanze del worker, lavoro interrotto e ripresa a mano (30/11/2026, Sprint 6, Prompt 1 della puntata
-- 65; baseline sezione 7 «ogni task interrotto deve indicare chi lo prende in carico, quale effetto potrebbe essere già
-- avvenuto», sezione 27 prove T05, T12, T16, sezione 28 gate G1 e G5). Problema osservato sul vero il 30/11/2026: un
-- rapporto preso in carico è rimasto `running` per otto minuti dopo il riavvio del worker, finché il lease non è scaduto.
--
-- 1. `worker_instances`: una riga per AVVIO del worker (identificativo casuale), con l'ora d'avvio, l'ultimo battito
--    (ogni 15 secondi), l'ora dell'arresto ordinato, la versione del codice (l'ultima migrazione che conosce) e
--    un'impronta abbreviata dell'host (mai il nome: può contenere dati personali). È una tabella DI SISTEMA, non di
--    un'azienda: un worker serve tutte le aziende, quindi niente `organization_id` (punto aperto per il SaaS solo se un
--    giorno i worker saranno per azienda). Nessuna cancellazione: la conservazione delle righe vecchie è un punto aperto.
--    Si aggiornano solo il battito (mai all'indietro) e, una volta sola, l'arresto. NON genera eventi di dominio: il
--    battito sarebbe rumore; li genera la chiusura delle esecuzioni, sulle tabelle che li hanno già (0061, 0062).
-- 2. `worker_instance_id` sulle esecuzioni prese in carico (rapporti degli agenti, righe dei confronti, backup,
--    importazioni, letture della posta, sincronizzazioni del calendario): l'istanza che le ha prese, scritta alla presa
--    in carico (o alla ripresa di un'esecuzione senza segni di vita, dove è già ammessa). Nasce nulla; cambia solo
--    entrando o restando in corso; un valore non torna mai nullo. Le righe di prima restano nulle.
-- 3. Codici `WORKER_STOPPED` (arresto ordinato: il worker chiude le sue esecuzioni prima di fermare la coda) e
--    `WORKER_LOST` (istanza senza battito da oltre 60 secondi: crash) ammessi dove i codici sono chiusi (backup,
--    importazioni, posta, calendario; rapporti e confronti ammettono già ogni codice ben formato).
-- 4. `agent_reports.resumes_report_id`: il rapporto NUOVO dice quale rapporto interrotto riprende («Chiedi di nuovo»).
--    La colonna sta sul nuovo e non sul vecchio perché un rapporto finito è immutabile (guardiano della 0023): così la
--    regola si fa rispettare all'inserimento e con un indice unico parziale (al più una ripresa per rapporto, anche con
--    due richieste in corsa), senza riaprire il rapporto finito. Il rapporto ripreso è della stessa azienda (chiave
--    esterna composta), `failed` con un codice d'interruzione (`WORKER_STOPPED`, `WORKER_LOST`, `LEASE_EXPIRED`),
--    stesso compito e stesso soggetto (lead, candidato, trattativa, iniziativa, compito, anno); la ripresa è sempre
--    chiesta a mano (`origin = 'manual'`) e fa parte dell'identità del rapporto.
-- Una tabella nuova: 89.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Istanze del worker (tabella di sistema)
-- ---------------------------------------------------------------------------------------------------------------
create table worker_instances (
  id            uuid primary key,
  started_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  stopped_at    timestamptz,
  -- ultima migrazione del registro del codice in esecuzione (per esempio `0063_ripresa`)
  code_version  text,
  -- prime 12 cifre esadecimali dello SHA-256 del nome dell'host: distingue due macchine senza dire quale
  host_hash     text,
  constraint worker_instances_code_version_ck check (code_version is null or code_version ~ '^[A-Za-z0-9._+-]{1,60}$'),
  constraint worker_instances_host_hash_ck check (host_hash is null or host_hash ~ '^[0-9a-f]{12}$'),
  constraint worker_instances_times_ck check (
    last_seen_at >= started_at and (stopped_at is null or stopped_at >= started_at))
);
--> statement-breakpoint
create index worker_instances_alive_idx on worker_instances (last_seen_at) where stopped_at is null;
--> statement-breakpoint

create function worker_instances_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'worker_instances_guard: un''istanza del worker non si cancella';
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
create trigger worker_instances_guard before insert or update or delete on worker_instances
  for each row execute function worker_instances_guard();
--> statement-breakpoint
create trigger worker_instances_no_truncate before truncate on worker_instances
  for each statement execute function governance_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Istanza che ha preso in carico l'esecuzione
-- ---------------------------------------------------------------------------------------------------------------
-- Regola comune: nasce nulla; cambia solo con l'esecuzione che entra o resta in corso (presa in carico, ripresa di
-- un'esecuzione senza segni di vita dove i guardiani la ammettono); un valore non torna mai nullo.
create function execution_worker_instance_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.worker_instance_id is not null then
      raise exception '%: un''esecuzione nasce senza istanza del worker', tg_table_name using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.worker_instance_id is distinct from old.worker_instance_id then
    if new.worker_instance_id is null then
      raise exception '%: l''istanza del worker non torna nulla', tg_table_name using errcode = 'check_violation';
    end if;
    if new.status <> 'running' then
      raise exception '%: l''istanza del worker si scrive solo alla presa in carico', tg_table_name
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

alter table agent_reports add column worker_instance_id uuid references worker_instances(id);
--> statement-breakpoint
alter table model_comparison_items add column worker_instance_id uuid references worker_instances(id);
--> statement-breakpoint
alter table backup_runs add column worker_instance_id uuid references worker_instances(id);
--> statement-breakpoint
alter table import_runs add column worker_instance_id uuid references worker_instances(id);
--> statement-breakpoint
alter table mail_runs add column worker_instance_id uuid references worker_instances(id);
--> statement-breakpoint
alter table calendar_sync_runs add column worker_instance_id uuid references worker_instances(id);
--> statement-breakpoint

alter table agent_reports add constraint agent_reports_worker_instance_ck
  check (worker_instance_id is null or started_at is not null);
--> statement-breakpoint
alter table model_comparison_items add constraint model_comparison_items_worker_instance_ck
  check (worker_instance_id is null or started_at is not null);
--> statement-breakpoint
alter table backup_runs add constraint backup_runs_worker_instance_ck
  check (worker_instance_id is null or started_at is not null);
--> statement-breakpoint
alter table import_runs add constraint import_runs_worker_instance_ck
  check (worker_instance_id is null or started_at is not null);
--> statement-breakpoint
alter table mail_runs add constraint mail_runs_worker_instance_ck
  check (worker_instance_id is null or started_at is not null);
--> statement-breakpoint
alter table calendar_sync_runs add constraint calendar_sync_runs_worker_instance_ck
  check (worker_instance_id is null or started_at is not null);
--> statement-breakpoint

-- Le esecuzioni in corso di un'istanza si trovano subito (arresto ordinato, istanza persa).
create index agent_reports_worker_instance_idx on agent_reports (worker_instance_id) where status = 'running';
--> statement-breakpoint
create index model_comparison_items_worker_instance_idx on model_comparison_items (worker_instance_id) where status = 'running';
--> statement-breakpoint
create index backup_runs_worker_instance_idx on backup_runs (worker_instance_id) where status = 'running';
--> statement-breakpoint
create index import_runs_worker_instance_idx on import_runs (worker_instance_id) where status = 'running';
--> statement-breakpoint
create index mail_runs_worker_instance_idx on mail_runs (worker_instance_id) where status = 'running';
--> statement-breakpoint
create index calendar_sync_runs_worker_instance_idx on calendar_sync_runs (worker_instance_id) where status = 'running';
--> statement-breakpoint

create trigger agent_reports_worker_instance_guard before insert or update on agent_reports
  for each row execute function execution_worker_instance_guard();
--> statement-breakpoint
create trigger model_comparison_items_worker_instance_guard before insert or update on model_comparison_items
  for each row execute function execution_worker_instance_guard();
--> statement-breakpoint
create trigger backup_runs_worker_instance_guard before insert or update on backup_runs
  for each row execute function execution_worker_instance_guard();
--> statement-breakpoint
create trigger import_runs_worker_instance_guard before insert or update on import_runs
  for each row execute function execution_worker_instance_guard();
--> statement-breakpoint
create trigger mail_runs_worker_instance_guard before insert or update on mail_runs
  for each row execute function execution_worker_instance_guard();
--> statement-breakpoint
create trigger calendar_sync_runs_worker_instance_guard before insert or update on calendar_sync_runs
  for each row execute function execution_worker_instance_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Codici d'interruzione (copia esatta dei CHECK di 0006, 0010, 0011 e 0062 più i due nuovi)
-- ---------------------------------------------------------------------------------------------------------------
alter table import_runs drop constraint import_runs_outcome_code_ck;
--> statement-breakpoint
alter table import_runs add constraint import_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT', 'SERVER_ERROR',
  'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED', 'WORKER_LOST'));
--> statement-breakpoint
alter table mail_runs drop constraint mail_runs_outcome_code_ck;
--> statement-breakpoint
alter table mail_runs add constraint mail_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'MAILBOX_MISMATCH', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
  'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED', 'WORKER_LOST'));
--> statement-breakpoint
alter table calendar_sync_runs drop constraint calendar_sync_runs_outcome_code_ck;
--> statement-breakpoint
alter table calendar_sync_runs add constraint calendar_sync_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'CALENDAR_NOT_FOUND', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
  'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'UNCERTAIN', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED',
  'WORKER_LOST'));
--> statement-breakpoint
alter table backup_runs drop constraint backup_runs_error_ck;
--> statement-breakpoint
alter table backup_runs add constraint backup_runs_error_ck check (
  (status = 'failed') = (error_code is not null)
  and (error_code is null or error_code in (
    'KEY_MISSING', 'DIR_MISSING', 'COMMAND_MISSING', 'DUMP_FAILED', 'ENCRYPTION_FAILED', 'FILE_MISSING',
    'FILE_TAMPERED', 'KEY_MISMATCH', 'RESTORE_FAILED', 'CHECK_FAILED', 'LEASE_EXPIRED', 'QUEUE_EXPIRED',
    'WORKER_STOPPED', 'WORKER_LOST')));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Ripresa di un rapporto interrotto
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_reports add column resumes_report_id uuid;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_resumes_report_fkey
  foreign key (organization_id, resumes_report_id) references agent_reports (organization_id, id);
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_resumes_ck
  check (resumes_report_id is null or (origin = 'manual' and resumes_report_id <> id));
--> statement-breakpoint
-- Al più una ripresa per rapporto interrotto: due richieste in corsa ⇒ una sola.
create unique index agent_reports_resumes_uq on agent_reports (organization_id, resumes_report_id)
  where resumes_report_id is not null;
--> statement-breakpoint

-- Il guardiano della 0060, invariato, con la ripresa: all'inserimento il rapporto ripreso è `failed` con un codice
-- d'interruzione, dello stesso compito e dello stesso soggetto (bloccato in condivisione fino alla fine); la ripresa fa
-- parte dell'identità.
create or replace function agent_reports_guard() returns trigger language plpgsql as $$
declare
  agent_key text;
  schedule agent_report_schedules%rowtype;
  task agent_tasks%rowtype;
  heartbeat agent_task_heartbeat_versions%rowtype;
  resumed agent_reports%rowtype;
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
    if new.agent_task_id is not null then
      select * into task from agent_tasks t
        where t.organization_id = new.organization_id and t.id = new.agent_task_id for share;
      if task.id is null then
        raise exception 'agent_reports_guard: compito inesistente' using errcode = 'foreign_key_violation';
      end if;
      if task.agent_key <> agent_key then
        raise exception 'agent_reports_guard: il compito è dell''agente %, non di %', task.agent_key, agent_key
          using errcode = 'check_violation';
      end if;
      if task.status not in ('open', 'in_progress', 'blocked') then
        raise exception 'agent_reports_guard: aggiornamento su un compito %', task.status using errcode = 'check_violation';
      end if;
      if new.origin = 'heartbeat' then
        select * into heartbeat from agent_task_heartbeat_versions
          where organization_id = new.organization_id order by version desc limit 1;
        if heartbeat.id is null or not heartbeat.enabled or not task.heartbeat_enabled
           or task.status not in ('open', 'in_progress') then
          raise exception 'agent_reports_guard: aggiornamento dal battito senza il battito acceso o su un compito %', task.status
            using errcode = 'check_violation';
        end if;
        if heartbeat.created_by <> new.requested_by then
          raise exception 'agent_reports_guard: un aggiornamento del battito è a nome dell''autore del battito in uso'
            using errcode = 'check_violation';
        end if;
      end if;
    end if;
    if new.resumes_report_id is not null then
      select * into resumed from agent_reports r
        where r.organization_id = new.organization_id and r.id = new.resumes_report_id for share;
      if resumed.id is null then
        raise exception 'agent_reports_guard: rapporto da riprendere inesistente' using errcode = 'foreign_key_violation';
      end if;
      if resumed.status <> 'failed' or resumed.outcome_code not in ('WORKER_STOPPED', 'WORKER_LOST', 'LEASE_EXPIRED') then
        raise exception 'agent_reports_guard: si riprende solo un rapporto interrotto (non %, %)', resumed.status,
          coalesce(resumed.outcome_code, '-') using errcode = 'check_violation';
      end if;
      if resumed.task_key <> new.task_key
         or resumed.lead_id is distinct from new.lead_id or resumed.mail_candidate_id is distinct from new.mail_candidate_id
         or resumed.opportunity_id is distinct from new.opportunity_id or resumed.initiative_id is distinct from new.initiative_id
         or resumed.agent_task_id is distinct from new.agent_task_id or resumed.period_year is distinct from new.period_year then
        raise exception 'agent_reports_guard: la ripresa ha lo stesso compito e lo stesso soggetto del rapporto interrotto'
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
     or new.origin <> old.origin or new.scheduled_for is distinct from old.scheduled_for
     or new.lead_id is distinct from old.lead_id or new.mail_candidate_id is distinct from old.mail_candidate_id
     or new.opportunity_id is distinct from old.opportunity_id or new.period_year is distinct from old.period_year
     or new.initiative_id is distinct from old.initiative_id or new.agent_task_id is distinct from old.agent_task_id
     or new.resumes_report_id is distinct from old.resumes_report_id then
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
