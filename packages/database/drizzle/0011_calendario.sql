-- Calendario delle scadenze (Sprint 3, passo 8): prima scrittura su un servizio esterno, sempre tramite il Tool
-- Gateway e il registro delle azioni (`external_action_ledger`).
-- 1. `calendar_sync_runs`: registro delle sincronizzazioni dallo scadenzario al calendario dedicato, una riga per
--    esecuzione (a richiesta, pianificata, dopo un'importazione, ripresa dopo il tetto di scritture). Una sola in corso
--    per azienda. Stessa impostazione di `mail_runs`: nasce in coda, transizioni imposte, nessuna cancellazione.
-- 2. `calendar_event_links`: stato per scadenza del suo evento. Identificativo deterministico dell'evento, ultimo
--    stato scritto con esito certo (presente o annullato, con l'impronta del contenuto), azione in volo (azione logica
--    del ledger) e ultima azione, eventuale modifica manuale ripristinata, errore. Il collegamento non si cancella.
-- 3. `deadlines.calendar_event_ref` (mai usata, sempre vuota) è sostituita da `calendar_event_links`: una sola fonte
--    per il collegamento scadenza ↔ evento. Se contenesse dati la migrazione si ferma.
-- 4. `deadlines` riceve l'unicità `(organization_id, id)` per le chiavi esterne composte.
-- Compatibile con i dati presenti: tabelle nuove; una colonna vuota tolta; un vincolo di unicità che l'identificativo
-- (chiave primaria) già garantisce.

do $$
begin
  if exists (select 1 from deadlines where calendar_event_ref is not null) then
    raise exception '0011_calendario: deadlines.calendar_event_ref contiene dati, migrazione fermata';
  end if;
end $$;

alter table deadlines drop column calendar_event_ref;
alter table deadlines add constraint deadlines_organization_id_id_uq unique (organization_id, id);

create table calendar_sync_runs (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null references organizations(id),
  trigger                  text not null,
  -- proprietario che l'ha chiesta; null per pianificazione, importazione e ripresa
  requested_by             uuid,
  status                   text not null default 'queued',
  outcome_code             text,
  -- codice della regola del Governor, quando ha negato (anche a metà, per esempio l'arresto di emergenza)
  rule_code                text,
  message                  text,
  requested_at             timestamptz not null default now(),
  started_at               timestamptz,
  finished_at              timestamptz,
  heartbeat_at             timestamptz,
  executor                 text,
  deadlines_examined       integer not null default 0,
  events_created           integer not null default 0,
  events_updated           integer not null default 0,
  events_cancelled         integer not null default 0,
  events_unchanged         integer not null default 0,
  manual_changes_restored  integer not null default 0,
  actions_reconciled       integer not null default 0,
  actions_uncertain        integer not null default 0,
  write_errors             integer not null default 0,
  -- scritture rimandate alla prossima esecuzione (tetto per esecuzione raggiunto)
  writes_deferred          integer not null default 0,
  warnings                 jsonb not null default '[]'::jsonb,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint calendar_sync_runs_trigger_ck check (trigger in ('manual', 'schedule', 'import', 'resume')),
  constraint calendar_sync_runs_status_ck check (status in ('queued', 'running', 'completed', 'failed', 'skipped')),
  constraint calendar_sync_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
    'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'CALENDAR_NOT_FOUND', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
    'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'UNCERTAIN', 'ALREADY_RUNNING', 'INTERNAL')),
  constraint calendar_sync_runs_requested_by_ck check (
    (trigger = 'manual' and requested_by is not null) or (trigger <> 'manual' and requested_by is null)),
  constraint calendar_sync_runs_requested_by_fkey
    foreign key (organization_id, requested_by) references users (organization_id, id),
  constraint calendar_sync_runs_finished_ck check ((status in ('completed', 'failed', 'skipped')) = (finished_at is not null)),
  constraint calendar_sync_runs_started_ck check (status not in ('running', 'completed') or started_at is not null),
  constraint calendar_sync_runs_outcome_ck check (
    (status in ('failed', 'skipped') and outcome_code is not null and btrim(coalesce(message, '')) <> '') or
    (status not in ('failed', 'skipped') and outcome_code is null and rule_code is null)),
  constraint calendar_sync_runs_counts_ck check (
    deadlines_examined >= 0 and events_created >= 0 and events_updated >= 0 and events_cancelled >= 0 and
    events_unchanged >= 0 and manual_changes_restored >= 0 and actions_reconciled >= 0 and actions_uncertain >= 0 and
    write_errors >= 0 and writes_deferred >= 0),
  constraint calendar_sync_runs_warnings_ck check (jsonb_typeof(warnings) = 'array'),
  constraint calendar_sync_runs_organization_id_id_uq unique (organization_id, id)
);
create unique index calendar_sync_runs_one_running_uq on calendar_sync_runs (organization_id) where status = 'running';
create index calendar_sync_runs_recent_idx on calendar_sync_runs (organization_id, requested_at desc);

create function calendar_sync_runs_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'queued' or new.started_at is not null or new.finished_at is not null then
    raise exception 'calendar_sync_runs_insert_guard: una sincronizzazione nasce in coda, senza inizio né fine';
  end if;
  return new;
end $$;

create trigger calendar_sync_runs_insert_guard before insert on calendar_sync_runs
  for each row execute function calendar_sync_runs_insert_guard();

-- Transizioni ammesse: queued → running | failed | skipped; running → running | completed | failed.
-- completed, failed e skipped sono finali. L'identità dell'esecuzione non cambia.
create function calendar_sync_runs_transition() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.trigger <> old.trigger
     or new.requested_by is distinct from old.requested_by or new.requested_at <> old.requested_at
     or new.created_at <> old.created_at then
    raise exception 'calendar_sync_runs_transition: l''identità dell''esecuzione non cambia';
  end if;
  if not (
    (old.status = 'queued' and new.status in ('running', 'failed', 'skipped')) or
    (old.status = 'running' and new.status in ('running', 'completed', 'failed'))
  ) then
    raise exception 'calendar_sync_runs_transition: transizione % → % non ammessa', old.status, new.status;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger calendar_sync_runs_transition before update on calendar_sync_runs
  for each row execute function calendar_sync_runs_transition();

create trigger calendar_sync_runs_no_delete before delete on calendar_sync_runs
  for each row execute function governance_append_only();

create table calendar_event_links (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  deadline_id         uuid not null,
  -- identificativo dell'evento sul calendario dedicato, derivato dalla scadenza (base32hex, da 5 a 1024 caratteri)
  event_id            text not null,
  -- pending: da scrivere o in corso; synced: allineato; restored: allineato dopo il ripristino di una modifica
  -- manuale; uncertain: l'ultima scrittura ha esito incerto (UNKNOWN), nessun'altra scrittura finché non si chiarisce;
  -- error: l'ultima scrittura è fallita con certezza o l'identificativo è occupato da un altro evento
  status              text not null default 'pending',
  -- ultimo stato scritto con esito certo: present (evento attivo) o absent (evento annullato); null se mai scritto
  event_state         text,
  -- impronta del contenuto scritto (o dello stato annullato)
  written_fingerprint text,
  written_at          timestamptz,
  -- numero dell'ultima azione logica preparata: ogni nuova scrittura usa il successivo
  action_seq          integer not null default 0,
  -- azione logica del ledger in volo o in attesa di riconciliazione; vuota quando l'esito è definitivo
  pending_action_id   text,
  pending_since       timestamptz,
  last_ledger_id      uuid,
  last_run_id         uuid,
  manual_change_kind  text,
  manual_change_at    timestamptz,
  error_code          text,
  error_message       text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint calendar_event_links_deadline_uq unique (organization_id, deadline_id),
  constraint calendar_event_links_event_uq unique (organization_id, event_id),
  constraint calendar_event_links_organization_id_id_uq unique (organization_id, id),
  constraint calendar_event_links_deadline_id_fkey
    foreign key (organization_id, deadline_id) references deadlines (organization_id, id),
  constraint calendar_event_links_last_ledger_id_fkey
    foreign key (organization_id, last_ledger_id) references external_action_ledger (organization_id, id),
  constraint calendar_event_links_last_run_id_fkey
    foreign key (organization_id, last_run_id) references calendar_sync_runs (organization_id, id),
  constraint calendar_event_links_event_id_ck check (event_id ~ '^[a-v0-9]+$' and char_length(event_id) between 5 and 1024),
  constraint calendar_event_links_status_ck check (status in ('pending', 'synced', 'restored', 'uncertain', 'error')),
  constraint calendar_event_links_event_state_ck check (event_state is null or event_state in ('present', 'absent')),
  constraint calendar_event_links_written_ck check (
    (event_state is null) = (written_fingerprint is null) and (event_state is null) = (written_at is null)),
  constraint calendar_event_links_fingerprint_ck check (written_fingerprint is null or written_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint calendar_event_links_seq_ck check (action_seq >= 0),
  constraint calendar_event_links_pending_ck check (
    (pending_action_id is null) = (pending_since is null) and
    (pending_action_id is null or pending_action_id ~ '^[A-Za-z0-9._:-]{1,200}$')),
  -- allineato ⇒ scritto almeno una volta e niente in volo; incerto ⇒ l'azione incerta è registrata
  constraint calendar_event_links_synced_ck check (
    status not in ('synced', 'restored') or (event_state is not null and pending_action_id is null)),
  constraint calendar_event_links_uncertain_ck check (status <> 'uncertain' or pending_action_id is not null),
  constraint calendar_event_links_error_ck check ((status = 'error') = (error_code is not null)),
  constraint calendar_event_links_error_text_ck check (
    (error_code is null or error_code ~ '^[A-Z_]{1,40}$') and (error_message is null or char_length(error_message) <= 500)),
  constraint calendar_event_links_manual_ck check (
    (manual_change_kind is null) = (manual_change_at is null) and
    (manual_change_kind is null or manual_change_kind in ('moved', 'modified', 'deleted', 'reappeared'))),
  constraint calendar_event_links_restored_ck check (status <> 'restored' or manual_change_kind is not null)
);
create index calendar_event_links_status_idx on calendar_event_links (organization_id, status);

-- Scadenza ed evento di un collegamento non cambiano mai; il numero delle azioni non torna indietro.
create function calendar_event_links_guard() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.deadline_id <> old.deadline_id
     or new.event_id <> old.event_id or new.created_at <> old.created_at then
    raise exception 'calendar_event_links_guard: scadenza ed evento del collegamento non cambiano';
  end if;
  if new.action_seq < old.action_seq then
    raise exception 'calendar_event_links_guard: il numero delle azioni non torna indietro';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger calendar_event_links_guard before update on calendar_event_links
  for each row execute function calendar_event_links_guard();

create trigger calendar_event_links_no_delete before delete on calendar_event_links
  for each row execute function governance_append_only();
