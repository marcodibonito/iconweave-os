-- Migrazione 0060: compiti degli agenti, note del proprietario e battito (27/11/2026, Sprint 5, Prompt 1 della puntata 62).
-- Un compito è un lavoro affidato a un agente (CEO, CFO, CMO, CTO, R&D) con il suo stato; il proprietario lo crea, lo
-- annota e ne cambia lo stato; l'agente risponde con aggiornamenti (rapporti `<agente>.task_update`, autonomia A: osserva
-- e suggerisce, non cambia nulla). Il battito chiede da solo un aggiornamento a intervalli, solo se il proprietario lo
-- accende per l'azienda e per il compito.
--
-- 1. `agent_tasks`: origine `owner|ceo` (la seconda per le proposte del CEO della puntata successiva, già ammessa qui),
--    agente responsabile del registro della stessa azienda e attivo, titolo, descrizione, scadenza e tetto di spesa
--    facoltativi, al più un collegamento (iniziativa, trattativa, lead o cliente) con chiavi esterne composte, battito
--    acceso o spento per compito, versione in fila imposta dal trigger, nessuna cancellazione. Stati `proposed`, `open`,
--    `in_progress`, `blocked`, `done`, `rejected`, `cancelled`; transizioni imposte dal trigger; finali immutabili;
--    contenuto modificabile solo fuori dagli stati finali e mai insieme a un cambio di stato.
-- 2. `agent_task_transitions`: storia in sola aggiunta con autore e motivo (obbligatorio per `blocked`, `rejected`,
--    `cancelled`); un controllo differito rifiuta il commit di un cambio di stato senza la sua riga. Ogni cambio di stato
--    è del proprietario (un utente); solo la creazione di un compito proposto dal CEO è dell'agente.
-- 3. `agent_task_notes`: note del proprietario, sola aggiunta, testo obbligatorio, solo su un compito non concluso.
-- 4. `agent_task_heartbeat_versions`: impostazione del battito per azienda, versioni in sola aggiunta (acceso o spento,
--    intervallo, motivo, autore). Nessuna riga = spento; nessun intervallo applicato da solo.
-- 5. `agent_task_heartbeat_skips`: ultimo salto del battito per compito, col motivo; la riga si riscrive solo se il motivo
--    cambia, e si svuota quando il battito crea un aggiornamento.
-- 6. `agent_reports`: soggetto `agent_task_id` per i cinque compiti `<agente>.task_update`, origine nuova `heartbeat`
--    (solo con il battito acceso per l'azienda e per il compito, compito `open` o `in_progress`, a nome dell'autore della
--    versione in uso), un solo aggiornamento in coda o in corso per compito, controlli obbligatori a completamento,
--    riferimento manuale ammesso. Le pianificazioni e gli avvisi dei pianificati non ammettono gli aggiornamenti.
-- 7. Proposte del CEO (Prompt 2 della puntata 62): compito di rapporto `ceo.task_planning` (senza soggetto, pianificabile,
--    controlli obbligatori a completamento, riferimento manuale ammesso). Un compito con origine `ceo` porta il rapporto
--    che l'ha proposto (`proposed_by_report_id`, chiave esterna composta, fisso), nasce solo da un `ceo.task_planning`
--    completato della stessa azienda, al più tre per rapporto, e sotto il tetto giornaliero della policy
--    (`limits.dailyTaskProposalCap`, 1–20, proposto 3, CHECK su `policy_versions`): compiti con origine `ceo` creati nel
--    giorno di Roma, contati sotto il lock consultivo `iconweave:task-proposal-cap:<azienda>`, lo stesso del codice.
--    Accettando una proposta (`proposed → open`) il proprietario può scegliere il battito nello stesso passaggio.
--    `agent_task_proposals`: ogni proposta del rapporto con il suo esito (compito nato o motivo dello scarto), sola
--    aggiunta.
-- Sei tabelle nuove: 84.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Compiti
-- ---------------------------------------------------------------------------------------------------------------
create table agent_tasks (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  origin             text not null,
  agent_key          text not null,
  title              text not null,
  description        text not null,
  deadline           date,
  max_cost_eur       numeric(12, 2),
  initiative_id      uuid,
  opportunity_id     uuid,
  lead_id            uuid,
  client_id          uuid,
  heartbeat_enabled  boolean not null default false,
  status             text not null,
  version            integer not null default 1,
  -- chi l'ha creato: un utente per l'origine `owner`; per `ceo` l'agente (nessun utente)
  created_by         uuid,
  -- solo per l'origine `ceo`: il rapporto `ceo.task_planning` che l'ha proposto
  proposed_by_report_id uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint agent_tasks_organization_id_id_uq unique (organization_id, id),
  constraint agent_tasks_agent_fkey foreign key (organization_id, agent_key) references agents (organization_id, key),
  constraint agent_tasks_initiative_id_fkey foreign key (organization_id, initiative_id) references initiatives (organization_id, id),
  constraint agent_tasks_opportunity_id_fkey foreign key (organization_id, opportunity_id) references opportunities (organization_id, id),
  constraint agent_tasks_lead_id_fkey foreign key (organization_id, lead_id) references leads (organization_id, id),
  constraint agent_tasks_client_id_fkey foreign key (organization_id, client_id) references clients (organization_id, id),
  constraint agent_tasks_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint agent_tasks_proposed_by_report_fkey foreign key (organization_id, proposed_by_report_id)
    references agent_reports (organization_id, id),
  constraint agent_tasks_origin_ck check (origin in ('owner', 'ceo')),
  constraint agent_tasks_agent_key_ck check (agent_key in ('ceo', 'cfo', 'cmo', 'cto', 'rnd')),
  constraint agent_tasks_created_by_ck check ((origin = 'owner') = (created_by is not null)),
  constraint agent_tasks_proposed_by_ck check ((origin = 'ceo') = (proposed_by_report_id is not null)),
  constraint agent_tasks_title_ck check (btrim(title) <> '' and char_length(title) <= 200),
  constraint agent_tasks_description_ck check (btrim(description) <> '' and char_length(description) <= 4000),
  constraint agent_tasks_max_cost_ck check (max_cost_eur is null or max_cost_eur > 0),
  -- al più un collegamento
  constraint agent_tasks_link_ck check (
    (initiative_id is not null)::int + (opportunity_id is not null)::int + (lead_id is not null)::int
      + (client_id is not null)::int <= 1),
  constraint agent_tasks_status_ck check (status in ('proposed', 'open', 'in_progress', 'blocked', 'done', 'rejected', 'cancelled')),
  constraint agent_tasks_version_ck check (version >= 1),
  constraint agent_tasks_times_ck check (updated_at >= created_at)
);
--> statement-breakpoint
create index agent_tasks_status_idx on agent_tasks (organization_id, status, created_at desc);
--> statement-breakpoint
-- compiti che il battito guarda: aperti o in corso col battito acceso
create index agent_tasks_heartbeat_idx on agent_tasks (organization_id) where heartbeat_enabled and status in ('open', 'in_progress');
--> statement-breakpoint
-- compiti proposti da un rapporto, e quelli con origine `ceo` di un giorno (tetto)
create index agent_tasks_proposed_by_idx on agent_tasks (organization_id, proposed_by_report_id) where proposed_by_report_id is not null;
--> statement-breakpoint
create index agent_tasks_ceo_created_idx on agent_tasks (organization_id, created_at) where origin = 'ceo';
--> statement-breakpoint

-- Tetto delle proposte del CEO nella policy: se indicato, intero da 1 a 20 (come lo valida il Governor). Le versioni
-- salvate prima non lo indicano e restano valide: vale il valore proposto.
alter table policy_versions
  add constraint policy_versions_daily_task_proposal_cap_ck check (
    document -> 'limits' -> 'dailyTaskProposalCap' is null or (
      jsonb_typeof(document -> 'limits' -> 'dailyTaskProposalCap') = 'number' and
      (document -> 'limits' ->> 'dailyTaskProposalCap')::numeric between 1 and 20 and
      (document -> 'limits' ->> 'dailyTaskProposalCap')::numeric = trunc((document -> 'limits' ->> 'dailyTaskProposalCap')::numeric)));
--> statement-breakpoint

-- Tetto in uso: quello della versione più recente della policy se valido, altrimenti il proposto
-- (`PROPOSED_DAILY_TASK_PROPOSAL_CAP` del Governor; una prova li confronta).
create function agent_tasks_daily_proposal_cap(p_org uuid) returns integer language plpgsql stable as $$
declare
  raw jsonb;
begin
  select p.document -> 'limits' -> 'dailyTaskProposalCap' into raw from policy_versions p
    where p.organization_id = p_org order by p.version desc limit 1;
  if raw is not null and jsonb_typeof(raw) = 'number' and raw::numeric = trunc(raw::numeric)
     and raw::numeric between 1 and 20 then
    return raw::integer;
  end if;
  return 3;
end $$;
--> statement-breakpoint

-- Stesso lock consultivo del codice (`iconweave:task-proposal-cap:<azienda>`): due rapporti che propongono in corsa si
-- mettono in fila anche se una strada lo dimenticasse.
create function agent_tasks_lock_proposal_cap(p_org uuid) returns void language sql as $$
  select pg_advisory_xact_lock(hashtextextended('iconweave:task-proposal-cap:' || p_org::text, 0))
$$;
--> statement-breakpoint

-- Inserimento: alla versione 1; un compito del proprietario nasce `open`, una proposta del CEO nasce `proposed`; l'agente
-- responsabile è attivo. Una proposta del CEO nasce solo da un `ceo.task_planning` completato della stessa azienda, al più
-- tre per rapporto, e sotto il tetto giornaliero (giorno di Roma della creazione).
create function agent_tasks_insert_guard() returns trigger language plpgsql as $$
declare
  report agent_reports%rowtype;
  cap integer;
  used integer;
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
    if report.id is null or report.task_key <> 'ceo.task_planning' or report.status <> 'completed' then
      raise exception 'agent_tasks_insert_guard: una proposta del CEO nasce solo da un rapporto ceo.task_planning completato'
        using errcode = 'check_violation';
    end if;
    perform agent_tasks_lock_proposal_cap(new.organization_id);
    if (select count(*) from agent_tasks t
        where t.organization_id = new.organization_id and t.proposed_by_report_id = new.proposed_by_report_id) >= 3 then
      raise exception 'agent_tasks_insert_guard: al più tre compiti per rapporto' using errcode = 'check_violation';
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
create trigger agent_tasks_insert_guard before insert on agent_tasks
  for each row execute function agent_tasks_insert_guard();
--> statement-breakpoint

-- Modifica: versione in fila, campi fissi, contenuto solo fuori dagli stati finali, transizioni ammesse senza toccare il
-- contenuto. Nessuna cancellazione.
create function agent_tasks_update_guard() returns trigger language plpgsql as $$
declare
  content_changed boolean;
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
  content_changed :=
    new.title <> old.title or new.description <> old.description or new.agent_key <> old.agent_key
    or new.deadline is distinct from old.deadline or new.max_cost_eur is distinct from old.max_cost_eur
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
create trigger agent_tasks_update_guard before update or delete on agent_tasks
  for each row execute function agent_tasks_update_guard();
--> statement-breakpoint

create table agent_task_transitions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  agent_task_id    uuid not null,
  -- versione del compito dopo il cambio di stato (1 per la creazione)
  version          integer not null,
  from_status      text,
  to_status        text not null,
  reason           text,
  actor_user_id    uuid,
  actor_agent_key  text,
  created_at       timestamptz not null default now(),
  constraint agent_task_transitions_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_transitions_version_uq unique (organization_id, agent_task_id, version),
  constraint agent_task_transitions_task_fkey foreign key (organization_id, agent_task_id) references agent_tasks (organization_id, id),
  constraint agent_task_transitions_actor_user_fkey foreign key (organization_id, actor_user_id) references users (organization_id, id),
  constraint agent_task_transitions_actor_agent_fkey foreign key (organization_id, actor_agent_key) references agents (organization_id, key),
  constraint agent_task_transitions_actor_ck check ((actor_user_id is null) <> (actor_agent_key is null)),
  -- ogni cambio di stato è del proprietario: un agente compare solo nella creazione di una sua proposta
  constraint agent_task_transitions_owner_ck check (from_status is null or actor_user_id is not null),
  constraint agent_task_transitions_status_ck check (
    (from_status is null or from_status in ('proposed', 'open', 'in_progress', 'blocked', 'done', 'rejected', 'cancelled')) and
    to_status in ('proposed', 'open', 'in_progress', 'blocked', 'done', 'rejected', 'cancelled')),
  constraint agent_task_transitions_creation_ck check (
    (from_status is null) = (to_status in ('open', 'proposed') and version = 1)),
  constraint agent_task_transitions_reason_ck check (reason is null or (btrim(reason) <> '' and char_length(reason) <= 500)),
  constraint agent_task_transitions_reason_required_ck check (
    reason is not null or to_status not in ('blocked', 'rejected', 'cancelled')),
  constraint agent_task_transitions_version_ck check (version >= 1)
);
--> statement-breakpoint
create index agent_task_transitions_task_idx on agent_task_transitions (organization_id, agent_task_id, version);
--> statement-breakpoint

-- Al commit: ogni creazione e ogni cambio di stato hanno la loro riga nella storia, con lo stato di partenza giusto.
create function agent_tasks_transition_recorded() returns trigger language plpgsql as $$
declare
  previous text := case when tg_op = 'INSERT' then null else old.status end;
begin
  if tg_op = 'UPDATE' and new.status = old.status then
    return null;
  end if;
  if not exists (
    select 1 from agent_task_transitions t
    where t.organization_id = new.organization_id and t.agent_task_id = new.id and t.version = new.version
      and t.to_status = new.status and t.from_status is not distinct from previous) then
    raise exception 'agent_tasks_transition_recorded: il cambio di stato % → % (versione %) non ha la sua riga nella storia',
      coalesce(previous, '—'), new.status, new.version using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger agent_tasks_transition_recorded after insert or update on agent_tasks
  deferrable initially deferred for each row execute function agent_tasks_transition_recorded();
--> statement-breakpoint

-- Storia in sola aggiunta: la riga combacia con lo stato e la versione del compito appena scritti; la creazione è
-- dell'autore (utente per `owner`, l'agente `ceo` per `ceo`).
create function agent_task_transitions_guard() returns trigger language plpgsql as $$
declare
  task agent_tasks%rowtype;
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
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_transitions_guard before insert or update or delete on agent_task_transitions
  for each row execute function agent_task_transitions_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 1b. Proposte del CEO con il loro esito
-- ---------------------------------------------------------------------------------------------------------------
create table agent_task_proposals (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  report_id        uuid not null,
  -- posizione nella risposta del modello, da 1
  position         integer not null,
  -- agente indicato dal modello (anche non registrato o non attivo: è il motivo dello scarto)
  agent_key        text not null,
  title            text not null,
  description      text not null,
  reason           text not null,
  -- riferimento indicato dal modello e collegamento tradotto dal codice (solo con un riferimento ricevuto)
  link_ref         text,
  initiative_id    uuid,
  opportunity_id   uuid,
  lead_id          uuid,
  outcome          text not null,
  discard_reason   text,
  agent_task_id    uuid,
  created_at       timestamptz not null default now(),
  constraint agent_task_proposals_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_proposals_position_uq unique (organization_id, report_id, position),
  constraint agent_task_proposals_task_uq unique (organization_id, agent_task_id),
  constraint agent_task_proposals_report_fkey foreign key (organization_id, report_id) references agent_reports (organization_id, id),
  constraint agent_task_proposals_task_fkey foreign key (organization_id, agent_task_id) references agent_tasks (organization_id, id),
  constraint agent_task_proposals_initiative_fkey foreign key (organization_id, initiative_id) references initiatives (organization_id, id),
  constraint agent_task_proposals_opportunity_fkey foreign key (organization_id, opportunity_id) references opportunities (organization_id, id),
  constraint agent_task_proposals_lead_fkey foreign key (organization_id, lead_id) references leads (organization_id, id),
  constraint agent_task_proposals_position_ck check (position between 1 and 3),
  constraint agent_task_proposals_agent_key_ck check (agent_key in ('ceo', 'cfo', 'cmo', 'cto', 'rnd')),
  constraint agent_task_proposals_title_ck check (btrim(title) <> '' and char_length(title) <= 200),
  constraint agent_task_proposals_description_ck check (btrim(description) <> '' and char_length(description) <= 2000),
  constraint agent_task_proposals_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 500),
  constraint agent_task_proposals_link_ref_ck check (link_ref is null or (btrim(link_ref) <> '' and char_length(link_ref) <= 4)),
  constraint agent_task_proposals_link_ck check (
    (initiative_id is not null)::int + (opportunity_id is not null)::int + (lead_id is not null)::int <= 1
    and (link_ref is not null or (initiative_id is null and opportunity_id is null and lead_id is null))),
  constraint agent_task_proposals_outcome_ck check (
    (outcome = 'created' and agent_task_id is not null and discard_reason is null)
    or (outcome = 'discarded' and agent_task_id is null and discard_reason is not null
        and discard_reason in ('CAP_REACHED', 'DUPLICATE', 'CHECKS_FAILED', 'UNKNOWN_REF', 'AGENT_INACTIVE')))
);
--> statement-breakpoint
create index agent_task_proposals_report_idx on agent_task_proposals (organization_id, report_id, position);
--> statement-breakpoint

-- Sola aggiunta; la proposta è di un `ceo.task_planning` completato della stessa azienda; il compito nato è quello che il
-- rapporto ha proposto, con lo stesso agente e lo stesso titolo.
create function agent_task_proposals_guard() returns trigger language plpgsql as $$
declare
  report agent_reports%rowtype;
  task agent_tasks%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_proposals_guard: le proposte non si modificano né si cancellano';
  end if;
  select * into report from agent_reports r where r.organization_id = new.organization_id and r.id = new.report_id;
  if report.id is null or report.task_key <> 'ceo.task_planning' or report.status <> 'completed' then
    raise exception 'agent_task_proposals_guard: proposta di un rapporto che non è un ceo.task_planning completato'
      using errcode = 'check_violation';
  end if;
  if new.agent_task_id is not null then
    select * into task from agent_tasks t where t.organization_id = new.organization_id and t.id = new.agent_task_id;
    if task.id is null or task.proposed_by_report_id is distinct from new.report_id or task.agent_key <> new.agent_key
       or task.title <> new.title then
      raise exception 'agent_task_proposals_guard: il compito non è quello proposto dal rapporto' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_proposals_guard before insert or update or delete on agent_task_proposals
  for each row execute function agent_task_proposals_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Note del proprietario
-- ---------------------------------------------------------------------------------------------------------------
create table agent_task_notes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  agent_task_id    uuid not null,
  body             text not null,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  constraint agent_task_notes_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_notes_task_fkey foreign key (organization_id, agent_task_id) references agent_tasks (organization_id, id),
  constraint agent_task_notes_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint agent_task_notes_body_ck check (btrim(body) <> '' and char_length(body) <= 4000)
);
--> statement-breakpoint
create index agent_task_notes_task_idx on agent_task_notes (organization_id, agent_task_id, created_at desc, id desc);
--> statement-breakpoint

-- Sola aggiunta; una nota si scrive solo su un compito non concluso (stato letto `for share`: un cambio di stato in corsa
-- aspetta la nota o la fa rifiutare).
create function agent_task_notes_guard() returns trigger language plpgsql as $$
declare
  task_status text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_notes_guard: una nota non si modifica né si cancella';
  end if;
  select t.status into task_status from agent_tasks t
    where t.organization_id = new.organization_id and t.id = new.agent_task_id for share;
  if task_status is null then
    raise exception 'agent_task_notes_guard: compito inesistente' using errcode = 'foreign_key_violation';
  end if;
  if task_status in ('done', 'rejected', 'cancelled') then
    raise exception 'agent_task_notes_guard: il compito è concluso (%): niente note nuove', task_status using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_notes_guard before insert or update or delete on agent_task_notes
  for each row execute function agent_task_notes_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Battito: impostazione dell'azienda a versioni
-- ---------------------------------------------------------------------------------------------------------------
create table agent_task_heartbeat_versions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  version          integer not null,
  enabled          boolean not null,
  -- intervallo fra due aggiornamenti dello stesso compito (`AGENT_TASK_HEARTBEAT_INTERVALS` di @iconweave/core)
  interval_code    text,
  reason           text not null,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  constraint agent_task_heartbeat_versions_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_heartbeat_versions_version_uq unique (organization_id, version),
  constraint agent_task_heartbeat_versions_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint agent_task_heartbeat_versions_version_ck check (version >= 1),
  constraint agent_task_heartbeat_versions_interval_ck check (
    interval_code is null or interval_code in ('15m', '30m', '1h', '2h', '4h', '6h', '12h', '24h')),
  -- acceso solo con un intervallo scelto dal proprietario
  constraint agent_task_heartbeat_versions_enabled_ck check (not enabled or interval_code is not null),
  constraint agent_task_heartbeat_versions_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 500)
);
--> statement-breakpoint

-- Sola aggiunta; la versione nuova è l'ultima dell'azienda + 1 (la prima è 1).
create function agent_task_heartbeat_versions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_heartbeat_versions_guard: una versione del battito non si modifica né si cancella';
  end if;
  select coalesce(max(version), 0) into latest from agent_task_heartbeat_versions where organization_id = new.organization_id;
  if new.version <> latest + 1 then
    raise exception 'agent_task_heartbeat_versions_guard: la versione nuova è %, non %', latest + 1, new.version
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_heartbeat_versions_guard before insert or update or delete on agent_task_heartbeat_versions
  for each row execute function agent_task_heartbeat_versions_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Battito: ultimo salto per compito
-- ---------------------------------------------------------------------------------------------------------------
create table agent_task_heartbeat_skips (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references organizations(id),
  agent_task_id         uuid not null,
  -- motivo dell'ultimo salto; null quando il battito ha poi creato un aggiornamento
  skip_code             text,
  -- da quando vale il motivo (o da quando è stato svuotato)
  since                 timestamptz not null,
  updated_at            timestamptz not null,
  heartbeat_version_id  uuid not null,
  constraint agent_task_heartbeat_skips_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_heartbeat_skips_task_uq unique (organization_id, agent_task_id),
  constraint agent_task_heartbeat_skips_task_fkey foreign key (organization_id, agent_task_id) references agent_tasks (organization_id, id),
  constraint agent_task_heartbeat_skips_version_fkey
    foreign key (organization_id, heartbeat_version_id) references agent_task_heartbeat_versions (organization_id, id),
  constraint agent_task_heartbeat_skips_code_ck check (skip_code is null or skip_code in (
    'EMERGENCY_STOP', 'BUDGET_NOT_SET', 'BUDGET_EXHAUSTED', 'TASK_BUDGET_REACHED', 'MODEL_NOT_ASSIGNED', 'AGENT_MISSING',
    'UPDATE_PENDING', 'NOTHING_NEW')),
  constraint agent_task_heartbeat_skips_times_ck check (updated_at >= since)
);
--> statement-breakpoint

-- Compito e azienda fissi, istanti che non tornano indietro, nessuna cancellazione.
create function agent_task_heartbeat_skips_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'agent_task_heartbeat_skips_guard: un salto del battito non si cancella';
  end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.organization_id <> old.organization_id or new.agent_task_id <> old.agent_task_id then
      raise exception 'agent_task_heartbeat_skips_guard: compito e azienda del salto non cambiano';
    end if;
    if new.updated_at < old.updated_at or new.since < old.since then
      raise exception 'agent_task_heartbeat_skips_guard: gli istanti del salto non tornano indietro';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_heartbeat_skips_guard before insert or update or delete on agent_task_heartbeat_skips
  for each row execute function agent_task_heartbeat_skips_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Aggiornamenti degli agenti sui compiti
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_reports
  add column agent_task_id uuid,
  add constraint agent_reports_agent_task_id_fkey foreign key (organization_id, agent_task_id)
    references agent_tasks (organization_id, id);
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_origin_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_origin_ck check (
  origin in ('manual', 'scheduled', 'heartbeat') and (origin = 'scheduled') = (scheduled_for is not null)
  and (origin <> 'heartbeat' or agent_task_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_ck check (
  (task_key = 'cmo.lead_qualification') = (lead_id is not null)
  and (task_key = 'cmo.mail_triage') = (mail_candidate_id is not null)
  and (task_key in ('cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment')) = (opportunity_id is not null)
  and (task_key in ('rnd.initiative_dossier', 'cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review',
                    'ceo.initiative_recommendation')) = (initiative_id is not null)
  and (task_key in ('ceo.task_update', 'cfo.task_update', 'cmo.task_update', 'cto.task_update', 'rnd.task_update'))
      = (agent_task_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_origin_ck;
--> statement-breakpoint
-- Un rapporto con un soggetto è chiesto a mano; l'aggiornamento di un compito anche dal battito.
alter table agent_reports add constraint agent_reports_subject_origin_ck check (
  (lead_id is null and mail_candidate_id is null and opportunity_id is null and initiative_id is null and agent_task_id is null)
  or origin = 'manual' or (origin = 'heartbeat' and agent_task_id is not null));
--> statement-breakpoint
drop index agent_reports_active_uq;
--> statement-breakpoint
-- Compiti senza soggetto: un solo rapporto in coda o in corso per azienda e compito (come la 0046).
create unique index agent_reports_active_uq on agent_reports (organization_id, task_key)
  where status in ('queued', 'running') and lead_id is null and mail_candidate_id is null and opportunity_id is null
    and initiative_id is null and agent_task_id is null;
--> statement-breakpoint
-- Un solo aggiornamento in coda o in corso per compito, qualunque sia l'agente (il responsabile può cambiare) e l'origine:
-- due giri del battito in corsa, o un giro e una richiesta a mano, ne creano uno solo.
create unique index agent_reports_active_agent_task_uq on agent_reports (organization_id, agent_task_id)
  where status in ('queued', 'running') and agent_task_id is not null;
--> statement-breakpoint
-- Ultimi aggiornamenti di un compito (e la loro storia).
create index agent_reports_agent_task_idx on agent_reports (organization_id, agent_task_id, requested_at desc, id desc)
  where agent_task_id is not null;
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review',
                        'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review',
                        'rnd.initiative_dossier', 'cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review',
                        'ceo.initiative_recommendation', 'ceo.task_update', 'cfo.task_update', 'cmo.task_update',
                        'cto.task_update', 'rnd.task_update', 'ceo.task_planning')
       or status <> 'completed' or output_checks is not null));
--> statement-breakpoint
alter table manual_baseline_versions drop constraint manual_baseline_versions_task_key_ck;
--> statement-breakpoint
alter table manual_baseline_versions add constraint manual_baseline_versions_task_key_ck check (task_key in (
  'cto.system_report', 'ceo.briefing', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate',
  'cfo.offer_review', 'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review',
  'rnd.initiative_dossier', 'cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review',
  'ceo.initiative_recommendation', 'ceo.task_update', 'cfo.task_update', 'cmo.task_update', 'cto.task_update',
  'rnd.task_update', 'ceo.task_planning'));
--> statement-breakpoint
-- Le proposte del CEO si pianificano (come il briefing) e hanno gli avvisi dei pianificati (0045, invariato il resto).
alter table agent_report_schedules drop constraint agent_report_schedules_task_key_ck;
--> statement-breakpoint
alter table agent_report_schedules add constraint agent_report_schedules_task_key_ck
  check (task_key in ('ceo.briefing', 'cto.system_report', 'ceo.evening_report', 'rnd.weekly_review', 'ceo.task_planning'));
--> statement-breakpoint
alter table notifications drop constraint notifications_report_ck;
--> statement-breakpoint
alter table notifications add constraint notifications_report_ck check (
  (kind in ('agent_report_ready', 'agent_report_failed')) = (report_task_key is not null)
  and (report_task_key is null or report_task_key in ('ceo.briefing', 'cto.system_report', 'ceo.evening_report', 'rnd.weekly_review',
                                                        'ceo.task_planning'))
  and (report_level is null or (kind = 'agent_report_ready' and report_level in ('ok', 'attention', 'critical')))
  and ((kind = 'agent_report_failed') = (report_reason is not null))
  and (report_reason is null or report_reason in (
    'budget', 'emergency_stop', 'model', 'region', 'provider', 'output', 'expired', 'input', 'other')));
--> statement-breakpoint

-- Il guardiano della 0046 con il compito: l'aggiornamento è dell'agente responsabile del compito, chiesto su un compito
-- non concluso (a mano anche bloccato); dal battito solo con il battito acceso per l'azienda e per il compito, compito
-- `open` o `in_progress`, a nome dell'autore della versione del battito in uso. Il compito fa parte dell'identità.
create or replace function agent_reports_guard() returns trigger language plpgsql as $$
declare
  agent_key text;
  schedule agent_report_schedules%rowtype;
  task agent_tasks%rowtype;
  heartbeat agent_task_heartbeat_versions%rowtype;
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
    if new.agent_task_id is not null then
      select * into task from agent_tasks t
        where t.organization_id = new.organization_id and t.id = new.agent_task_id for share;
      if task.id is null then
        raise exception 'agent_reports_guard: compito inesistente' using errcode = 'foreign_key_violation';
      end if;
      if task.agent_key <> agent_key then
        raise exception 'agent_reports_guard: il compito è dell''agente %, non di %', task.agent_key, agent_key
          using errcode = 'check_violation';
      end if;
      if task.status not in ('open', 'in_progress', 'blocked') then
        raise exception 'agent_reports_guard: aggiornamento su un compito %', task.status using errcode = 'check_violation';
      end if;
      if new.origin = 'heartbeat' then
        select * into heartbeat from agent_task_heartbeat_versions
          where organization_id = new.organization_id order by version desc limit 1;
        if heartbeat.id is null or not heartbeat.enabled or not task.heartbeat_enabled
           or task.status not in ('open', 'in_progress') then
          raise exception 'agent_reports_guard: aggiornamento dal battito senza il battito acceso o su un compito %', task.status
            using errcode = 'check_violation';
        end if;
        if heartbeat.created_by <> new.requested_by then
          raise exception 'agent_reports_guard: un aggiornamento del battito è a nome dell''autore del battito in uso'
            using errcode = 'check_violation';
        end if;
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
     or new.opportunity_id is distinct from old.opportunity_id or new.period_year is distinct from old.period_year
     or new.initiative_id is distinct from old.initiative_id or new.agent_task_id is distinct from old.agent_task_id then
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
