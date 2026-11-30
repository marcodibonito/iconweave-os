-- Migrazione 0061: eventi di dominio per gli aggiornamenti in tempo reale (30/11/2026, Sprint 5, Prompt 1 della puntata 63).
-- Un evento è solo un segnale «qualcosa è cambiato qui»: argomento, tipo ed eventuale identificativo dell'entità, ora.
-- Non porta contenuti (mai testi, nomi, importi, indirizzi): chi lo riceve rilegge i dati dall'API, che resta l'unica
-- fonte.
--
-- 1. `domain_events`: registro in sola aggiunta per azienda, identificativo crescente (identity), argomento in un insieme
--    chiuso (`DOMAIN_EVENT_TOPICS` di `@iconweave/contracts`, una prova li confronta), tipo dell'entità in minuscolo,
--    identificativo dell'entità facoltativo. Nessuna modifica, cancellazione o svuotamento.
-- 2. `domain_event_emit()`: funzione generica dei trigger AFTER INSERT OR UPDATE FOR EACH ROW, con argomento e tipo
--    dell'entità come argomenti del trigger. Scrive la riga nella stessa transazione del cambiamento (ogni strada, API o
--    worker, la produce) e chiama `pg_notify('iconweave_domain_events', <id>)` col solo identificativo: PostgreSQL
--    consegna la notifica solo al commit, quindi un rollback non pubblica nulla. Una modifica che lascia la riga identica
--    (confronto in jsonb, che vale per ogni tipo di colonna) non produce eventi.
--    Lock: l'inserimento prende solo il lock di riga di `domain_events` e il KEY SHARE su `organizations` del controllo
--    della chiave esterna, come ogni altra tabella dell'azienda; non tocca le tabelle sorgenti né i lock consultivi, quindi
--    non aggiunge attese ai guardiani che bloccano righe (`for update`/`for share`). `pg_notify` serializza solo i commit
--    delle transazioni che notificano, il momento più breve possibile.
-- 3. Trigger sulle tabelle a basso volume che interessano al proprietario. Le tabelle a volume alto (movimenti, fatture,
--    rate, scadenze, righe di provvigione) non generano un evento per riga: le copre l'evento dell'esecuzione che le ha
--    scritte (importazione, lettura della posta, sincronizzazione del calendario).
-- Una tabella nuova: 85.

create table domain_events (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references organizations(id),
  topic            text not null,
  entity_type      text not null,
  entity_id        uuid,
  occurred_at      timestamptz not null default now(),
  constraint domain_events_topic_ck check (topic in (
    'approvals', 'reports', 'tasks', 'ledger', 'mail', 'imports', 'calendar', 'notifications', 'comparisons', 'company',
    'initiatives')),
  constraint domain_events_entity_type_ck check (entity_type ~ '^[a-z_]{1,40}$')
);
--> statement-breakpoint
create index domain_events_organization_idx on domain_events (organization_id, id);
--> statement-breakpoint
create trigger domain_events_append_only before update or delete on domain_events
  for each row execute function governance_append_only();
--> statement-breakpoint
create trigger domain_events_no_truncate before truncate on domain_events
  for each statement execute function governance_append_only();
--> statement-breakpoint

create function domain_event_emit() returns trigger language plpgsql as $$
declare
  row_data jsonb;
  event_id bigint;
begin
  if tg_nargs <> 2 then
    raise exception 'domain_event_emit: servono argomento e tipo dell''entità (trigger % su %)', tg_name, tg_table_name;
  end if;
  row_data := to_jsonb(new);
  if tg_op = 'UPDATE' and to_jsonb(old) = row_data then
    return null;
  end if;
  -- `organization_controls` ha l'azienda come chiave e nessun `id`: l'entità resta nulla.
  insert into domain_events (organization_id, topic, entity_type, entity_id)
    values ((row_data ->> 'organization_id')::uuid, tg_argv[0], tg_argv[1], (row_data ->> 'id')::uuid)
    returning id into event_id;
  perform pg_notify('iconweave_domain_events', event_id::text);
  return null;
end $$;
--> statement-breakpoint

create trigger approvals_domain_event after insert or update on approvals
  for each row execute function domain_event_emit('approvals', 'approval');
--> statement-breakpoint
create trigger agent_reports_domain_event after insert or update on agent_reports
  for each row execute function domain_event_emit('reports', 'agent_report');
--> statement-breakpoint
create trigger agent_tasks_domain_event after insert or update on agent_tasks
  for each row execute function domain_event_emit('tasks', 'agent_task');
--> statement-breakpoint
create trigger agent_task_notes_domain_event after insert or update on agent_task_notes
  for each row execute function domain_event_emit('tasks', 'agent_task_note');
--> statement-breakpoint
create trigger agent_task_proposals_domain_event after insert or update on agent_task_proposals
  for each row execute function domain_event_emit('tasks', 'agent_task_proposal');
--> statement-breakpoint
create trigger external_action_ledger_domain_event after insert or update on external_action_ledger
  for each row execute function domain_event_emit('ledger', 'ledger_entry');
--> statement-breakpoint
create trigger invoice_payment_updates_domain_event after insert or update on invoice_payment_updates
  for each row execute function domain_event_emit('ledger', 'invoice_payment_update');
--> statement-breakpoint
create trigger notifications_domain_event after insert or update on notifications
  for each row execute function domain_event_emit('notifications', 'notification');
--> statement-breakpoint
create trigger import_runs_domain_event after insert or update on import_runs
  for each row execute function domain_event_emit('imports', 'import_run');
--> statement-breakpoint
create trigger mail_runs_domain_event after insert or update on mail_runs
  for each row execute function domain_event_emit('mail', 'mail_run');
--> statement-breakpoint
create trigger mail_lead_candidates_domain_event after insert or update on mail_lead_candidates
  for each row execute function domain_event_emit('mail', 'mail_candidate');
--> statement-breakpoint
create trigger outbound_emails_domain_event after insert or update on outbound_emails
  for each row execute function domain_event_emit('mail', 'outbound_email');
--> statement-breakpoint
create trigger calendar_sync_runs_domain_event after insert or update on calendar_sync_runs
  for each row execute function domain_event_emit('calendar', 'calendar_sync_run');
--> statement-breakpoint
create trigger model_comparisons_domain_event after insert or update on model_comparisons
  for each row execute function domain_event_emit('comparisons', 'model_comparison');
--> statement-breakpoint
create trigger model_comparison_items_domain_event after insert or update on model_comparison_items
  for each row execute function domain_event_emit('comparisons', 'model_comparison_item');
--> statement-breakpoint
create trigger organization_controls_domain_event after insert or update on organization_controls
  for each row execute function domain_event_emit('company', 'emergency_stop');
--> statement-breakpoint
create trigger initiatives_domain_event after insert or update on initiatives
  for each row execute function domain_event_emit('initiatives', 'initiative');
--> statement-breakpoint
create trigger initiative_journal_entries_domain_event after insert or update on initiative_journal_entries
  for each row execute function domain_event_emit('initiatives', 'initiative_journal_entry');
