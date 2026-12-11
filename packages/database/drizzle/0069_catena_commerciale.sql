-- Catena commerciale (puntata 82; baseline sezione 17, UC 01: «CMO qualifica, CTO stima, CFO margine, offerta
-- versionata, CEO valuta»; regole 1, 2, 3, 6, 7, 10 e 11).
-- Il proprietario avvia a mano, per UNA trattativa aperta, una catena con un tetto in euro scritto da lui. I passi sono
-- rapporti della strada di sempre (coda `agent-report`, `ModelGateway`, tetto di spesa generale), collegati alla catena
-- con `agent_reports.commercial_chain_id`; la versione in bozza la scrive il codice. Il database fa rispettare:
-- 1. al più una catena in corso per trattativa; passi in ordine fisso; un rapporto per passo (mai un nuovo tentativo);
-- 2. il passo successivo solo dopo quello prima completato con i controlli superati (o la versione scritta);
-- 3. il costo massimo di ogni passo nel residuo del tetto all'accodamento, e ogni chiamata nel residuo (sotto il lock
--    della porta dei modelli);
-- 4. un passo negato, non riuscito o interrotto ferma la catena col motivo, nella stessa transazione;
-- 5. righe finite immutabili, esiti in sola aggiunta, nessuna cancellazione; audit di avvio e annullamento.
-- Il rifiuto del tetto della catena (punto 3) ha un SQLSTATE proprio, `IWC01` (classe `IW`, «Iconweave», fuori dalle
-- classi riservate allo standard e da quelle che API e worker trattano: 08, 23, 53, 57), lo stesso nei due trigger, così
-- il codice lo riconosce dal codice e mai dal testo del messaggio (`COMMERCIAL_CHAIN_CAP_SQLSTATE`).
-- La catena non scrive email, consensi né righe del registro delle azioni e non cambia lo stato della trattativa.
--
-- Perché una colonna su `agent_reports` e non una tabella dei passi: lo stato, l'esito, i controlli e le chiamate di un
-- passo sono già quelli del suo rapporto (una seconda copia potrebbe divergere); l'indice unico per catena e compito
-- impone «un rapporto per passo» senza altro stato; il passo della versione ha il suo esito sulla catena
-- (`proposal_id`) e negli esiti (`commercial_chain_events`).

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Catene
-- ---------------------------------------------------------------------------------------------------------------
create function commercial_chain_steps_valid(steps text[]) returns boolean language sql immutable as $$
  select steps = array['cmo.lead_qualification', 'cmo.offer_draft', 'proposal_version', 'cto.offer_estimate',
                       'cfo.offer_review', 'ceo.offer_assessment']::text[]
      or steps = array['cmo.offer_draft', 'proposal_version', 'cto.offer_estimate', 'cfo.offer_review',
                       'ceo.offer_assessment']::text[]
$$;
--> statement-breakpoint
create table commercial_chains (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations (id),
  opportunity_id  uuid not null,
  started_by      uuid not null,
  started_at      timestamptz not null,
  -- tetto scritto dal proprietario e costo massimo in tutto confermato all'avvio (decimillesimi esatti)
  cap_eur         numeric(12, 4) not null,
  max_cost_eur    numeric(14, 4) not null,
  planned_steps   text[] not null,
  status          text not null default 'running',
  current_step    text not null,
  proposal_id     uuid,
  stop_code       text,
  -- codice d'esito del rapporto, del rifiuto o della regola che ha fermato la catena (forma chiusa, mai testo libero)
  stop_detail     text,
  cancel_reason   text,
  cancelled_by    uuid,
  finished_at     timestamptz,
  updated_at      timestamptz not null,
  constraint commercial_chains_organization_id_id_uq unique (organization_id, id),
  constraint commercial_chains_opportunity_fkey foreign key (organization_id, opportunity_id)
    references opportunities (organization_id, id),
  constraint commercial_chains_started_by_fkey foreign key (organization_id, started_by) references users (organization_id, id),
  constraint commercial_chains_cancelled_by_fkey foreign key (organization_id, cancelled_by) references users (organization_id, id),
  constraint commercial_chains_proposal_fkey foreign key (organization_id, proposal_id) references proposals (organization_id, id),
  constraint commercial_chains_status_ck check (status in ('running', 'ready_for_consent', 'stopped', 'cancelled')),
  constraint commercial_chains_cap_ck check (cap_eur > 0 and cap_eur <= 10000),
  constraint commercial_chains_max_cost_ck check (max_cost_eur >= 0),
  constraint commercial_chains_steps_ck check (commercial_chain_steps_valid(planned_steps)),
  constraint commercial_chains_current_step_ck check (current_step = any (planned_steps)),
  constraint commercial_chains_stop_code_ck check (
    (status = 'stopped') = (stop_code is not null)
    and (stop_code is null or stop_code in ('STEP_DENIED', 'STEP_FAILED', 'STEP_INTERRUPTED', 'CHECKS_FAILED',
      'DRAFT_NOT_USABLE', 'PROPOSAL_INVALID', 'MARGIN_NOT_AVAILABLE', 'OPPORTUNITY_CLOSED', 'EMERGENCY_STOP',
      'CHAIN_BUDGET_REACHED', 'STEP_NOT_STARTABLE', 'ADVANCE_FAILED'))),
  constraint commercial_chains_stop_detail_ck check (
    stop_detail is null or (status = 'stopped' and stop_detail ~ '^[A-Z][A-Z0-9_]{0,59}$')),
  constraint commercial_chains_cancel_ck check (
    (status = 'cancelled') = (cancel_reason is not null)
    and (status = 'cancelled') = (cancelled_by is not null)
    and (cancel_reason is null or (btrim(cancel_reason) <> '' and char_length(cancel_reason) <= 500))),
  constraint commercial_chains_finished_ck check ((status = 'running') = (finished_at is null)),
  constraint commercial_chains_ready_ck check (
    status <> 'ready_for_consent' or (proposal_id is not null and current_step = 'ceo.offer_assessment'))
);
--> statement-breakpoint
-- Al più una catena in corso per trattativa.
create unique index commercial_chains_running_uq on commercial_chains (organization_id, opportunity_id) where status = 'running';
--> statement-breakpoint
create index commercial_chains_opportunity_idx on commercial_chains (organization_id, opportunity_id, started_at desc);
--> statement-breakpoint
create index commercial_chains_recent_idx on commercial_chains (organization_id, started_at desc, id);
--> statement-breakpoint

-- Collegamento dei passi: un rapporto appartiene al più a una catena, una volta per passo.
alter table agent_reports add column commercial_chain_id uuid;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_commercial_chain_fkey
  foreign key (organization_id, commercial_chain_id) references commercial_chains (organization_id, id);
--> statement-breakpoint
create unique index agent_reports_commercial_chain_step_uq on agent_reports (organization_id, commercial_chain_id, task_key)
  where commercial_chain_id is not null;
--> statement-breakpoint

-- Addebitato più prenotato di tutte le chiamate dei rapporti della catena (lo stesso conto del codice).
create function commercial_chain_committed(p_org uuid, p_chain uuid) returns numeric language sql stable as $$
  select coalesce(sum(case when m.status = 'started' then coalesce(m.reserved_eur, 0) else coalesce(m.cost_eur, 0) end), 0)
  from agent_reports r join model_calls m on m.organization_id = r.organization_id and m.agent_report_id = r.id
  where r.organization_id = p_org and r.commercial_chain_id = p_chain
$$;
--> statement-breakpoint

-- Passo fatto: la versione scritta, oppure il rapporto del passo completato con i controlli superati.
create function commercial_chain_step_done(p_org uuid, p_chain uuid, p_step text, p_proposal uuid) returns boolean
language sql stable as $$
  select case when p_step = 'proposal_version' then p_proposal is not null
    else exists (
      select 1 from agent_reports r
      where r.organization_id = p_org and r.commercial_chain_id = p_chain and r.task_key = p_step
        and r.status = 'completed' and coalesce((r.output_checks ->> 'passed')::boolean, false))
  end
$$;
--> statement-breakpoint

create function commercial_chains_guard() returns trigger language plpgsql as $$
declare
  stage text;
  proposal record;
begin
  if tg_op = 'DELETE' then
    raise exception 'commercial_chains_guard: una catena non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'running' or new.current_step <> new.planned_steps[1] or new.proposal_id is not null then
      raise exception 'commercial_chains_guard: una catena nasce in corso, al primo passo, senza versione'
        using errcode = 'check_violation';
    end if;
    select o.stage into stage from opportunities o
      where o.organization_id = new.organization_id and o.id = new.opportunity_id for share;
    if stage is distinct from 'open' and stage is distinct from 'proposal' then
      raise exception 'commercial_chains_guard: la trattativa non è aperta' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if old.status <> 'running' then
    raise exception 'commercial_chains_guard: la catena è già finita (%) e non cambia', old.status;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.opportunity_id <> old.opportunity_id
     or new.started_by <> old.started_by or new.started_at <> old.started_at or new.cap_eur <> old.cap_eur
     or new.max_cost_eur <> old.max_cost_eur or new.planned_steps <> old.planned_steps then
    raise exception 'commercial_chains_guard: l''identità della catena non cambia';
  end if;
  if old.proposal_id is not null and new.proposal_id is distinct from old.proposal_id then
    raise exception 'commercial_chains_guard: la versione della catena non cambia';
  end if;
  if new.proposal_id is not null and old.proposal_id is null then
    if old.current_step <> 'proposal_version' then
      raise exception 'commercial_chains_guard: la versione si scrive solo al suo passo' using errcode = 'check_violation';
    end if;
    select p.opportunity_id, p.status into proposal from proposals p
      where p.organization_id = new.organization_id and p.id = new.proposal_id;
    if proposal.opportunity_id is distinct from new.opportunity_id or proposal.status is distinct from 'draft' then
      raise exception 'commercial_chains_guard: la versione è una bozza della stessa trattativa' using errcode = 'check_violation';
    end if;
  end if;
  if new.current_step <> old.current_step then
    -- In avanti di un passo solo, e solo dopo quello prima fatto.
    if array_position(new.planned_steps, new.current_step) <> array_position(old.planned_steps, old.current_step) + 1 then
      raise exception 'commercial_chains_guard: i passi vanno in ordine, uno alla volta' using errcode = 'check_violation';
    end if;
    if not commercial_chain_step_done(new.organization_id, new.id, old.current_step, new.proposal_id) then
      raise exception 'commercial_chains_guard: il passo % non è fatto', old.current_step using errcode = 'check_violation';
    end if;
  end if;
  if new.status = 'ready_for_consent'
     and not commercial_chain_step_done(new.organization_id, new.id, new.current_step, new.proposal_id) then
    raise exception 'commercial_chains_guard: pronta solo dopo la valutazione del CEO completata' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger commercial_chains_guard before insert or update or delete on commercial_chains
  for each row execute function commercial_chains_guard();
--> statement-breakpoint
create function commercial_chains_no_truncate() returns trigger language plpgsql as $$
begin
  raise exception '%: nessuno svuotamento', tg_table_name;
end $$;
--> statement-breakpoint
create trigger commercial_chains_no_truncate before truncate on commercial_chains
  for each statement execute function commercial_chains_no_truncate();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Esiti (sola aggiunta)
-- ---------------------------------------------------------------------------------------------------------------
create table commercial_chain_events (
  id              uuid primary key default gen_random_uuid(),
  -- ordine di scrittura (più esiti nella stessa transazione hanno lo stesso istante)
  seq             bigint generated always as identity,
  organization_id uuid not null references organizations (id),
  chain_id        uuid not null,
  kind            text not null,
  step            text,
  report_id       uuid,
  proposal_id     uuid,
  code            text,
  max_cost_eur    numeric(14, 4),
  committed_eur   numeric(14, 4),
  actor_user_id   uuid,
  at              timestamptz not null default clock_timestamp(),
  constraint commercial_chain_events_chain_fkey foreign key (organization_id, chain_id)
    references commercial_chains (organization_id, id),
  constraint commercial_chain_events_report_fkey foreign key (organization_id, report_id)
    references agent_reports (organization_id, id),
  constraint commercial_chain_events_proposal_fkey foreign key (organization_id, proposal_id)
    references proposals (organization_id, id),
  constraint commercial_chain_events_actor_fkey foreign key (organization_id, actor_user_id) references users (organization_id, id),
  constraint commercial_chain_events_kind_ck check (
    kind in ('started', 'step_queued', 'proposal_created', 'ready_for_consent', 'stopped', 'cancelled')),
  constraint commercial_chain_events_step_ck check (step is null or step in ('cmo.lead_qualification', 'cmo.offer_draft',
    'proposal_version', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment')),
  constraint commercial_chain_events_code_ck check (code is null or code ~ '^[A-Z][A-Z0-9_]{0,59}$'),
  constraint commercial_chain_events_shape_ck check (
    (kind not in ('started', 'cancelled') or actor_user_id is not null)
    and (kind <> 'step_queued' or (step is not null and step <> 'proposal_version' and report_id is not null
      and max_cost_eur is not null and max_cost_eur >= 0 and committed_eur is not null))
    and (kind <> 'proposal_created' or proposal_id is not null)
    and (kind <> 'stopped' or code is not null))
);
--> statement-breakpoint
create index commercial_chain_events_chain_idx on commercial_chain_events (organization_id, chain_id, seq);
--> statement-breakpoint

-- Inserimento di un accodamento: la catena in corso a quel passo, il rapporto del passo in coda, e il costo massimo
-- nel residuo del tetto, ricalcolato qui sotto il lock della porta dei modelli (l'impegnato salvato è quello vero).
create function commercial_chain_events_guard() returns trigger language plpgsql as $$
declare
  chain commercial_chains%rowtype;
  report record;
  committed numeric;
begin
  if tg_op <> 'INSERT' then
    raise exception 'commercial_chain_events_guard: gli esiti della catena sono in sola aggiunta';
  end if;
  if new.kind <> 'step_queued' then
    return new;
  end if;
  select * into chain from commercial_chains c where c.organization_id = new.organization_id and c.id = new.chain_id;
  if chain.status is distinct from 'running' or chain.current_step is distinct from new.step then
    raise exception 'commercial_chain_events_guard: la catena non è in corso a questo passo' using errcode = 'check_violation';
  end if;
  select r.commercial_chain_id, r.task_key, r.status into report from agent_reports r
    where r.organization_id = new.organization_id and r.id = new.report_id;
  if report.commercial_chain_id is distinct from new.chain_id or report.task_key is distinct from new.step
     or report.status is distinct from 'queued' then
    raise exception 'commercial_chain_events_guard: il rapporto non è il passo in coda della catena' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtext('iconweave:model-budget:' || new.organization_id::text));
  committed := commercial_chain_committed(new.organization_id, new.chain_id);
  if committed + new.max_cost_eur > chain.cap_eur then
    raise exception 'commercial_chain_events_guard: il costo massimo del passo supera il residuo del tetto della catena'
      using errcode = 'IWC01';
  end if;
  new.committed_eur := committed;
  return new;
end $$;
--> statement-breakpoint
create trigger commercial_chain_events_guard before insert or update or delete on commercial_chain_events
  for each row execute function commercial_chain_events_guard();
--> statement-breakpoint
create trigger commercial_chain_events_no_truncate before truncate on commercial_chain_events
  for each statement execute function commercial_chains_no_truncate();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Rapporti dei passi
-- ---------------------------------------------------------------------------------------------------------------
-- Inserimento: la catena in corso al passo del compito, a nome di chi l'ha avviata, a mano, sulla trattativa della
-- catena (la qualificazione: sul suo lead). Poi il collegamento non cambia.
create function agent_reports_chain_guard() returns trigger language plpgsql as $$
declare
  chain commercial_chains%rowtype;
  lead uuid;
begin
  if tg_op = 'UPDATE' then
    if new.commercial_chain_id is distinct from old.commercial_chain_id then
      raise exception 'agent_reports_chain_guard: la catena di un rapporto non cambia';
    end if;
    return new;
  end if;
  if new.commercial_chain_id is null then
    return new;
  end if;
  select * into chain from commercial_chains c
    where c.organization_id = new.organization_id and c.id = new.commercial_chain_id for share;
  if chain.status is distinct from 'running' or chain.current_step is distinct from new.task_key then
    raise exception 'agent_reports_chain_guard: la catena non è in corso a questo passo' using errcode = 'check_violation';
  end if;
  if new.origin <> 'manual' or new.requested_by <> chain.started_by or new.resumes_report_id is not null then
    raise exception 'agent_reports_chain_guard: un passo è a mano, a nome di chi ha avviato la catena'
      using errcode = 'check_violation';
  end if;
  if new.task_key = 'cmo.lead_qualification' then
    select o.lead_id into lead from opportunities o where o.organization_id = new.organization_id and o.id = chain.opportunity_id;
    if lead is null or new.lead_id is distinct from lead or new.opportunity_id is not null then
      raise exception 'agent_reports_chain_guard: la qualificazione è sul lead della trattativa' using errcode = 'check_violation';
    end if;
  elsif new.opportunity_id is distinct from chain.opportunity_id then
    raise exception 'agent_reports_chain_guard: il passo è sulla trattativa della catena' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_reports_chain_guard before insert or update on agent_reports
  for each row execute function agent_reports_chain_guard();
--> statement-breakpoint

-- Un passo negato, non riuscito o interrotto ferma la catena (se è ancora in corso a quel passo), nella stessa
-- transazione, con il motivo; mai un nuovo tentativo. Stessa regola di `commercialChainStopForReport` dei contratti.
create function agent_reports_chain_stop() returns trigger language plpgsql as $$
declare
  code text;
  stopped uuid;
begin
  if new.commercial_chain_id is null or new.status not in ('failed', 'denied') or old.status in ('completed', 'failed', 'denied') then
    return null;
  end if;
  if new.outcome_code = 'CHAIN_CANCELLED' then
    return null;
  end if;
  code := case
    when new.outcome_code = 'EMERGENCY_STOP' then 'EMERGENCY_STOP'
    when new.outcome_code = 'CHAIN_BUDGET_REACHED' then 'CHAIN_BUDGET_REACHED'
    when new.outcome_code = 'SUBJECT_CLOSED' then 'OPPORTUNITY_CLOSED'
    when new.outcome_code = 'MARGIN_NOT_AVAILABLE' then 'MARGIN_NOT_AVAILABLE'
    when new.outcome_code in ('WORKER_STOPPED', 'WORKER_LOST', 'LEASE_EXPIRED', 'QUEUE_EXPIRED') then 'STEP_INTERRUPTED'
    when new.status = 'denied' then 'STEP_DENIED'
    else 'STEP_FAILED'
  end;
  update commercial_chains
    set status = 'stopped', stop_code = code,
        stop_detail = case when new.outcome_code ~ '^[A-Z][A-Z0-9_]{0,59}$' then new.outcome_code else null end,
        finished_at = coalesce(new.finished_at, clock_timestamp()), updated_at = clock_timestamp()
    where organization_id = new.organization_id and id = new.commercial_chain_id and status = 'running'
      and current_step = new.task_key
    returning id into stopped;
  if stopped is not null then
    insert into commercial_chain_events (organization_id, chain_id, kind, step, report_id, code)
      values (new.organization_id, new.commercial_chain_id, 'stopped', new.task_key, new.id, code);
  end if;
  return null;
end $$;
--> statement-breakpoint
create trigger agent_reports_chain_stop after update on agent_reports
  for each row execute function agent_reports_chain_stop();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Tetto della catena su ogni chiamata
-- ---------------------------------------------------------------------------------------------------------------
-- Una chiamata di un passo parte solo se la sua prenotazione sta nel residuo del tetto della catena (sotto il lock della
-- porta dei modelli, come il tetto del confronto e quello dei compiti delegati). Vale anche a catena annullata: il passo
-- già partito finisce, sempre entro il tetto.
create function model_calls_chain_cap_guard() returns trigger language plpgsql as $$
declare
  chain record;
begin
  if new.status <> 'started' or new.agent_report_id is null then
    return new;
  end if;
  select r.commercial_chain_id, c.cap_eur into chain from agent_reports r
    join commercial_chains c on c.organization_id = r.organization_id and c.id = r.commercial_chain_id
    where r.organization_id = new.organization_id and r.id = new.agent_report_id;
  if chain.commercial_chain_id is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('iconweave:model-budget:' || new.organization_id::text));
  if commercial_chain_committed(new.organization_id, chain.commercial_chain_id) + coalesce(new.reserved_eur, 0) > chain.cap_eur then
    raise exception 'model_calls_chain_cap_guard: la chiamata supererebbe il tetto della catena' using errcode = 'IWC01';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_calls_chain_cap_guard before insert on model_calls
  for each row execute function model_calls_chain_cap_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Audit ed eventi di dominio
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
    'retention_settings_changed',
    'delegation_evaluated', 'agent_task_taken_over',
    'commercial_chain_started', 'commercial_chain_cancelled')),
  add constraint audit_events_commercial_chain_ck check (
    kind not in ('commercial_chain_started', 'commercial_chain_cancelled')
    or (actor_kind = 'owner' and actor_user_id is not null));
--> statement-breakpoint
create trigger commercial_chains_domain_event after insert or update on commercial_chains
  for each row execute function domain_event_emit('reports', 'commercial_chain');
--> statement-breakpoint
create trigger commercial_chain_events_domain_event after insert on commercial_chain_events
  for each row execute function domain_event_emit('reports', 'commercial_chain_event');
