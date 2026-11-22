-- Migrazione 0046: dossier dell'iniziativa (22/11/2026, Sprint 5; baseline v3.2 sezione 19: «R&D produce un dossier con
-- fonti, limiti e confronto di almeno tre alternative»; fatti, inferenze e ipotesi distinti). Compito
-- `rnd.initiative_dossier`, secondo compito dell'agente R&D (`rnd`, registrato dalla 0020): il soggetto è un'iniziativa,
-- chiesto solo a mano, mai pianificato.
--
-- 1. `agent_reports.initiative_id` con la chiave esterna composta `(organization_id, initiative_id)` verso `initiatives`
--    (stessa azienda per costruzione; `initiatives_organization_id_id_uq` della 0043).
-- 2. `agent_reports_subject_ck`: l'iniziativa è obbligatoria per il dossier e vietata per gli altri compiti (gli altri
--    soggetti come nella 0036).
-- 3. `agent_reports_subject_origin_ck`: un rapporto con un soggetto, iniziativa compresa, è solo `manual`.
-- 4. `agent_reports_active_uq` ora solo per le righe senza nessun soggetto; `agent_reports_active_initiative_uq`: un solo
--    dossier in coda o in corso per azienda, compito e iniziativa.
-- 5. `agent_reports_initiative_idx`: ultimo dossier di un'iniziativa (e la sua storia).
-- 6. `agent_reports_output_checks_ck`: `output_checks` obbligatorio anche per il dossier completato (controlli di numeri,
--    importi, azioni, riferimenti e fonti).
-- 7. `manual_baseline_versions_task_key_ck`: il riferimento del lavoro manuale (0041) si può dare anche per il dossier.
-- 8. Il guardiano con l'iniziativa nell'identità del rapporto (immutabile); il resto è quello della 0040, invariato.
-- Le pianificazioni (`agent_report_schedules_task_key_ck`) e gli avvisi dei pianificati (`notifications_report_ck`) non
-- ammettono il compito: restano quelli della 0045.
-- Nessuna tabella nuova: restano 63.

alter table agent_reports
  add column initiative_id uuid,
  add constraint agent_reports_initiative_id_fkey foreign key (organization_id, initiative_id)
    references initiatives (organization_id, id);
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_ck check (
  (task_key = 'cmo.lead_qualification') = (lead_id is not null)
  and (task_key = 'cmo.mail_triage') = (mail_candidate_id is not null)
  and (task_key in ('cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment')) = (opportunity_id is not null)
  and (task_key = 'rnd.initiative_dossier') = (initiative_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_origin_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_origin_ck check (
  (lead_id is null and mail_candidate_id is null and opportunity_id is null and initiative_id is null) or origin = 'manual');
--> statement-breakpoint
drop index agent_reports_active_uq;
--> statement-breakpoint
-- Compiti senza soggetto: un solo rapporto in coda o in corso per azienda e compito (come la 0029).
create unique index agent_reports_active_uq on agent_reports (organization_id, task_key)
  where status in ('queued', 'running') and lead_id is null and mail_candidate_id is null and opportunity_id is null
    and initiative_id is null;
--> statement-breakpoint
-- Dossier: un solo rapporto in coda o in corso per azienda, compito e iniziativa.
create unique index agent_reports_active_initiative_uq on agent_reports (organization_id, task_key, initiative_id)
  where status in ('queued', 'running') and initiative_id is not null;
--> statement-breakpoint
-- Ultimo dossier di ogni iniziativa (e storia dei suoi dossier).
create index agent_reports_initiative_idx on agent_reports (organization_id, initiative_id, requested_at desc, id desc)
  where initiative_id is not null;
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review',
                        'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review',
                        'rnd.initiative_dossier')
       or status <> 'completed' or output_checks is not null));
--> statement-breakpoint
alter table manual_baseline_versions drop constraint manual_baseline_versions_task_key_ck;
--> statement-breakpoint
alter table manual_baseline_versions add constraint manual_baseline_versions_task_key_ck check (task_key in (
  'cto.system_report', 'ceo.briefing', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate',
  'cfo.offer_review', 'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review',
  'rnd.initiative_dossier'));
--> statement-breakpoint

-- Il guardiano della 0040 con l'iniziativa nell'identità del rapporto. Il resto è invariato.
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
     or new.lead_id is distinct from old.lead_id or new.mail_candidate_id is distinct from old.mail_candidate_id
     or new.opportunity_id is distinct from old.opportunity_id or new.period_year is distinct from old.period_year
     or new.initiative_id is distinct from old.initiative_id then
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
