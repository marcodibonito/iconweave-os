-- Migrazione 0085: esecuzioni interrotte dal sonno del computer (23/12/2026, Sprint 6, Prompt 1 della puntata 107;
-- baseline sezioni 13, 22, 23 e 24; regole 1, 3, 4 e 9). Nessuna tabella nuova: 98. Nessun dato riscritto.
--
-- Il worker gira su un portatile che, a batteria, dorme e si sveglia per pochi secondi: una lettura cominciata in un
-- risveglio finiva `TIMEOUT` o `NETWORK`, contava tra i tre tentativi del turno e mandava un avviso falso. Il worker ora sa
-- se il computer ha dormito durante l'esecuzione (`SystemPresence`, regola pura `system-presence-rules` di core): in quel
-- caso un errore passeggero diventa `SYSTEM_SLEPT`, che non conta tra i tentativi, non avvisa e non vale come rifiuto del
-- collegamento. Gli errori certi restano quello che sono.
--
-- 1. Codice nuovo `SYSTEM_SLEPT` nei CHECK dei codici d'esito di `import_runs`, `mail_runs`, `calendar_sync_runs` e
--    `backup_runs` (copia esatta dei CHECK della 0063 più il codice nuovo). Le notifiche non salvano codici d'esito: nessun
--    CHECK da cambiare lì.
-- 2. `backup_runs_scheduled_uq` (una copia e una prova pianificate per giorno) non conta più le esecuzioni chiuse
--    `SYSTEM_SLEPT`: per il backup il turno resta dovuto e il giro dopo accoda un'altra esecuzione per lo stesso giorno.
--    Al più una esecuzione pianificata per giorno che non sia stata interrotta dal sonno, come prima.
alter table import_runs drop constraint import_runs_outcome_code_ck;
--> statement-breakpoint
alter table import_runs add constraint import_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT', 'SERVER_ERROR',
  'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED', 'WORKER_LOST', 'SYSTEM_SLEPT'));
--> statement-breakpoint
alter table mail_runs drop constraint mail_runs_outcome_code_ck;
--> statement-breakpoint
alter table mail_runs add constraint mail_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'MAILBOX_MISMATCH', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
  'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED', 'WORKER_LOST',
  'SYSTEM_SLEPT'));
--> statement-breakpoint
alter table calendar_sync_runs drop constraint calendar_sync_runs_outcome_code_ck;
--> statement-breakpoint
alter table calendar_sync_runs add constraint calendar_sync_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'CALENDAR_NOT_FOUND', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
  'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'UNCERTAIN', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED',
  'WORKER_LOST', 'SYSTEM_SLEPT'));
--> statement-breakpoint
alter table backup_runs drop constraint backup_runs_error_ck;
--> statement-breakpoint
alter table backup_runs add constraint backup_runs_error_ck check (
  (status = 'failed') = (error_code is not null)
  and (error_code is null or error_code in (
    'KEY_MISSING', 'DIR_MISSING', 'COMMAND_MISSING', 'DUMP_FAILED', 'ENCRYPTION_FAILED', 'FILE_MISSING',
    'FILE_TAMPERED', 'KEY_MISMATCH', 'RESTORE_FAILED', 'CHECK_FAILED', 'LEASE_EXPIRED', 'QUEUE_EXPIRED',
    'WORKER_STOPPED', 'WORKER_LOST', 'SYSTEM_SLEPT')));
--> statement-breakpoint
drop index backup_runs_scheduled_uq;
--> statement-breakpoint
create unique index backup_runs_scheduled_uq on backup_runs (organization_id, kind, scheduled_for)
  where origin = 'scheduled' and error_code is distinct from 'SYSTEM_SLEPT';
