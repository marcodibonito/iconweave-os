-- Migrazione 0075: avvisi Telegram dei compiti degli agenti (15/12/2026, Prompt 1 della puntata 92; baseline sezioni 6 e
-- 22, puntate 62, 87, 88 e 91; regole 3, 8 e 11). Un avviso quando un compito aspetta il proprietario; Telegram notifica e
-- basta, con testi fissi e soli conteggi. Nessuna tabella nuova: 98.
--
-- 1. `notification_settings.agent_tasks_enabled`: il gruppo «Compiti degli agenti», acceso per difetto e spegnibile.
-- 2. Quattro tipi, ognuno con la sua chiave unica per azienda: `task_proposal_pending` (`task-proposal:<compito>`),
--    `task_closure_pending` (`task-closure:<aggiornamento>`), `task_questions_open` (`task-questions:<primo
--    aggiornamento del giro>`), `task_heartbeat_stopped` (`task-heartbeat:<salto>:<da quando, in millisecondi>`: la riga
--    del salto è una sola per compito e si riscrive, quindi l'episodio lo distingue l'istante).
-- 3. Guardiano all'inserimento: il soggetto esiste nella stessa azienda ed è del tipo giusto.
--
-- `notifications_kind_ck` e `notifications_key_ck` sono ripresi per intero dalla loro ultima definizione (0071), con i
-- soli tipi nuovi in più. `notifications_guard` (0017) già tiene fissi tipo, chiave e soggetto.

alter table notification_settings add column agent_tasks_enabled boolean not null default true;
--> statement-breakpoint
alter table notifications
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold',
    'agent_report_ready', 'agent_report_failed', 'model_override_expiring', 'backup_failed', 'agent_budget_threshold',
    'task_proposal_pending', 'task_closure_pending', 'task_questions_open', 'task_heartbeat_stopped')),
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
    or (kind not in ('digest', 'model_budget_threshold', 'agent_budget_threshold', 'task_heartbeat_stopped') and subject_id is not null and key = (case kind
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

-- Il soggetto esiste nella stessa azienda ed è del tipo giusto. Si controllano solo fatti che non cambiano tra la lettura
-- del giro e l'inserimento: se il proprietario decide proprio in quel momento, l'avviso nasce e il giro dopo lo supera,
-- invece di far fallire l'intero giro (e con esso gli altri avvisi). Perciò una proposta si riconosce dall'origine (un
-- compito d'origine `ceo` nasce sempre `proposed`) e un salto riscritto nel frattempo può solo essere più recente.
create function notifications_agent_task_guard() returns trigger language plpgsql as $$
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
            and s.skip_code in ('DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'AGENT_MISSING', 'MODEL_NOT_ASSIGNED', 'TASK_BUDGET_REACHED')))) then
      raise exception 'notifications_agent_task_guard: l''avviso riguarda un battito fermo di questa azienda, per un motivo che toglie solo il proprietario'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_agent_task_guard before insert on notifications
  for each row when (new.kind in ('task_proposal_pending', 'task_closure_pending', 'task_questions_open', 'task_heartbeat_stopped'))
  execute function notifications_agent_task_guard();
