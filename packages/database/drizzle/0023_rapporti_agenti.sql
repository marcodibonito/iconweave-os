-- Migrazione 0023: rapporti degli agenti (18/11/2026). Primo compito che usa davvero un modello: il rapporto tecnico
-- del CTO (`cto.system_report`), chiesto a mano dal proprietario. Tabella generica: servirà anche al briefing del CEO.
--
-- `agent_reports`: una richiesta di rapporto, dalla coda all'esito.
-- - nasce `queued` (riga e lavoro pg-boss nella stessa transazione); il worker la prende in carico con un
--   compare-and-set `queued → running` che salva nello stesso istante i dati in ingresso (`input`, esattamente quelli
--   inviati al modello) e la loro impronta, più un lease; poi chiama il modello SENZA transazioni aperte e chiude con
--   `completed` (rapporto validato in `output`), `failed` o `denied` (codice in `outcome_code`);
-- - transizioni ammesse: queued → running | denied | failed; running → completed | failed | denied. Nessun ritorno:
--   un rapporto finito è immutabile; nessuna cancellazione;
-- - un solo rapporto `queued` o `running` per azienda e compito (indice unico parziale);
-- - `input` presente da `running` in poi, `output` solo se `completed`;
-- - riferimenti nella stessa azienda (chiavi composte): agente, utente che l'ha chiesto, voce del catalogo; le
--   chiamate in `model_call_ids` (un array: nessuna chiave esterna possibile) le controlla il trigger, che vuole righe
--   di `model_calls` della stessa azienda, dello stesso agente e dello stesso compito.
-- Il testo del rapporto è un dato da leggere: nessun codice lo interpreta (regola 1). Una tabella nuova: 47.

create table agent_reports (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  agent_id        uuid not null,
  task_key        text not null,
  status          text not null default 'queued',
  requested_by    uuid not null,
  requested_at    timestamptz not null default now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  lease_until     timestamptz,
  -- dati inviati al modello, salvati esattamente (forma chiusa: solo numeri, booleani, date e codici)
  input           jsonb,
  -- impronta SHA-256 del JSON canonico di `input` (`payloadHash` di @iconweave/core)
  input_hash      text,
  -- rapporto validato con lo schema, solo se completato
  output          jsonb,
  model_call_ids  uuid[] not null default '{}',
  outcome_code    text,
  model_entry_id  uuid,
  region          text,
  forced          boolean,
  estimated_cost  numeric(14, 4),
  currency        text,
  constraint agent_reports_organization_id_id_uq unique (organization_id, id),
  constraint agent_reports_agent_id_fkey foreign key (organization_id, agent_id) references agents (organization_id, id),
  constraint agent_reports_requested_by_fkey foreign key (organization_id, requested_by) references users (organization_id, id),
  constraint agent_reports_model_entry_id_fkey
    foreign key (organization_id, model_entry_id) references model_catalog_entries (organization_id, id),
  -- formato di `MODEL_TASK_KEY_PATTERN` di @iconweave/core
  constraint agent_reports_task_key_ck check (task_key ~ '^[a-z][a-z0-9_]{0,29}\.[a-z][a-z0-9_]{0,39}$'),
  constraint agent_reports_status_ck check (status in ('queued', 'running', 'completed', 'failed', 'denied')),
  -- codice d'esito solo (e sempre) per failed e denied
  constraint agent_reports_outcome_ck check (
    (status in ('failed', 'denied')) = (outcome_code is not null)
    and (outcome_code is null or outcome_code ~ '^[A-Z][A-Z0-9_]{0,59}$')),
  -- dati in ingresso: insieme all'impronta e all'inizio; un oggetto JSON
  constraint agent_reports_input_ck check (
    (input is null) = (input_hash is null) and (input is null) = (started_at is null)
    and (input is null or jsonb_typeof(input) = 'object')
    and (input_hash is null or input_hash ~ '^[0-9a-f]{64}$')),
  -- in coda: nessun inizio; in corso o completato: inizio (quindi dati) presenti
  constraint agent_reports_started_ck check (
    (status <> 'queued' or started_at is null) and (status not in ('running', 'completed') or started_at is not null)),
  constraint agent_reports_output_ck check (
    (status = 'completed') = (output is not null) and (output is null or jsonb_typeof(output) = 'object')),
  constraint agent_reports_finished_ck check ((status in ('completed', 'failed', 'denied')) = (finished_at is not null)),
  constraint agent_reports_lease_ck check ((status = 'running') = (lease_until is not null)),
  constraint agent_reports_times_ck check (
    (started_at is null or started_at >= requested_at)
    and (finished_at is null or finished_at >= coalesce(started_at, requested_at))
    and (lease_until is null or lease_until > started_at)),
  constraint agent_reports_region_ck check (region is null or region in ('local', 'eu', 'us')),
  constraint agent_reports_cost_ck check (
    (estimated_cost is null) = (currency is null) and coalesce(estimated_cost, 0) >= 0
    and (currency is null or currency in ('USD', 'EUR'))),
  -- modello usato: tutto presente se completato; niente in coda o in corso
  constraint agent_reports_model_ck check (
    (status <> 'completed' or (model_entry_id is not null and region is not null and forced is not null
      and estimated_cost is not null and cardinality(model_call_ids) >= 1))
    and (status not in ('queued', 'running') or (model_entry_id is null and region is null and forced is null
      and estimated_cost is null and cardinality(model_call_ids) = 0))),
  constraint agent_reports_calls_ck check (
    cardinality(model_call_ids) <= 10 and array_position(model_call_ids, null) is null)
);
--> statement-breakpoint
-- Un solo rapporto in coda o in corso per azienda e compito.
create unique index agent_reports_active_uq on agent_reports (organization_id, task_key) where status in ('queued', 'running');
--> statement-breakpoint
create index agent_reports_recent_idx on agent_reports (organization_id, requested_at desc);
--> statement-breakpoint
create index agent_reports_running_idx on agent_reports (lease_until) where status = 'running';
--> statement-breakpoint

create function agent_reports_guard() returns trigger language plpgsql as $$
declare
  agent_key text;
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
     or new.task_key <> old.task_key or new.requested_by <> old.requested_by or new.requested_at <> old.requested_at then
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
--> statement-breakpoint
create trigger agent_reports_guard before insert or update or delete on agent_reports
  for each row execute function agent_reports_guard();
