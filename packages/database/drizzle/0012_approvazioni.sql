-- Motore delle approvazioni: il consenso del proprietario su un'azione L2 (baseline v3.2, sezione 12; regola 3).
-- La richiesta nasce nel Tool Gateway quando il Governor risponde REQUIRE_APPROVAL, una per azione logica, con il
-- payload e l'hash fissati. Decide solo il proprietario (utente dell'azienda) dalla dashboard. Le regole le applica
-- il codice (Governor puro); qui stanno quelle che proteggono i dati comunque: contenuto immutabile, transizioni
-- ammesse, nessuna cancellazione, solo L2, un consenso ⇒ al più una riga di ledger, coerenza tra ledger e consenso.
-- Nessun dato esistente cambia: le righe del ledger già presenti (L1, senza consenso) restano come sono.

-- ---------------------------------------------------------------------------------------------------------------
-- Consensi
-- ---------------------------------------------------------------------------------------------------------------
create table approvals (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  -- contenuto della richiesta: fissato alla creazione, mai modificato
  logical_action_id  text not null,
  idempotency_key    text not null,
  operation_type     text not null,
  provider           text not null,
  agent_id           uuid not null,
  task_id            text,
  payload            jsonb not null,
  payload_hash       text not null,
  risk_level         text not null,
  -- versione della policy con cui il Governor ha chiesto il consenso
  policy_version     integer not null,
  -- costo massimo dichiarato dall'agente, in centesimi di euro
  max_cost_cents     integer not null,
  -- risorsa e destinatari ricavati dal payload dal Governor (già coperti dall'hash): per leggere la richiesta
  resource           text,
  recipients         jsonb not null default '[]'::jsonb,
  requested_at       timestamptz not null default now(),
  -- stato e compare-and-set
  status             text not null default 'PENDING',
  version            integer not null default 1,
  -- decisione del proprietario
  decided_by         uuid,
  decided_at         timestamptz,
  decision_reason    text,
  -- validità del consenso dato (APPROVAL_TTL_HOURS nel Governor: 48 ore)
  expires_at         timestamptz,
  -- revoca prima del consumo
  revoked_by         uuid,
  revoked_at         timestamptz,
  revocation_reason  text,
  -- consumo (una sola prenotazione nel ledger) e scadenza registrata
  consumed_at        timestamptz,
  expired_at         timestamptz,
  updated_at         timestamptz not null default now(),
  constraint approvals_logical_action_id_ck check (logical_action_id ~ '^[A-Za-z0-9._:-]{1,200}$'),
  constraint approvals_idempotency_key_ck check (idempotency_key ~ '^[0-9a-f]{64}$'),
  constraint approvals_payload_hash_ck check (payload_hash ~ '^[0-9a-f]{64}$'),
  constraint approvals_payload_ck check (jsonb_typeof(payload) = 'object'),
  -- solo L2: L0 e L1 non chiedono consenso, L3 non è mai approvabile
  constraint approvals_level_ck check (risk_level = 'L2'),
  constraint approvals_policy_version_ck check (policy_version >= 1),
  constraint approvals_cost_ck check (max_cost_cents >= 0),
  constraint approvals_recipients_ck check (jsonb_typeof(recipients) = 'array'),
  constraint approvals_version_ck check (version >= 1),
  constraint approvals_status_ck check (status in ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED', 'CONSUMED')),
  -- campi coerenti con lo stato
  constraint approvals_pending_ck check (
    status <> 'PENDING' or (
      decided_by is null and decided_at is null and decision_reason is null and expires_at is null and
      revoked_by is null and revoked_at is null and revocation_reason is null and consumed_at is null and expired_at is null)),
  constraint approvals_rejected_ck check (
    status <> 'REJECTED' or (
      decided_by is not null and decided_at is not null and btrim(coalesce(decision_reason, '')) <> '' and
      expires_at is null and revoked_by is null and revoked_at is null and revocation_reason is null and
      consumed_at is null and expired_at is null)),
  -- da APPROVED in poi: decisione e scadenza presenti, al massimo 48 ore dopo la decisione
  constraint approvals_approved_ck check (
    status not in ('APPROVED', 'EXPIRED', 'REVOKED', 'CONSUMED') or (
      decided_by is not null and decided_at is not null and expires_at is not null and
      expires_at > decided_at and expires_at <= decided_at + interval '48 hours')),
  constraint approvals_revoked_ck check (
    (status = 'REVOKED') = (revoked_by is not null and revoked_at is not null and btrim(coalesce(revocation_reason, '')) <> '')),
  constraint approvals_revoked_fields_ck check (
    status = 'REVOKED' or (revoked_by is null and revoked_at is null and revocation_reason is null)),
  constraint approvals_consumed_ck check ((status = 'CONSUMED') = (consumed_at is not null)),
  constraint approvals_expired_ck check ((status = 'EXPIRED') = (expired_at is not null)),
  -- un consenso oltre la scadenza non si usa né si revoca; si segna scaduto solo dopo la scadenza
  constraint approvals_consumed_in_time_ck check (consumed_at is null or consumed_at < expires_at),
  constraint approvals_revoked_in_time_ck check (revoked_at is null or revoked_at < expires_at),
  constraint approvals_expired_after_ck check (expired_at is null or expired_at >= expires_at),
  constraint approvals_decided_after_request_ck check (decided_at is null or decided_at >= requested_at),
  -- una richiesta per azione logica (e per chiave)
  constraint approvals_logical_action_uq unique (organization_id, logical_action_id),
  constraint approvals_idempotency_key_uq unique (organization_id, idempotency_key),
  constraint approvals_organization_id_id_uq unique (organization_id, id),
  constraint approvals_agent_id_fkey foreign key (organization_id, agent_id) references agents (organization_id, id),
  -- decide e revoca solo un utente dell'azienda (il proprietario)
  constraint approvals_decided_by_fkey foreign key (organization_id, decided_by) references users (organization_id, id),
  constraint approvals_revoked_by_fkey foreign key (organization_id, revoked_by) references users (organization_id, id)
);
create index approvals_status_idx on approvals (organization_id, status, requested_at desc);

create function approvals_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'PENDING' or new.version <> 1 then
    raise exception 'approvals_insert_guard: una richiesta di consenso nasce PENDING, alla versione 1';
  end if;
  return new;
end $$;

create trigger approvals_insert_guard before insert on approvals
  for each row execute function approvals_insert_guard();

-- Transizioni ammesse (sezione 12), e nessun'altra:
--   PENDING → APPROVED | REJECTED
--   APPROVED → CONSUMED | EXPIRED | REVOKED
-- REJECTED, EXPIRED, REVOKED e CONSUMED sono finali. Ogni modifica è una transizione e alza la versione di uno.
-- Il contenuto della richiesta non cambia mai; la decisione non cambia dopo essere stata presa.
-- CONSUMED solo con la riga di ledger che porta questo consenso (inserita prima, nella stessa transazione).
create function approvals_transition() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id
     or new.logical_action_id <> old.logical_action_id or new.idempotency_key <> old.idempotency_key
     or new.operation_type <> old.operation_type or new.provider <> old.provider or new.agent_id <> old.agent_id
     or new.task_id is distinct from old.task_id or new.payload <> old.payload
     or new.payload_hash <> old.payload_hash or new.risk_level <> old.risk_level
     or new.policy_version <> old.policy_version or new.max_cost_cents <> old.max_cost_cents
     or new.resource is distinct from old.resource or new.recipients <> old.recipients
     or new.requested_at <> old.requested_at then
    raise exception 'approvals_transition: il contenuto della richiesta di consenso non cambia';
  end if;
  if not (
    (old.status = 'PENDING' and new.status in ('APPROVED', 'REJECTED')) or
    (old.status = 'APPROVED' and new.status in ('CONSUMED', 'EXPIRED', 'REVOKED'))
  ) then
    raise exception 'approvals_transition: transizione % → % non ammessa', old.status, new.status;
  end if;
  if new.version <> old.version + 1 then
    raise exception 'approvals_transition: ogni transizione alza la versione di uno';
  end if;
  if old.status <> 'PENDING' and (
       new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at
       or new.decision_reason is distinct from old.decision_reason or new.expires_at is distinct from old.expires_at) then
    raise exception 'approvals_transition: la decisione del proprietario non cambia';
  end if;
  if new.status = 'CONSUMED' and not exists (
       select 1 from external_action_ledger l
       where l.organization_id = new.organization_id and l.approval_id = new.id) then
    raise exception 'approvals_transition: il consumo richiede la prenotazione nel ledger con questo consenso';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger approvals_transition before update on approvals
  for each row execute function approvals_transition();

create function approvals_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'approvals_no_delete: un consenso non si cancella';
end $$;

create trigger approvals_no_delete before delete on approvals
  for each row execute function approvals_no_delete();

-- ---------------------------------------------------------------------------------------------------------------
-- Ledger: collegamento al consenso (approval_id, finora un aggancio senza tabella)
-- ---------------------------------------------------------------------------------------------------------------
alter table external_action_ledger
  add constraint external_action_ledger_approval_id_fkey
    foreign key (organization_id, approval_id) references approvals (organization_id, id),
  -- un consenso ⇒ al più una riga di ledger
  add constraint external_action_ledger_approval_id_uq unique (organization_id, approval_id),
  -- un consenso solo su una riga L2 (con il vincolo già esistente: L2 ⇔ consenso collegato)
  add constraint external_action_ledger_approval_level_ck check (approval_id is null or risk_level = 'L2');

-- Una prenotazione con consenso: il consenso è APPROVED e riguarda esattamente questa azione (azione logica, chiave,
-- operazione, fornitore, agente, task, hash e payload). La scadenza la controlla il Governor con l'orologio del Gateway.
create function external_action_ledger_approval_guard() returns trigger language plpgsql as $$
declare
  a approvals%rowtype;
begin
  if new.approval_id is null then
    return new;
  end if;
  select * into a from approvals where organization_id = new.organization_id and id = new.approval_id;
  if not found then
    raise exception 'external_action_ledger_approval_guard: consenso inesistente in questa azienda';
  end if;
  if a.status <> 'APPROVED' then
    raise exception 'external_action_ledger_approval_guard: il consenso è %, non APPROVED', a.status;
  end if;
  if a.logical_action_id <> new.logical_action_id or a.idempotency_key <> new.idempotency_key
     or a.operation_type <> new.operation_type or a.provider <> new.provider or a.agent_id <> new.agent_id
     or a.task_id is distinct from new.task_id or a.payload_hash <> new.payload_hash or a.payload <> new.payload
     or a.risk_level <> new.risk_level then
    raise exception 'external_action_ledger_approval_guard: la prenotazione non corrisponde al consenso';
  end if;
  return new;
end $$;

create trigger external_action_ledger_approval_guard before insert on external_action_ledger
  for each row execute function external_action_ledger_approval_guard();

-- ---------------------------------------------------------------------------------------------------------------
-- Audit: eventi del consenso (richiesta, decisione, revoca, consumo, scadenza) e collegamento al consenso
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events add column approval_id uuid;

alter table audit_events
  add constraint audit_events_approval_id_fkey
    foreign key (organization_id, approval_id) references approvals (organization_id, id),
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired')),
  add constraint audit_events_approval_ck check (kind not like 'approval\_%' or approval_id is not null),
  -- decide e revoca il proprietario, con motivo per rifiuto e revoca; consumo e scadenza sono del sistema
  add constraint audit_events_approval_owner_ck check (
    kind not in ('approval_approved', 'approval_rejected', 'approval_revoked') or actor_kind = 'owner'),
  add constraint audit_events_approval_reason_ck check (
    kind not in ('approval_rejected', 'approval_revoked') or btrim(coalesce(reason, '')) <> ''),
  add constraint audit_events_approval_system_ck check (
    kind not in ('approval_consumed', 'approval_expired') or actor_kind = 'system'),
  add constraint audit_events_approval_requested_ck check (
    kind <> 'approval_requested' or (actor_kind = 'agent' and agent_key is not null));

create index audit_events_approval_idx on audit_events (organization_id, approval_id, created_at)
  where approval_id is not null;
