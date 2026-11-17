-- Un modello per agente, scelto dal proprietario (scheda D03, 17/11/2026), primo blocco.
--
-- 1. Nuovi attori di sistema `ceo`, `cto`, `rnd` in ogni azienda, attivi e senza capability (come `cfo` e `cmo`).
-- 2. `model_catalog_entries`: il catalogo dei modelli, aggiornato a mano dal proprietario. Strada, identificativo,
--    configurazione della strada e chiave non cambiano mai: un modello diverso è una voce nuova. La regione dei dati NON
--    si salva: la calcola solo il codice (`modelRegion` di `@iconweave/core`) da strada, identificativo e configurazione.
--    Conservazione e DPA sono dichiarati dal proprietario. Versione in fila come `user_interface_settings`.
-- 3. `model_assignments`: assegnazione per agente (principale, riserva, livello di ragionamento), in sola aggiunta,
--    a versioni come la policy. Solo gli agenti che hanno compiti (`MODEL_AGENT_KEYS`) possono averne una.
-- 4. `model_data_class_overrides`: forzature della classe dei dati del proprietario, per una terna agente–compito–voce,
--    nate con un'assegnazione; scadono da sole dopo 30 giorni esatti (720 ore, imposto qui); si revocano una volta.
-- 5. `model_calls`: registro delle chiamate (anche quelle negate dai controlli), con token, costo stimato e durata.
--    Nasce `started` (o `denied`), si chiude una volta sola, poi non cambia più.
-- 6. `model_provider_status`: dichiarazione del worker, per azienda e strada, di quali strade sono configurate.
-- 7. `audit_events`: quattro tipi nuovi, del proprietario (catalogo, assegnazione, forzatura creata, forzatura
--    revocata); i collegamenti stanno nel dettaglio jsonb esistente.
-- Nessuna cancellazione; nessuna riga esistente cambia (si aggiungono solo i tre agenti).

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Attori di sistema
-- ---------------------------------------------------------------------------------------------------------------
insert into agents (organization_id, key, name)
select o.id, a.key, a.name
from organizations o
cross join (values
  ('ceo', 'CEO AI (attore di sistema)'),
  ('cto', 'CTO AI (attore di sistema)'),
  ('rnd', 'Ricerca AI (attore di sistema)')
) as a(key, name)
on conflict (organization_id, key) do nothing;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Catalogo dei modelli
-- ---------------------------------------------------------------------------------------------------------------

-- Configurazione della strada (come `checkRouteConfig` di @iconweave/core): oggetto; per l'API diretta vuoto; per
-- Bedrock la sola chiave `awsRegion`, una regione AWS ben formata. Nessun altro campo, quindi mai credenziali.
create function model_route_config_valid(route text, config jsonb) returns boolean language sql immutable as $$
  select case
    when coalesce(jsonb_typeof(config), '') <> 'object' then false
    when route = 'anthropic_api' then config = '{}'::jsonb
    when route = 'anthropic_bedrock' then
      (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(config) as k) = array['awsRegion']
      and jsonb_typeof(config -> 'awsRegion') = 'string'
      and (config ->> 'awsRegion') ~ '^[a-z]{2,}(-[a-z]+)+-[0-9]{1,2}$'
    else false
  end
$$;
--> statement-breakpoint

-- Capacità dichiarate: esattamente `structured_output` (booleano) e `max_context_tokens` (intero positivo).
create function model_capabilities_valid(capabilities jsonb) returns boolean language sql immutable as $$
  select case
    when coalesce(jsonb_typeof(capabilities), '') <> 'object' then false
    else (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(capabilities) as k)
           = array['max_context_tokens', 'structured_output']
      and jsonb_typeof(capabilities -> 'structured_output') = 'boolean'
      and jsonb_typeof(capabilities -> 'max_context_tokens') = 'number'
      and (capabilities ->> 'max_context_tokens') ~ '^[1-9][0-9]{0,9}$'
  end
$$;
--> statement-breakpoint

create table model_catalog_entries (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references organizations(id),
  key                   text not null,
  label                 text not null,
  route                 text not null,
  model_id              text not null,
  route_config          jsonb not null default '{}'::jsonb,
  retention             text not null,
  dpa                   boolean not null,
  input_price_per_mtok  numeric(12, 6) not null,
  output_price_per_mtok numeric(12, 6) not null,
  price_currency        text not null,
  prices_as_of          date not null,
  capabilities          jsonb not null,
  active                boolean not null default true,
  version               integer not null,
  created_by            uuid not null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint model_catalog_entries_organization_id_key_uq unique (organization_id, key),
  constraint model_catalog_entries_organization_id_id_uq unique (organization_id, id),
  constraint model_catalog_entries_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint model_catalog_entries_key_ck check (key ~ '^[a-z][a-z0-9-]{1,59}$'),
  constraint model_catalog_entries_label_ck check (btrim(label) <> '' and char_length(label) <= 200),
  -- strade note (`MODEL_ROUTES` di @iconweave/core)
  constraint model_catalog_entries_route_ck check (route in ('anthropic_api', 'anthropic_bedrock')),
  constraint model_catalog_entries_model_id_ck check (model_id ~ '^[A-Za-z0-9._:/@-]{1,200}$'),
  -- configurazione: l'API diretta non ne ha; Bedrock solo la regione AWS (mai credenziali)
  constraint model_catalog_entries_route_config_ck check (model_route_config_valid(route, route_config)),
  constraint model_catalog_entries_retention_ck check (retention in ('standard', 'zero')),
  constraint model_catalog_entries_prices_ck check (input_price_per_mtok >= 0 and output_price_per_mtok >= 0),
  constraint model_catalog_entries_currency_ck check (price_currency in ('USD', 'EUR')),
  constraint model_catalog_entries_capabilities_ck check (model_capabilities_valid(capabilities)),
  constraint model_catalog_entries_version_ck check (version >= 1)
);
--> statement-breakpoint

-- Identità immutabile (un modello diverso è una voce nuova), versioni in fila, nessuna cancellazione.
create function model_catalog_entries_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'model_catalog_entries_guard: una voce del catalogo non si cancella, si disattiva';
  end if;
  if tg_op = 'INSERT' then
    if new.version <> 1 then
      raise exception 'model_catalog_entries_guard: la prima versione è 1, non %', new.version using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.key <> old.key or new.route <> old.route
     or new.model_id <> old.model_id or new.route_config <> old.route_config
     or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'model_catalog_entries_guard: chiave, strada, modello e configurazione non cambiano (serve una voce nuova)';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'model_catalog_entries_guard: la versione nuova è %, non %', old.version + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_catalog_entries_guard before insert or update or delete on model_catalog_entries
  for each row execute function model_catalog_entries_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Assegnazioni per agente: sola aggiunta, versione = precedente + 1 per azienda e agente
-- ---------------------------------------------------------------------------------------------------------------
create table model_assignments (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id),
  agent_id          uuid not null,
  version           integer not null,
  primary_entry_id  uuid not null,
  fallback_entry_id uuid,
  effort            text not null,
  created_by        uuid not null,
  created_at        timestamptz not null default now(),
  constraint model_assignments_organization_id_id_uq unique (organization_id, id),
  constraint model_assignments_agent_version_uq unique (organization_id, agent_id, version),
  constraint model_assignments_agent_id_fkey foreign key (organization_id, agent_id) references agents (organization_id, id),
  constraint model_assignments_primary_entry_id_fkey
    foreign key (organization_id, primary_entry_id) references model_catalog_entries (organization_id, id),
  constraint model_assignments_fallback_entry_id_fkey
    foreign key (organization_id, fallback_entry_id) references model_catalog_entries (organization_id, id),
  constraint model_assignments_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint model_assignments_fallback_ck check (fallback_entry_id is null or fallback_entry_id <> primary_entry_id),
  constraint model_assignments_effort_ck check (effort in ('low', 'medium', 'high', 'xhigh', 'max')),
  constraint model_assignments_version_ck check (version >= 1)
);
--> statement-breakpoint
create index model_assignments_current_idx on model_assignments (organization_id, agent_id, version desc);
--> statement-breakpoint

-- Versione in fila; solo gli agenti con compiti (`MODEL_AGENT_KEYS` di @iconweave/core, controllato da una prova);
-- voci attive al momento dell'assegnazione.
create function model_assignments_insert_guard() returns trigger language plpgsql as $$
declare
  latest integer;
  agent_key text;
begin
  select a.key into agent_key from agents a where a.organization_id = new.organization_id and a.id = new.agent_id;
  if agent_key is null or agent_key not in ('ceo', 'cfo', 'cmo', 'cto', 'rnd') then
    raise exception 'model_assignments_insert_guard: l''agente % non ha compiti che usano un modello', coalesce(agent_key, '?')
      using errcode = 'check_violation';
  end if;
  if not exists (select 1 from model_catalog_entries e
                 where e.organization_id = new.organization_id and e.id = new.primary_entry_id and e.active) then
    raise exception 'model_assignments_insert_guard: la voce principale non è attiva' using errcode = 'check_violation';
  end if;
  if new.fallback_entry_id is not null and not exists (
       select 1 from model_catalog_entries e
       where e.organization_id = new.organization_id and e.id = new.fallback_entry_id and e.active) then
    raise exception 'model_assignments_insert_guard: la voce di riserva non è attiva' using errcode = 'check_violation';
  end if;
  select coalesce(max(m.version), 0) into latest
    from model_assignments m where m.organization_id = new.organization_id and m.agent_id = new.agent_id;
  if new.version <> latest + 1 then
    raise exception 'model_assignments_insert_guard: la versione nuova deve essere % (ricevuta %)', latest + 1, new.version
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_assignments_insert_guard before insert on model_assignments
  for each row execute function model_assignments_insert_guard();
--> statement-breakpoint
create trigger model_assignments_append_only before update or delete on model_assignments
  for each row execute function governance_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Forzature della classe dei dati
-- ---------------------------------------------------------------------------------------------------------------
create table model_data_class_overrides (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  agent_id        uuid not null,
  task_key        text not null,
  entry_id        uuid not null,
  assignment_id   uuid not null,
  reason          text not null,
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  revoked_by      uuid,
  revoke_note     text,
  constraint model_data_class_overrides_organization_id_id_uq unique (organization_id, id),
  constraint model_data_class_overrides_agent_id_fkey foreign key (organization_id, agent_id) references agents (organization_id, id),
  constraint model_data_class_overrides_entry_id_fkey
    foreign key (organization_id, entry_id) references model_catalog_entries (organization_id, id),
  constraint model_data_class_overrides_assignment_id_fkey
    foreign key (organization_id, assignment_id) references model_assignments (organization_id, id),
  constraint model_data_class_overrides_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint model_data_class_overrides_revoked_by_fkey foreign key (organization_id, revoked_by) references users (organization_id, id),
  -- formato di `MODEL_TASK_KEY_PATTERN` di @iconweave/core
  constraint model_data_class_overrides_task_key_ck check (task_key ~ '^[a-z][a-z0-9_]{0,29}\.[a-z][a-z0-9_]{0,39}$'),
  constraint model_data_class_overrides_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 2000),
  -- 30 giorni esatti, in ore: nessun effetto del fuso o del cambio d'ora
  constraint model_data_class_overrides_expires_ck check (expires_at = created_at + interval '720 hours'),
  constraint model_data_class_overrides_revoked_ck check ((revoked_at is null) = (revoked_by is null)),
  constraint model_data_class_overrides_revoked_at_ck check (revoked_at is null or revoked_at >= created_at),
  constraint model_data_class_overrides_note_ck check (
    revoke_note is null or (revoked_at is not null and btrim(revoke_note) <> '' and char_length(revoke_note) <= 500))
);
--> statement-breakpoint
create index model_data_class_overrides_active_idx on model_data_class_overrides (organization_id, agent_id, task_key, entry_id)
  where revoked_at is null;
--> statement-breakpoint

-- All'inserimento: compito dell'agente (la chiave comincia con la sua), voce principale o di riserva dell'assegnazione
-- con cui nasce, assegnazione dello stesso agente, mai già revocata. Dopo: solo la revoca, una volta.
create function model_data_class_overrides_guard() returns trigger language plpgsql as $$
declare
  agent_key text;
begin
  if tg_op = 'DELETE' then
    raise exception 'model_data_class_overrides_guard: una forzatura non si cancella, si revoca';
  end if;
  if tg_op = 'INSERT' then
    if new.revoked_at is not null then
      raise exception 'model_data_class_overrides_guard: una forzatura nasce non revocata' using errcode = 'check_violation';
    end if;
    select a.key into agent_key from agents a where a.organization_id = new.organization_id and a.id = new.agent_id;
    if agent_key is null or split_part(new.task_key, '.', 1) <> agent_key then
      raise exception 'model_data_class_overrides_guard: il compito % non è dell''agente %', new.task_key, coalesce(agent_key, '?')
        using errcode = 'check_violation';
    end if;
    if not exists (select 1 from model_assignments m
                   where m.organization_id = new.organization_id and m.id = new.assignment_id and m.agent_id = new.agent_id
                     and new.entry_id in (m.primary_entry_id, m.fallback_entry_id)) then
      raise exception 'model_data_class_overrides_guard: la voce non è nell''assegnazione dell''agente' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.agent_id <> old.agent_id
     or new.task_key <> old.task_key or new.entry_id <> old.entry_id or new.assignment_id <> old.assignment_id
     or new.reason <> old.reason or new.created_by <> old.created_by or new.created_at <> old.created_at
     or new.expires_at <> old.expires_at then
    raise exception 'model_data_class_overrides_guard: una forzatura non cambia, si revoca soltanto';
  end if;
  if old.revoked_at is not null then
    raise exception 'model_data_class_overrides_guard: la forzatura è già revocata';
  end if;
  if new.revoked_at is null then
    raise exception 'model_data_class_overrides_guard: l''unica modifica ammessa è la revoca';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_data_class_overrides_guard before insert or update or delete on model_data_class_overrides
  for each row execute function model_data_class_overrides_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Registro delle chiamate ai modelli
-- ---------------------------------------------------------------------------------------------------------------
create table model_calls (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  -- chiave come richiesta, anche se l'agente non è registrato (come `audit_events.agent_key`)
  agent_key          text not null,
  agent_id           uuid,
  task_key           text not null,
  data_class         text,
  assignment_id      uuid,
  entry_id           uuid,
  route              text,
  model_id           text,
  region             text,
  override_id        uuid,
  attempt            smallint,
  status             text not null,
  deny_code          text,
  error_code         text,
  refusal_category   text,
  input_tokens       integer,
  output_tokens      integer,
  cache_read_tokens  integer,
  cache_write_tokens integer,
  estimated_cost     numeric(14, 4),
  currency           text,
  started_at         timestamptz not null,
  finished_at        timestamptz,
  duration_ms        integer,
  constraint model_calls_organization_id_id_uq unique (organization_id, id),
  constraint model_calls_agent_id_fkey foreign key (organization_id, agent_id) references agents (organization_id, id),
  constraint model_calls_assignment_id_fkey foreign key (organization_id, assignment_id) references model_assignments (organization_id, id),
  constraint model_calls_entry_id_fkey foreign key (organization_id, entry_id) references model_catalog_entries (organization_id, id),
  constraint model_calls_override_id_fkey
    foreign key (organization_id, override_id) references model_data_class_overrides (organization_id, id),
  constraint model_calls_agent_key_ck check (char_length(agent_key) between 1 and 100),
  constraint model_calls_task_key_ck check (char_length(task_key) between 1 and 100),
  constraint model_calls_data_class_ck check (data_class is null or data_class in ('public', 'internal', 'confidential', 'personal')),
  constraint model_calls_route_ck check (route is null or route in ('anthropic_api', 'anthropic_bedrock')),
  constraint model_calls_region_ck check (region is null or region in ('local', 'eu', 'us')),
  constraint model_calls_attempt_ck check (attempt is null or attempt in (1, 2)),
  constraint model_calls_status_ck check (status in ('started', 'completed', 'refused', 'failed', 'denied')),
  constraint model_calls_deny_code_ck check (
    (status = 'denied') = (deny_code is not null) and (deny_code is null or deny_code ~ '^[A-Z][A-Z0-9_]{0,59}$')),
  constraint model_calls_error_code_ck check (
    (status = 'failed') = (error_code is not null) and (error_code is null or error_code ~ '^[A-Z][A-Z0-9_]{0,59}$')),
  constraint model_calls_refusal_ck check (
    refusal_category is null or (status = 'refused' and refusal_category ~ '^[a-z][a-z0-9_]{0,59}$')),
  -- una chiamata partita ha sempre agente, compito riconosciuto, voce, strada, modello, regione e tentativo
  constraint model_calls_target_ck check (
    status = 'denied' or (agent_id is not null and data_class is not null and assignment_id is not null
      and entry_id is not null and route is not null and model_id is not null and region is not null and attempt is not null)),
  constraint model_calls_tokens_ck check (
    coalesce(input_tokens, 0) >= 0 and coalesce(output_tokens, 0) >= 0
    and coalesce(cache_read_tokens, 0) >= 0 and coalesce(cache_write_tokens, 0) >= 0),
  constraint model_calls_usage_ck check (
    (input_tokens is null) = (output_tokens is null) and (input_tokens is null) = (cache_read_tokens is null)
    and (input_tokens is null) = (cache_write_tokens is null)),
  constraint model_calls_cost_ck check (
    (estimated_cost is null) = (currency is null) and coalesce(estimated_cost, 0) >= 0
    and (currency is null or currency in ('USD', 'EUR')) and (estimated_cost is null or input_tokens is not null)),
  constraint model_calls_completed_ck check (status <> 'completed' or (input_tokens is not null and estimated_cost is not null)),
  constraint model_calls_finished_ck check (
    (status = 'started') = (finished_at is null) and (finished_at is null) = (duration_ms is null)
    and (finished_at is null or finished_at >= started_at) and coalesce(duration_ms, 0) >= 0)
);
--> statement-breakpoint
create index model_calls_recent_idx on model_calls (organization_id, started_at desc);
--> statement-breakpoint
create index model_calls_agent_idx on model_calls (organization_id, agent_id, started_at desc) where agent_id is not null;
--> statement-breakpoint

-- Inserimento: `started` (la chiamata parte) o `denied` (negata dai controlli o fornitore non configurato); una
-- forzatura indicata deve essere della stessa terna agente–compito–voce. Poi una sola chiusura da `started` a uno
-- stato finale; il resto non cambia mai. Nessuna cancellazione.
create function model_calls_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'model_calls_guard: il registro delle chiamate non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('started', 'denied') then
      raise exception 'model_calls_guard: una chiamata nasce started o denied, non %', new.status using errcode = 'check_violation';
    end if;
    if new.status = 'started' and (new.input_tokens is not null or new.estimated_cost is not null) then
      raise exception 'model_calls_guard: una chiamata appena partita non ha token né costo' using errcode = 'check_violation';
    end if;
    if new.override_id is not null and not exists (
         select 1 from model_data_class_overrides o
         where o.organization_id = new.organization_id and o.id = new.override_id
           and o.agent_id = new.agent_id and o.task_key = new.task_key and o.entry_id = new.entry_id) then
      raise exception 'model_calls_guard: la forzatura non è di questa terna agente–compito–voce' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if old.status <> 'started' then
    raise exception 'model_calls_guard: la chiamata è già chiusa (%)', old.status;
  end if;
  if new.status not in ('completed', 'refused', 'failed') then
    raise exception 'model_calls_guard: chiusura % non ammessa', new.status;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.agent_key <> old.agent_key
     or new.agent_id is distinct from old.agent_id or new.task_key <> old.task_key
     or new.data_class is distinct from old.data_class or new.assignment_id is distinct from old.assignment_id
     or new.entry_id is distinct from old.entry_id or new.route is distinct from old.route
     or new.model_id is distinct from old.model_id or new.region is distinct from old.region
     or new.override_id is distinct from old.override_id or new.attempt is distinct from old.attempt
     or new.started_at <> old.started_at then
    raise exception 'model_calls_guard: l''identità della chiamata non cambia';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_calls_guard before insert or update or delete on model_calls
  for each row execute function model_calls_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Strade configurate, dichiarate dal worker (mai chiavi né credenziali)
-- ---------------------------------------------------------------------------------------------------------------
create table model_provider_status (
  organization_id uuid not null references organizations(id),
  route           text not null,
  configured      boolean not null,
  declared_at     timestamptz not null,
  constraint model_provider_status_pkey primary key (organization_id, route),
  constraint model_provider_status_route_ck check (route in ('anthropic_api', 'anthropic_bedrock'))
);
--> statement-breakpoint
create function model_provider_status_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'model_provider_status_guard: lo stato delle strade non si cancella';
  end if;
  if new.organization_id <> old.organization_id or new.route <> old.route then
    raise exception 'model_provider_status_guard: azienda e strada non cambiano';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_provider_status_guard before update or delete on model_provider_status
  for each row execute function model_provider_status_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Audit: catalogo, assegnazioni e forzature sono atti del proprietario
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued',
    'reconciliation_requested', 'reconciliation_manual',
    'model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked')),
  add constraint audit_events_model_owner_ck check (
    kind not in ('model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked')
    or actor_kind = 'owner'),
  -- la forzatura è un allentamento: il motivo è obbligatorio
  add constraint audit_events_model_override_reason_ck check (
    kind <> 'model_override_created' or btrim(coalesce(reason, '')) <> '');
