-- Migrazione 0074: la chiusura proposta dall'agente (15/12/2026, Prompt 1 della puntata 91; baseline sezioni 6 e 16,
-- puntate 62, 87, 88 e 89; regole 1, 9, 10 e 11). Un aggiornamento completato con i controlli superati può portare una
-- proposta di chiusura (`output.closure`); la decide solo il proprietario. Lo stato della proposta (in attesa, accettata,
-- rimandata, superata) si calcola alla lettura e non si salva: qui stanno solo le due tracce della decisione.
--
-- 1. `agent_task_transitions.closure_report_id`: la proposta accettata, solo sul passaggio a `done` del proprietario
--    (chiave esterna composta con l'azienda). Il guardiano vuole un aggiornamento `<agente>.task_update` completato, con i
--    controlli superati e con la proposta, dello stesso compito. Una chiusura senza proposta resta com'era.
-- 2. `agent_task_notes.declines_closure`: il messaggio del proprietario rimanda la proposta dell'aggiornamento a cui
--    risponde («non ancora»): solo con `reply_to_report_id` ed `expects_answer`, al più uno per proposta, su un
--    aggiornamento che proponeva la chiusura.
-- 3. Battito: il motivo di salto `CLOSURE_PENDING` (una proposta aspetta il proprietario, non si chiede altro).
--
-- Funzioni sostituite, riprese per intero dalla loro ultima definizione, con solo il controllo in più:
-- `agent_task_transitions_guard` (0068) e `agent_task_notes_guard` (0072). Nessuna tabella nuova: 98.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. La proposta accettata
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_transitions
  add column closure_report_id uuid,
  add constraint agent_task_transitions_closure_report_fkey foreign key (organization_id, closure_report_id)
    references agent_reports (organization_id, id),
  -- solo la chiusura del proprietario: né un agente né una delega accettano una proposta (regole 9 e 11)
  add constraint agent_task_transitions_closure_ck check (
    closure_report_id is null or (from_status is not null and to_status = 'done' and actor_user_id is not null));
--> statement-breakpoint
create index agent_task_transitions_closure_idx on agent_task_transitions (organization_id, closure_report_id)
  where closure_report_id is not null;
--> statement-breakpoint

-- La proposta di chiusura di questo compito: aggiornamento completato, controlli superati, `closure` nella risposta.
create function agent_task_closure_proposed(org uuid, task uuid, report uuid) returns boolean language sql stable as $$
  select exists (
    select 1 from agent_reports r
    where r.organization_id = org and r.id = report and r.agent_task_id = task and r.status = 'completed'
      and r.task_key in ('ceo.task_update', 'cfo.task_update', 'cmo.task_update', 'cto.task_update', 'rnd.task_update')
      and (r.output_checks ->> 'passed') is not distinct from 'true'
      and jsonb_typeof(r.output -> 'closure') is not distinct from 'object');
$$;
--> statement-breakpoint

-- Guardiano della 0068, rifatto: in più la proposta accettata alla chiusura.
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
  if new.closure_report_id is not null
     and not agent_task_closure_proposed(new.organization_id, new.agent_task_id, new.closure_report_id) then
    raise exception 'agent_task_transitions_guard: si accetta solo una chiusura proposta da un aggiornamento completato di questo compito, con i controlli superati'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. La proposta rimandata
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_notes
  add column declines_closure boolean not null default false,
  add constraint agent_task_notes_declines_closure_ck check (
    not declines_closure or (reply_to_report_id is not null and expects_answer));
--> statement-breakpoint
create unique index agent_task_notes_declines_closure_uq on agent_task_notes (organization_id, reply_to_report_id)
  where declines_closure;
--> statement-breakpoint

-- Guardiano della 0072, rifatto: in più il messaggio che rimanda una chiusura proposta.
create or replace function agent_task_notes_guard() returns trigger language plpgsql as $$
declare
  task_status text;
  r record;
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
  if new.reply_to_report_id is not null then
    select ar.status, ar.task_key, ar.agent_task_id into r from agent_reports ar
      where ar.organization_id = new.organization_id and ar.id = new.reply_to_report_id;
    if not found then
      raise exception 'agent_task_notes_guard: aggiornamento inesistente in questa azienda' using errcode = 'foreign_key_violation';
    end if;
    if r.status <> 'completed' or r.agent_task_id is distinct from new.agent_task_id
       or r.task_key not in ('ceo.task_update', 'cfo.task_update', 'cmo.task_update', 'cto.task_update', 'rnd.task_update') then
      raise exception 'agent_task_notes_guard: si risponde solo a un aggiornamento completato di questo compito'
        using errcode = 'check_violation';
    end if;
  end if;
  if new.declines_closure and not agent_task_closure_proposed(new.organization_id, new.agent_task_id, new.reply_to_report_id) then
    raise exception 'agent_task_notes_guard: si rimanda solo una chiusura proposta da un aggiornamento completato di questo compito, con i controlli superati'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Salto del battito
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_heartbeat_skips
  drop constraint agent_task_heartbeat_skips_code_ck,
  add constraint agent_task_heartbeat_skips_code_ck check (skip_code is null or skip_code in (
    'EMERGENCY_STOP', 'DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'BUDGET_EXHAUSTED', 'AGENT_BUDGET_REACHED',
    'TASK_BUDGET_REACHED', 'MODEL_NOT_ASSIGNED', 'AGENT_MISSING', 'UPDATE_PENDING', 'CLOSURE_PENDING', 'NOTHING_NEW'));
