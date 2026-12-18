-- Migrazione 0077: i rapporti pianificati e la spesa (18/12/2026, Prompt 1 della puntata 95; baseline sezioni 8 e 26,
-- puntate 34, 86 e 94; regole 1, 3, 6 e 9). Prima un rapporto pianificato che non stava nei tetti nasceva lo stesso, veniva
-- negato e avvisava a ogni turno. Ora il turno salta col motivo e avvisa una volta per serie. Nessuna tabella nuova: 98.
--
-- 1. `agent_report_schedule_turns_skip_ck` (ultima definizione nella 0071) ammette quattro motivi in più:
--    `COST_NOT_COMPUTABLE` (il costo massimo della voce non si calcola), `CALL_BUDGET_EXCEEDED` (un solo rapporto supera il
--    tetto per chiamata), `BUDGET_EXHAUSTED` (tetto del mese o del giorno) e `AGENT_BUDGET_TOO_LOW` (il tetto del mese
--    dell'agente, maggiore di zero, è più basso di un solo rapporto).
-- 2. Tipo di avviso `agent_report_skipped`, nel gruppo «Rapporti degli agenti» che c'è già: chiave
--    `report-skip:<primo turno della serie>:<motivo>`, solo per i motivi che toglie solo il proprietario.
-- 3. Guardiano all'inserimento: il turno esiste nella stessa azienda.
--
-- `notifications_kind_ck` e `notifications_key_ck` sono ripresi per intero dalla loro ultima definizione (0075), con il solo
-- tipo nuovo in più. `notifications_guard` (0017) già tiene fissi tipo, chiave e soggetto.

alter table agent_report_schedule_turns
  drop constraint agent_report_schedule_turns_skip_ck,
  add constraint agent_report_schedule_turns_skip_ck check (
    skip_code is null or skip_code in ('BUDGET_NOT_SET', 'EMERGENCY_STOP', 'REPORT_PENDING', 'AGENT_MISSING', 'NOTHING_TO_REVIEW',
                                       'AGENT_BUDGET_REACHED', 'COST_NOT_COMPUTABLE', 'CALL_BUDGET_EXCEEDED', 'BUDGET_EXHAUSTED',
                                       'AGENT_BUDGET_TOO_LOW'));
--> statement-breakpoint
alter table notifications
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold',
    'agent_report_ready', 'agent_report_failed', 'model_override_expiring', 'backup_failed', 'agent_budget_threshold',
    'task_proposal_pending', 'task_closure_pending', 'task_questions_open', 'task_heartbeat_stopped',
    'agent_report_skipped')),
  drop constraint notifications_key_ck,
  add constraint notifications_key_ck check (
    (kind = 'digest' and subject_id is null and key ~ '^digest:[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (kind = 'model_budget_threshold' and subject_id is not null and budget_month is not null and budget_threshold is not null
        and key = 'model-budget:' || budget_month || ':' || budget_threshold::text || ':' || subject_id::text)
    or (kind = 'agent_budget_threshold' and subject_id is not null and budget_month is not null and budget_threshold is not null
        and budget_agent_key is not null
        and key = 'agent-budget:' || budget_month || ':' || budget_agent_key || ':' || budget_threshold::text || ':' || subject_id::text)
    -- un avviso per episodio: la riga del salto e da quando vale il suo motivo
    or (kind = 'task_heartbeat_stopped' and subject_id is not null
        and key ~ ('^task-heartbeat:' || subject_id::text || ':[0-9]{1,15}$'))
    -- un avviso per serie: il primo turno saltato e il motivo, tra quelli che toglie solo il proprietario
    or (kind = 'agent_report_skipped' and subject_id is not null
        and key ~ ('^report-skip:' || subject_id::text
          || ':(BUDGET_NOT_SET|AGENT_MISSING|COST_NOT_COMPUTABLE|CALL_BUDGET_EXCEEDED|AGENT_BUDGET_TOO_LOW)$'))
    or (kind not in ('digest', 'model_budget_threshold', 'agent_budget_threshold', 'task_heartbeat_stopped', 'agent_report_skipped') and subject_id is not null and key = (case kind
      when 'approval_pending' then 'approval'
      when 'action_uncertain' then 'uncertain'
      when 'action_uncertain_24h' then 'uncertain-24h'
      when 'import_failed' then 'import-failed'
      when 'mail_failed' then 'mail-failed'
      when 'calendar_failed' then 'calendar-failed'
      when 'emergency_stop_activated' then 'emergency-stop'
      when 'emergency_stop_released' then 'emergency-stop'
      when 'test' then 'test'
      when 'agent_report_ready' then 'agent-report'
      when 'agent_report_failed' then 'agent-report'
      when 'model_override_expiring' then 'model-override-expiring'
      when 'backup_failed' then 'backup-failed'
      when 'task_proposal_pending' then 'task-proposal'
      when 'task_closure_pending' then 'task-closure'
      when 'task_questions_open' then 'task-questions'
    end) || ':' || subject_id::text));
--> statement-breakpoint

-- Si controlla solo ciò che non cambia tra la lettura del giro e l'inserimento: i turni non si cancellano, ma il giro dei
-- rapporti può riscrivere il motivo o creare il rapporto proprio in quel momento. L'avviso allora nasce e il giro dopo lo
-- supera, invece di far fallire l'intero giro delle notifiche. Il motivo lo limita già `notifications_key_ck`.
create function notifications_report_skip_guard() returns trigger language plpgsql as $$
begin
  if not exists (
       select 1 from agent_report_schedule_turns t
       where t.organization_id = new.organization_id and t.id = new.subject_id) then
    raise exception 'notifications_report_skip_guard: l''avviso riguarda un turno di un rapporto pianificato di questa azienda'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_report_skip_guard before insert on notifications
  for each row when (new.kind = 'agent_report_skipped')
  execute function notifications_report_skip_guard();
