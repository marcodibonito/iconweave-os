-- Tetto giornaliero delle richieste di consenso presentate al proprietario (regola 6 di CLAUDE.md; baseline v3.2,
-- «Vincoli iniziali proposti»: cinque decisioni ordinarie al giorno, valore proposto e non approvato). Una richiesta
-- di consenso (PENDING) nasce presentata, se il tetto del giorno lo permette, oppure in coda; dalla coda la presenta il
-- controllo periodico del worker nei giorni successivi, in ordine di arrivo, o il proprietario quando sceglie di
-- guardarla subito. Una richiesta in coda resta PENDING: non è approvata, non scade e non si decide finché non è
-- presentata. Le regole le applica il codice (Governor puro e motore delle approvazioni); qui stanno quelle che
-- proteggono i dati comunque: si presenta una volta sola e solo da PENDING, non si torna in coda, una decisione solo su
-- una richiesta presentata, il tetto del giorno (dalla policy, 5 se non indicato) non si supera nemmeno in corsa.
-- Nessuna tabella nuova. Le richieste esistenti si considerano presentate quando sono nate, entro il tetto.

alter table approvals
  -- istante in cui la richiesta è arrivata davanti al proprietario; null = in coda (ordine di arrivo: requested_at)
  add column presented_at timestamptz,
  -- come è arrivata: entro il tetto del giorno, urgente (fuori dal tetto), guardata prima dal proprietario
  add column presentation text;
--> statement-breakpoint

-- Le righe esistenti: presentate alla nascita, entro il tetto. Il trigger delle transizioni vieterebbe la modifica
-- (non è una transizione): lo si sospende solo per questo aggiornamento, nella stessa migrazione.
alter table approvals disable trigger approvals_transition;
--> statement-breakpoint
update approvals set presented_at = requested_at, presentation = 'cap';
--> statement-breakpoint
alter table approvals enable trigger approvals_transition;
--> statement-breakpoint

alter table approvals
  add constraint approvals_presentation_ck check (presentation is null or presentation in ('cap', 'urgent', 'owner_early')),
  add constraint approvals_presented_pair_ck check ((presented_at is null) = (presentation is null)),
  add constraint approvals_presented_after_request_ck check (presented_at is null or presented_at >= requested_at),
  -- in coda solo una richiesta in attesa: una decisione (e ogni stato che ne segue) solo su una richiesta presentata
  add constraint approvals_decided_presented_ck check (status = 'PENDING' or presented_at is not null);
--> statement-breakpoint

-- Il tetto nella policy, se indicato, è un intero da 1 a 50 (come lo valida il Governor). Le versioni salvate prima non
-- lo indicano e restano valide: vale il valore proposto.
alter table policy_versions
  add constraint policy_versions_daily_decision_cap_ck check (
    document -> 'limits' -> 'dailyDecisionCap' is null or (
      jsonb_typeof(document -> 'limits' -> 'dailyDecisionCap') = 'number' and
      (document -> 'limits' ->> 'dailyDecisionCap')::numeric between 1 and 50 and
      (document -> 'limits' ->> 'dailyDecisionCap')::numeric = trunc((document -> 'limits' ->> 'dailyDecisionCap')::numeric)));
--> statement-breakpoint

-- Coda: richieste in attesa non ancora presentate, in ordine di arrivo. Conteggio del giorno: presentate entro il tetto.
create index approvals_queue_idx on approvals (organization_id, requested_at, id)
  where status = 'PENDING' and presented_at is null;
--> statement-breakpoint
create index approvals_presented_cap_idx on approvals (organization_id, presented_at)
  where presentation = 'cap';
--> statement-breakpoint

-- Tetto in uso per l'azienda: quello della versione più recente della policy se è un intero da 1 a 50, altrimenti il
-- valore proposto (PROPOSED_DAILY_DECISION_CAP del Governor, una prova li confronta).
create function approvals_daily_decision_cap(p_org uuid) returns integer language plpgsql stable as $$
declare
  raw jsonb;
begin
  select p.document -> 'limits' -> 'dailyDecisionCap' into raw from policy_versions p
    where p.organization_id = p_org order by p.version desc limit 1;
  if raw is not null and jsonb_typeof(raw) = 'number' and raw::numeric = trunc(raw::numeric)
     and raw::numeric between 1 and 50 then
    return raw::integer;
  end if;
  return 5;
end $$;
--> statement-breakpoint

-- Una presentazione entro il tetto (`cap`) non supera il tetto del giorno di Roma in cui avviene. Il lock consultivo è
-- lo stesso del motore delle approvazioni (`iconweave:approval-presentation:<azienda>`): due presentazioni in corsa si
-- mettono in fila anche se una strada lo dimenticasse.
create function approvals_check_daily_cap(p_org uuid, p_id uuid, p_at timestamptz) returns void language plpgsql as $$
declare
  cap integer;
  used integer;
  day date := (p_at at time zone 'Europe/Rome')::date;
begin
  perform pg_advisory_xact_lock(hashtextextended('iconweave:approval-presentation:' || p_org::text, 0));
  cap := approvals_daily_decision_cap(p_org);
  select count(*) into used from approvals a
    where a.organization_id = p_org and a.presentation = 'cap' and a.id <> p_id
      and a.presented_at >= (day::timestamp at time zone 'Europe/Rome')
      and a.presented_at < ((day + 1)::timestamp at time zone 'Europe/Rome');
  if used >= cap then
    raise exception 'approvals_daily_cap: tetto di % richieste presentate già raggiunto il %', cap, day
      using errcode = 'check_violation';
  end if;
end $$;
--> statement-breakpoint

create or replace function approvals_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'PENDING' or new.version <> 1 then
    raise exception 'approvals_insert_guard: una richiesta di consenso nasce PENDING, alla versione 1';
  end if;
  -- si nasce in coda, entro il tetto o urgenti: «guardata prima» è solo una scelta successiva del proprietario
  if new.presentation = 'owner_early' then
    raise exception 'approvals_insert_guard: una richiesta non nasce già guardata dal proprietario';
  end if;
  if new.presentation = 'cap' then
    perform approvals_check_daily_cap(new.organization_id, new.id, new.presented_at);
  end if;
  return new;
end $$;
--> statement-breakpoint

-- Transizioni ammesse (sezione 12), e nessun'altra:
--   PENDING → APPROVED | REJECTED (solo se presentata)
--   APPROVED → CONSUMED | EXPIRED | REVOKED
--   PENDING in coda → PENDING presentata (una volta sola, mai di ritorno in coda)
-- REJECTED, EXPIRED, REVOKED e CONSUMED sono finali. Ogni cambio di stato alza la versione di uno. La presentazione no:
-- non cambia né il contenuto né lo stato su cui il proprietario decide (impronta e versione restano quelle che ha letto),
-- e da sola nella modifica.
-- Il contenuto della richiesta non cambia mai; la decisione non cambia dopo essere stata presa; la presentazione non
-- cambia dopo essere avvenuta. CONSUMED solo con la riga di ledger che porta questo consenso.
create or replace function approvals_transition() returns trigger language plpgsql as $$
declare
  presenting boolean := old.presented_at is null and new.presented_at is not null;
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
  if old.presented_at is not null and (
       new.presented_at is distinct from old.presented_at or new.presentation is distinct from old.presentation) then
    raise exception 'approvals_transition: la presentazione non cambia e una richiesta presentata non torna in coda';
  end if;
  if presenting then
    -- solo la presentazione, da sola: la richiesta resta in attesa
    if old.status <> 'PENDING' or new.status <> 'PENDING' then
      raise exception 'approvals_transition: si presenta solo una richiesta in attesa, senza deciderla insieme';
    end if;
    if new.version <> old.version then
      raise exception 'approvals_transition: la presentazione non cambia la versione';
    end if;
    if new.presentation = 'cap' then
      perform approvals_check_daily_cap(new.organization_id, new.id, new.presented_at);
    end if;
    new.updated_at := now();
    return new;
  elsif not (
    (old.status = 'PENDING' and new.status in ('APPROVED', 'REJECTED')) or
    (old.status = 'APPROVED' and new.status in ('CONSUMED', 'EXPIRED', 'REVOKED'))
  ) then
    raise exception 'approvals_transition: transizione % → % non ammessa', old.status, new.status;
  end if;
  if old.status = 'PENDING' and new.status in ('APPROVED', 'REJECTED') and old.presented_at is null then
    raise exception 'approvals_transition: una richiesta in coda non si decide finché non è presentata';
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
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Audit: la presentazione dalla coda (del sistema, entro il tetto) o guardata prima (del proprietario)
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
    'agent_report_verdict', 'manual_baseline_changed')),
  -- «guardata prima» è del proprietario; dalla coda entro il tetto (o urgente) è del sistema
  add constraint audit_events_approval_presented_ck check (
    kind <> 'approval_presented' or (
      details ->> 'presentation' in ('cap', 'urgent', 'owner_early') and
      (actor_kind = 'owner') = (details ->> 'presentation' = 'owner_early') and
      actor_kind in ('owner', 'system')));
