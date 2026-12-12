-- Migrazione 0071: tetto di spesa mensile per agente (12/12/2026, Prompt 1 della puntata 86; baseline sezioni 6, 26 e
-- 31, decisione D06 opzione B; regole 1, 6, 9 e 11). Il tetto generale dei modelli (0024) resta com'è e vale sempre; in
-- più il proprietario può dare a ciascun agente (`ceo`, `cfo`, `cmo`, `cto`, `rnd`) un tetto mensile proprio, dentro
-- quello generale. Un agente arrivato al suo tetto si ferma, gli altri continuano.
--
-- 1. `agent_budget_versions`: per azienda e agente, versioni in fila (1, 2, 3…) imposte dal trigger sotto un lock
--    consultivo per azienda e agente, in sola aggiunta (nessuna modifica, cancellazione né svuotamento). Il tetto del mese
--    in euro (`numeric(10,2)`, al centesimo) è facoltativo: null = nessun tetto proprio (vale solo quello generale), 0 =
--    agente fermo. Motivo obbligatorio (al più 500 caratteri), autore della stessa azienda. Nessun valore proposto:
--    senza versioni l'agente ha solo il tetto generale, come prima.
-- 2. `model_calls_agent_budget_guard`: all'inserimento di una chiamata `started` di uno dei cinque agenti, sotto lo stesso
--    lock consultivo del tetto generale (`iconweave:model-budget:<azienda>`), rilegge l'ultima versione del tetto
--    dell'agente e rifiuta la prenotazione se lo speso (`cost_eur`) più il prenotato aperto (`reserved_eur` delle
--    `started`) delle chiamate DI QUELL'AGENTE nel mese di Roma, più la prenotazione, supera il tetto (o se il tetto è
--    zero, anche per una prenotazione zero). Difesa in profondità: la decisione la prende `decideBudget` di core. Le
--    chiamate dei confronti tra modelli (`agent_key = 'benchmark'`, nessun agente) non contano e non sono soggette.
-- 3. Audit `agent_budget_changed`, del proprietario, con il motivo.
-- 4. Notifiche `agent_budget_threshold` (gruppo spegnibile della spesa dei modelli, `model_budget_enabled`): chiave
--    `agent-budget:<AAAA-MM>:<agente>:<soglia>:<versione>`, soglie 80 e 100, numeri e agente salvati e immutabili; il
--    soggetto è la versione del tetto dell'agente.
-- 5. Motivo di salto `AGENT_BUDGET_REACHED` per il battito dei compiti e per i turni dei rapporti pianificati.
-- Una tabella nuova: 97.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Versioni del tetto per agente
-- ---------------------------------------------------------------------------------------------------------------
create table agent_budget_versions (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  agent_key           text not null,
  version             integer not null,
  -- null: nessun tetto proprio (vale solo quello generale); 0: agente fermo
  monthly_limit_eur   numeric(10, 2),
  reason              text not null,
  created_by          uuid not null,
  created_at          timestamptz not null default now(),
  constraint agent_budget_versions_organization_id_id_uq unique (organization_id, id),
  constraint agent_budget_versions_version_uq unique (organization_id, agent_key, version),
  constraint agent_budget_versions_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint agent_budget_versions_agent_key_ck check (agent_key in ('ceo', 'cfo', 'cmo', 'cto', 'rnd')),
  constraint agent_budget_versions_version_ck check (version >= 1),
  constraint agent_budget_versions_limit_ck check (
    monthly_limit_eur is null or (monthly_limit_eur >= 0 and monthly_limit_eur <= 1000000 and monthly_limit_eur = round(monthly_limit_eur, 2))),
  constraint agent_budget_versions_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 500)
);
--> statement-breakpoint

-- Sola aggiunta: nessuna modifica né cancellazione; la versione nuova è l'ultima dell'agente + 1 (la prima è 1), letta
-- sotto un lock consultivo per azienda e agente (due versioni in corsa non prendono lo stesso numero).
create function agent_budget_versions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_budget_versions_guard: una versione del tetto dell''agente non si modifica né si cancella';
  end if;
  perform pg_advisory_xact_lock(hashtext('iconweave:agent-budget:' || new.organization_id::text || ':' || new.agent_key));
  select coalesce(max(version), 0) into latest from agent_budget_versions
    where organization_id = new.organization_id and agent_key = new.agent_key;
  if new.version <> latest + 1 then
    raise exception 'agent_budget_versions_guard: la versione nuova è %, non %', latest + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_budget_versions_guard before insert or update or delete on agent_budget_versions
  for each row execute function agent_budget_versions_guard();
--> statement-breakpoint
create trigger agent_budget_versions_no_truncate before truncate on agent_budget_versions
  for each statement execute function governance_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Le chiamate di un agente stanno nel suo tetto
-- ---------------------------------------------------------------------------------------------------------------
create index model_calls_agent_month_idx on model_calls (organization_id, agent_key, started_at);
--> statement-breakpoint
create function model_calls_agent_budget_guard() returns trigger language plpgsql as $$
declare
  cap numeric;
  found_version boolean;
  local_start timestamp;
  month_start timestamptz;
  month_end timestamptz;
  used numeric;
begin
  if new.status <> 'started' or new.reserved_eur is null or new.agent_key not in ('ceo', 'cfo', 'cmo', 'cto', 'rnd') then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('iconweave:model-budget:' || new.organization_id::text));
  select true, v.monthly_limit_eur into found_version, cap from agent_budget_versions v
    where v.organization_id = new.organization_id and v.agent_key = new.agent_key
    order by v.version desc limit 1;
  if found_version is null or cap is null then
    return new;
  end if;
  local_start := new.started_at at time zone 'Europe/Rome';
  month_start := date_trunc('month', local_start) at time zone 'Europe/Rome';
  month_end := (date_trunc('month', local_start) + interval '1 month') at time zone 'Europe/Rome';
  select coalesce(sum(case when status = 'started' then coalesce(reserved_eur, 0) else coalesce(cost_eur, 0) end), 0)
    into used
    from model_calls
    where organization_id = new.organization_id and agent_key = new.agent_key
      and started_at >= month_start and started_at < month_end;
  if cap = 0 or used + new.reserved_eur > cap then
    raise exception 'model_calls_agent_budget_guard: prenotazione oltre il tetto del mese dell''agente' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_calls_agent_budget_guard before insert on model_calls
  for each row execute function model_calls_agent_budget_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Audit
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
    'agent_action_proposed',
    'agent_budget_changed')),
  add constraint audit_events_agent_budget_ck check (
    kind <> 'agent_budget_changed' or (actor_kind = 'owner' and actor_user_id is not null and btrim(coalesce(reason, '')) <> ''));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Notifiche: avvisi di soglia del tetto dell'agente
-- ---------------------------------------------------------------------------------------------------------------
alter table notifications
  add column budget_agent_key text,
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold',
    'agent_report_ready', 'agent_report_failed', 'model_override_expiring', 'backup_failed', 'agent_budget_threshold')),
  drop constraint notifications_key_ck,
  add constraint notifications_key_ck check (
    (kind = 'digest' and subject_id is null and key ~ '^digest:[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (kind = 'model_budget_threshold' and subject_id is not null and budget_month is not null and budget_threshold is not null
        and key = 'model-budget:' || budget_month || ':' || budget_threshold::text || ':' || subject_id::text)
    or (kind = 'agent_budget_threshold' and subject_id is not null and budget_month is not null and budget_threshold is not null
        and budget_agent_key is not null
        and key = 'agent-budget:' || budget_month || ':' || budget_agent_key || ':' || budget_threshold::text || ':' || subject_id::text)
    or (kind not in ('digest', 'model_budget_threshold', 'agent_budget_threshold') and subject_id is not null and key = (case kind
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
      when 'backup_failed' then 'backup-failed'
    end) || ':' || subject_id::text)),
  drop constraint notifications_budget_ck,
  -- i numeri della spesa ci sono tutti e soli sugli avvisi di soglia (tetto generale o dell'agente); l'agente solo sui
  -- secondi, con le soglie 80 e 100
  add constraint notifications_budget_ck check (
    (kind in ('model_budget_threshold', 'agent_budget_threshold')) = (budget_month is not null and budget_threshold is not null
                                         and budget_committed_eur is not null and budget_limit_eur is not null)
    and (kind in ('model_budget_threshold', 'agent_budget_threshold') or (budget_month is null and budget_threshold is null
                                             and budget_committed_eur is null and budget_limit_eur is null))
    and (kind = 'agent_budget_threshold') = (budget_agent_key is not null)
    and (budget_agent_key is null or (budget_agent_key in ('ceo', 'cfo', 'cmo', 'cto', 'rnd') and budget_threshold in (80, 100)))
    and (budget_month is null or budget_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
    and (budget_threshold is null or budget_threshold between 1 and 100)
    and coalesce(budget_committed_eur, 0) >= 0 and coalesce(budget_limit_eur, 1) > 0);
--> statement-breakpoint

-- Il soggetto è una versione del tetto dell'agente di questa azienda, con lo stesso agente e lo stesso tetto; l'agente
-- dell'avviso non cambia dopo.
create function notifications_agent_budget_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.kind = 'agent_budget_threshold' and not exists (
         select 1 from agent_budget_versions v
         where v.organization_id = new.organization_id and v.id = new.subject_id and v.agent_key = new.budget_agent_key
           and v.monthly_limit_eur = new.budget_limit_eur) then
      raise exception 'notifications_agent_budget_guard: l''avviso riguarda una versione del tetto di questo agente e di questa azienda'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.budget_agent_key is distinct from old.budget_agent_key then
    raise exception 'notifications_guard: tipo, chiave e conteggi di un avviso non cambiano';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_agent_budget_guard before insert or update on notifications
  for each row execute function notifications_agent_budget_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Salti del battito e dei rapporti pianificati
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_heartbeat_skips
  drop constraint agent_task_heartbeat_skips_code_ck,
  add constraint agent_task_heartbeat_skips_code_ck check (skip_code is null or skip_code in (
    'EMERGENCY_STOP', 'DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'BUDGET_EXHAUSTED', 'AGENT_BUDGET_REACHED',
    'TASK_BUDGET_REACHED', 'MODEL_NOT_ASSIGNED', 'AGENT_MISSING', 'UPDATE_PENDING', 'NOTHING_NEW'));
--> statement-breakpoint
alter table agent_report_schedule_turns
  drop constraint agent_report_schedule_turns_skip_ck,
  add constraint agent_report_schedule_turns_skip_ck check (
    skip_code is null or skip_code in ('BUDGET_NOT_SET', 'EMERGENCY_STOP', 'REPORT_PENDING', 'AGENT_MISSING', 'NOTHING_TO_REVIEW',
                                       'AGENT_BUDGET_REACHED'));
