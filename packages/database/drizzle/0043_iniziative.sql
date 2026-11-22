-- Migrazione 0043: registro delle iniziative e i due tetti della regola 6 (22/11/2026, Sprint 5; baseline v3.2 sezione 6
-- «Vincoli iniziali proposti», sezione 16 «Workflow task e iniziative», sezione 19 «UC 03 Iniziative del CEO e Ricerca»).
--
-- 1. `initiatives`: un'ipotesi strategica o di ricerca, distinta da lead e trattative (si possono collegare, mai generare
--    in automatico). Origine (`owner`, `ceo`, `rnd`) e tipo (`strategic`, `research`) fissi; responsabile sempre un agente
--    del registro della stessa azienda (il proprietario rivede: revisore distinto dall'esecutore per costruzione);
--    evidenze con fonte e certezza, rischi e alternative in jsonb con la forma controllata qui; costo massimo, scadenza,
--    ambiente, criterio di conclusione e regola di arresto; collegamenti facoltativi a un lead e a una trattativa della
--    stessa azienda; consuntivo (esito, costo effettivo dichiarato, decisione, rapporto, revisore, istante) scritto solo
--    con l'ingresso in COMPLETED. Versione in fila imposta dal trigger. Nessuna cancellazione.
-- 2. Ciclo di vita imposto dal trigger: DRAFT → PROPOSED → EVALUATING → AUTHORIZED | REJECTED; AUTHORIZED → IN_PROGRESS;
--    IN_PROGRESS → UNDER_REVIEW | BLOCKED; BLOCKED → IN_PROGRESS; UNDER_REVIEW → COMPLETED | IN_PROGRESS (revisione
--    negativa); CANCELLED da ogni stato non finale. COMPLETED, REJECTED e CANCELLED sono finali e immutabili. Contenuto
--    modificabile solo in DRAFT, PROPOSED, EVALUATING; un cambio di stato non cambia il contenuto. Per AUTHORIZED servono
--    almeno tre alternative, il costo massimo, la scadenza non passata (Europe/Rome), la regola di arresto, il criterio di
--    conclusione e almeno un'evidenza.
-- 3. `initiative_transitions`: storia in sola aggiunta, una riga per ogni cambio di stato (la creazione compresa, da
--    nessuno stato a DRAFT), con motivo (obbligatorio per REJECTED, BLOCKED, CANCELLED e la revisione negativa) e attore
--    (utente o agente, uno dei due). La scrive chi cambia lo stato, nella stessa transazione: un controllo differito
--    rifiuta il commit di un cambio di stato senza la sua riga, e la riga si accetta solo se combacia con lo stato e la
--    versione dell'iniziativa.
-- 4. Tetti nella policy a versioni (`limits.dailyInitiativeCap`, 1–20, proposto 3; `limits.concurrentResearchCap`, 1–10,
--    proposto 2), fatti rispettare dai trigger sotto lo stesso lock consultivo del codice
--    (`iconweave:initiative-caps:<azienda>`): nuove iniziative autonome (origine diversa dal proprietario) create oggi nel
--    fuso Europe/Rome; iniziative di ricerca in AUTHORIZED, IN_PROGRESS, UNDER_REVIEW, BLOCKED all'ingresso di un'altra in
--    AUTHORIZED. Oltre il tetto si rifiuta: mai coda, mai approvazione automatica.
-- Due tabelle nuove: 62.

-- ---------------------------------------------------------------------------------------------------------------
-- Forma dei campi jsonb (funzioni immutabili, usate dai CHECK)
-- ---------------------------------------------------------------------------------------------------------------

-- Evidenze: un array di al più 20 oggetti con esattamente `source` (testo non vuoto, ≤500), `certainty`
-- (`fact`, `inference`, `hypothesis`) e `note` (null o testo non vuoto, ≤1000).
create function initiative_evidence_valid(p jsonb) returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 20 and not exists (
    select 1 from jsonb_array_elements(p) as e(item)
    where jsonb_typeof(e.item) <> 'object'
       or (select array_agg(k order by k) from jsonb_object_keys(e.item) as keys(k)) <> array['certainty', 'note', 'source']
       or jsonb_typeof(e.item -> 'source') <> 'string'
       or btrim(e.item ->> 'source') = '' or char_length(e.item ->> 'source') > 500
       or jsonb_typeof(e.item -> 'certainty') <> 'string'
       or (e.item ->> 'certainty') not in ('fact', 'inference', 'hypothesis')
       or (jsonb_typeof(e.item -> 'note') <> 'null' and (
            jsonb_typeof(e.item -> 'note') <> 'string' or btrim(e.item ->> 'note') = '' or char_length(e.item ->> 'note') > 1000)))
$$;
--> statement-breakpoint

-- Rischi e alternative: un array di al più `p_max` testi non vuoti, ciascuno al più `p_len` caratteri.
create function initiative_text_list_valid(p jsonb, p_max integer, p_len integer) returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= p_max and not exists (
    select 1 from jsonb_array_elements(p) as e(item)
    where jsonb_typeof(e.item) <> 'string' or btrim(e.item #>> '{}') = '' or char_length(e.item #>> '{}') > p_len)
$$;
--> statement-breakpoint

create table initiatives (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id),
  origin                 text not null,
  kind                   text not null,
  title                  text not null,
  objective              text not null,
  responsible_agent_key  text not null,
  evidence               jsonb not null default '[]'::jsonb,
  risks                  jsonb not null default '[]'::jsonb,
  alternatives           jsonb not null default '[]'::jsonb,
  max_cost_eur           numeric(12, 2),
  deadline               date,
  environment            text,
  completion_criterion   text,
  stop_rule              text,
  lead_id                uuid,
  opportunity_id         uuid,
  status                 text not null default 'DRAFT',
  outcome                text,
  actual_cost_eur        numeric(12, 2),
  decision               text,
  report                 text,
  reviewed_by            uuid,
  completed_at           timestamptz,
  version                integer not null default 1,
  -- chi l'ha creata: un utente per l'origine `owner`; per `ceo` e `rnd` l'agente dell'origine (nessun utente)
  created_by             uuid,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint initiatives_organization_id_id_uq unique (organization_id, id),
  constraint initiatives_responsible_fkey foreign key (organization_id, responsible_agent_key) references agents (organization_id, key),
  constraint initiatives_lead_id_fkey foreign key (organization_id, lead_id) references leads (organization_id, id),
  constraint initiatives_opportunity_id_fkey foreign key (organization_id, opportunity_id) references opportunities (organization_id, id),
  constraint initiatives_reviewed_by_fkey foreign key (organization_id, reviewed_by) references users (organization_id, id),
  constraint initiatives_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint initiatives_origin_ck check (origin in ('owner', 'ceo', 'rnd')),
  constraint initiatives_kind_ck check (kind in ('strategic', 'research')),
  constraint initiatives_created_by_ck check ((origin = 'owner') = (created_by is not null)),
  constraint initiatives_title_ck check (btrim(title) <> '' and char_length(title) <= 200),
  constraint initiatives_objective_ck check (btrim(objective) <> '' and char_length(objective) <= 1000),
  constraint initiatives_evidence_ck check (initiative_evidence_valid(evidence)),
  constraint initiatives_risks_ck check (initiative_text_list_valid(risks, 10, 500)),
  constraint initiatives_alternatives_ck check (initiative_text_list_valid(alternatives, 10, 500)),
  constraint initiatives_max_cost_ck check (max_cost_eur is null or max_cost_eur > 0),
  constraint initiatives_environment_ck check (environment is null or (btrim(environment) <> '' and char_length(environment) <= 1000)),
  constraint initiatives_completion_criterion_ck check (
    completion_criterion is null or (btrim(completion_criterion) <> '' and char_length(completion_criterion) <= 1000)),
  constraint initiatives_stop_rule_ck check (stop_rule is null or (btrim(stop_rule) <> '' and char_length(stop_rule) <= 1000)),
  constraint initiatives_status_ck check (status in (
    'DRAFT', 'PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED', 'COMPLETED', 'REJECTED', 'CANCELLED')),
  constraint initiatives_outcome_ck check (outcome is null or outcome in ('goal_met', 'goal_not_met', 'stopped')),
  constraint initiatives_decision_ck check (decision is null or decision in ('continue_with_new_decision', 'stop')),
  constraint initiatives_actual_cost_ck check (actual_cost_eur is null or actual_cost_eur >= 0),
  constraint initiatives_report_ck check (report is null or (btrim(report) <> '' and char_length(report) <= 2000)),
  -- consuntivo: tutto presente in COMPLETED, tutto assente negli altri stati
  constraint initiatives_completion_ck check (
    (status = 'COMPLETED' and outcome is not null and actual_cost_eur is not null and decision is not null
       and report is not null and reviewed_by is not null and completed_at is not null) or
    (status <> 'COMPLETED' and outcome is null and actual_cost_eur is null and decision is null
       and report is null and reviewed_by is null and completed_at is null)),
  constraint initiatives_version_ck check (version >= 1)
);
--> statement-breakpoint

create index initiatives_status_idx on initiatives (organization_id, status, created_at desc);
--> statement-breakpoint
-- conteggio del tetto giornaliero: iniziative autonome per giorno di creazione
create index initiatives_autonomous_idx on initiatives (organization_id, created_at) where origin <> 'owner';
--> statement-breakpoint
-- conteggio del tetto della ricerca: iniziative di ricerca autorizzate e non ancora concluse
create index initiatives_research_active_idx on initiatives (organization_id)
  where kind = 'research' and status in ('AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED');
--> statement-breakpoint

create table initiative_transitions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  initiative_id    uuid not null,
  -- versione dell'iniziativa dopo il cambio di stato (1 per la creazione)
  version          integer not null,
  from_status      text,
  to_status        text not null,
  reason           text,
  actor_user_id    uuid,
  actor_agent_key  text,
  created_at       timestamptz not null default now(),
  constraint initiative_transitions_organization_id_id_uq unique (organization_id, id),
  constraint initiative_transitions_version_uq unique (organization_id, initiative_id, version),
  constraint initiative_transitions_initiative_id_fkey foreign key (organization_id, initiative_id) references initiatives (organization_id, id),
  constraint initiative_transitions_actor_user_fkey foreign key (organization_id, actor_user_id) references users (organization_id, id),
  constraint initiative_transitions_actor_agent_fkey foreign key (organization_id, actor_agent_key) references agents (organization_id, key),
  constraint initiative_transitions_actor_ck check ((actor_user_id is null) <> (actor_agent_key is null)),
  constraint initiative_transitions_status_ck check (
    (from_status is null or from_status in (
      'DRAFT', 'PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED', 'COMPLETED', 'REJECTED', 'CANCELLED')) and
    to_status in (
      'DRAFT', 'PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED', 'COMPLETED', 'REJECTED', 'CANCELLED')),
  -- la creazione è l'unica riga senza stato di partenza, e porta in DRAFT alla versione 1
  constraint initiative_transitions_creation_ck check ((from_status is null) = (to_status = 'DRAFT' and version = 1)),
  constraint initiative_transitions_reason_ck check (reason is null or (btrim(reason) <> '' and char_length(reason) <= 500)),
  constraint initiative_transitions_reason_required_ck check (
    reason is not null or not (to_status in ('REJECTED', 'BLOCKED', 'CANCELLED') or (from_status = 'UNDER_REVIEW' and to_status = 'IN_PROGRESS'))),
  constraint initiative_transitions_version_ck check (version >= 1)
);
--> statement-breakpoint
create index initiative_transitions_initiative_idx on initiative_transitions (organization_id, initiative_id, version);
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Tetti nella policy
-- ---------------------------------------------------------------------------------------------------------------

-- Se indicati, sono interi: 1–20 per le iniziative autonome al giorno, 1–10 per la ricerca contemporanea (come li valida il
-- Governor). Le versioni salvate prima non li indicano e restano valide: vale il valore proposto.
alter table policy_versions
  add constraint policy_versions_daily_initiative_cap_ck check (
    document -> 'limits' -> 'dailyInitiativeCap' is null or (
      jsonb_typeof(document -> 'limits' -> 'dailyInitiativeCap') = 'number' and
      (document -> 'limits' ->> 'dailyInitiativeCap')::numeric between 1 and 20 and
      (document -> 'limits' ->> 'dailyInitiativeCap')::numeric = trunc((document -> 'limits' ->> 'dailyInitiativeCap')::numeric))),
  add constraint policy_versions_concurrent_research_cap_ck check (
    document -> 'limits' -> 'concurrentResearchCap' is null or (
      jsonb_typeof(document -> 'limits' -> 'concurrentResearchCap') = 'number' and
      (document -> 'limits' ->> 'concurrentResearchCap')::numeric between 1 and 10 and
      (document -> 'limits' ->> 'concurrentResearchCap')::numeric = trunc((document -> 'limits' ->> 'concurrentResearchCap')::numeric)));
--> statement-breakpoint

-- Tetto in uso: quello della versione più recente della policy se valido, altrimenti il valore proposto
-- (`PROPOSED_DAILY_INITIATIVE_CAP` e `PROPOSED_CONCURRENT_RESEARCH_CAP` del Governor; una prova li confronta).
create function initiatives_daily_cap(p_org uuid) returns integer language plpgsql stable as $$
declare
  raw jsonb;
begin
  select p.document -> 'limits' -> 'dailyInitiativeCap' into raw from policy_versions p
    where p.organization_id = p_org order by p.version desc limit 1;
  if raw is not null and jsonb_typeof(raw) = 'number' and raw::numeric = trunc(raw::numeric)
     and raw::numeric between 1 and 20 then
    return raw::integer;
  end if;
  return 3;
end $$;
--> statement-breakpoint

create function initiatives_research_cap(p_org uuid) returns integer language plpgsql stable as $$
declare
  raw jsonb;
begin
  select p.document -> 'limits' -> 'concurrentResearchCap' into raw from policy_versions p
    where p.organization_id = p_org order by p.version desc limit 1;
  if raw is not null and jsonb_typeof(raw) = 'number' and raw::numeric = trunc(raw::numeric)
     and raw::numeric between 1 and 10 then
    return raw::integer;
  end if;
  return 2;
end $$;
--> statement-breakpoint

-- Stesso lock consultivo del codice (`iconweave:initiative-caps:<azienda>`): due creazioni o due autorizzazioni in corsa si
-- mettono in fila anche se una strada lo dimenticasse.
create function initiatives_lock_caps(p_org uuid) returns void language sql as $$
  select pg_advisory_xact_lock(hashtextextended('iconweave:initiative-caps:' || p_org::text, 0))
$$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Inserimento: nasce DRAFT alla versione 1, senza consuntivo; tetto giornaliero per le iniziative autonome
-- ---------------------------------------------------------------------------------------------------------------
create function initiatives_insert_guard() returns trigger language plpgsql as $$
declare
  cap integer;
  used integer;
  day date := (new.created_at at time zone 'Europe/Rome')::date;
begin
  if new.status <> 'DRAFT' or new.version <> 1 then
    raise exception 'initiatives_insert_guard: un''iniziativa nasce DRAFT, alla versione 1';
  end if;
  if new.origin <> 'owner' then
    perform initiatives_lock_caps(new.organization_id);
    cap := initiatives_daily_cap(new.organization_id);
    select count(*) into used from initiatives i
      where i.organization_id = new.organization_id and i.origin <> 'owner' and i.id <> new.id
        and i.created_at >= (day::timestamp at time zone 'Europe/Rome')
        and i.created_at < ((day + 1)::timestamp at time zone 'Europe/Rome');
    if used >= cap then
      raise exception 'initiatives_daily_cap: tetto di % iniziative autonome già raggiunto il % (%)', cap, day, used
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger initiatives_insert_guard before insert on initiatives
  for each row execute function initiatives_insert_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Modifica: versione in fila, campi fissi, transizioni ammesse, contenuto solo prima dell'autorizzazione, requisiti
-- dell'autorizzazione e tetto della ricerca. Nessuna cancellazione.
-- ---------------------------------------------------------------------------------------------------------------
create function initiatives_update_guard() returns trigger language plpgsql as $$
declare
  content_changed boolean;
  cap integer;
  active integer;
begin
  if tg_op = 'DELETE' then
    raise exception 'initiatives_update_guard: un''iniziativa non si cancella: si annulla (CANCELLED) con il motivo';
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.origin <> old.origin or new.kind <> old.kind
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'initiatives_update_guard: azienda, origine, tipo, autore e creazione non cambiano';
  end if;
  if old.status in ('COMPLETED', 'REJECTED', 'CANCELLED') then
    raise exception 'initiatives_update_guard: un''iniziativa in % è finale e non cambia più', old.status;
  end if;
  if new.version <> old.version + 1 then
    raise exception 'initiatives_update_guard: ogni modifica alza la versione di uno (% → %)', old.version, new.version;
  end if;
  content_changed :=
    new.title <> old.title or new.objective <> old.objective or new.responsible_agent_key <> old.responsible_agent_key
    or new.evidence <> old.evidence or new.risks <> old.risks or new.alternatives <> old.alternatives
    or new.max_cost_eur is distinct from old.max_cost_eur or new.deadline is distinct from old.deadline
    or new.environment is distinct from old.environment or new.completion_criterion is distinct from old.completion_criterion
    or new.stop_rule is distinct from old.stop_rule or new.lead_id is distinct from old.lead_id
    or new.opportunity_id is distinct from old.opportunity_id;
  if new.status = old.status then
    if old.status not in ('DRAFT', 'PROPOSED', 'EVALUATING') then
      raise exception 'initiatives_update_guard: il contenuto si modifica solo in DRAFT, PROPOSED o EVALUATING, non in %', old.status
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  -- cambio di stato: solo le transizioni del ciclo, senza toccare il contenuto
  if not (
    (old.status = 'DRAFT' and new.status in ('PROPOSED', 'CANCELLED')) or
    (old.status = 'PROPOSED' and new.status in ('EVALUATING', 'CANCELLED')) or
    (old.status = 'EVALUATING' and new.status in ('AUTHORIZED', 'REJECTED', 'CANCELLED')) or
    (old.status = 'AUTHORIZED' and new.status in ('IN_PROGRESS', 'CANCELLED')) or
    (old.status = 'IN_PROGRESS' and new.status in ('UNDER_REVIEW', 'BLOCKED', 'CANCELLED')) or
    (old.status = 'BLOCKED' and new.status in ('IN_PROGRESS', 'CANCELLED')) or
    (old.status = 'UNDER_REVIEW' and new.status in ('COMPLETED', 'IN_PROGRESS', 'CANCELLED'))
  ) then
    raise exception 'initiatives_update_guard: transizione % → % non ammessa', old.status, new.status using errcode = 'check_violation';
  end if;
  if content_changed then
    raise exception 'initiatives_update_guard: un cambio di stato non cambia il contenuto' using errcode = 'check_violation';
  end if;
  if new.status = 'AUTHORIZED' then
    if jsonb_array_length(new.alternatives) < 3 or new.max_cost_eur is null or new.deadline is null
       or new.deadline < (now() at time zone 'Europe/Rome')::date or new.stop_rule is null
       or new.completion_criterion is null or jsonb_array_length(new.evidence) < 1 then
      raise exception 'initiatives_update_guard: per autorizzare servono tre alternative, costo massimo, scadenza non passata, regola di arresto, criterio di conclusione ed evidenze'
        using errcode = 'check_violation';
    end if;
    if new.kind = 'research' then
      perform initiatives_lock_caps(new.organization_id);
      cap := initiatives_research_cap(new.organization_id);
      select count(*) into active from initiatives i
        where i.organization_id = new.organization_id and i.kind = 'research' and i.id <> new.id
          and i.status in ('AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED');
      if active >= cap then
        raise exception 'initiatives_research_cap: tetto di % iniziative di ricerca contemporanee già raggiunto (%)', cap, active
          using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger initiatives_update_guard before update or delete on initiatives
  for each row execute function initiatives_update_guard();
--> statement-breakpoint

-- Al commit: ogni creazione e ogni cambio di stato hanno la loro riga nella storia, con lo stato di partenza giusto.
create function initiatives_transition_recorded() returns trigger language plpgsql as $$
declare
  previous text := case when tg_op = 'INSERT' then null else old.status end;
begin
  if tg_op = 'UPDATE' and new.status = old.status then
    return null;
  end if;
  if not exists (
    select 1 from initiative_transitions t
    where t.organization_id = new.organization_id and t.initiative_id = new.id and t.version = new.version
      and t.to_status = new.status and t.from_status is not distinct from previous) then
    raise exception 'initiatives_transition_recorded: il cambio di stato % → % (versione %) non ha la sua riga nella storia',
      coalesce(previous, '—'), new.status, new.version using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger initiatives_transition_recorded after insert or update on initiatives
  deferrable initially deferred for each row execute function initiatives_transition_recorded();
--> statement-breakpoint

-- Storia in sola aggiunta: la riga combacia con lo stato e la versione dell'iniziativa appena scritti; la creazione è
-- dell'autore (utente per `owner`, l'agente dell'origine per `ceo` e `rnd`); la chiusura è del revisore.
create function initiative_transitions_guard() returns trigger language plpgsql as $$
declare
  ini initiatives%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'initiative_transitions_guard: la storia delle transizioni non si modifica né si cancella';
  end if;
  select * into ini from initiatives i where i.organization_id = new.organization_id and i.id = new.initiative_id;
  if not found then
    raise exception 'initiative_transitions_guard: iniziativa inesistente' using errcode = 'foreign_key_violation';
  end if;
  if ini.status <> new.to_status or ini.version <> new.version then
    raise exception 'initiative_transitions_guard: la riga non combacia con l''iniziativa (stato %, versione %)', ini.status, ini.version
      using errcode = 'check_violation';
  end if;
  if new.from_status is null then
    if (ini.origin = 'owner' and new.actor_user_id is distinct from ini.created_by)
       or (ini.origin = 'ceo' and new.actor_agent_key is distinct from 'ceo')
       or (ini.origin = 'rnd' and new.actor_agent_key is distinct from 'rnd') then
      raise exception 'initiative_transitions_guard: la creazione è di chi l''ha creata' using errcode = 'check_violation';
    end if;
  end if;
  if new.to_status = 'COMPLETED' and new.actor_user_id is distinct from ini.reviewed_by then
    raise exception 'initiative_transitions_guard: chiude il revisore che firma il consuntivo' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger initiative_transitions_guard before insert or update or delete on initiative_transitions
  for each row execute function initiative_transitions_guard();
