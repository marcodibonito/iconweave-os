-- Migrazione 0086: richiesta mai partita (30/12/2026, Sprint 6, Prompt 1 della puntata 112; baseline sezioni 13, 15 e 24;
-- regole 3, 4, 5 e 10). Nessuna tabella nuova: 98. Nessun dato riscritto.
--
-- I fornitori distinguono ora, dalla causa dell'errore di rete, una richiesta che non ha mai lasciato il computer (nome del
-- server non trovato, connessione rifiutata, rete o host irraggiungibile, connessione non stabilita in tempo) da una
-- partita senza risposta: la prima chiude con il codice `NOT_SENT`, certo (regola pura `requestNeverSent` di
-- integrations). Le letture e la sincronizzazione del calendario lo riportano come codice d'esito dell'esecuzione: è un
-- errore passeggero (si riprova come `NETWORK`), neutro per lo stato dei collegamenti.
--
-- 1. Codice nuovo `NOT_SENT` nei CHECK dei codici d'esito di `import_runs`, `mail_runs` e `calendar_sync_runs` (copia
--    esatta dei CHECK della 0085 più il codice nuovo). Il registro delle azioni e le notifiche ammettono già qualunque
--    codice ben formato: nessun CHECK da cambiare lì. Le righe esistenti non cambiano.
alter table import_runs drop constraint import_runs_outcome_code_ck;
--> statement-breakpoint
alter table import_runs add constraint import_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT', 'SERVER_ERROR',
  'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED', 'WORKER_LOST', 'SYSTEM_SLEPT',
  'NOT_SENT'));
--> statement-breakpoint
alter table mail_runs drop constraint mail_runs_outcome_code_ck;
--> statement-breakpoint
alter table mail_runs add constraint mail_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'MAILBOX_MISMATCH', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
  'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED', 'WORKER_LOST',
  'SYSTEM_SLEPT', 'NOT_SENT'));
--> statement-breakpoint
alter table calendar_sync_runs drop constraint calendar_sync_runs_outcome_code_ck;
--> statement-breakpoint
alter table calendar_sync_runs add constraint calendar_sync_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
  'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'CALENDAR_NOT_FOUND', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
  'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'UNCERTAIN', 'ALREADY_RUNNING', 'INTERNAL', 'WORKER_STOPPED',
  'WORKER_LOST', 'SYSTEM_SLEPT', 'NOT_SENT'));
