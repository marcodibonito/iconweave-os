-- Migrazione 0028: smistamento dei candidati della posta da parte del CMO (19/11/2026, Sprint 3). Il compito
-- `cmo.mail_triage` usa la stessa strada dei rapporti degli agenti e della qualificazione dei lead (0027): un rapporto
-- per candidato, chiesto a mano dal proprietario (uno alla volta o in un lotto), mai pianificato. Il soggetto è il
-- candidato della posta (`mail_lead_candidates`).
--
-- 1. `agent_reports.mail_candidate_id`: riferimento al candidato nella stessa azienda (chiave esterna composta
--    `(organization_id, mail_candidate_id)` sull'unicità `(organization_id, id)` che il candidato ha già dalla 0010,
--    `mail_lead_candidates_organization_id_id_uq`); obbligatorio per `cmo.mail_triage` e vietato per ogni altro compito
--    (`agent_reports_subject_ck`, riscritto con entrambi i soggetti); un rapporto con un soggetto è solo chiesto a mano
--    (`agent_reports_subject_origin_ck`, riscritto). Il soggetto fa parte dell'identità del rapporto: non cambia
--    (guardiano). Che il candidato sia ancora in attesa lo controllano la richiesta e il worker, non il database: un
--    candidato deciso dopo la richiesta lascia il rapporto negato (`SUBJECT_NOT_PENDING`), non un errore.
-- 2. Un solo rapporto in coda o in corso per azienda, compito e candidato (`agent_reports_active_mail_candidate_uq`);
--    l'indice dei compiti senza soggetto si restringe alle righe senza nessuno dei due soggetti (identico per i compiti
--    esistenti, che non ne hanno).
-- 3. `output_checks` obbligatorio anche per lo smistamento completato (etichetta incoerente con l'azione, numeri
--    inventati, azioni affermate).
-- 4. Indice per leggere l'ultimo smistamento di ogni candidato (pagina della posta, filtro per etichetta, lotto).
-- Nessuna tabella nuova: 54.

alter table agent_reports
  add column mail_candidate_id uuid,
  add constraint agent_reports_mail_candidate_id_fkey foreign key (organization_id, mail_candidate_id)
    references mail_lead_candidates (organization_id, id);
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_ck check (
  (task_key = 'cmo.lead_qualification') = (lead_id is not null)
  and (task_key = 'cmo.mail_triage') = (mail_candidate_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_origin_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_origin_ck check (
  (lead_id is null and mail_candidate_id is null) or origin = 'manual');
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage') or status <> 'completed' or output_checks is not null));
--> statement-breakpoint
drop index agent_reports_active_uq;
--> statement-breakpoint
-- Compiti senza soggetto: un solo rapporto in coda o in corso per azienda e compito (come la 0023 e la 0027).
create unique index agent_reports_active_uq on agent_reports (organization_id, task_key)
  where status in ('queued', 'running') and lead_id is null and mail_candidate_id is null;
--> statement-breakpoint
-- Compiti con un candidato della posta: un solo rapporto in coda o in corso per azienda, compito e candidato.
create unique index agent_reports_active_mail_candidate_uq on agent_reports (organization_id, task_key, mail_candidate_id)
  where status in ('queued', 'running') and mail_candidate_id is not null;
--> statement-breakpoint
-- Ultimo smistamento di ogni candidato (e storia dei suoi smistamenti).
create index agent_reports_mail_candidate_idx on agent_reports (organization_id, mail_candidate_id, requested_at desc, id desc)
  where mail_candidate_id is not null;
--> statement-breakpoint

-- Il guardiano della 0027 con il secondo soggetto: anche il candidato fa parte dell'identità del rapporto. Il resto è
-- invariato.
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
     or new.origin <> old.origin or new.scheduled_for is distinct from old.scheduled_for
     or new.lead_id is distinct from old.lead_id or new.mail_candidate_id is distinct from old.mail_candidate_id then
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
