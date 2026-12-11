-- Azioni proposte dagli agenti (puntata 85; baseline sezioni 6, 13 e 15; regole 1, 3, 5, 6, 8, 11 e 12).
-- La prima azione che un agente chiede da solo durante un compito: un'email al contatto collegato al compito. L'agente non
-- chiama nessuna API (`POST /actions` resta rinviato a dopo D04): il worker, nella transazione che completa
-- l'aggiornamento del compito (`<agente>.task_update`), trasforma la risposta in una richiesta al Tool Gateway a nome
-- dell'agente (`proposeApprovalAction`, consenso L2 `mail.message.send` sul testo esatto). Nulla parte senza
-- l'approvazione del proprietario. Il database fa rispettare:
-- 1. `agent_tasks.may_propose_email`: spento per difetto; un compito proposto dal CEO nasce spento; accettandolo il
--    proprietario può accenderlo, ma un compito aperto con una delega resta spento finché il proprietario non lo prende
--    in carico; su ogni altro cambio di stato il permesso non cambia (si cambia dalla modifica del compito, sempre del
--    proprietario);
-- 2. `outbound_emails` ha una quarta origine, `agent_task`, con il compito obbligatorio (vietato per le altre origini,
--    immutabile come tutta l'email), a nome dell'agente del compito, solo con il compito aperto o in corso e il permesso
--    acceso, verso un indirizzo del collegamento del compito (lead, cliente e suoi referenti, oppure cliente, referenti e
--    lead di una trattativa), al più una in attesa di consenso per compito, e sempre con il suo esito registrato;
-- 3. `agent_task_action_proposals`: l'esito di ogni azione proposta, in sola aggiunta, al più uno per rapporto: creata
--    (con l'email e il consenso) oppure scartata con il motivo (codici chiusi); mai il testo, che sta nell'email;
-- 4. il tipo d'audit `agent_action_proposed` (dell'agente, col codice dell'esito) e l'evento di dominio `tasks`.
-- Una tabella nuova: 96.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Il permesso del compito
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_tasks add column may_propose_email boolean not null default false;
--> statement-breakpoint
-- Guardiano a parte (i due della 0060 e della 0068 restano com'erano): chi e quando cambia il permesso.
create function agent_tasks_email_permission_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.origin = 'ceo' and new.may_propose_email then
      raise exception 'agent_tasks_email_permission_guard: un compito proposto dal CEO nasce senza il permesso di proporre email'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.may_propose_email = old.may_propose_email then
    return new;
  end if;
  if new.status <> old.status and not (old.status = 'proposed' and new.status = 'open') then
    raise exception 'agent_tasks_email_permission_guard: un cambio di stato non cambia il permesso di proporre email'
      using errcode = 'check_violation';
  end if;
  -- Compito aperto con una delega (l'uso ammesso è scritto prima dell'apertura, nella stessa transazione): il permesso
  -- resta spento finché il proprietario non lo prende in carico.
  if new.may_propose_email and exists (
       select 1 from delegation_uses u
       where u.organization_id = new.organization_id and u.agent_task_id = new.id and u.outcome = 'allowed')
     and not exists (
       select 1 from agent_task_takeovers k where k.organization_id = new.organization_id and k.agent_task_id = new.id) then
    raise exception 'agent_tasks_email_permission_guard: un compito aperto con una delega non ha il permesso di proporre email finché non lo prendi in carico'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_tasks_email_permission_guard before insert or update on agent_tasks
  for each row execute function agent_tasks_email_permission_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Email in uscita con origine `agent_task`
-- ---------------------------------------------------------------------------------------------------------------
alter table outbound_emails
  add column agent_task_id uuid,
  add constraint outbound_emails_agent_task_id_fkey foreign key (organization_id, agent_task_id)
    references agent_tasks (organization_id, id);
--> statement-breakpoint
alter table outbound_emails drop constraint outbound_emails_origin_ck;
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_origin_ck check (
  origin in ('manual', 'payment_reminder', 'proposal', 'agent_task'));
--> statement-breakpoint
alter table outbound_emails drop constraint outbound_emails_agent_ck;
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_agent_ck check (
  (origin = 'manual' and agent_key = 'cmo') or (origin = 'payment_reminder' and agent_key = 'cfo')
  or (origin = 'proposal' and agent_key = 'cmo')
  or (origin = 'agent_task' and agent_key in ('ceo', 'cfo', 'cmo', 'cto', 'rnd')));
--> statement-breakpoint
alter table outbound_emails drop constraint outbound_emails_reminder_ck;
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_reminder_ck check (
  (origin in ('manual', 'proposal', 'agent_task') and template_id is null and item_count is null and total_amount is null)
  or (origin = 'payment_reminder' and counterparty_kind in ('client', 'client_contact') and template_id is not null
      and item_count >= 1 and total_amount > 0));
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_agent_task_ck check (
  (origin = 'agent_task') = (agent_task_id is not null)
  and (origin <> 'agent_task' or counterparty_kind in ('client', 'client_contact', 'lead')));
--> statement-breakpoint
create index outbound_emails_agent_task_idx on outbound_emails (organization_id, agent_task_id, created_at desc)
  where agent_task_id is not null;
--> statement-breakpoint

-- Il destinatario appartiene al collegamento attuale del compito? Lead: il lead stesso. Cliente: il cliente e i suoi
-- referenti. Trattativa: il suo cliente, i referenti del cliente e il lead da cui è nata. Iniziativa o nessun
-- collegamento: nessun destinatario.
create function agent_task_recipient_allowed(
  p_org uuid, p_task uuid, p_kind text, p_client uuid, p_contact uuid, p_lead uuid
) returns boolean language plpgsql stable as $$
declare
  t record;
  o record;
begin
  select lead_id, client_id, opportunity_id into t from agent_tasks where organization_id = p_org and id = p_task;
  if not found then
    return false;
  end if;
  if t.lead_id is not null then
    return p_kind = 'lead' and p_lead = t.lead_id;
  end if;
  if t.client_id is not null then
    return p_kind in ('client', 'client_contact') and p_client = t.client_id;
  end if;
  if t.opportunity_id is not null then
    select client_id, lead_id into o from opportunities where organization_id = p_org and id = t.opportunity_id;
    if not found then
      return false;
    end if;
    return (p_kind in ('client', 'client_contact') and p_client = o.client_id)
      or (p_kind = 'lead' and o.lead_id is not null and p_lead = o.lead_id);
  end if;
  return false;
end $$;
--> statement-breakpoint
-- All'inserimento (dopo la guardia della 0016 e della 0034, che controlla consenso, payload e indirizzo): il compito della
-- stessa azienda, bloccato fino al commit, aperto o in corso, col permesso acceso e lo stesso agente; destinatario del
-- collegamento del compito; nessun'altra email del compito in attesa di consenso.
create function outbound_emails_agent_task_guard() returns trigger language plpgsql as $$
declare
  task record;
begin
  if new.origin <> 'agent_task' then
    return new;
  end if;
  select t.status, t.agent_key, t.may_propose_email into task from agent_tasks t
    where t.organization_id = new.organization_id and t.id = new.agent_task_id for update;
  if not found then
    raise exception 'outbound_emails_agent_task_guard: compito inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if task.status not in ('open', 'in_progress') then
    raise exception 'outbound_emails_agent_task_guard: il compito è %, non aperto né in corso', task.status
      using errcode = 'check_violation';
  end if;
  if not task.may_propose_email then
    raise exception 'outbound_emails_agent_task_guard: il compito non ha il permesso di proporre email' using errcode = 'check_violation';
  end if;
  if task.agent_key <> new.agent_key then
    raise exception 'outbound_emails_agent_task_guard: l''email è a nome di %, il compito è di %', new.agent_key, task.agent_key
      using errcode = 'check_violation';
  end if;
  if not agent_task_recipient_allowed(new.organization_id, new.agent_task_id, new.counterparty_kind, new.client_id,
                                      new.client_contact_id, new.lead_id) then
    raise exception 'outbound_emails_agent_task_guard: il destinatario non appartiene al collegamento del compito'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from outbound_emails e
    join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
    where e.organization_id = new.organization_id and e.agent_task_id = new.agent_task_id and e.id <> new.id
      and ap.status = 'PENDING') then
    raise exception 'outbound_emails_pending_agent_task: il compito ha già un''email in attesa di consenso'
      using errcode = 'unique_violation', constraint = 'outbound_emails_pending_agent_task_uq';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger outbound_emails_agent_task_guard after insert on outbound_emails
  for each row execute function outbound_emails_agent_task_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Esiti delle azioni proposte
-- ---------------------------------------------------------------------------------------------------------------
create table agent_task_action_proposals (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations (id),
  report_id          uuid not null,
  agent_task_id      uuid not null,
  agent_key          text not null,
  kind               text not null,
  outcome            text not null,
  -- codice chiuso del motivo dello scarto (null se creata)
  reason_code        text,
  -- codice della regola del Governor quando ha negato l'email (null altrimenti)
  rule_code          text,
  -- riferimento del destinatario scritto dal modello, come «R1» (null se non leggibile)
  recipient_ref      text,
  outbound_email_id  uuid,
  approval_id        uuid,
  created_at         timestamptz not null default now(),
  constraint agent_task_action_proposals_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_action_proposals_report_uq unique (organization_id, report_id),
  constraint agent_task_action_proposals_email_uq unique (outbound_email_id),
  constraint agent_task_action_proposals_report_fkey foreign key (organization_id, report_id)
    references agent_reports (organization_id, id),
  constraint agent_task_action_proposals_task_fkey foreign key (organization_id, agent_task_id)
    references agent_tasks (organization_id, id),
  constraint agent_task_action_proposals_email_fkey foreign key (organization_id, outbound_email_id)
    references outbound_emails (organization_id, id),
  constraint agent_task_action_proposals_approval_fkey foreign key (organization_id, approval_id)
    references approvals (organization_id, id),
  constraint agent_task_action_proposals_agent_key_ck check (agent_key in ('ceo', 'cfo', 'cmo', 'cto', 'rnd')),
  constraint agent_task_action_proposals_kind_ck check (kind = 'email'),
  constraint agent_task_action_proposals_rule_code_ck check (
    (rule_code is not null) = (outcome = 'discarded' and reason_code in ('CAPABILITY_DENIED', 'EMERGENCY_STOP', 'GOVERNOR_DENIED'))
    and (rule_code is null or rule_code ~ '^[A-Z][A-Z0-9_]{1,63}$')),
  constraint agent_task_action_proposals_recipient_ref_ck check (recipient_ref is null or recipient_ref ~ '^R[0-9]{1,2}$'),
  constraint agent_task_action_proposals_outcome_ck check (
    (outcome = 'created' and reason_code is null and outbound_email_id is not null and approval_id is not null)
    or (outcome = 'discarded' and outbound_email_id is null and approval_id is null and reason_code is not null and reason_code in (
      'PERMISSION_OFF', 'NO_RECIPIENTS', 'TASK_NOT_ACTIVE', 'UNKNOWN_RECIPIENT', 'RECIPIENTS_CHANGED', 'CHECKS_FAILED',
      'FORM_INVALID', 'PENDING_EXISTS', 'CAPABILITY_DENIED', 'EMERGENCY_STOP', 'GOVERNOR_DENIED', 'CREATE_FAILED')))
);
--> statement-breakpoint
create index agent_task_action_proposals_task_idx on agent_task_action_proposals (organization_id, agent_task_id, created_at desc);
--> statement-breakpoint
-- Sola aggiunta. All'inserimento: il rapporto è l'aggiornamento completato di questo compito, dello stesso agente;
-- un'email creata è quella del compito, dell'agente e del consenso indicati.
create function agent_task_action_proposals_guard() returns trigger language plpgsql as $$
declare
  r record;
  e record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_action_proposals_guard: l''esito di un''azione proposta non si modifica né si cancella';
  end if;
  select ar.status, ar.task_key, ar.agent_task_id into r from agent_reports ar
    where ar.organization_id = new.organization_id and ar.id = new.report_id;
  if not found then
    raise exception 'agent_task_action_proposals_guard: rapporto inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if r.status <> 'completed' or r.agent_task_id is distinct from new.agent_task_id
     or r.task_key <> new.agent_key || '.task_update' then
    raise exception 'agent_task_action_proposals_guard: l''esito è solo di un aggiornamento completato di questo compito e agente'
      using errcode = 'check_violation';
  end if;
  if new.outcome = 'created' then
    select o.origin, o.agent_task_id, o.agent_key, o.approval_id into e from outbound_emails o
      where o.organization_id = new.organization_id and o.id = new.outbound_email_id;
    if not found or e.origin <> 'agent_task' or e.agent_task_id <> new.agent_task_id or e.agent_key <> new.agent_key
       or e.approval_id <> new.approval_id then
      raise exception 'agent_task_action_proposals_guard: l''email non è quella del compito, dell''agente e del consenso'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_action_proposals_guard before insert or update or delete on agent_task_action_proposals
  for each row execute function agent_task_action_proposals_guard();
--> statement-breakpoint
create trigger agent_task_action_proposals_no_truncate before truncate on agent_task_action_proposals
  for each statement execute function governance_append_only();
--> statement-breakpoint
-- A fine transazione: un'email del compito ha sempre il suo esito «creata».
create function outbound_emails_agent_task_recorded() returns trigger language plpgsql as $$
begin
  if new.origin <> 'agent_task' then
    return null;
  end if;
  if not exists (
    select 1 from agent_task_action_proposals p
    where p.organization_id = new.organization_id and p.outbound_email_id = new.id and p.outcome = 'created') then
    raise exception 'outbound_emails_agent_task_recorded: l''email del compito non ha il suo esito registrato'
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger outbound_emails_agent_task_recorded after insert on outbound_emails
  deferrable initially deferred
  for each row execute function outbound_emails_agent_task_recorded();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Audit ed eventi di dominio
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
    'commercial_chain_started', 'commercial_chain_cancelled',
    'agent_action_proposed')),
  add constraint audit_events_agent_action_ck check (
    kind <> 'agent_action_proposed' or (actor_kind = 'agent' and agent_key is not null and rule_code is not null));
--> statement-breakpoint
create trigger agent_task_action_proposals_domain_event after insert on agent_task_action_proposals
  for each row execute function domain_event_emit('tasks', 'agent_task_action_proposal');
