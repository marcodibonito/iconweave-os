-- Migrazione 0076: i motivi della spesa nei salti del battito (16/12/2026, Prompt 1 della puntata 94; baseline sezioni 6 e
-- 26, puntate 62, 86 e 92; regole 1, 3, 6 e 9). Prima `BUDGET_EXHAUSTED` copriva cinque rifiuti diversi del tetto di
-- spesa, e tre non si sciolgono da soli. Nessuna tabella nuova: 98.
--
-- 1. `agent_task_heartbeat_skips_code_ck` ammette tre motivi in più: `COST_NOT_COMPUTABLE` (il costo massimo della voce
--    non si calcola), `CALL_BUDGET_EXCEEDED` (un solo aggiornamento supera il tetto per chiamata) e
--    `AGENT_BUDGET_TOO_LOW` (il tetto del mese dell'agente, maggiore di zero, è più basso di un solo aggiornamento).
--    `BUDGET_EXHAUSTED` resta per il mese e il giorno, `AGENT_BUDGET_REACHED` per il tetto consumato o a zero.
-- 2. `notifications_agent_task_guard` è ripreso per intero dalla 0075: i tre motivi nuovi li toglie solo il proprietario,
--    quindi l'avviso del battito fermo può riguardarli.
--
-- Le righe già salvate con `BUDGET_EXHAUSTED` non si toccano: il giro successivo del battito le riscrive col motivo giusto.

alter table agent_task_heartbeat_skips
  drop constraint agent_task_heartbeat_skips_code_ck,
  add constraint agent_task_heartbeat_skips_code_ck check (skip_code is null or skip_code in (
    'EMERGENCY_STOP', 'DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'COST_NOT_COMPUTABLE', 'CALL_BUDGET_EXCEEDED',
    'BUDGET_EXHAUSTED', 'AGENT_BUDGET_TOO_LOW', 'AGENT_BUDGET_REACHED', 'TASK_BUDGET_REACHED', 'MODEL_NOT_ASSIGNED',
    'AGENT_MISSING', 'UPDATE_PENDING', 'CLOSURE_PENDING', 'NOTHING_NEW'));
--> statement-breakpoint
create or replace function notifications_agent_task_guard() returns trigger language plpgsql as $$
declare
  stopped_at numeric;
begin
  if new.kind = 'task_proposal_pending' and not exists (
       select 1 from agent_tasks t
       where t.organization_id = new.organization_id and t.id = new.subject_id and t.origin = 'ceo') then
    raise exception 'notifications_agent_task_guard: l''avviso riguarda un compito proposto di questa azienda'
      using errcode = 'check_violation';
  end if;
  if new.kind in ('task_closure_pending', 'task_questions_open') and not exists (
       select 1 from agent_reports r
       where r.organization_id = new.organization_id and r.id = new.subject_id and r.agent_task_id is not null
         and r.status = 'completed' and (r.output_checks ->> 'passed') is not distinct from 'true'
         and case new.kind
           when 'task_closure_pending' then jsonb_typeof(r.output -> 'closure') is not distinct from 'object'
           else jsonb_typeof(r.output -> 'questions') is not distinct from 'array' and r.output -> 'questions' <> '[]'::jsonb
         end) then
    raise exception 'notifications_agent_task_guard: l''avviso riguarda un aggiornamento completato di questa azienda, con i controlli superati e con la chiusura proposta o le domande'
      using errcode = 'check_violation';
  end if;
  if new.kind = 'task_heartbeat_stopped' then
    -- la forma della chiave la controlla notifications_key_ck, dopo questo trigger: qui una chiave storta è solo rifiutata
    stopped_at := substring(new.key from ':([0-9]{1,15})$')::numeric;
    if not exists (
      select 1 from agent_task_heartbeat_skips s
      where s.organization_id = new.organization_id and s.id = new.subject_id
        and (trunc(extract(epoch from s.since) * 1000) > stopped_at
          or (trunc(extract(epoch from s.since) * 1000) = stopped_at
            and s.skip_code in ('DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'COST_NOT_COMPUTABLE', 'CALL_BUDGET_EXCEEDED',
                'AGENT_BUDGET_TOO_LOW', 'AGENT_MISSING', 'MODEL_NOT_ASSIGNED', 'TASK_BUDGET_REACHED')))) then
      raise exception 'notifications_agent_task_guard: l''avviso riguarda un battito fermo di questa azienda, per un motivo che toglie solo il proprietario'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
