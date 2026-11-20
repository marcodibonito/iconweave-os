-- Migrazione 0034: il PDF dell'offerta allegato all'email (20/11/2026, puntata 40, Sprint 3).
--
-- L'email di una versione dell'offerta (origine `proposal`, migrazione 0030) parte con il PDF dell'offerta, generato
-- dal codice e coperto dallo stesso consenso L2: il payload dell'azione `mail.message.send` dichiara l'allegato (nome,
-- tipo, dimensione, impronta SHA-256; mai i byte) e i byte stanno qui, salvati una volta sola nella transazione che crea
-- l'email e la richiesta di consenso. Prima dell'invio il codice rilegge il file e ne ricalcola impronta e dimensione.
--
-- 1. `outbound_email_attachments`: sola aggiunta (nessuna modifica, nessuna cancellazione); al più un allegato per
--    email, solo PDF (anche nei primi byte), nome del file sicuro, dimensione e impronta verificate sui byte
--    (`octet_length`, `encode(sha256(content), 'hex')`); ammesso solo per un'email d'offerta creata nella stessa
--    transazione (`created_at = now()`), con il consenso ancora in attesa e l'allegato uguale a quello del payload.
-- 2. La guardia d'inserimento delle email (0016) ammette nel payload la chiave `attachments` solo per l'origine
--    `proposal`, dove è obbligatoria (esattamente un allegato); per le altre origini il payload resta di quattro chiavi.
-- 3. A fine transazione un'email d'offerta ha esattamente il suo allegato (vincolo differito). Le email d'offerta
--    create prima di questa migrazione restano senza allegato: nessuna riga esistente cambia.
-- Una tabella nuova: 57 ⇒ 58.

create table outbound_email_attachments (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  outbound_email_id  uuid not null,
  filename           text not null,
  content_type       text not null,
  size_bytes         integer not null,
  sha256             text not null,
  content            bytea not null,
  created_at         timestamptz not null default now(),
  constraint outbound_email_attachments_organization_id_id_uq unique (id, organization_id),
  constraint outbound_email_attachments_email_fkey foreign key (organization_id, outbound_email_id)
    references outbound_emails (organization_id, id),
  constraint outbound_email_attachments_email_uq unique (outbound_email_id),
  constraint outbound_email_attachments_content_type_ck check (content_type = 'application/pdf'),
  constraint outbound_email_attachments_filename_ck check (
    char_length(filename) <= 80 and filename ~ '^[a-z0-9]+(-[a-z0-9]+)*\.pdf$'),
  constraint outbound_email_attachments_size_ck check (size_bytes between 1 and 2097152 and size_bytes = octet_length(content)),
  constraint outbound_email_attachments_sha256_ck check (sha256 ~ '^[0-9a-f]{64}$' and sha256 = encode(sha256(content), 'hex')),
  constraint outbound_email_attachments_pdf_ck check (substring(content from 1 for 5) = '\x255044462d'::bytea)
);
--> statement-breakpoint

-- Dopo l'inserimento (i vincoli di colonna parlano prima): email della stessa azienda, d'offerta, creata in questa
-- transazione, con il consenso in attesa e il payload che dichiara esattamente questo allegato (nome, tipo, dimensione,
-- impronta).
create function outbound_email_attachments_insert_guard() returns trigger language plpgsql as $$
declare
  e record;
begin
  select o.origin, o.created_at, ap.status as approval_status, ap.payload into e
    from outbound_emails o
    join approvals ap on ap.organization_id = o.organization_id and ap.id = o.approval_id
    where o.organization_id = new.organization_id and o.id = new.outbound_email_id
    for share of o;
  if not found then
    raise exception 'outbound_email_attachments_insert_guard: email inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if e.origin <> 'proposal' then
    raise exception 'outbound_email_attachments_insert_guard: solo l''email di un''offerta porta un allegato' using errcode = 'check_violation';
  end if;
  if e.created_at <> now() then
    raise exception 'outbound_email_attachments_insert_guard: l''allegato si salva solo nella transazione che crea l''email'
      using errcode = 'check_violation';
  end if;
  if e.approval_status <> 'PENDING' then
    raise exception 'outbound_email_attachments_insert_guard: il consenso è %, non PENDING', e.approval_status using errcode = 'check_violation';
  end if;
  if e.payload -> 'attachments' is distinct from jsonb_build_array(jsonb_build_object(
       'filename', new.filename, 'contentType', new.content_type, 'sizeBytes', new.size_bytes, 'sha256', new.sha256)) then
    raise exception 'outbound_email_attachments_insert_guard: l''allegato non è quello dichiarato nel consenso' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger outbound_email_attachments_insert_guard after insert on outbound_email_attachments
  for each row execute function outbound_email_attachments_insert_guard();
--> statement-breakpoint

create function outbound_email_attachments_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'outbound_email_attachments_immutable: un allegato non si cancella';
  end if;
  raise exception 'outbound_email_attachments_immutable: un allegato non cambia (un file diverso è una nuova email e un nuovo consenso)';
end $$;
--> statement-breakpoint
create trigger outbound_email_attachments_immutable before update or delete on outbound_email_attachments
  for each row execute function outbound_email_attachments_immutable();
--> statement-breakpoint

-- La guardia della 0016 con la chiave `attachments`: obbligatoria (un solo allegato) per l'origine `proposal`, vietata
-- per le altre. Il resto è invariato.
create or replace function outbound_emails_insert_guard() returns trigger language plpgsql as $$
declare
  a record;
  registry_address text;
begin
  select ap.status, ap.operation_type, ap.logical_action_id, ap.payload, ap.payload_hash, ag.key as agent_key
    into a
    from approvals ap
    join agents ag on ag.organization_id = ap.organization_id and ag.id = ap.agent_id
    where ap.organization_id = new.organization_id and ap.id = new.approval_id;
  if not found then
    raise exception 'outbound_emails_insert_guard: consenso inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if a.status <> 'PENDING' then
    raise exception 'outbound_emails_insert_guard: il consenso è %, non PENDING', a.status using errcode = 'check_violation';
  end if;
  if a.operation_type <> 'mail.message.send' or a.logical_action_id <> new.logical_action_id or a.agent_key <> new.agent_key
     or a.payload_hash <> new.payload_hash
     or (select count(*) from jsonb_object_keys(a.payload)) <> (case when new.origin = 'proposal' then 5 else 4 end)
     or (new.origin = 'proposal' and (coalesce(jsonb_typeof(a.payload -> 'attachments'), '') <> 'array'
                                      or jsonb_array_length(a.payload -> 'attachments') <> 1))
     or a.payload -> 'to' <> jsonb_build_array(new.recipient)
     or a.payload ->> 'mailbox' is null
     or a.payload ->> 'subject' is distinct from new.subject
     or a.payload ->> 'body' is distinct from new.body then
    raise exception 'outbound_emails_insert_guard: la email non corrisponde al consenso' using errcode = 'check_violation';
  end if;

  if new.counterparty_kind = 'client' then
    select c.email into registry_address from clients c where c.organization_id = new.organization_id and c.id = new.client_id;
  elsif new.counterparty_kind = 'client_contact' then
    select k.email into registry_address from client_contacts k
      where k.organization_id = new.organization_id and k.client_id = new.client_id and k.id = new.client_contact_id;
  elsif new.counterparty_kind = 'lead' then
    select l.email into registry_address from leads l where l.organization_id = new.organization_id and l.id = new.lead_id;
  else
    select s.email into registry_address from suppliers s where s.organization_id = new.organization_id and s.id = new.supplier_id;
  end if;
  if registry_address is null or lower(btrim(registry_address)) <> new.recipient then
    raise exception 'outbound_emails_insert_guard: il destinatario non è l''indirizzo del record in anagrafica'
      using errcode = 'check_violation';
  end if;

  if new.origin = 'payment_reminder' then
    if not exists (
      select 1 from email_templates t
      where t.organization_id = new.organization_id and t.id = new.template_id and t.kind = 'payment_reminder'
        and t.confirmed_at is not null) then
      raise exception 'outbound_emails_insert_guard: il modello del sollecito non è confermato' using errcode = 'check_violation';
    end if;
    -- Lock della riga del cliente: due solleciti in corsa per lo stesso cliente vanno in fila.
    perform 1 from clients c where c.organization_id = new.organization_id and c.id = new.client_id for update;
    if exists (
      select 1 from outbound_emails e
      join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
      where e.organization_id = new.organization_id and e.client_id = new.client_id and e.origin = 'payment_reminder'
        and e.id <> new.id and ap.status = 'PENDING') then
      raise exception 'outbound_emails_pending_reminder: il cliente ha già un sollecito in attesa di consenso'
        using errcode = 'unique_violation', constraint = 'outbound_emails_pending_reminder_uq';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

-- A fine transazione: un'email d'offerta nuova ha esattamente il suo allegato.
create function outbound_emails_attachment_complete() returns trigger language plpgsql as $$
declare
  n integer;
begin
  if new.origin <> 'proposal' then
    return null;
  end if;
  select count(*) into n from outbound_email_attachments x
    where x.organization_id = new.organization_id and x.outbound_email_id = new.id;
  if n <> 1 then
    raise exception 'outbound_emails_attachment_complete: l''email dell''offerta ha % allegati, ne serve uno', n
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger outbound_emails_attachment_complete after insert on outbound_emails
  deferrable initially deferred
  for each row execute function outbound_emails_attachment_complete();
