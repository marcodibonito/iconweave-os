-- Migrazione 0024: tetto di spesa delle chiamate ai modelli (scheda D06, opzione B, 18/11/2026). Nessuna chiamata a un
-- modello parte senza un tetto deciso dal proprietario; prima di ogni chiamata si prenota il costo massimo possibile.
--
-- 1. `model_budget_versions`: il tetto, in sola aggiunta, a versioni in fila (1, 2, 3…) imposte dal trigger: tetto
--    mensile, giornaliero e per chiamata in euro (esatti, > 0, giorno ≤ mese, chiamata ≤ giorno), soglie di allarme
--    (interi 1–99 crescenti, al più quattro; il 100% è il blocco), cambio USD→EUR dichiarato (> 0), motivo obbligatorio,
--    autore (utente della stessa azienda). Nessuna modifica, nessuna cancellazione: un tetto nuovo è una versione nuova.
-- 2. `model_calls`: versione del tetto usata (`budget_version_id`), prenotazione in euro (`reserved_eur`, presente dalla
--    nascita della riga `started`, arrotondata al centesimo per eccesso) e costo in euro a chiamata chiusa (`cost_eur`).
--    Le righe precedenti restano senza tetto (nulli). All'inserimento di una riga `started` con prenotazione il
--    trigger, sotto lo stesso lock consultivo per azienda della porta dei modelli, ricontrolla che la versione sia
--    l'ultima e che prenotazione, mese e giorno (Europe/Rome, dall'istante d'inizio) stiano nel tetto: difesa in
--    profondità, la decisione la prende `decideBudget` di @iconweave/core.
-- 3. `audit_events`: tipo `model_budget_changed`, del proprietario, con il motivo.
-- 4. Notifiche: tipo `model_budget_threshold` (gruppo spegnibile «Spesa dei modelli», `model_budget_enabled`), chiave
--    `model-budget:<AAAA-MM>:<soglia>:<versione del tetto>`, numeri salvati con l'avviso e immutabili.
-- Una tabella nuova: 48.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Versioni del tetto
-- ---------------------------------------------------------------------------------------------------------------

-- Soglie di allarme: interi da 1 a 99, strettamente crescenti, al più quattro (come `alertThresholdsValid`).
create function model_budget_thresholds_valid(thresholds smallint[]) returns boolean language sql immutable as $$
  select thresholds is not null
    and coalesce(array_ndims(thresholds), 1) = 1
    and coalesce(cardinality(thresholds), 0) <= 4
    and not exists (
      select 1 from unnest(thresholds) with ordinality as t(value, position)
      where t.value is null or t.value < 1 or t.value > 99
         or (t.position > 1 and t.value <= thresholds[t.position - 1]))
$$;
--> statement-breakpoint

create table model_budget_versions (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  version             integer not null,
  monthly_limit_eur   numeric(12, 2) not null,
  daily_limit_eur     numeric(12, 2) not null,
  per_call_limit_eur  numeric(12, 2) not null,
  alert_thresholds    smallint[] not null,
  -- euro per un dollaro, dichiarato dal proprietario (le voci in dollari si convertono con questo)
  usd_eur_rate        numeric(9, 6) not null,
  reason              text not null,
  created_by          uuid not null,
  created_at          timestamptz not null default now(),
  constraint model_budget_versions_organization_id_id_uq unique (organization_id, id),
  constraint model_budget_versions_version_uq unique (organization_id, version),
  constraint model_budget_versions_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint model_budget_versions_version_ck check (version >= 1),
  constraint model_budget_versions_limits_ck check (
    monthly_limit_eur > 0 and daily_limit_eur > 0 and per_call_limit_eur > 0
    and monthly_limit_eur <= 1000000 and daily_limit_eur <= monthly_limit_eur and per_call_limit_eur <= daily_limit_eur),
  constraint model_budget_versions_rate_ck check (usd_eur_rate > 0),
  constraint model_budget_versions_thresholds_ck check (model_budget_thresholds_valid(alert_thresholds)),
  constraint model_budget_versions_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 2000)
);
--> statement-breakpoint

-- Sola aggiunta: nessuna modifica né cancellazione; la versione nuova è l'ultima + 1 (la prima è 1).
create function model_budget_versions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'model_budget_versions_guard: una versione del tetto non si modifica né si cancella';
  end if;
  select coalesce(max(version), 0) into latest from model_budget_versions where organization_id = new.organization_id;
  if new.version <> latest + 1 then
    raise exception 'model_budget_versions_guard: la versione nuova è %, non %', latest + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_budget_versions_guard before insert or update or delete on model_budget_versions
  for each row execute function model_budget_versions_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Prenotazione e costo in euro sulle chiamate
-- ---------------------------------------------------------------------------------------------------------------
alter table model_calls
  add column budget_version_id uuid,
  add column reserved_eur numeric(14, 4),
  add column cost_eur numeric(14, 4),
  add constraint model_calls_budget_version_id_fkey
    foreign key (organization_id, budget_version_id) references model_budget_versions (organization_id, id),
  -- prenotazione: solo con la versione del tetto, mai negativa, al centesimo, mai su una riga negata
  add constraint model_calls_reserved_ck check (
    (reserved_eur is null or (budget_version_id is not null and reserved_eur >= 0 and reserved_eur = round(reserved_eur, 2)))
    and (status <> 'denied' or reserved_eur is null)),
  -- costo in euro: presente esattamente sulle chiamate chiuse che avevano una prenotazione; mai negativo
  add constraint model_calls_cost_eur_ck check (
    (cost_eur is not null) = (status in ('completed', 'refused', 'failed') and reserved_eur is not null)
    and coalesce(cost_eur, 0) >= 0);
--> statement-breakpoint
create index model_calls_budget_open_idx on model_calls (organization_id, started_at) where status = 'started';
--> statement-breakpoint

-- Inserimento di una chiamata che parte con prenotazione: versione = l'ultima dell'azienda; prenotazione entro il tetto
-- per chiamata; impegnato del mese e del giorno di Roma dell'istante d'inizio (costo delle chiamate chiuse, prenotazione
-- di quelle ancora `started`) più la prenotazione entro i tetti. Lo stesso lock consultivo della porta dei modelli
-- serializza le prenotazioni concorrenti. Una prenotazione zero (voci a prezzo zero) non consuma e passa.
create function model_calls_budget_guard() returns trigger language plpgsql as $$
declare
  budget model_budget_versions%rowtype;
  local_start timestamp;
  month_start timestamptz;
  month_end timestamptz;
  day_start timestamptz;
  day_end timestamptz;
  month_used numeric;
  day_used numeric;
begin
  if tg_op = 'INSERT' then
    if new.status = 'started' and (new.reserved_eur is null or new.budget_version_id is null) then
      raise exception 'model_calls_budget_guard: una chiamata parte solo con la prenotazione sul tetto di spesa' using errcode = 'check_violation';
    end if;
    if new.cost_eur is not null then
      raise exception 'model_calls_budget_guard: una chiamata nasce senza costo in euro' using errcode = 'check_violation';
    end if;
    if new.status <> 'started' or new.reserved_eur = 0 then
      return new;
    end if;
    perform pg_advisory_xact_lock(hashtext('iconweave:model-budget:' || new.organization_id::text));
    select * into budget from model_budget_versions
      where organization_id = new.organization_id order by version desc limit 1;
    if budget.id is null or budget.id <> new.budget_version_id then
      raise exception 'model_calls_budget_guard: la prenotazione non usa il tetto in vigore' using errcode = 'check_violation';
    end if;
    if new.reserved_eur > budget.per_call_limit_eur then
      raise exception 'model_calls_budget_guard: prenotazione oltre il tetto per chiamata' using errcode = 'check_violation';
    end if;
    local_start := new.started_at at time zone 'Europe/Rome';
    month_start := date_trunc('month', local_start) at time zone 'Europe/Rome';
    month_end := (date_trunc('month', local_start) + interval '1 month') at time zone 'Europe/Rome';
    day_start := date_trunc('day', local_start) at time zone 'Europe/Rome';
    day_end := (date_trunc('day', local_start) + interval '1 day') at time zone 'Europe/Rome';
    select coalesce(sum(case when status = 'started' then coalesce(reserved_eur, 0) else coalesce(cost_eur, 0) end), 0)
      into month_used
      from model_calls
      where organization_id = new.organization_id and started_at >= month_start and started_at < month_end;
    select coalesce(sum(case when status = 'started' then coalesce(reserved_eur, 0) else coalesce(cost_eur, 0) end), 0)
      into day_used
      from model_calls
      where organization_id = new.organization_id and started_at >= day_start and started_at < day_end;
    if month_used + new.reserved_eur > budget.monthly_limit_eur then
      raise exception 'model_calls_budget_guard: prenotazione oltre il tetto del mese' using errcode = 'check_violation';
    end if;
    if day_used + new.reserved_eur > budget.daily_limit_eur then
      raise exception 'model_calls_budget_guard: prenotazione oltre il tetto del giorno' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  -- Chiusura: versione e prenotazione non cambiano; il costo in euro si scrive una volta sola, alla chiusura.
  if new.budget_version_id is distinct from old.budget_version_id or new.reserved_eur is distinct from old.reserved_eur then
    raise exception 'model_calls_budget_guard: versione del tetto e prenotazione non cambiano';
  end if;
  if old.cost_eur is not null and new.cost_eur is distinct from old.cost_eur then
    raise exception 'model_calls_budget_guard: il costo in euro non cambia';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_calls_budget_guard before insert or update on model_calls
  for each row execute function model_calls_budget_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Audit: il tetto è un atto del proprietario, con il motivo
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued',
    'reconciliation_requested', 'reconciliation_manual',
    'model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked',
    'model_budget_changed')),
  add constraint audit_events_model_budget_ck check (
    kind <> 'model_budget_changed' or (actor_kind = 'owner' and btrim(coalesce(reason, '')) <> ''));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Notifiche: avvisi di soglia della spesa dei modelli
-- ---------------------------------------------------------------------------------------------------------------
alter table notification_settings add column model_budget_enabled boolean not null default true;
--> statement-breakpoint

alter table notifications
  add column budget_month text,
  add column budget_threshold smallint,
  add column budget_committed_eur numeric(14, 4),
  add column budget_limit_eur numeric(12, 2),
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold')),
  drop constraint notifications_key_ck,
  add constraint notifications_key_ck check (
    (kind = 'digest' and subject_id is null and key ~ '^digest:[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (kind = 'model_budget_threshold' and subject_id is not null and budget_month is not null and budget_threshold is not null
        and key = 'model-budget:' || budget_month || ':' || budget_threshold::text || ':' || subject_id::text)
    or (kind not in ('digest', 'model_budget_threshold') and subject_id is not null and key = (case kind
      when 'approval_pending' then 'approval'
      when 'action_uncertain' then 'uncertain'
      when 'action_uncertain_24h' then 'uncertain-24h'
      when 'import_failed' then 'import-failed'
      when 'mail_failed' then 'mail-failed'
      when 'calendar_failed' then 'calendar-failed'
      when 'emergency_stop_activated' then 'emergency-stop'
      when 'emergency_stop_released' then 'emergency-stop'
      when 'test' then 'test'
    end) || ':' || subject_id::text)),
  -- i numeri della spesa ci sono tutti e soli sugli avvisi di soglia; il soggetto è una versione del tetto
  add constraint notifications_budget_ck check (
    (kind = 'model_budget_threshold') = (budget_month is not null and budget_threshold is not null
                                         and budget_committed_eur is not null and budget_limit_eur is not null)
    and (kind = 'model_budget_threshold' or (budget_month is null and budget_threshold is null
                                             and budget_committed_eur is null and budget_limit_eur is null))
    and (budget_month is null or budget_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
    and (budget_threshold is null or budget_threshold between 1 and 100)
    and coalesce(budget_committed_eur, 0) >= 0 and coalesce(budget_limit_eur, 1) > 0);
--> statement-breakpoint

create function notifications_budget_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.kind = 'model_budget_threshold' and not exists (
         select 1 from model_budget_versions v where v.organization_id = new.organization_id and v.id = new.subject_id) then
      raise exception 'notifications_budget_guard: l''avviso di soglia riguarda una versione del tetto di questa azienda' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if (new.budget_month, new.budget_threshold, new.budget_committed_eur, new.budget_limit_eur)
     is distinct from (old.budget_month, old.budget_threshold, old.budget_committed_eur, old.budget_limit_eur) then
    raise exception 'notifications_guard: tipo, chiave e conteggi di un avviso non cambiano';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_budget_guard before insert or update on notifications
  for each row execute function notifications_budget_guard();
