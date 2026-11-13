-- Posta in sola lettura (Sprint 3, passo 7): candidati lead dalla posta in arrivo e F24 del commercialista in bozza.
-- 1. `mail_runs`: registro delle letture della casella, una riga per esecuzione e per scopo (`leads`: lettura
--    commerciale dell'agente `cmo`; `f24`: lettura amministrativa dell'agente `cfo`). Tabella dedicata, non
--    un'estensione di `import_runs`: contatori e finestra sono diversi (istanti, non giorni; cursore per riprendere
--    quando si raggiunge il tetto di messaggi) e così vincoli, trigger e dati di Fatture in Cloud restano intatti.
--    Una sola esecuzione in corso per azienda e scopo.
-- 2. `mail_lead_candidates`: un messaggio che le regole non scartano. Si conserva il minimo: mittente, oggetto, data,
--    identificativi del messaggio e del thread, estratto breve (al massimo 200 caratteri) in testo semplice. Nasce in
--    attesa; il proprietario lo accetta (nasce il lead, collegato qui) o lo scarta. Nessuna cancellazione.
-- 3. `tax_payments`: importo e scadenza diventano facoltativi solo in bozza (un F24 letto dal PDF li ha solo se certi);
--    fuori da `draft` restano obbligatori. Una bozza da email senza impronta (allegato troppo grande o non scaricabile)
--    resta unica per messaggio e nome del file.
-- Compatibile con i dati presenti: tabelle nuove, vincoli di `tax_payments` più larghi per le bozze e uguali per gli
-- altri stati (oggi `due_on` e `amount` sono sempre valorizzati).

create table mail_runs (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id),
  purpose                text not null,
  trigger                text not null,
  -- proprietario che l'ha chiesta; null per la pianificazione giornaliera
  requested_by           uuid,
  status                 text not null default 'queued',
  outcome_code           text,
  -- codice della regola del Governor, quando ha negato
  rule_code              text,
  message                text,
  -- finestra della lettura (istanti): messaggi arrivati da `window_from` a `window_to`
  window_from            timestamptz,
  window_to              timestamptz,
  -- limite superiore usato in questa esecuzione (minore di `window_to` quando riprende un passaggio interrotto)
  scan_before            timestamptz,
  -- tetto di messaggi raggiunto: i messaggi più vecchi di questo istante restano da leggere nella prossima esecuzione
  cursor_before          timestamptz,
  requested_at           timestamptz not null default now(),
  started_at             timestamptz,
  finished_at            timestamptz,
  heartbeat_at           timestamptz,
  executor               text,
  messages_read          integer not null default 0,
  messages_ignored       integer not null default 0,
  messages_already_seen  integer not null default 0,
  candidates_created     integer not null default 0,
  attachments_read       integer not null default 0,
  drafts_created         integer not null default 0,
  drafts_incomplete      integer not null default 0,
  warnings               jsonb not null default '[]'::jsonb,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint mail_runs_purpose_ck check (purpose in ('leads', 'f24')),
  constraint mail_runs_trigger_ck check (trigger in ('manual', 'schedule')),
  constraint mail_runs_status_ck check (status in ('queued', 'running', 'completed', 'failed', 'skipped')),
  constraint mail_runs_outcome_code_ck check (outcome_code is null or outcome_code in (
    'NOT_CONFIGURED', 'DENIED', 'UNAUTHORIZED', 'FORBIDDEN', 'MAILBOX_MISMATCH', 'RATE_LIMITED', 'NETWORK', 'TIMEOUT',
    'SERVER_ERROR', 'RESPONSE_INVALID', 'REQUEST_REJECTED', 'ALREADY_RUNNING', 'INTERNAL')),
  constraint mail_runs_requested_by_ck check (
    (trigger = 'manual' and requested_by is not null) or (trigger = 'schedule' and requested_by is null)),
  constraint mail_runs_requested_by_fkey
    foreign key (organization_id, requested_by) references users (organization_id, id),
  constraint mail_runs_finished_ck check ((status in ('completed', 'failed', 'skipped')) = (finished_at is not null)),
  constraint mail_runs_started_ck check (
    status not in ('running', 'completed') or
    (started_at is not null and window_from is not null and window_to is not null and scan_before is not null)),
  constraint mail_runs_outcome_ck check (
    (status in ('failed', 'skipped') and outcome_code is not null and btrim(coalesce(message, '')) <> '') or
    (status not in ('failed', 'skipped') and outcome_code is null and rule_code is null)),
  constraint mail_runs_counts_ck check (
    messages_read >= 0 and messages_ignored >= 0 and messages_already_seen >= 0 and candidates_created >= 0 and
    attachments_read >= 0 and drafts_created >= 0 and drafts_incomplete >= 0),
  constraint mail_runs_warnings_ck check (jsonb_typeof(warnings) = 'array'),
  constraint mail_runs_window_ck check (
    (window_from is null or window_to is null or window_from <= window_to) and
    (scan_before is null or (window_from is not null and window_to is not null and
      scan_before > window_from and scan_before <= window_to)) and
    (cursor_before is null or (window_from is not null and scan_before is not null and
      cursor_before >= window_from and cursor_before <= scan_before))),
  constraint mail_runs_organization_id_id_uq unique (organization_id, id)
);
create unique index mail_runs_one_running_uq on mail_runs (organization_id, purpose) where status = 'running';
create index mail_runs_recent_idx on mail_runs (organization_id, requested_at desc);

create function mail_runs_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'queued' or new.started_at is not null or new.finished_at is not null then
    raise exception 'mail_runs_insert_guard: una lettura della posta nasce in coda, senza inizio né fine';
  end if;
  return new;
end $$;

create trigger mail_runs_insert_guard before insert on mail_runs
  for each row execute function mail_runs_insert_guard();

-- Transizioni ammesse: queued → running | failed | skipped; running → running | completed | failed.
-- completed, failed e skipped sono finali. L'identità dell'esecuzione non cambia.
create function mail_runs_transition() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.purpose <> old.purpose
     or new.trigger <> old.trigger or new.requested_by is distinct from old.requested_by
     or new.requested_at <> old.requested_at or new.created_at <> old.created_at then
    raise exception 'mail_runs_transition: l''identità dell''esecuzione non cambia';
  end if;
  if not (
    (old.status = 'queued' and new.status in ('running', 'failed', 'skipped')) or
    (old.status = 'running' and new.status in ('running', 'completed', 'failed'))
  ) then
    raise exception 'mail_runs_transition: transizione % → % non ammessa', old.status, new.status;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger mail_runs_transition before update on mail_runs
  for each row execute function mail_runs_transition();

create trigger mail_runs_no_delete before delete on mail_runs
  for each row execute function governance_append_only();

create table mail_lead_candidates (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  -- esecuzione che l'ha trovato
  run_id           uuid not null,
  -- identificativi di Gmail: il rimando al messaggio (il corpo non si conserva)
  message_id       text not null,
  thread_id        text not null,
  sender_name      text,
  sender_address   text not null,
  subject          text,
  received_at      timestamptz not null,
  -- estratto breve, testo semplice, ripulito dai caratteri di controllo
  excerpt          text,
  status           text not null default 'pending',
  discarded_reason text,
  decided_by       uuid,
  decided_at       timestamptz,
  lead_id          uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint mail_lead_candidates_status_ck check (status in ('pending', 'accepted', 'discarded')),
  constraint mail_lead_candidates_message_uq unique (organization_id, message_id),
  constraint mail_lead_candidates_organization_id_id_uq unique (organization_id, id),
  constraint mail_lead_candidates_run_id_fkey
    foreign key (organization_id, run_id) references mail_runs (organization_id, id),
  constraint mail_lead_candidates_decided_by_fkey
    foreign key (organization_id, decided_by) references users (organization_id, id),
  constraint mail_lead_candidates_lead_id_fkey
    foreign key (organization_id, lead_id) references leads (organization_id, id),
  constraint mail_lead_candidates_ids_ck check (
    message_id ~ '^[A-Za-z0-9_-]{1,64}$' and thread_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- testi brevi e senza caratteri di controllo: si mostrano, non si interpretano
  constraint mail_lead_candidates_text_ck check (
    char_length(sender_address) between 3 and 320 and sender_address !~ '[[:cntrl:][:space:]]' and
    (sender_name is null or (char_length(sender_name) <= 200 and sender_name !~ '[[:cntrl:]]')) and
    (subject is null or (char_length(subject) <= 300 and subject !~ '[[:cntrl:]]')) and
    (excerpt is null or (char_length(excerpt) <= 200 and excerpt !~ '[[:cntrl:]]')) and
    (discarded_reason is null or char_length(discarded_reason) <= 500)),
  -- in attesa: nessuna decisione; accettato: il lead e chi ha deciso; scartato: chi ha deciso, nessun lead
  constraint mail_lead_candidates_decision_ck check (
    (status = 'pending' and decided_by is null and decided_at is null and lead_id is null and discarded_reason is null) or
    (status = 'accepted' and decided_by is not null and decided_at is not null and lead_id is not null
      and discarded_reason is null) or
    (status = 'discarded' and decided_by is not null and decided_at is not null and lead_id is null))
);
create unique index mail_lead_candidates_lead_uq on mail_lead_candidates (organization_id, lead_id)
  where lead_id is not null;
create index mail_lead_candidates_status_idx on mail_lead_candidates (organization_id, status, received_at desc);

create function mail_lead_candidates_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'pending' then
    raise exception 'mail_lead_candidates_insert_guard: un candidato nasce in attesa';
  end if;
  return new;
end $$;

create trigger mail_lead_candidates_insert_guard before insert on mail_lead_candidates
  for each row execute function mail_lead_candidates_insert_guard();

-- Un candidato cambia solo con la decisione del proprietario (pending → accepted | discarded), una volta; i dati del
-- messaggio non cambiano mai.
create function mail_lead_candidates_transition() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.run_id <> old.run_id
     or new.message_id <> old.message_id or new.thread_id <> old.thread_id
     or new.sender_name is distinct from old.sender_name or new.sender_address <> old.sender_address
     or new.subject is distinct from old.subject or new.received_at <> old.received_at
     or new.excerpt is distinct from old.excerpt or new.created_at <> old.created_at then
    raise exception 'mail_lead_candidates_transition: i dati del messaggio non cambiano';
  end if;
  if not (old.status = 'pending' and new.status in ('accepted', 'discarded')) then
    raise exception 'mail_lead_candidates_transition: transizione % → % non ammessa', old.status, new.status;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger mail_lead_candidates_transition before update on mail_lead_candidates
  for each row execute function mail_lead_candidates_transition();

create trigger mail_lead_candidates_no_delete before delete on mail_lead_candidates
  for each row execute function governance_append_only();

-- F24: importo e scadenza facoltativi solo in bozza.
alter table tax_payments alter column due_on drop not null;
alter table tax_payments alter column amount drop not null;
alter table tax_payments add constraint tax_payments_complete_ck
  check (status = 'draft' or (due_on is not null and amount is not null));
-- Bozza da email senza impronta del PDF: una sola per messaggio e nome del file.
create unique index tax_payments_email_document_uq on tax_payments (organization_id, source_ref, document_ref)
  where source = 'email' and document_checksum is null;
