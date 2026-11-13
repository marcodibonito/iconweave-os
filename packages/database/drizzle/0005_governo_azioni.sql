-- Governo delle azioni esterne: registro degli agenti, policy a versioni con capability, arresto di emergenza,
-- audit e registro delle azioni esterne (ledger). Baseline v3.2, sezioni 11–14.
-- Le decisioni le prende il codice (Governor puro); qui stanno le regole che proteggono i dati comunque:
-- isolamento tra aziende con chiavi esterne composte, sola aggiunta per policy e audit, transizioni ammesse del
-- ledger, L3 mai nel ledger, L2 nel ledger solo con un consenso collegato.

-- ---------------------------------------------------------------------------------------------------------------
-- Agenti: registro minimo. Nessun agente AI reale: attori di sistema dei prossimi passi, senza capability.
-- ---------------------------------------------------------------------------------------------------------------
create table agents (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  key             text not null,
  name            text not null,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint agents_key_ck check (key ~ '^[a-z][a-z0-9_-]{1,39}$'),
  constraint agents_name_ck check (btrim(name) <> ''),
  constraint agents_organization_id_key_uq unique (organization_id, key),
  constraint agents_organization_id_id_uq unique (organization_id, id)
);

create function agents_key_immutable() returns trigger language plpgsql as $$
begin
  if new.key <> old.key or new.organization_id <> old.organization_id then
    raise exception 'agents_key_immutable: chiave e azienda di un agente non cambiano';
  end if;
  return new;
end $$;

create trigger agents_key_immutable before update on agents
  for each row execute function agents_key_immutable();

create function agents_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'agents_no_delete: un agente non si cancella, si disattiva';
end $$;

create trigger agents_no_delete before delete on agents
  for each row execute function agents_no_delete();

insert into agents (organization_id, key, name)
select o.id, a.key, a.name
from organizations o
cross join (values
  ('cfo', 'CFO AI (attore di sistema)'),
  ('cmo', 'CMO AI (attore di sistema)'),
  ('notifier', 'Notifiche di sistema')
) as a(key, name)
on conflict (organization_id, key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- Policy a versioni: sola aggiunta. Ogni modifica è una versione nuova (versione precedente + 1).
-- Nessuna riga = versione 0, nessuna capability: tutto negato.
-- ---------------------------------------------------------------------------------------------------------------
create table policy_versions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  version         integer not null,
  document        jsonb not null,
  change_kind     text not null check (change_kind in ('loosening', 'restriction')),
  actor_kind      text not null check (actor_kind in ('owner', 'agent')),
  actor_user_id   uuid,
  actor_agent_id  uuid,
  reason          text not null,
  evidence        text,
  -- descrizione delle differenze, calcolata dal codice
  changes         jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now(),
  constraint policy_versions_version_ck check (version >= 1),
  constraint policy_versions_organization_id_version_uq unique (organization_id, version),
  constraint policy_versions_organization_id_id_uq unique (organization_id, id),
  constraint policy_versions_actor_user_id_fkey
    foreign key (organization_id, actor_user_id) references users (organization_id, id),
  constraint policy_versions_actor_agent_id_fkey
    foreign key (organization_id, actor_agent_id) references agents (organization_id, id),
  constraint policy_versions_actor_ck check (
    (actor_kind = 'owner' and actor_user_id is not null and actor_agent_id is null) or
    (actor_kind = 'agent' and actor_agent_id is not null and actor_user_id is null)),
  constraint policy_versions_reason_ck check (btrim(reason) <> ''),
  -- l'allentamento è solo del proprietario, con evidenze
  constraint policy_versions_loosening_ck check (
    change_kind <> 'loosening' or (actor_kind = 'owner' and btrim(coalesce(evidence, '')) <> '')),
  constraint policy_versions_document_ck check (jsonb_typeof(document -> 'capabilities') = 'array'),
  -- L3 mai concedibile
  constraint policy_versions_no_l3_ck check (
    not jsonb_path_exists(document, '$.capabilities[*] ? (@.maxLevel == "L3")'))
);

create function policy_versions_next() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  select coalesce(max(version), 0) into latest from policy_versions where organization_id = new.organization_id;
  if new.version <> latest + 1 then
    raise exception 'policy_versions_next: la versione nuova deve essere % (ricevuta %)', latest + 1, new.version;
  end if;
  return new;
end $$;

create trigger policy_versions_next before insert on policy_versions
  for each row execute function policy_versions_next();

create function governance_append_only() returns trigger language plpgsql as $$
begin
  raise exception '%_append_only: registro in sola aggiunta', tg_table_name;
end $$;

create trigger policy_versions_append_only before update or delete on policy_versions
  for each row execute function governance_append_only();

-- ---------------------------------------------------------------------------------------------------------------
-- Arresto di emergenza: stato per azienda. Nessuna riga = non attivo. La storia è nell'audit.
-- ---------------------------------------------------------------------------------------------------------------
create table organization_controls (
  organization_id       uuid primary key references organizations(id),
  emergency_stop_active boolean not null,
  last_change_reason    text not null,
  changed_by            uuid not null,
  changed_at            timestamptz not null default now(),
  constraint organization_controls_changed_by_fkey
    foreign key (organization_id, changed_by) references users (organization_id, id),
  constraint organization_controls_reason_ck check (btrim(last_change_reason) <> '')
);

create function organization_controls_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'organization_controls_no_delete: lo stato dell''arresto non si cancella';
end $$;

create trigger organization_controls_no_delete before delete on organization_controls
  for each row execute function organization_controls_no_delete();

-- ---------------------------------------------------------------------------------------------------------------
-- Registro delle azioni esterne (ledger): solo le operazioni con effetto. Sezioni 13–14 della baseline.
-- ---------------------------------------------------------------------------------------------------------------
create table external_action_ledger (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null references organizations(id),
  logical_action_id       text not null,
  idempotency_key         text not null,
  operation_type          text not null,
  provider                text not null,
  agent_id                uuid not null,
  task_id                 text,
  payload                 jsonb not null,
  payload_hash            text not null,
  risk_level              text not null,
  policy_version          integer not null,
  -- aggancio al motore delle approvazioni (non ancora realizzato: nessuna tabella da riferire)
  approval_id             uuid,
  status                  text not null default 'PENDING',
  attempt_count           integer not null default 0,
  lease_owner             text,
  lease_expires_at        timestamptz,
  remote_operation_id     text,
  result                  jsonb,
  cost_cents              integer,
  last_error              text,
  reconciliation_evidence jsonb,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint external_action_ledger_logical_action_id_ck check (logical_action_id ~ '^[A-Za-z0-9._:-]{1,200}$'),
  constraint external_action_ledger_idempotency_key_ck check (idempotency_key ~ '^[0-9a-f]{64}$'),
  constraint external_action_ledger_payload_hash_ck check (payload_hash ~ '^[0-9a-f]{64}$'),
  constraint external_action_ledger_status_ck check (
    status in ('PENDING', 'EXECUTING', 'COMPLETED', 'FAILED', 'UNKNOWN', 'RECONCILING', 'CANCELLED')),
  -- L3 mai nel ledger; L2 solo con un consenso collegato
  constraint external_action_ledger_level_ck check (risk_level in ('L0', 'L1', 'L2')),
  constraint external_action_ledger_l2_approval_ck check (risk_level <> 'L2' or approval_id is not null),
  constraint external_action_ledger_policy_version_ck check (policy_version >= 1),
  constraint external_action_ledger_attempts_ck check (attempt_count >= 0),
  constraint external_action_ledger_cost_ck check (cost_cents is null or cost_cents >= 0),
  constraint external_action_ledger_executing_ck check (
    status <> 'EXECUTING' or (lease_owner is not null and lease_expires_at is not null)),
  constraint external_action_ledger_completed_ck check (status <> 'COMPLETED' or result is not null),
  constraint external_action_ledger_failed_ck check (status <> 'FAILED' or btrim(coalesce(last_error, '')) <> ''),
  -- una sola esecuzione per chiave e per azione logica
  constraint external_action_ledger_idempotency_key_uq unique (organization_id, idempotency_key),
  constraint external_action_ledger_logical_action_uq unique (organization_id, logical_action_id),
  constraint external_action_ledger_organization_id_id_uq unique (organization_id, id),
  constraint external_action_ledger_agent_id_fkey
    foreign key (organization_id, agent_id) references agents (organization_id, id)
);
create index external_action_ledger_status_idx on external_action_ledger (organization_id, status);

create function external_action_ledger_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'PENDING' or new.attempt_count <> 0 or new.result is not null
     or new.remote_operation_id is not null or new.reconciliation_evidence is not null then
    raise exception 'external_action_ledger_insert_guard: una prenotazione nasce PENDING, senza tentativi né esito';
  end if;
  return new;
end $$;

create trigger external_action_ledger_insert_guard before insert on external_action_ledger
  for each row execute function external_action_ledger_insert_guard();

-- Transizioni ammesse (sezione 14):
--   PENDING → EXECUTING | CANCELLED
--   EXECUTING → COMPLETED | FAILED | UNKNOWN
--   UNKNOWN → RECONCILING
--   RECONCILING → COMPLETED | FAILED (solo con prova) | UNKNOWN
-- COMPLETED, FAILED e CANCELLED sono finali. L'identità dell'azione non cambia mai.
create function external_action_ledger_transition() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id
     or new.logical_action_id <> old.logical_action_id or new.idempotency_key <> old.idempotency_key
     or new.operation_type <> old.operation_type or new.provider <> old.provider or new.agent_id <> old.agent_id
     or new.task_id is distinct from old.task_id or new.payload <> old.payload
     or new.payload_hash <> old.payload_hash or new.risk_level <> old.risk_level
     or new.approval_id is distinct from old.approval_id or new.created_at <> old.created_at then
    raise exception 'external_action_ledger_transition: l''identità dell''azione non cambia';
  end if;
  if new.policy_version <> old.policy_version and not (old.status = 'PENDING' and new.status = 'EXECUTING') then
    raise exception 'external_action_ledger_transition: la versione della policy cambia solo al reclamo';
  end if;
  if not (
    (old.status = 'PENDING' and new.status in ('EXECUTING', 'CANCELLED')) or
    (old.status = 'EXECUTING' and new.status in ('COMPLETED', 'FAILED', 'UNKNOWN')) or
    (old.status = 'UNKNOWN' and new.status = 'RECONCILING') or
    (old.status = 'RECONCILING' and new.status in ('COMPLETED', 'FAILED', 'UNKNOWN'))
  ) then
    raise exception 'external_action_ledger_transition: transizione % → % non ammessa', old.status, new.status;
  end if;
  if new.status = 'EXECUTING' and new.attempt_count <> old.attempt_count + 1 then
    raise exception 'external_action_ledger_transition: il reclamo conta un tentativo';
  end if;
  if new.status <> 'EXECUTING' and new.attempt_count <> old.attempt_count then
    raise exception 'external_action_ledger_transition: i tentativi crescono solo al reclamo';
  end if;
  if old.status = 'RECONCILING' and new.status in ('COMPLETED', 'FAILED') and new.reconciliation_evidence is null then
    raise exception 'external_action_ledger_transition: uscire dalla riconciliazione richiede una prova';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger external_action_ledger_transition before update on external_action_ledger
  for each row execute function external_action_ledger_transition();

create trigger external_action_ledger_no_delete before delete on external_action_ledger
  for each row execute function governance_append_only();

-- ---------------------------------------------------------------------------------------------------------------
-- Audit: sola aggiunta. Ogni decisione del Governor (in particolare ogni rifiuto), gli esiti delle azioni e gli
-- atti su policy e arresto.
-- ---------------------------------------------------------------------------------------------------------------
create table audit_events (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id),
  kind              text not null,
  actor_kind        text not null,
  actor_user_id     uuid,
  -- chiave dell'agente come richiesta, anche se non registrato: per questo non è una chiave esterna
  agent_key         text,
  operation_type    text,
  risk_level        text,
  outcome           text,
  rule_code         text,
  payload_hash      text,
  policy_version    integer,
  logical_action_id text,
  ledger_id         uuid,
  reason            text,
  details           jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default clock_timestamp(),
  constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released')),
  constraint audit_events_actor_kind_ck check (actor_kind in ('owner', 'agent', 'system')),
  constraint audit_events_risk_level_ck check (risk_level is null or risk_level in ('L0', 'L1', 'L2', 'L3')),
  constraint audit_events_outcome_ck check (outcome is null or outcome in ('ALLOW', 'REQUIRE_APPROVAL', 'DENY')),
  constraint audit_events_payload_hash_ck check (payload_hash is null or payload_hash ~ '^[0-9a-f]{64}$'),
  constraint audit_events_policy_version_ck check (policy_version is null or policy_version >= 0),
  constraint audit_events_owner_ck check (actor_kind <> 'owner' or actor_user_id is not null),
  constraint audit_events_decision_ck check (
    kind <> 'governor_decision' or
    (outcome is not null and rule_code is not null and policy_version is not null and agent_key is not null)),
  constraint audit_events_stop_ck check (
    kind not in ('emergency_stop_activated', 'emergency_stop_released') or
    (actor_kind = 'owner' and btrim(coalesce(reason, '')) <> '')),
  constraint audit_events_actor_user_id_fkey
    foreign key (organization_id, actor_user_id) references users (organization_id, id),
  constraint audit_events_ledger_id_fkey
    foreign key (organization_id, ledger_id) references external_action_ledger (organization_id, id)
);
create index audit_events_recent_idx on audit_events (organization_id, created_at desc);

create trigger audit_events_append_only before update or delete on audit_events
  for each row execute function governance_append_only();
