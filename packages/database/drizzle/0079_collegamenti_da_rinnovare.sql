-- Migrazione 0079: collegamenti da rinnovare (18/12/2026, Prompt 1 della puntata 97; regole 1, 3, 4 e 9). Un servizio che
-- rifiuta le credenziali avvisava a ogni tentativo e la Home non lo diceva. Ora avvisa una volta per serie di rifiuti, e
-- un'altra quando torna a funzionare. Lo stato si calcola alla lettura, non si salva. Nessuna tabella nuova: 98.
--
-- 1. Tipi di avviso `connection_refused` e `connection_restored`, nel gruppo «Errori dei collegamenti» che c'è già: chiavi
--    `connection-refused:<collegamento>:<primo rifiuto della serie>` e `connection-restored:<collegamento>:<lo stesso>`.
-- 2. `notifications.digest_connections`: quanti collegamenti sono da rinnovare nel riepilogo del mattino. Vuoto quando la
--    lettura non è riuscita e per ogni avviso che non è un riepilogo; non cambia dopo l'inserimento (come `digest_signals`).
-- 3. Guardiano all'inserimento: il primo rifiuto esiste nella stessa azienda, nella tabella del suo collegamento.
-- 4. Indice parziale sul registro per le sole operazioni che hanno credenziali proprie: il giro delle notifiche le cerca
--    ogni minuto e il registro cresce con tutte le altre azioni.
--
-- `notifications_kind_ck` e `notifications_key_ck` sono ripresi per intero dalla loro ultima definizione (0077), con i soli
-- tipi nuovi in più. `notifications_guard` (0017) già tiene fissi tipo, chiave e soggetto.

alter table notifications
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold',
    'agent_report_ready', 'agent_report_failed', 'model_override_expiring', 'backup_failed', 'agent_budget_threshold',
    'task_proposal_pending', 'task_closure_pending', 'task_questions_open', 'task_heartbeat_stopped',
    'agent_report_skipped', 'connection_refused', 'connection_restored')),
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
    -- un avviso per serie di rifiuti: il collegamento e il primo rifiuto
    or (kind in ('connection_refused', 'connection_restored') and subject_id is not null
        and key ~ ((case kind when 'connection_refused' then '^connection-refused:' else '^connection-restored:' end)
          || '(calendar|mail|fatture_in_cloud|mail_send|fic_write):' || subject_id::text || '$'))
    or (kind not in ('digest', 'model_budget_threshold', 'agent_budget_threshold', 'task_heartbeat_stopped', 'agent_report_skipped',
                     'connection_refused', 'connection_restored') and subject_id is not null and key = (case kind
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
alter table notifications add column digest_connections integer;
--> statement-breakpoint
alter table notifications add constraint notifications_digest_connections_ck
  check (digest_connections is null or (kind = 'digest' and digest_connections >= 0));
--> statement-breakpoint
create function notifications_digest_connections_guard() returns trigger language plpgsql as $$
begin
  if new.digest_connections is distinct from old.digest_connections then
    raise exception 'notifications_guard: tipo, chiave e conteggi di un avviso non cambiano';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_digest_connections_guard before update on notifications
  for each row execute function notifications_digest_connections_guard();
--> statement-breakpoint

-- Si controlla solo ciò che non cambia tra la lettura del giro e l'inserimento: un'esecuzione o un'azione non riuscita resta
-- tale. Quali codici vogliono dire «credenziali rifiutate» lo decide il codice (contratti), non si ripete qui.
create function notifications_connection_guard() returns trigger language plpgsql as $$
declare
  found_row boolean;
begin
  case split_part(new.key, ':', 2)
    when 'calendar' then
      found_row := exists (select 1 from calendar_sync_runs r
        where r.organization_id = new.organization_id and r.id = new.subject_id and r.status = 'failed');
    when 'mail' then
      found_row := exists (select 1 from mail_runs r
        where r.organization_id = new.organization_id and r.id = new.subject_id and r.status = 'failed');
    when 'fatture_in_cloud' then
      found_row := exists (select 1 from import_runs r
        where r.organization_id = new.organization_id and r.id = new.subject_id and r.status = 'failed' and r.source = 'fatture_in_cloud');
    when 'mail_send' then
      found_row := exists (select 1 from external_action_ledger l
        where l.organization_id = new.organization_id and l.id = new.subject_id and l.status = 'FAILED'
          and l.operation_type = 'mail.message.send');
    when 'fic_write' then
      found_row := exists (select 1 from external_action_ledger l
        where l.organization_id = new.organization_id and l.id = new.subject_id and l.status = 'FAILED'
          and l.operation_type in ('fic.issued_invoice.payment.update', 'fic.received_invoice.payment.update'));
    else
      found_row := false;
  end case;
  if not found_row then
    raise exception 'notifications_connection_guard: l''avviso riguarda un tentativo non riuscito di un collegamento di questa azienda'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_connection_guard before insert on notifications
  for each row when (new.kind in ('connection_refused', 'connection_restored'))
  execute function notifications_connection_guard();
--> statement-breakpoint
create index external_action_ledger_connection_idx on external_action_ledger (organization_id, operation_type)
  where operation_type in ('mail.message.send', 'fic.issued_invoice.payment.update', 'fic.received_invoice.payment.update');
