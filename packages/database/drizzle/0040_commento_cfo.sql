-- Migrazione 0040: commento del CFO ai numeri del cruscotto dell'amministrazione (21/11/2026, Sprint 4; baseline sezione
-- 20, UC 04: fatturato, incassato e ricavi stimati restano distinti). Compito `cfo.commentary`: senza soggetto, ma su UN
-- anno (quello del cruscotto), chiesto solo a mano.
--
-- 1. `agent_reports.period_year`: l'anno del cruscotto commentato. Obbligatorio per `cfo.commentary` e vietato per gli
--    altri compiti, tra il 2000 e il 2099 (come `GET /finance/dashboard`), solo per i rapporti chiesti a mano
--    (`agent_reports_period_year_ck`); fa parte dell'identità del rapporto: non cambia (guardiano).
-- 2. `agent_reports_period_idx`: l'ultimo commento di un anno (e la storia dei commenti di quell'anno).
-- 3. `agent_reports_output_checks_ck`: `output_checks` obbligatorio anche per il commento completato (controlli
--    deterministici di numeri, azioni, ricavi e cassa).
-- Un solo commento in coda o in corso per azienda e compito, qualunque sia l'anno: vale già `agent_reports_active_uq`
-- (compiti senza soggetto; l'anno non è un soggetto), quindi due anni diversi non si commentano insieme. La tabella delle
-- pianificazioni non ammette il compito (`agent_report_schedules_task_key_ck` invariato): la cadenza di fine mese della
-- baseline non c'è nelle pianificazioni, che sono per giorno della settimana.
-- Nessuna tabella nuova: restano 58.

alter table agent_reports
  add column period_year smallint,
  add constraint agent_reports_period_year_ck check (
    (task_key = 'cfo.commentary') = (period_year is not null)
    and (period_year is null or (period_year between 2000 and 2099 and origin = 'manual')));
--> statement-breakpoint
create index agent_reports_period_idx on agent_reports (organization_id, task_key, period_year, requested_at desc, id desc)
  where period_year is not null;
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review',
                        'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary')
       or status <> 'completed' or output_checks is not null));
--> statement-breakpoint

-- Il guardiano della 0029 con l'anno nell'identità del rapporto. Il resto è invariato.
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
     or new.opportunity_id is distinct from old.opportunity_id or new.period_year is distinct from old.period_year then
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
