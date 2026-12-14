-- Migrazione 0073: i sotto-compiti tra agenti (14/12/2026, Prompt 1 della puntata 88; baseline sezioni 6, 8 e 16, puntate
-- 62, 80, 85 e 87; regole 1, 6, 9, 11 e 12). Il CEO, nell'aggiornamento di un suo compito, può proporre al più due
-- sotto-compiti per gli altri reparti; il codice li crea come proposte (`proposed`, origine `ceo`) collegate al padre, sotto
-- lo stesso tetto giornaliero delle proposte del CEO, oppure li scarta col motivo; li apre il proprietario, o una delega
-- `task.open` valida con le regole di sempre. Anche il proprietario crea un sotto-compito a mano. Nessun agente cambia lo
-- stato di un compito.
--
-- 1. `agent_tasks.parent_task_id`: il padre, nella stessa azienda (chiave esterna composta), fissato alla nascita e mai
--    cambiato. Un solo livello: il padre non ha a sua volta un padre, e un compito con figli non diventa mai figlio
--    (il padre si sceglie solo all'inserimento, quando il compito non può ancora avere figli). L'agente del figlio è
--    diverso da quello del padre, anche dopo una modifica dell'uno o dell'altro. Alla nascita del figlio il padre non è
--    concluso (letto `for share`: una chiusura in corsa si mette in fila).
-- 2. Compiti con origine `ceo`: nascono da un `ceo.task_planning` completato (senza padre, al più tre per rapporto) o, da
--    qui, da un `ceo.task_update` completato del padre (padre = soggetto del rapporto, al più due per rapporto); sempre
--    sotto il tetto giornaliero e lo stesso lock consultivo della 0060.
-- 3. `agent_task_proposals`: `parent_task_id` per le proposte di sotto-compiti (nessuna tabella nuova: le proposte sono
--    le stesse, con il loro esito, e il guardiano le lega al rapporto giusto); tre motivi di scarto nuovi:
--    `AGENT_NOT_ALLOWED` (l'agente è il CEO stesso o quello del padre), `PARENT_NOT_OPEN` (padre concluso o non più del
--    CEO quando l'aggiornamento si completa) e `FORM_INVALID` (titolo che, normalizzato, resta vuoto).
-- 4. Deleghe: un uso di `task.open` vale anche per un sotto-compito appena proposto da un `ceo.task_update` del suo padre,
--    con gli stessi controlli (stesso Governor, stessi limiti, stesso plafond, stessa regola di arresto) e uno in più: il
--    compito è figlio proprio del compito del rapporto. Nulla si allenta.
--
-- ORDINE DEI LOCK (quello della 0068, invariato): riga del rapporto che si completa → tetto delle proposte → riga del padre
-- (`for share`, dal guardiano del figlio) → governo → verbali dei gate → usi delle deleghe. Nessuna tabella nuova: 98.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Il padre
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_tasks
  add column parent_task_id uuid,
  add constraint agent_tasks_parent_fkey foreign key (organization_id, parent_task_id) references agent_tasks (organization_id, id),
  add constraint agent_tasks_parent_not_self_ck check (parent_task_id is null or parent_task_id <> id);
--> statement-breakpoint
create index agent_tasks_parent_idx on agent_tasks (organization_id, parent_task_id, created_at) where parent_task_id is not null;
--> statement-breakpoint

-- Guardiano a parte (quelli della 0060, della 0068 e della 0070 restano com'erano): il padre all'inserimento, poi fisso;
-- agenti sempre diversi.
create function agent_tasks_parent_guard() returns trigger language plpgsql as $$
declare
  parent agent_tasks%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.parent_task_id is distinct from old.parent_task_id then
      raise exception 'agent_tasks_parent_guard: il padre di un compito si fissa alla nascita e non cambia'
        using errcode = 'check_violation';
    end if;
    if new.agent_key = old.agent_key then
      return new;
    end if;
  end if;
  if new.parent_task_id is not null then
    select * into parent from agent_tasks t
      where t.organization_id = new.organization_id and t.id = new.parent_task_id for share;
    if parent.id is null then
      raise exception 'agent_tasks_parent_guard: padre inesistente in questa azienda' using errcode = 'foreign_key_violation';
    end if;
    if tg_op = 'INSERT' then
      if parent.parent_task_id is not null then
        raise exception 'agent_tasks_parent_guard: un solo livello: il padre è già un sotto-compito' using errcode = 'check_violation';
      end if;
      if parent.status in ('done', 'rejected', 'cancelled') then
        raise exception 'agent_tasks_parent_guard: il padre è concluso (%)', parent.status using errcode = 'check_violation';
      end if;
    end if;
    if parent.agent_key = new.agent_key then
      raise exception 'agent_tasks_parent_guard: il sotto-compito va a un agente diverso da quello del padre'
        using errcode = 'check_violation';
    end if;
  end if;
  if tg_op = 'UPDATE' and exists (
       select 1 from agent_tasks c
       where c.organization_id = new.organization_id and c.parent_task_id = new.id and c.agent_key = new.agent_key) then
    raise exception 'agent_tasks_parent_guard: un sotto-compito è già di questo agente' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_tasks_parent_guard before insert or update on agent_tasks
  for each row execute function agent_tasks_parent_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Compiti proposti dal CEO: dalla pianificazione o dall'aggiornamento del padre
-- ---------------------------------------------------------------------------------------------------------------
-- Guardiano della 0060, rifatto: in più la strada dell'aggiornamento del padre (al più due per rapporto, padre = soggetto
-- del rapporto); la pianificazione non propone sotto-compiti. Tetto e lock invariati.
create or replace function agent_tasks_insert_guard() returns trigger language plpgsql as $$
declare
  report agent_reports%rowtype;
  cap integer;
  used integer;
  per_report integer;
  day date := (new.created_at at time zone 'Europe/Rome')::date;
begin
  if new.version <> 1 then
    raise exception 'agent_tasks_insert_guard: un compito nasce alla versione 1' using errcode = 'check_violation';
  end if;
  if (new.origin = 'owner' and new.status <> 'open') or (new.origin = 'ceo' and new.status <> 'proposed') then
    raise exception 'agent_tasks_insert_guard: un compito con origine % non nasce %', new.origin, new.status
      using errcode = 'check_violation';
  end if;
  if not exists (select 1 from agents a where a.organization_id = new.organization_id and a.key = new.agent_key and a.active) then
    raise exception 'agent_tasks_insert_guard: l''agente % non è attivo', new.agent_key using errcode = 'check_violation';
  end if;
  if new.origin = 'ceo' then
    select * into report from agent_reports r
      where r.organization_id = new.organization_id and r.id = new.proposed_by_report_id;
    if report.id is null or report.status <> 'completed' then
      raise exception 'agent_tasks_insert_guard: una proposta del CEO nasce solo da un suo rapporto completato'
        using errcode = 'check_violation';
    end if;
    if report.task_key = 'ceo.task_planning' then
      if new.parent_task_id is not null then
        raise exception 'agent_tasks_insert_guard: la pianificazione del CEO non propone sotto-compiti' using errcode = 'check_violation';
      end if;
      per_report := 3;
    elsif report.task_key = 'ceo.task_update' then
      if new.parent_task_id is null or new.parent_task_id is distinct from report.agent_task_id then
        raise exception 'agent_tasks_insert_guard: un aggiornamento del CEO propone solo sotto-compiti del suo compito'
          using errcode = 'check_violation';
      end if;
      per_report := 2;
    else
      raise exception 'agent_tasks_insert_guard: una proposta del CEO nasce solo da un ceo.task_planning o da un ceo.task_update completato'
        using errcode = 'check_violation';
    end if;
    perform agent_tasks_lock_proposal_cap(new.organization_id);
    if (select count(*) from agent_tasks t
        where t.organization_id = new.organization_id and t.proposed_by_report_id = new.proposed_by_report_id) >= per_report then
      raise exception 'agent_tasks_insert_guard: al più % compiti per rapporto', per_report using errcode = 'check_violation';
    end if;
    cap := agent_tasks_daily_proposal_cap(new.organization_id);
    select count(*) into used from agent_tasks t
      where t.organization_id = new.organization_id and t.origin = 'ceo'
        and t.created_at >= (day::timestamp at time zone 'Europe/Rome')
        and t.created_at < ((day + 1)::timestamp at time zone 'Europe/Rome');
    if used >= cap then
      raise exception 'agent_tasks_daily_proposal_cap: tetto di % compiti proposti dal CEO già raggiunto il % (%)', cap, day, used
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Proposte con il loro esito
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_proposals
  add column parent_task_id uuid,
  add constraint agent_task_proposals_parent_fkey foreign key (organization_id, parent_task_id)
    references agent_tasks (organization_id, id),
  drop constraint agent_task_proposals_outcome_ck,
  add constraint agent_task_proposals_outcome_ck check (
    (outcome = 'created' and agent_task_id is not null and discard_reason is null)
    or (outcome = 'discarded' and agent_task_id is null and discard_reason is not null
        and discard_reason in ('CAP_REACHED', 'DUPLICATE', 'CHECKS_FAILED', 'UNKNOWN_REF', 'AGENT_INACTIVE',
                               'AGENT_NOT_ALLOWED', 'PARENT_NOT_OPEN', 'FORM_INVALID'))),
  -- una proposta di sotto-compito non ha collegamenti propri (il contesto è il padre) e sta nelle prime due posizioni
  add constraint agent_task_proposals_parent_ck check (
    parent_task_id is null or (position between 1 and 2 and link_ref is null));
--> statement-breakpoint
create index agent_task_proposals_parent_idx on agent_task_proposals (organization_id, parent_task_id)
  where parent_task_id is not null;
--> statement-breakpoint

-- Guardiano della 0060, rifatto: la proposta è di un `ceo.task_planning` completato (senza padre) o di un
-- `ceo.task_update` completato (padre = soggetto del rapporto); il compito nato è quello proposto, con lo stesso padre.
create or replace function agent_task_proposals_guard() returns trigger language plpgsql as $$
declare
  report agent_reports%rowtype;
  task agent_tasks%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_proposals_guard: le proposte non si modificano né si cancellano';
  end if;
  select * into report from agent_reports r where r.organization_id = new.organization_id and r.id = new.report_id;
  if report.id is null or report.status <> 'completed' or report.task_key not in ('ceo.task_planning', 'ceo.task_update') then
    raise exception 'agent_task_proposals_guard: proposta di un rapporto che non è un ceo.task_planning o un ceo.task_update completato'
      using errcode = 'check_violation';
  end if;
  if report.task_key = 'ceo.task_planning' and new.parent_task_id is not null then
    raise exception 'agent_task_proposals_guard: la pianificazione non propone sotto-compiti' using errcode = 'check_violation';
  end if;
  if report.task_key = 'ceo.task_update' and (new.parent_task_id is null or new.parent_task_id is distinct from report.agent_task_id) then
    raise exception 'agent_task_proposals_guard: un aggiornamento propone solo sotto-compiti del suo compito' using errcode = 'check_violation';
  end if;
  if new.agent_task_id is not null then
    select * into task from agent_tasks t where t.organization_id = new.organization_id and t.id = new.agent_task_id;
    if task.id is null or task.proposed_by_report_id is distinct from new.report_id or task.agent_key <> new.agent_key
       or task.title <> new.title or task.parent_task_id is distinct from new.parent_task_id then
      raise exception 'agent_task_proposals_guard: il compito non è quello proposto dal rapporto' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Deleghe: anche per un sotto-compito proposto dall'aggiornamento del padre
-- ---------------------------------------------------------------------------------------------------------------
-- Funzione della 0068, rifatta: i controlli superati si leggono sul rapporto che ha proposto, pianificazione o
-- aggiornamento del CEO. Tutto il resto è identico.
create or replace function delegation_deny_code(
  p_org uuid, p_agent text, p_activity text, p_target text, p_report uuid, p_cents integer, p_at timestamptz
) returns text language plpgsql as $$
declare
  document jsonb;
  d jsonb;
  d_id uuid;
  day date := (p_at at time zone 'Europe/Rome')::date;
  used integer;
  committed bigint;
  cancelled integer;
begin
  if exists (select 1 from organization_controls c where c.organization_id = p_org and c.emergency_stop_active) then
    return 'EMERGENCY_STOP';
  end if;
  select p.document into document from policy_versions p where p.organization_id = p_org order by p.version desc limit 1;
  select e.item into d from jsonb_array_elements(coalesce(document -> 'delegations', '[]'::jsonb)) as e(item)
    where e.item ->> 'agentKey' = p_agent and e.item ->> 'activity' = p_activity;
  if d is null then
    return 'DELEGATION_MISSING';
  end if;
  d_id := (d ->> 'id')::uuid;
  if jsonb_typeof(d -> 'suspension') <> 'null' then
    return 'DELEGATION_SUSPENDED';
  end if;
  if (d ->> 'expiresAt')::timestamptz <= p_at then
    return 'DELEGATION_EXPIRED';
  end if;
  if not delegation_gates_ok(p_org, p_activity, p_at) then
    return 'GATE_MISSING';
  end if;
  if not coalesce((d -> 'targetAgents') ? p_target, false) then
    return 'AGENT_OUT_OF_SCOPE';
  end if;
  if not exists (select 1 from agent_reports r where r.organization_id = p_org and r.id = p_report and r.status = 'completed'
                   and r.task_key in ('ceo.task_planning', 'ceo.task_update') and r.output_checks -> 'passed' = 'true'::jsonb) then
    return 'CHECKS_FAILED';
  end if;
  select count(*) filter (where u.used_at >= (day::timestamp at time zone 'Europe/Rome')
                            and u.used_at < ((day + 1)::timestamp at time zone 'Europe/Rome')),
         coalesce(sum(u.committed_cents), 0), count(*) filter (where t.status = 'cancelled')
    into used, committed, cancelled
    from delegation_uses u
    join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
    where u.organization_id = p_org and u.delegation_id = d_id and u.outcome = 'allowed';
  if cancelled >= (d ->> 'stopAfterCancelled')::integer then
    return 'STOP_RULE_REACHED';
  end if;
  if used >= (d ->> 'maxPerDay')::integer then
    return 'DAILY_LIMIT_REACHED';
  end if;
  if p_cents is null or p_cents <= 0 or p_cents > (d ->> 'maxCostCentsPerTask')::integer then
    return 'TASK_COST_EXCEEDED';
  end if;
  if committed + p_cents > (d ->> 'plafondCents')::integer then
    return 'PLAFOND_EXCEEDED';
  end if;
  return null;
end $$;
--> statement-breakpoint
-- Guardiano della 0068, rifatto: il rapporto può essere anche un `ceo.task_update`, e allora il compito è un figlio proprio
-- del compito di quel rapporto. Tutto il resto è identico.
create or replace function delegation_uses_guard() returns trigger language plpgsql as $$
declare
  report agent_reports%rowtype;
  task agent_tasks%rowtype;
  latest integer;
  d jsonb;
  denied text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'delegation_uses_guard: un uso di una delega non si modifica né si cancella';
  end if;
  perform governance_lock_shared(new.organization_id);
  perform delegation_gates_lock(new.organization_id, new.activity);
  perform delegation_uses_lock(new.organization_id);
  select max(p.version) into latest from policy_versions p where p.organization_id = new.organization_id;
  if new.policy_version is distinct from latest then
    raise exception 'delegation_uses_guard: l''uso non è sull''ultima versione della policy' using errcode = 'check_violation';
  end if;
  select * into report from agent_reports r where r.organization_id = new.organization_id and r.id = new.report_id;
  select * into task from agent_tasks t where t.organization_id = new.organization_id and t.id = new.agent_task_id;
  if report.id is null or report.task_key not in ('ceo.task_planning', 'ceo.task_update') or report.status <> 'completed'
     or report.finished_at is distinct from new.used_at then
    raise exception 'delegation_uses_guard: una delega si usa solo completando un rapporto ceo.task_planning o ceo.task_update'
      using errcode = 'check_violation';
  end if;
  if new.used_at < now() - interval '5 minutes' then
    raise exception 'delegation_uses_guard: un uso non si scrive nel passato' using errcode = 'check_violation';
  end if;
  if task.id is null or task.origin <> 'ceo' or task.status <> 'proposed' or task.version <> 1
     or task.proposed_by_report_id is distinct from new.report_id or task.agent_key <> new.target_agent_key
     or task.max_cost_eur is not null then
    raise exception 'delegation_uses_guard: il compito non è una proposta appena nata da questo rapporto' using errcode = 'check_violation';
  end if;
  if (report.task_key = 'ceo.task_planning' and task.parent_task_id is not null)
     or (report.task_key = 'ceo.task_update'
         and (task.parent_task_id is null or task.parent_task_id is distinct from report.agent_task_id)) then
    raise exception 'delegation_uses_guard: il compito non è un sotto-compito del compito del rapporto' using errcode = 'check_violation';
  end if;
  d := policy_delegation(new.organization_id, new.policy_version, new.delegation_id);
  if new.delegation_id is not null and d is null then
    raise exception 'delegation_uses_guard: la delega non è nella policy in vigore' using errcode = 'check_violation';
  end if;
  if new.outcome = 'allowed' then
    denied := delegation_deny_code(new.organization_id, new.agent_key, new.activity, new.target_agent_key, new.report_id,
      new.committed_cents, new.used_at);
    if denied is not null then
      raise exception 'delegation_uses_guard: uso non ammesso (%)', denied using errcode = 'check_violation';
    end if;
    if new.committed_cents <> (d ->> 'maxCostCentsPerTask')::integer then
      raise exception 'delegation_uses_guard: si impegna l''intero tetto per compito' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
