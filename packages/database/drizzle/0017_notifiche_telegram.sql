-- Notifiche Telegram al proprietario (puntata 22, 16/11/2026). Telegram notifica e basta: nessun messaggio ricevuto
-- entra nel database (il bot non legge nulla). Quattro tabelle, nessuna cancellazione, nessun testo del dominio:
-- 1. `notification_settings`: preferenze del proprietario per azienda (gruppi accesi, silenzio notturno, ora del
--    riepilogo, in minuti dalla mezzanotte di Roma), con la versione per il compare-and-set. Nessuna riga ⇒ valori
--    predefiniti (versione 0).
-- 2. `notification_channel`: ciò che il worker ha dichiarato (configurato o no, link presente o no, da riconfigurare,
--    ultimo invio riuscito), mai token né conversazione.
-- 3. `notification_messages`: un invio, che raggruppa più avvisi; azione logica `notification:<id>` del `notifier`,
--    collegata alla riga del registro delle azioni. Il testo non si salva: si ricostruisce dagli avvisi raggruppati e
--    dalla base del link (il registro ne conserva il payload, che contiene solo frasi fisse e numeri).
-- 4. `notifications`: gli avvisi, uno per chiave e per azienda («mai due volte per la stessa cosa»), con lo stato.
--    Il riepilogo conserva solo i suoi quattro conteggi.
-- Nessuna riga esistente viene modificata o cancellata.

-- ---------------------------------------------------------------------------------------------------------------
-- Preferenze
-- ---------------------------------------------------------------------------------------------------------------
create table notification_settings (
  organization_id     uuid primary key references organizations(id),
  approvals_enabled   boolean not null,
  uncertain_enabled   boolean not null,
  failures_enabled    boolean not null,
  digest_enabled      boolean not null,
  quiet_start_minute  smallint not null,
  quiet_end_minute    smallint not null,
  digest_minute       smallint not null,
  version             integer not null,
  updated_by          uuid not null,
  updated_at          timestamptz not null default now(),
  constraint notification_settings_updated_by_fkey foreign key (organization_id, updated_by) references users (organization_id, id),
  constraint notification_settings_minutes_ck check (
    quiet_start_minute between 0 and 1439 and quiet_end_minute between 0 and 1439 and digest_minute between 0 and 1439),
  -- il riepilogo non cade mai nel silenzio notturno [inizio, fine), anche a cavallo della mezzanotte
  constraint notification_settings_digest_ck check (
    quiet_start_minute = quiet_end_minute
    or (quiet_start_minute < quiet_end_minute and not (digest_minute >= quiet_start_minute and digest_minute < quiet_end_minute))
    or (quiet_start_minute > quiet_end_minute and not (digest_minute >= quiet_start_minute or digest_minute < quiet_end_minute))),
  constraint notification_settings_version_ck check (version >= 1)
);
--> statement-breakpoint

-- Versioni in fila: la prima è 1, ogni modifica è la precedente + 1 (il compare-and-set lo fa l'API).
create function notification_settings_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'notification_settings_guard: le preferenze non si cancellano';
  end if;
  if tg_op = 'INSERT' then
    if new.version <> 1 then
      raise exception 'notification_settings_guard: la prima versione è 1, non %', new.version using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.organization_id <> old.organization_id then
    raise exception 'notification_settings_guard: l''azienda non cambia';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'notification_settings_guard: la versione nuova è %, non %', old.version + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notification_settings_guard before insert or update or delete on notification_settings
  for each row execute function notification_settings_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Stato del collegamento dichiarato dal worker
-- ---------------------------------------------------------------------------------------------------------------
create table notification_channel (
  organization_id  uuid primary key references organizations(id),
  configured       boolean not null,
  link_configured  boolean not null,
  declared_at      timestamptz not null,
  -- prima volta in cui il worker si è dichiarato configurato: errori e arresti precedenti non si avvisano
  active_since     timestamptz,
  reconfigure_code text,
  reconfigure_at   timestamptz,
  last_sent_at     timestamptz,
  constraint notification_channel_active_ck check (not configured or active_since is not null),
  constraint notification_channel_reconfigure_ck check ((reconfigure_code is null) = (reconfigure_at is null)),
  constraint notification_channel_code_ck check (reconfigure_code is null or reconfigure_code ~ '^[A-Z][A-Z0-9_]{0,59}$')
);
--> statement-breakpoint

create function notification_channel_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'notification_channel_guard: lo stato del collegamento non si cancella';
  end if;
  if new.organization_id <> old.organization_id then
    raise exception 'notification_channel_guard: l''azienda non cambia';
  end if;
  if old.active_since is not null and new.active_since is distinct from old.active_since then
    raise exception 'notification_channel_guard: la prima attivazione non cambia';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notification_channel_guard before update or delete on notification_channel
  for each row execute function notification_channel_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Messaggi (invii)
-- ---------------------------------------------------------------------------------------------------------------
create table notification_messages (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id),
  logical_action_id text not null,
  status            text not null default 'sending',
  -- base del link usata nel testo (PUBLIC_WEB_URL validato); null ⇒ messaggio senza link
  link_base         text,
  ledger_id         uuid,
  error_code        text,
  rule_code         text,
  created_at        timestamptz not null default now(),
  finished_at       timestamptz,
  constraint notification_messages_organization_id_id_uq unique (organization_id, id),
  constraint notification_messages_logical_action_uq unique (organization_id, logical_action_id),
  constraint notification_messages_ledger_id_fkey foreign key (organization_id, ledger_id)
    references external_action_ledger (organization_id, id),
  constraint notification_messages_logical_action_ck check (logical_action_id = 'notification:' || id::text),
  constraint notification_messages_status_ck check (status in ('sending', 'sent', 'uncertain', 'failed', 'not_sent')),
  constraint notification_messages_finished_ck check ((status = 'sending') = (finished_at is null)),
  constraint notification_messages_ledger_ck check (status not in ('sent', 'uncertain') or ledger_id is not null),
  constraint notification_messages_link_ck check (link_base is null or (char_length(link_base) <= 200 and link_base ~
    '^(https://[a-z0-9.-]+(:[0-9]{1,5})?|http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?)(/[A-Za-z0-9/_.-]*)?$')),
  constraint notification_messages_codes_ck check (
    (error_code is null or error_code ~ '^[A-Z][A-Z0-9_]{0,59}$') and (rule_code is null or rule_code ~ '^[A-Z][A-Z0-9_]{0,59}$'))
);
--> statement-breakpoint
create index notification_messages_status_idx on notification_messages (organization_id, status);
--> statement-breakpoint

-- Nasce `sending`; contenuto e azione logica fissi; il registro si collega una volta sola e solo a una riga
-- dell'invio di questa azione logica; transizioni: sending → sent | uncertain | failed | not_sent, uncertain → sent |
-- failed (dopo la riconciliazione del proprietario); gli altri stati sono finali. Nessuna cancellazione.
create function notification_messages_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'notification_messages_guard: un messaggio non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'sending' or new.ledger_id is not null or new.finished_at is not null then
      raise exception 'notification_messages_guard: un messaggio nasce in invio, senza registro' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if (new.id, new.organization_id, new.logical_action_id, new.link_base, new.created_at)
     is distinct from (old.id, old.organization_id, old.logical_action_id, old.link_base, old.created_at) then
    raise exception 'notification_messages_guard: contenuto e azione logica di un messaggio non cambiano';
  end if;
  if old.ledger_id is not null and new.ledger_id is distinct from old.ledger_id then
    raise exception 'notification_messages_guard: la riga del registro non cambia';
  end if;
  if new.ledger_id is not null and old.ledger_id is null and not exists (
    select 1 from external_action_ledger l
    where l.organization_id = new.organization_id and l.id = new.ledger_id
      and l.logical_action_id = new.logical_action_id and l.operation_type = 'telegram.notification.send') then
    raise exception 'notification_messages_guard: la riga del registro non è l''invio di questo messaggio' using errcode = 'check_violation';
  end if;
  if new.status <> old.status and not (
    (old.status = 'sending' and new.status in ('sent', 'uncertain', 'failed', 'not_sent'))
    or (old.status = 'uncertain' and new.status in ('sent', 'failed'))) then
    raise exception 'notification_messages_guard: transizione % → % non ammessa', old.status, new.status using errcode = 'check_violation';
  end if;
  if new.status = old.status and old.status <> 'sending' and (new.error_code, new.rule_code, new.finished_at)
     is distinct from (old.error_code, old.rule_code, old.finished_at) then
    raise exception 'notification_messages_guard: l''esito di un messaggio chiuso non cambia';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notification_messages_guard before insert or update or delete on notification_messages
  for each row execute function notification_messages_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Avvisi
-- ---------------------------------------------------------------------------------------------------------------
create table notifications (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id),
  kind              text not null,
  key               text not null,
  -- consenso, riga del registro, esecuzione o evento dell'audit a cui si riferisce (null per il riepilogo)
  subject_id        uuid,
  status            text not null,
  matured_at        timestamptz not null,
  due_at            timestamptz not null,
  finished_at       timestamptz,
  message_id        uuid,
  attempts          smallint not null default 0,
  blocked_code      text,
  last_error_code   text,
  requested_by      uuid,
  digest_due_today  integer,
  digest_overdue    integer,
  digest_approvals  integer,
  digest_uncertain  integer,
  created_at        timestamptz not null default now(),
  constraint notifications_organization_id_id_uq unique (organization_id, id),
  constraint notifications_key_uq unique (organization_id, key),
  constraint notifications_message_id_fkey foreign key (organization_id, message_id)
    references notification_messages (organization_id, id),
  constraint notifications_requested_by_fkey foreign key (organization_id, requested_by) references users (organization_id, id),
  constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test')),
  constraint notifications_status_ck check (status in ('pending', 'sending', 'sent', 'uncertain', 'failed', 'obsolete', 'skipped')),
  -- la chiave dipende solo dal tipo e dall'identificativo (o dalla data del riepilogo): nessun testo
  constraint notifications_key_ck check (
    (kind = 'digest' and subject_id is null and key ~ '^digest:[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (kind <> 'digest' and subject_id is not null and key = (case kind
      when 'approval_pending' then 'approval'
      when 'action_uncertain' then 'uncertain'
      when 'action_uncertain_24h' then 'uncertain-24h'
      when 'import_failed' then 'import-failed'
      when 'mail_failed' then 'mail-failed'
      when 'calendar_failed' then 'calendar-failed'
      when 'emergency_stop_activated' then 'emergency-stop'
      when 'emergency_stop_released' then 'emergency-stop'
      when 'test' then 'test'
    end) || ':' || subject_id::text)),
  constraint notifications_digest_ck check (
    (kind = 'digest') = (digest_due_today is not null and digest_overdue is not null and digest_approvals is not null
                         and digest_uncertain is not null)
    and (kind = 'digest' or (digest_due_today is null and digest_overdue is null and digest_approvals is null and digest_uncertain is null))
    and coalesce(least(digest_due_today, digest_overdue, digest_approvals, digest_uncertain), 0) >= 0),
  constraint notifications_test_ck check ((kind = 'test') = (requested_by is not null)),
  constraint notifications_attempts_ck check (attempts between 0 and 10),
  constraint notifications_finished_ck check ((status in ('pending', 'sending')) = (finished_at is null)),
  constraint notifications_message_ck check (status not in ('sending', 'sent', 'uncertain') or message_id is not null),
  constraint notifications_due_ck check (due_at >= matured_at),
  constraint notifications_codes_ck check (
    (blocked_code is null or blocked_code ~ '^[A-Z][A-Z0-9_]{0,59}$')
    and (last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{0,59}$'))
);
--> statement-breakpoint
create index notifications_status_idx on notifications (organization_id, status, due_at);
--> statement-breakpoint
create index notifications_created_idx on notifications (organization_id, created_at desc, id);
--> statement-breakpoint
create index notifications_message_idx on notifications (organization_id, message_id);
--> statement-breakpoint

-- Nasce `pending` (o `skipped`, tipo spento) senza messaggio; tipo, chiave, riferimento, maturazione, autore e
-- conteggi non cambiano; transizioni: pending → sending | obsolete, sending → sent | uncertain | failed | pending
-- (ripresa dopo un errore transitorio, o invio negato), uncertain → sent | failed; gli altri stati sono finali. Un
-- avviso entra in invio solo in un messaggio in invio della stessa azienda. Nessuna cancellazione.
create function notifications_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'notifications_guard: un avviso non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('pending', 'skipped') or new.message_id is not null or new.attempts <> 0 then
      raise exception 'notifications_guard: un avviso nasce in attesa (o spento), senza messaggio' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if (new.id, new.organization_id, new.kind, new.key, new.subject_id, new.matured_at, new.requested_by, new.created_at,
      new.digest_due_today, new.digest_overdue, new.digest_approvals, new.digest_uncertain)
     is distinct from (old.id, old.organization_id, old.kind, old.key, old.subject_id, old.matured_at, old.requested_by,
      old.created_at, old.digest_due_today, old.digest_overdue, old.digest_approvals, old.digest_uncertain) then
    raise exception 'notifications_guard: tipo, chiave e conteggi di un avviso non cambiano';
  end if;
  if new.status <> old.status and not (
    (old.status = 'pending' and new.status in ('sending', 'obsolete'))
    or (old.status = 'sending' and new.status in ('sent', 'uncertain', 'failed', 'pending'))
    or (old.status = 'uncertain' and new.status in ('sent', 'failed'))) then
    raise exception 'notifications_guard: transizione % → % non ammessa', old.status, new.status using errcode = 'check_violation';
  end if;
  if new.status = old.status and old.status not in ('pending', 'sending') then
    raise exception 'notifications_guard: un avviso chiuso non cambia';
  end if;
  if new.attempts < old.attempts then
    raise exception 'notifications_guard: i tentativi non diminuiscono';
  end if;
  if new.status = 'sending' and old.status <> 'sending' and not exists (
    select 1 from notification_messages m
    where m.organization_id = new.organization_id and m.id = new.message_id and m.status = 'sending') then
    raise exception 'notifications_guard: un avviso entra solo in un messaggio in invio' using errcode = 'check_violation';
  end if;
  if new.status = old.status and new.message_id is distinct from old.message_id then
    raise exception 'notifications_guard: il messaggio cambia solo entrando in invio';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_guard before insert or update or delete on notifications
  for each row execute function notifications_guard();
