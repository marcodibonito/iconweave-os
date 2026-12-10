-- Migrazione 0068: deleghe a gradi (10/12/2026, Sprint 6, Prompt 1 della puntata 80; regole 1, 6, 9, 11 e 12). Il CEO può
-- aprire da solo i compiti che ha appena proposto, SOLO entro una delega scritta dal proprietario nella policy a versioni.
-- Il database impone le stesse regole di `delegation-rules.ts` (core) e `evaluateDelegation` (governor).
--
-- 1. `policy_versions.document.delegations` (facoltativo: le versioni di prima restano valide): forma chiusa
--    (`policy_delegations_valid`, senza altre funzioni né tabelle, così un ripristino la ricontrolla), solo `ceo` e
--    `task.open`. Il guardiano confronta con la versione precedente: un aspetto allargato, una riattivazione o una
--    concessione sono un allentamento (quindi del proprietario, con evidenze: `policy_versions_loosening_ck`) e chiedono i
--    gate; un identificativo non si riusa mai; la regola di arresto non si allarga mai (una delega ferma resta ferma).
-- 2. `delegation_uses`: ogni uso, ammesso o negato, in sola aggiunta, uno per compito. Un uso ammesso si inserisce solo se
--    `delegation_deny_code` non nega, con l'ULTIMA versione della policy, sul rapporto appena completato.
-- 3. Transizione `proposed → open` dell'agente `ceo` legata al suo uso ammesso; il compito riceve il tetto impegnato.
-- 4. `agent_task_takeovers`: presa in carico del proprietario, una volta sola, irreversibile.
-- 5. Battito: un aggiornamento `heartbeat` su un compito con delega non più valida e non preso in carico non nasce e non
--    parte; ogni sua chiamata al modello sta nel tetto del compito PRIMA di partire.
-- 6. Audit `delegation_evaluated` e `agent_task_taken_over`; eventi di dominio sugli argomenti `tasks` e `company`.
--
-- ORDINE DEI LOCK (uguale nel codice): riga del rapporto che si completa → tetto delle proposte
-- (`iconweave:task-proposal-cap`) → governo (`iconweave:governance`, condiviso per gli usi, esclusivo per policy e arresto)
-- → verbali dei gate richiesti (`iconweave:gate-decisions:<azienda>:<gate>`, condiviso, in ordine di gate; esclusivo per chi
-- firma) → usi delle deleghe (`iconweave:delegation-uses`, esclusivo). Chi cambia la policy prende governo → gate; chi ferma
-- prende solo governo; chi firma prende solo il suo gate; chi annulla un compito prende la riga del compito → usi (un uso
-- tocca solo compiti nati nella sua transazione, invisibili agli altri). Il battito prende governo PRIMA di ogni riga.
-- Nessuno che tiene il governo chiede poi il tetto delle proposte. Una revoca o un arresto confermati prima vincono.
--
-- L'ora di un uso è quella del rapporto completato e non può essere nel passato rispetto all'orologio del database (5
-- minuti di tolleranza): una riga retrodatata non aggira scadenza, revisione dei gate o quantità del giorno.
-- Due tabelle nuove: 93.

create function policy_delegations_valid(value jsonb) returns boolean language plpgsql immutable as $$
declare
  d jsonb;
  bound record;
  n numeric;
  instant constant text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$';
begin
  if value is null then
    return true;
  end if;
  if jsonb_typeof(value) <> 'array' then
    return false;
  end if;
  for d in select e.item from jsonb_array_elements(value) as e(item) loop
    if jsonb_typeof(d) <> 'object' then
      return false;
    end if;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(d) as k) is distinct from array[
         'activity', 'agentKey', 'expiresAt', 'grantedAt', 'heartbeatAllowed', 'id', 'maxCostCentsPerTask', 'maxPerDay',
         'plafondCents', 'stopAfterCancelled', 'suspension', 'targetAgents'] then
      return false;
    end if;
    if jsonb_typeof(d -> 'id') <> 'string' or (d ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       -- solo il CEO, solo l'attività realizzata
       or d -> 'agentKey' <> '"ceo"'::jsonb or d -> 'activity' <> '"task.open"'::jsonb
       or jsonb_typeof(d -> 'heartbeatAllowed') <> 'boolean' or jsonb_typeof(d -> 'targetAgents') <> 'array' then
      return false;
    end if;
    if jsonb_array_length(d -> 'targetAgents') = 0
       or not (d -> 'targetAgents' <@ '["cfo", "cmo", "cto", "rnd"]'::jsonb)
       or (select count(distinct t.item) from jsonb_array_elements(d -> 'targetAgents') as t(item)) <> jsonb_array_length(d -> 'targetAgents') then
      return false;
    end if;
    for bound in select * from (values ('maxPerDay', 5), ('maxCostCentsPerTask', 1000), ('plafondCents', 10000),
                                       ('stopAfterCancelled', 5)) as b(field, max) loop
      if jsonb_typeof(d -> bound.field) <> 'number' then
        return false;
      end if;
      n := (d ->> bound.field)::numeric;
      if n <> trunc(n) or n < 1 or n > bound.max then
        return false;
      end if;
    end loop;
    if (d ->> 'plafondCents')::numeric < (d ->> 'maxCostCentsPerTask')::numeric then
      return false;
    end if;
    if jsonb_typeof(d -> 'grantedAt') <> 'string' or (d ->> 'grantedAt') !~ instant
       or jsonb_typeof(d -> 'expiresAt') <> 'string' or (d ->> 'expiresAt') !~ instant then
      return false;
    end if;
    -- al più 30 giorni (720 ore) dalla concessione
    if (d ->> 'expiresAt')::timestamptz <= (d ->> 'grantedAt')::timestamptz
       or (d ->> 'expiresAt')::timestamptz > (d ->> 'grantedAt')::timestamptz + interval '720 hours' then
      return false;
    end if;
    if jsonb_typeof(d -> 'suspension') not in ('null', 'object') then
      return false;
    end if;
    if jsonb_typeof(d -> 'suspension') = 'object' then
      if (select array_agg(k order by k collate "C") from jsonb_object_keys(d -> 'suspension') as k) is distinct from array['at', 'reason']
         or jsonb_typeof(d -> 'suspension' -> 'reason') <> 'string' or btrim(d -> 'suspension' ->> 'reason') = ''
         or jsonb_typeof(d -> 'suspension' -> 'at') <> 'string' or (d -> 'suspension' ->> 'at') !~ instant then
        return false;
      end if;
    end if;
  end loop;
  -- al più una delega per agente e attività (oggi: una sola)
  return (select count(distinct (e.item ->> 'agentKey', e.item ->> 'activity')) from jsonb_array_elements(value) as e(item))
    = jsonb_array_length(value);
exception when others then
  -- un valore che non si legge (per esempio una data inesistente) non è valido
  return false;
end $$;
--> statement-breakpoint
alter table policy_versions
  add constraint policy_versions_delegations_ck check (policy_delegations_valid(document -> 'delegations'));
--> statement-breakpoint
-- Delega di una versione della policy per identificativo (null se non c'è).
create function policy_delegation(p_org uuid, p_version integer, p_id uuid) returns jsonb language sql stable as $$
  select e.item from policy_versions p, jsonb_array_elements(coalesce(p.document -> 'delegations', '[]'::jsonb)) as e(item)
  where p.organization_id = p_org and p.version = p_version and (e.item ->> 'id')::uuid = p_id
$$;
--> statement-breakpoint
create function governance_lock_shared(p_org uuid) returns void language sql as $$
  select pg_advisory_xact_lock_shared(hashtextextended('iconweave:governance:' || p_org::text, 0))
$$;
--> statement-breakpoint
create function delegation_uses_lock(p_org uuid) returns void language sql as $$
  select pg_advisory_xact_lock(hashtextextended('iconweave:delegation-uses:' || p_org::text, 0))
$$;
--> statement-breakpoint
-- Gate richiesti dall'attività (`DELEGATION_ACTIVITIES` di core; una prova li confronta). Attività ignota: null, mai valida.
create function delegation_required_gates(p_activity text) returns text[] language sql immutable as $$
  select case p_activity
    when 'task.open' then array['G2']
    when 'initiative.draft' then array['G3']
    when 'research.start' then array['G4', 'G5'] end
$$;
--> statement-breakpoint
-- I verbali richiesti non cambiano fino alla fine della transazione (stessa chiave di chi firma, condivisa, in ordine).
create function delegation_gates_lock(p_org uuid, p_activity text) returns void language plpgsql as $$
declare
  gate text;
begin
  foreach gate in array coalesce(delegation_required_gates(p_activity), array[]::text[]) loop
    perform pg_advisory_xact_lock_shared(hashtext('iconweave:gate-decisions:' || p_org::text || ':' || gate));
  end loop;
end $$;
--> statement-breakpoint
-- Ultimo verbale di ogni gate richiesto: Go o Go limitato, con la data di revisione e la «delega fino a» firmata (nulla =
-- nessun limite) non passate nel giorno di Roma; il giorno stesso vale ancora.
create function delegation_gates_ok(p_org uuid, p_activity text, p_at timestamptz) returns boolean language plpgsql as $$
declare
  gate text;
  latest record;
begin
  if delegation_required_gates(p_activity) is null then
    return false;
  end if;
  foreach gate in array delegation_required_gates(p_activity) loop
    select g.decision, g.review_on, g.delegation_until into latest from gate_decisions g
      where g.organization_id = p_org and g.gate_key = gate order by g.version desc limit 1;
    if not found or latest.decision not in ('go', 'go_limited') or latest.review_on < (p_at at time zone 'Europe/Rome')::date
       or coalesce(latest.delegation_until < (p_at at time zone 'Europe/Rome')::date, false) then
      return false;
    end if;
  end loop;
  return true;
end $$;
--> statement-breakpoint
-- Chi firma un verbale si mette in fila con chi sta usando una delega, anche senza passare dall'API.
create function gate_decisions_lock() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtext('iconweave:gate-decisions:' || new.organization_id::text || ':' || new.gate_key));
  return new;
end $$;
--> statement-breakpoint
create trigger gate_decisions_lock before insert on gate_decisions
  for each row execute function gate_decisions_lock();
--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------------------------
-- 2. Usi delle deleghe
-- ---------------------------------------------------------------------------------------------------------------
create table delegation_uses (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id),
  -- identificativo della delega nella policy; nullo solo per un uso negato senza una delega leggibile
  delegation_id     uuid,
  policy_version    integer not null,
  activity          text not null,
  -- agente che usa la delega e agente a cui va il compito
  agent_key         text not null,
  target_agent_key  text not null,
  report_id         uuid not null,
  agent_task_id     uuid not null,
  outcome           text not null,
  code              text not null,
  -- tetto del compito impegnato sul plafond, mai liberato (0 se negato)
  committed_cents   integer not null,
  used_at           timestamptz not null,
  constraint delegation_uses_organization_id_id_uq unique (organization_id, id),
  -- un uso per compito: una riconsegna non ne scrive un secondo
  constraint delegation_uses_task_uq unique (organization_id, agent_task_id),
  constraint delegation_uses_policy_fkey foreign key (organization_id, policy_version) references policy_versions (organization_id, version),
  constraint delegation_uses_report_fkey foreign key (organization_id, report_id) references agent_reports (organization_id, id),
  constraint delegation_uses_task_fkey foreign key (organization_id, agent_task_id) references agent_tasks (organization_id, id),
  constraint delegation_uses_agent_fkey foreign key (organization_id, agent_key) references agents (organization_id, key),
  constraint delegation_uses_target_fkey foreign key (organization_id, target_agent_key) references agents (organization_id, key),
  constraint delegation_uses_agent_key_ck check (agent_key = 'ceo'),
  constraint delegation_uses_activity_ck check (activity = 'task.open'),
  constraint delegation_uses_outcome_ck check (
    (outcome = 'allowed' and code = 'DELEGATION_ALLOWED' and committed_cents > 0 and delegation_id is not null)
    or (outcome = 'denied' and committed_cents = 0 and code in (
      'EMERGENCY_STOP', 'POLICY_INVALID', 'DELEGATION_MISSING', 'DELEGATION_SUSPENDED', 'DELEGATION_EXPIRED', 'GATE_MISSING',
      'AGENT_OUT_OF_SCOPE', 'CHECKS_FAILED', 'STOP_RULE_REACHED', 'DAILY_LIMIT_REACHED', 'TASK_COST_EXCEEDED',
      'PLAFOND_EXCEEDED')))
);
--> statement-breakpoint
create index delegation_uses_recent_idx on delegation_uses (organization_id, used_at desc, id);
--> statement-breakpoint
create index delegation_uses_delegation_idx on delegation_uses (organization_id, delegation_id, used_at);
--> statement-breakpoint
-- Perché un uso si nega, nello stesso ordine di `evaluateDelegation` (una prova li confronta); null = ammesso. Chi chiama
-- tiene già i lock. `POLICY_INVALID` qui non esce: la forma delle deleghe la garantisce il CHECK, il resto della policy lo
-- valida il Governor, che è quindi più severo.
create function delegation_deny_code(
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
                   and r.task_key = 'ceo.task_planning' and r.output_checks -> 'passed' = 'true'::jsonb) then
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
create function delegation_uses_guard() returns trigger language plpgsql as $$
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
  if report.id is null or report.task_key <> 'ceo.task_planning' or report.status <> 'completed'
     or report.finished_at is distinct from new.used_at then
    raise exception 'delegation_uses_guard: una delega si usa solo completando un rapporto ceo.task_planning' using errcode = 'check_violation';
  end if;
  if new.used_at < now() - interval '5 minutes' then
    raise exception 'delegation_uses_guard: un uso non si scrive nel passato' using errcode = 'check_violation';
  end if;
  if task.id is null or task.origin <> 'ceo' or task.status <> 'proposed' or task.version <> 1
     or task.proposed_by_report_id is distinct from new.report_id or task.agent_key <> new.target_agent_key
     or task.max_cost_eur is not null then
    raise exception 'delegation_uses_guard: il compito non è una proposta appena nata da questo rapporto' using errcode = 'check_violation';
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
--> statement-breakpoint
create trigger delegation_uses_guard before insert or update or delete on delegation_uses
  for each row execute function delegation_uses_guard();
--> statement-breakpoint
create trigger delegation_uses_no_truncate before truncate on delegation_uses
  for each statement execute function governance_append_only();
--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------------------------
-- 1. Cambio delle deleghe nella policy
-- ---------------------------------------------------------------------------------------------------------------
create function policy_versions_delegations_guard() returns trigger language plpgsql as $$
declare
  previous jsonb;
  d jsonb;
  b jsonb;
  loosened boolean := false;
  widened boolean;
begin
  if not policy_delegations_valid(new.document -> 'delegations') then
    return new; -- la rifiuta il CHECK
  end if;
  -- in fila con gli usi, anche senza passare da `changePolicy` (che tiene già questo lock)
  perform pg_advisory_xact_lock(hashtextextended('iconweave:governance:' || new.organization_id::text, 0));
  if jsonb_array_length(coalesce(new.document -> 'delegations', '[]'::jsonb)) = 0 then
    return new; -- nessuna delega: al più una revoca, sempre una restrizione
  end if;
  select coalesce(p.document -> 'delegations', '[]'::jsonb) into previous from policy_versions p
    where p.organization_id = new.organization_id order by p.version desc limit 1;
  for d in select e.item from jsonb_array_elements(new.document -> 'delegations') as e(item) loop
    b := null;
    select e.item into b from jsonb_array_elements(coalesce(previous, '[]'::jsonb)) as e(item) where e.item ->> 'id' = d ->> 'id';
    if b is null then
      if exists (select 1 from policy_versions p, jsonb_array_elements(coalesce(p.document -> 'delegations', '[]'::jsonb)) as e(item)
                 where e.item ->> 'id' = d ->> 'id')
         or exists (select 1 from delegation_uses u where u.delegation_id = (d ->> 'id')::uuid) then
        raise exception 'policy_versions_delegations_guard: l''identificativo di una delega non si riusa' using errcode = 'check_violation';
      end if;
      if (d ->> 'expiresAt')::timestamptz <= greatest(now(), new.created_at) then
        raise exception 'policy_versions_delegations_guard: una delega nasce con la scadenza nel futuro' using errcode = 'check_violation';
      end if;
      widened := true;
    else
      if d -> 'agentKey' <> b -> 'agentKey' or d -> 'activity' <> b -> 'activity' or d -> 'grantedAt' <> b -> 'grantedAt' then
        raise exception 'policy_versions_delegations_guard: agente, attività e concessione di una delega non cambiano' using errcode = 'check_violation';
      end if;
      if (d ->> 'stopAfterCancelled')::integer > (b ->> 'stopAfterCancelled')::integer then
        raise exception 'policy_versions_delegations_guard: la regola di arresto non si allarga, serve una concessione nuova' using errcode = 'check_violation';
      end if;
      widened := not (d -> 'targetAgents' <@ (b -> 'targetAgents'))
        or (d ->> 'maxPerDay')::integer > (b ->> 'maxPerDay')::integer
        or (d ->> 'maxCostCentsPerTask')::integer > (b ->> 'maxCostCentsPerTask')::integer
        or (d ->> 'plafondCents')::integer > (b ->> 'plafondCents')::integer
        or ((d ->> 'heartbeatAllowed')::boolean and not (b ->> 'heartbeatAllowed')::boolean)
        or (d ->> 'expiresAt')::timestamptz > (b ->> 'expiresAt')::timestamptz
        or (jsonb_typeof(b -> 'suspension') <> 'null' and jsonb_typeof(d -> 'suspension') = 'null');
    end if;
    if widened then
      loosened := true;
      perform delegation_gates_lock(new.organization_id, d ->> 'activity');
      if not delegation_gates_ok(new.organization_id, d ->> 'activity', greatest(now(), new.created_at)) then
        raise exception 'policy_versions_delegations_guard: manca un verbale Go valido per l''attività %', d ->> 'activity'
          using errcode = 'check_violation';
      end if;
    end if;
  end loop;
  -- `policy_versions_loosening_ck` chiede poi il proprietario e le evidenze
  if loosened and new.change_kind <> 'loosening' then
    raise exception 'policy_versions_delegations_guard: concedere, allargare o riattivare una delega è un allentamento'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger policy_versions_delegations_guard before insert on policy_versions
  for each row execute function policy_versions_delegations_guard();
--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------------------------
-- 3. Apertura del compito
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_transitions
  add column delegation_use_id uuid,
  add constraint agent_task_transitions_delegation_use_fkey foreign key (organization_id, delegation_use_id)
    references delegation_uses (organization_id, id),
  drop constraint agent_task_transitions_owner_ck,
  -- ogni cambio di stato è del proprietario, tranne l'apertura di una proposta con un uso ammesso di una delega
  add constraint agent_task_transitions_owner_ck check (
    from_status is null or actor_user_id is not null
    or (from_status = 'proposed' and to_status = 'open' and actor_agent_key = 'ceo' and delegation_use_id is not null)),
  add constraint agent_task_transitions_delegation_ck check (
    delegation_use_id is null
    or (from_status is not null and from_status = 'proposed' and to_status = 'open' and actor_user_id is null));
--> statement-breakpoint
-- Guardiano della 0060, rifatto: in più il tetto impegnato all'apertura con una delega e la fila dell'annullamento.
create or replace function agent_tasks_update_guard() returns trigger language plpgsql as $$
declare
  content_changed boolean;
  opened delegation_uses%rowtype;
begin
  if tg_op = 'DELETE' then
    raise exception 'agent_tasks_update_guard: un compito non si cancella: si annulla (cancelled) con il motivo';
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.origin <> old.origin
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at
     or new.proposed_by_report_id is distinct from old.proposed_by_report_id then
    raise exception 'agent_tasks_update_guard: azienda, origine, autore, rapporto che l''ha proposto e creazione non cambiano';
  end if;
  if old.status in ('done', 'rejected', 'cancelled') then
    raise exception 'agent_tasks_update_guard: un compito in % è concluso e non cambia più', old.status;
  end if;
  if new.version <> old.version + 1 then
    raise exception 'agent_tasks_update_guard: ogni modifica alza la versione di uno (% → %)', old.version, new.version;
  end if;
  if new.updated_at < old.updated_at then
    raise exception 'agent_tasks_update_guard: l''ultima modifica non torna indietro';
  end if;
  select * into opened from delegation_uses u
    where u.organization_id = new.organization_id and u.agent_task_id = new.id and u.outcome = 'allowed';
  -- Un compito aperto con una delega che si annulla conta per la regola di arresto: in fila con gli usi.
  if opened.id is not null and new.status = 'cancelled' then
    perform delegation_uses_lock(new.organization_id);
  end if;
  content_changed :=
    new.title <> old.title or new.description <> old.description or new.agent_key <> old.agent_key
    or new.deadline is distinct from old.deadline or (new.max_cost_eur is distinct from old.max_cost_eur
      -- apertura con una delega: il compito riceve il tetto impegnato dal suo uso ammesso, esattamente quello
      and not coalesce(old.status = 'proposed' and new.status = 'open' and old.max_cost_eur is null
        and new.max_cost_eur * 100 = opened.committed_cents, false))
    or new.initiative_id is distinct from old.initiative_id or new.opportunity_id is distinct from old.opportunity_id
    or new.lead_id is distinct from old.lead_id or new.client_id is distinct from old.client_id
    -- accettando una proposta del CEO il proprietario sceglie anche il battito: non è un cambio di contenuto
    or (new.heartbeat_enabled <> old.heartbeat_enabled and not (old.status = 'proposed' and new.status = 'open'));
  if new.status = old.status then
    if new.agent_key <> old.agent_key and not exists (
         select 1 from agents a where a.organization_id = new.organization_id and a.key = new.agent_key and a.active) then
      raise exception 'agent_tasks_update_guard: l''agente % non è attivo', new.agent_key using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if not (
    (old.status = 'proposed' and new.status in ('open', 'rejected')) or
    (old.status = 'open' and new.status in ('in_progress', 'blocked', 'done', 'cancelled')) or
    (old.status = 'in_progress' and new.status in ('blocked', 'done', 'cancelled')) or
    (old.status = 'blocked' and new.status in ('open', 'in_progress', 'cancelled'))
  ) then
    raise exception 'agent_tasks_update_guard: transizione % → % non ammessa', old.status, new.status using errcode = 'check_violation';
  end if;
  if content_changed then
    raise exception 'agent_tasks_update_guard: un cambio di stato non cambia il contenuto' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
-- Guardiano della 0060, rifatto: in più l'apertura con una delega, legata al suo uso ammesso.
create or replace function agent_task_transitions_guard() returns trigger language plpgsql as $$
declare
  task agent_tasks%rowtype;
  opened delegation_uses%rowtype;
  delegation jsonb;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_transitions_guard: la storia delle transizioni non si modifica né si cancella';
  end if;
  select * into task from agent_tasks t where t.organization_id = new.organization_id and t.id = new.agent_task_id;
  if not found then
    raise exception 'agent_task_transitions_guard: compito inesistente' using errcode = 'foreign_key_violation';
  end if;
  if task.status <> new.to_status or task.version <> new.version then
    raise exception 'agent_task_transitions_guard: la riga non combacia con il compito (stato %, versione %)', task.status, task.version
      using errcode = 'check_violation';
  end if;
  if new.from_status is null then
    if (task.origin = 'owner' and new.actor_user_id is distinct from task.created_by)
       or (task.origin = 'ceo' and new.actor_agent_key is distinct from 'ceo') then
      raise exception 'agent_task_transitions_guard: la creazione è di chi l''ha creato' using errcode = 'check_violation';
    end if;
  elsif new.from_status = 'proposed' and new.to_status = 'open' then
    select * into opened from delegation_uses u
      where u.organization_id = new.organization_id and u.agent_task_id = new.agent_task_id and u.outcome = 'allowed';
    if opened.id is distinct from new.delegation_use_id then
      raise exception 'agent_task_transitions_guard: un agente apre un compito solo con l''uso ammesso della sua delega'
        using errcode = 'check_violation';
    end if;
    if opened.id is not null then
      delegation := policy_delegation(new.organization_id, opened.policy_version, opened.delegation_id);
      if new.actor_agent_key is distinct from opened.agent_key or task.max_cost_eur * 100 is distinct from opened.committed_cents
         or task.heartbeat_enabled is distinct from (delegation ->> 'heartbeatAllowed')::boolean
         or new.created_at <> opened.used_at then
        raise exception 'agent_task_transitions_guard: apertura diversa da quella ammessa dalla delega' using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
-- Al commit: un uso ammesso ha aperto davvero il suo compito.
create function delegation_uses_opened() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from agent_task_transitions t where t.organization_id = new.organization_id
                   and t.agent_task_id = new.agent_task_id and t.delegation_use_id = new.id) then
    raise exception 'delegation_uses_opened: un uso ammesso apre il suo compito nella stessa transazione' using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger delegation_uses_opened after insert on delegation_uses
  deferrable initially deferred for each row when (new.outcome = 'allowed') execute function delegation_uses_opened();
--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------------------------
-- 4. Presa in carico del proprietario
-- ---------------------------------------------------------------------------------------------------------------
create table agent_task_takeovers (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  agent_task_id      uuid not null,
  delegation_use_id  uuid not null,
  -- versione del compito dopo la presa in carico
  task_version       integer not null,
  taken_by           uuid not null,
  taken_at           timestamptz not null,
  constraint agent_task_takeovers_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_takeovers_task_uq unique (organization_id, agent_task_id),
  constraint agent_task_takeovers_task_fkey foreign key (organization_id, agent_task_id) references agent_tasks (organization_id, id),
  constraint agent_task_takeovers_use_fkey foreign key (organization_id, delegation_use_id) references delegation_uses (organization_id, id),
  constraint agent_task_takeovers_taken_by_fkey foreign key (organization_id, taken_by) references users (organization_id, id)
);
--> statement-breakpoint
create function agent_task_takeovers_guard() returns trigger language plpgsql as $$
declare
  task agent_tasks%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_takeovers_guard: una presa in carico non si modifica né si cancella';
  end if;
  select * into task from agent_tasks t where t.organization_id = new.organization_id and t.id = new.agent_task_id for update;
  if task.id is null or task.status not in ('open', 'in_progress', 'blocked') or task.version <> new.task_version then
    raise exception 'agent_task_takeovers_guard: compito concluso, inesistente o a un''altra versione' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from delegation_uses u where u.organization_id = new.organization_id and u.id = new.delegation_use_id
                   and u.agent_task_id = new.agent_task_id and u.outcome = 'allowed') then
    raise exception 'agent_task_takeovers_guard: il compito non è stato aperto con una delega' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_takeovers_guard before insert or update or delete on agent_task_takeovers
  for each row execute function agent_task_takeovers_guard();
--> statement-breakpoint
create trigger agent_task_takeovers_no_truncate before truncate on agent_task_takeovers
  for each statement execute function governance_append_only();
--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------------------------
-- 5. Battito
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_heartbeat_skips
  drop constraint agent_task_heartbeat_skips_code_ck,
  add constraint agent_task_heartbeat_skips_code_ck check (skip_code is null or skip_code in (
    'EMERGENCY_STOP', 'DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'BUDGET_EXHAUSTED', 'TASK_BUDGET_REACHED', 'MODEL_NOT_ASSIGNED',
    'AGENT_MISSING', 'UPDATE_PENDING', 'NOTHING_NEW'));
--> statement-breakpoint
-- Perché il battito non tocca un compito aperto con una delega, come `delegationHold` di core (una prova li confronta);
-- null = nessun ostacolo (compito senza delega, preso in carico, o delega valida).
create function agent_task_delegation_hold(p_org uuid, p_task uuid, p_at timestamptz) returns text language plpgsql as $$
declare
  opened delegation_uses%rowtype;
  latest integer;
  d jsonb;
  task_agent text;
begin
  select * into opened from delegation_uses u where u.organization_id = p_org and u.agent_task_id = p_task and u.outcome = 'allowed';
  if opened.id is null
     or exists (select 1 from agent_task_takeovers k where k.organization_id = p_org and k.agent_task_id = p_task) then
    return null;
  end if;
  select max(p.version) into latest from policy_versions p where p.organization_id = p_org;
  d := policy_delegation(p_org, latest, opened.delegation_id);
  if d is null then
    return 'DELEGATION_MISSING';
  end if;
  if jsonb_typeof(d -> 'suspension') <> 'null' then
    return 'DELEGATION_SUSPENDED';
  end if;
  if (d ->> 'expiresAt')::timestamptz <= p_at then
    return 'DELEGATION_EXPIRED';
  end if;
  if not delegation_gates_ok(p_org, opened.activity, p_at) then
    return 'GATE_MISSING';
  end if;
  if (select count(*) from delegation_uses u
      join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
      where u.organization_id = p_org and u.delegation_id = opened.delegation_id and u.outcome = 'allowed' and t.status = 'cancelled')
     >= (d ->> 'stopAfterCancelled')::integer then
    return 'STOP_RULE_REACHED';
  end if;
  select t.agent_key into task_agent from agent_tasks t where t.organization_id = p_org and t.id = p_task;
  if not coalesce((d -> 'targetAgents') ? task_agent, false) then
    return 'AGENT_OUT_OF_SCOPE';
  end if;
  if not (d ->> 'heartbeatAllowed')::boolean then
    return 'HEARTBEAT_NOT_ALLOWED';
  end if;
  return null;
end $$;
--> statement-breakpoint
-- Un aggiornamento del battito non nasce e non viene preso in carico se la delega del compito non vale più. Gli
-- aggiornamenti chiesti a mano li decide il proprietario.
create function agent_reports_delegation_guard() returns trigger language plpgsql as $$
declare
  hold text;
begin
  if new.origin <> 'heartbeat' or new.agent_task_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and not (old.status = 'queued' and new.status = 'running') then
    return new;
  end if;
  if not exists (select 1 from delegation_uses u where u.organization_id = new.organization_id
                   and u.agent_task_id = new.agent_task_id and u.outcome = 'allowed') then
    return new;
  end if;
  perform governance_lock_shared(new.organization_id);
  hold := agent_task_delegation_hold(new.organization_id, new.agent_task_id,
    greatest(now(), case when tg_op = 'INSERT' then new.requested_at else new.started_at end));
  if hold is not null then
    raise exception 'agent_reports_delegation_guard: la delega del compito non vale più (%)', hold using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_reports_delegation_guard before insert or update on agent_reports
  for each row execute function agent_reports_delegation_guard();
--> statement-breakpoint
-- Tetto di un compito aperto con una delega e non preso in carico: il più basso tra l'impegnato e il tetto del compito di
-- adesso. Null = nessun tetto da far rispettare prima della chiamata (compito senza delega o preso in carico).
create function agent_task_delegated_cap(p_org uuid, p_task uuid) returns numeric language sql as $$
  select least(u.committed_cents::numeric / 100, t.max_cost_eur) from delegation_uses u
  join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
  where u.organization_id = p_org and u.agent_task_id = p_task and u.outcome = 'allowed'
    and not exists (select 1 from agent_task_takeovers k where k.organization_id = p_org and k.agent_task_id = p_task)
$$;
--> statement-breakpoint
-- Addebitato più prenotato di TUTTE le chiamate del compito, anche quelle di un rapporto in corso o rimaste `started` e
-- quelle degli aggiornamenti chiesti a mano.
create function agent_task_model_committed(p_org uuid, p_task uuid) returns numeric language sql as $$
  select coalesce(sum(case when m.status = 'started' then coalesce(m.reserved_eur, 0) else coalesce(m.cost_eur, 0) end), 0)
  from agent_reports r join model_calls m on m.organization_id = r.organization_id and m.agent_report_id = r.id
  where r.organization_id = p_org and r.agent_task_id = p_task
$$;
--> statement-breakpoint
create function model_calls_task_cap_guard() returns trigger language plpgsql as $$
declare
  report record;
  cap numeric;
begin
  if new.status <> 'started' or new.agent_report_id is null then
    return new;
  end if;
  select r.origin, r.agent_task_id into report from agent_reports r
    where r.organization_id = new.organization_id and r.id = new.agent_report_id;
  if report.origin is distinct from 'heartbeat' or report.agent_task_id is null then
    return new;
  end if;
  cap := agent_task_delegated_cap(new.organization_id, report.agent_task_id);
  if cap is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('iconweave:model-budget:' || new.organization_id::text));
  if agent_task_model_committed(new.organization_id, report.agent_task_id) + coalesce(new.reserved_eur, 0) > cap then
    raise exception 'model_calls_task_cap_guard: la chiamata supererebbe il tetto del compito' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_calls_task_cap_guard before insert on model_calls
  for each row execute function model_calls_task_cap_guard();
--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------------------------
-- 6. Audit ed eventi di dominio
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
    'delegation_evaluated', 'agent_task_taken_over')),
  add constraint audit_events_delegation_ck check (
    kind <> 'delegation_evaluated' or (actor_kind = 'agent' and agent_key is not null and outcome is not null
      and outcome in ('ALLOW', 'DENY') and rule_code is not null and policy_version is not null)),
  add constraint audit_events_task_takeover_ck check (
    kind <> 'agent_task_taken_over' or (actor_kind = 'owner' and actor_user_id is not null));
--> statement-breakpoint
create trigger delegation_uses_domain_event after insert on delegation_uses
  for each row execute function domain_event_emit('tasks', 'delegation_use');
--> statement-breakpoint
create trigger agent_task_takeovers_domain_event after insert on agent_task_takeovers
  for each row execute function domain_event_emit('tasks', 'agent_task_takeover');
--> statement-breakpoint
create trigger policy_versions_domain_event after insert on policy_versions
  for each row execute function domain_event_emit('company', 'policy_version');
--> statement-breakpoint
create trigger gate_decisions_domain_event after insert on gate_decisions
  for each row execute function domain_event_emit('company', 'gate_decision');
