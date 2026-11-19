-- Migrazione 0027: qualificazione dei lead del CMO (19/11/2026, Sprint 2 «Sales Agent in sola lettura e bozze»). Il
-- compito `cmo.lead_qualification` usa la stessa strada dei rapporti degli agenti (`agent_reports`, coda, presa in
-- carico, lease, porta dei modelli, tetto di spesa), ma ha un SOGGETTO: il lead da qualificare.
--
-- 1. `agent_reports.lead_id`: riferimento al lead nella stessa azienda (chiave esterna composta
--    `(organization_id, lead_id)`); obbligatorio per `cmo.lead_qualification` e vietato per ogni altro compito
--    (`agent_reports_subject_ck`); un rapporto con un soggetto è solo chiesto a mano, mai pianificato
--    (`agent_reports_subject_origin_ck`; la tabella delle pianificazioni ammette già solo briefing e rapporto del CTO).
--    Il soggetto fa parte dell'identità del rapporto: non cambia (guardiano).
-- 2. Un solo rapporto in coda o in corso: per azienda e compito quando il compito non ha soggetto (come prima, indice
--    `agent_reports_active_uq` ristretto alle righe senza lead, quindi identico per i compiti esistenti), per azienda,
--    compito e lead quando ce l'ha (`agent_reports_active_subject_uq`): due lead diversi si qualificano insieme, lo
--    stesso lead no.
-- 3. `agent_reports.output_checks`: esito dei controlli deterministici sulla risposta (numeri inventati, azioni
--    affermate, condizioni commerciali nella bozza), salvato con il rapporto completato; presente solo da completato,
--    obbligatorio per la qualificazione completata. Come il resto del rapporto finito, non cambia più.
-- Nessuna tabella nuova: 54.

alter table agent_reports
  add column lead_id uuid,
  add column output_checks jsonb,
  add constraint agent_reports_lead_id_fkey foreign key (organization_id, lead_id) references leads (organization_id, id),
  add constraint agent_reports_subject_ck check ((task_key = 'cmo.lead_qualification') = (lead_id is not null)),
  add constraint agent_reports_subject_origin_ck check (lead_id is null or origin = 'manual'),
  add constraint agent_reports_output_checks_ck check (
    (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
    and (task_key <> 'cmo.lead_qualification' or status <> 'completed' or output_checks is not null));
--> statement-breakpoint
drop index agent_reports_active_uq;
--> statement-breakpoint
-- Compiti senza soggetto: un solo rapporto in coda o in corso per azienda e compito (come la 0023).
create unique index agent_reports_active_uq on agent_reports (organization_id, task_key)
  where status in ('queued', 'running') and lead_id is null;
--> statement-breakpoint
-- Compiti con un lead: un solo rapporto in coda o in corso per azienda, compito e lead.
create unique index agent_reports_active_subject_uq on agent_reports (organization_id, task_key, lead_id)
  where status in ('queued', 'running') and lead_id is not null;
--> statement-breakpoint
-- Storico delle qualificazioni di un lead (scheda del lead).
create index agent_reports_lead_idx on agent_reports (organization_id, lead_id, requested_at desc) where lead_id is not null;
--> statement-breakpoint

-- Il guardiano della 0025 con il soggetto: il lead fa parte dell'identità del rapporto. Il resto è invariato.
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
     or new.lead_id is distinct from old.lead_id then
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
