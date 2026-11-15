-- Invio di email con il consenso del proprietario (puntata 21, 15/11/2026): il primo caso reale di azione L2.
-- Una email in uscita nasce dalla scheda di un cliente, di un referente, di un lead o di un fornitore (`manual`, agente
-- `cmo`) oppure come sollecito di pagamento da un modello (`payment_reminder`, agente `cfo`). Nasce insieme alla sua
-- richiesta di consenso (`approvals`, operazione `mail.message.send`) nella stessa transazione e ne copia il contenuto:
-- destinatario, oggetto e testo coincidono con il payload approvato (controllato qui). Lo stato non si salva: si
-- ricava dal consenso e dalla riga del registro collegati.
--
-- Vincoli che proteggono i dati comunque (le regole stanno nel codice puro):
-- 1. `outbound_emails`: contenuto immutabile, nessuna cancellazione; destinatario in minuscolo e senza spazi, uguale
--    all'indirizzo attuale del record indicato (chiavi esterne composte nella stessa azienda); payload del consenso
--    uguale al contenuto; un solo sollecito in attesa di consenso per cliente (lock della riga del cliente).
-- 2. `outbound_email_items`: le rate coperte da un sollecito, scritte solo nella transazione di creazione (numero e
--    totale dichiarati dalla email, controllati alla fine della transazione), della stessa azienda e dello stesso
--    cliente, immutabili.
-- 3. `email_templates`: versioni del modello del sollecito in sola aggiunta; una versione si conferma una volta sola
--    e il suo testo non cambia.
--
-- Sulle tabelle esistenti si aggiungono solo due vincoli di unicità (servono alle chiavi esterne composte): nessuna
-- riga esistente viene modificata o cancellata.

alter table client_contacts add constraint client_contacts_organization_id_client_id_id_uq unique (organization_id, client_id, id);
--> statement-breakpoint
alter table invoice_payments add constraint invoice_payments_organization_id_invoice_id_id_uq unique (organization_id, invoice_id, id);
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Modello del sollecito
-- ---------------------------------------------------------------------------------------------------------------
create table email_templates (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  kind             text not null,
  version          integer not null,
  subject          text not null,
  body             text not null,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  confirmed_by     uuid,
  confirmed_at     timestamptz,
  constraint email_templates_organization_id_id_uq unique (id, organization_id),
  constraint email_templates_version_uq unique (organization_id, kind, version),
  constraint email_templates_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint email_templates_confirmed_by_fkey foreign key (organization_id, confirmed_by) references users (organization_id, id),
  constraint email_templates_kind_ck check (kind in ('payment_reminder')),
  constraint email_templates_version_ck check (version >= 1),
  constraint email_templates_subject_ck check (btrim(subject) <> '' and char_length(subject) <= 250 and subject !~ '[\r\n]'),
  constraint email_templates_body_ck check (btrim(body) <> '' and char_length(body) <= 20000),
  constraint email_templates_confirmed_ck check ((confirmed_by is null) = (confirmed_at is null)),
  constraint email_templates_confirmed_after_ck check (confirmed_at is null or confirmed_at >= created_at)
);
--> statement-breakpoint

-- Versioni in fila: la nuova è la successiva dell'ultima (il vincolo di unicità ferma due versioni uguali in corsa).
create function email_templates_insert_guard() returns trigger language plpgsql as $$
declare
  last_version integer;
begin
  select coalesce(max(t.version), 0) into last_version from email_templates t
    where t.organization_id = new.organization_id and t.kind = new.kind;
  if new.version <> last_version + 1 then
    raise exception 'email_templates_insert_guard: la versione nuova è %, non %', last_version + 1, new.version
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger email_templates_insert_guard before insert on email_templates
  for each row execute function email_templates_insert_guard();
--> statement-breakpoint

-- Testo immutabile; l'unico cambiamento ammesso è la conferma, una volta sola.
create function email_templates_update_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.organization_id, new.kind, new.version, new.subject, new.body, new.created_by, new.created_at)
     is distinct from (old.id, old.organization_id, old.kind, old.version, old.subject, old.body, old.created_by, old.created_at) then
    raise exception 'email_templates_update_guard: il testo di una versione del modello non cambia';
  end if;
  if old.confirmed_at is not null then
    raise exception 'email_templates_update_guard: la versione è già confermata';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger email_templates_update_guard before update on email_templates
  for each row execute function email_templates_update_guard();
--> statement-breakpoint
create function email_templates_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'email_templates_no_delete: le versioni del modello non si cancellano';
end $$;
--> statement-breakpoint
create trigger email_templates_no_delete before delete on email_templates
  for each row execute function email_templates_no_delete();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Email in uscita
-- ---------------------------------------------------------------------------------------------------------------
create table outbound_emails (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  origin             text not null,
  agent_key          text not null,
  -- record dell'anagrafica a cui appartiene l'indirizzo
  counterparty_kind  text not null,
  client_id          uuid,
  client_contact_id  uuid,
  lead_id            uuid,
  supplier_id        uuid,
  recipient          text not null,
  subject            text not null,
  body               text not null,
  -- sollecito: versione del modello, numero di rate e totale (in euro) dichiarati
  template_id        uuid,
  item_count         integer,
  total_amount       numeric(14, 2),
  -- azione logica e consenso (stessa transazione)
  logical_action_id  text not null,
  approval_id        uuid not null,
  payload_hash       text not null,
  created_by         uuid not null,
  created_at         timestamptz not null default now(),
  constraint outbound_emails_organization_id_id_uq unique (id, organization_id),
  constraint outbound_emails_logical_action_uq unique (organization_id, logical_action_id),
  constraint outbound_emails_approval_uq unique (approval_id),
  constraint outbound_emails_approval_id_fkey foreign key (organization_id, approval_id) references approvals (organization_id, id),
  constraint outbound_emails_client_id_fkey foreign key (organization_id, client_id) references clients (organization_id, id),
  constraint outbound_emails_client_contact_id_fkey foreign key (organization_id, client_id, client_contact_id)
    references client_contacts (organization_id, client_id, id),
  constraint outbound_emails_lead_id_fkey foreign key (organization_id, lead_id) references leads (organization_id, id),
  constraint outbound_emails_supplier_id_fkey foreign key (organization_id, supplier_id) references suppliers (organization_id, id),
  constraint outbound_emails_template_id_fkey foreign key (organization_id, template_id) references email_templates (organization_id, id),
  constraint outbound_emails_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint outbound_emails_origin_ck check (origin in ('manual', 'payment_reminder')),
  constraint outbound_emails_agent_ck check (
    (origin = 'manual' and agent_key = 'cmo') or (origin = 'payment_reminder' and agent_key = 'cfo')),
  constraint outbound_emails_counterparty_ck check (
    (counterparty_kind = 'client' and client_id is not null and client_contact_id is null and lead_id is null and supplier_id is null)
    or (counterparty_kind = 'client_contact' and client_id is not null and client_contact_id is not null and lead_id is null and supplier_id is null)
    or (counterparty_kind = 'lead' and lead_id is not null and client_id is null and client_contact_id is null and supplier_id is null)
    or (counterparty_kind = 'supplier' and supplier_id is not null and client_id is null and client_contact_id is null and lead_id is null)),
  constraint outbound_emails_reminder_ck check (
    (origin = 'manual' and template_id is null and item_count is null and total_amount is null)
    or (origin = 'payment_reminder' and counterparty_kind in ('client', 'client_contact') and template_id is not null
        and item_count >= 1 and total_amount > 0)),
  constraint outbound_emails_recipient_ck check (
    recipient = lower(btrim(recipient)) and char_length(recipient) <= 320 and recipient ~ '^[^@\s,;<>"()]+@[^@\s,;<>"()]+\.[^@\s,;<>"()]+$'),
  constraint outbound_emails_subject_ck check (btrim(subject) <> '' and char_length(subject) <= 250 and subject !~ '[\r\n]'),
  constraint outbound_emails_body_ck check (btrim(body) <> '' and char_length(body) <= 20000 and body !~ '\r'),
  constraint outbound_emails_logical_action_id_ck check (logical_action_id ~ '^[A-Za-z0-9._:-]{1,200}$'),
  constraint outbound_emails_payload_hash_ck check (payload_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
create index outbound_emails_created_idx on outbound_emails (organization_id, created_at desc);
--> statement-breakpoint
create index outbound_emails_client_idx on outbound_emails (organization_id, client_id, origin);
--> statement-breakpoint

-- Alla creazione (dopo i vincoli di colonna e le chiavi esterne, quindi un errore di forma resta quello del vincolo):
-- consenso in attesa della stessa azienda, stessa azione logica e stesso agente, operazione di invio,
-- payload esattamente { mailbox, to: [destinatario], subject, body } con l'hash dichiarato; destinatario uguale
-- all'indirizzo attuale del record; modello confermato; un solo sollecito in attesa per cliente.
create function outbound_emails_insert_guard() returns trigger language plpgsql as $$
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
     or (select count(*) from jsonb_object_keys(a.payload)) <> 4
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
create trigger outbound_emails_insert_guard after insert on outbound_emails
  for each row execute function outbound_emails_insert_guard();
--> statement-breakpoint

create function outbound_emails_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'outbound_emails_immutable: una email in uscita non si cancella';
  end if;
  raise exception 'outbound_emails_immutable: una email in uscita non cambia (testo o destinatario diversi: nuova email e nuovo consenso)';
end $$;
--> statement-breakpoint
create trigger outbound_emails_immutable before update or delete on outbound_emails
  for each row execute function outbound_emails_immutable();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Rate coperte da un sollecito
-- ---------------------------------------------------------------------------------------------------------------
create table outbound_email_items (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  outbound_email_id   uuid not null,
  position            integer not null,
  invoice_id          uuid not null,
  invoice_payment_id  uuid not null,
  due_date            date not null,
  amount              numeric(14, 2) not null,
  days_overdue        integer not null,
  constraint outbound_email_items_email_fkey foreign key (organization_id, outbound_email_id)
    references outbound_emails (organization_id, id),
  constraint outbound_email_items_invoice_fkey foreign key (organization_id, invoice_id) references invoices (organization_id, id),
  constraint outbound_email_items_payment_fkey foreign key (organization_id, invoice_id, invoice_payment_id)
    references invoice_payments (organization_id, invoice_id, id),
  constraint outbound_email_items_position_uq unique (outbound_email_id, position),
  constraint outbound_email_items_payment_uq unique (outbound_email_id, invoice_payment_id),
  constraint outbound_email_items_position_ck check (position >= 1),
  constraint outbound_email_items_amount_ck check (amount > 0),
  constraint outbound_email_items_days_ck check (days_overdue >= 1)
);
--> statement-breakpoint

-- Solo per un sollecito, solo fatture emesse al cliente del sollecito, mai oltre il numero di rate dichiarato.
create function outbound_email_items_insert_guard() returns trigger language plpgsql as $$
declare
  e record;
  existing integer;
begin
  select o.origin, o.client_id, o.item_count into e from outbound_emails o
    where o.organization_id = new.organization_id and o.id = new.outbound_email_id
    for update;
  if e.origin is distinct from 'payment_reminder' then
    raise exception 'outbound_email_items_insert_guard: solo un sollecito elenca rate' using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from invoices i
    where i.organization_id = new.organization_id and i.id = new.invoice_id and i.direction = 'issued'
      and i.document_type = 'invoice' and i.client_id = e.client_id) then
    raise exception 'outbound_email_items_insert_guard: la rata non è di una fattura emessa a questo cliente'
      using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from invoice_payments p
    where p.organization_id = new.organization_id and p.id = new.invoice_payment_id and p.status = 'not_paid'
      and p.removed_at is null and p.currency = 'EUR') then
    raise exception 'outbound_email_items_insert_guard: la rata non è da pagare (pagata, stornata, rimossa o non in euro)'
      using errcode = 'check_violation';
  end if;
  select count(*) into existing from outbound_email_items x
    where x.organization_id = new.organization_id and x.outbound_email_id = new.outbound_email_id;
  if existing > e.item_count or new.position > e.item_count then
    raise exception 'outbound_email_items_insert_guard: il sollecito ha già tutte le sue rate' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger outbound_email_items_insert_guard after insert on outbound_email_items
  for each row execute function outbound_email_items_insert_guard();
--> statement-breakpoint
create function outbound_email_items_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'outbound_email_items_immutable: le rate di un sollecito non cambiano e non si cancellano';
end $$;
--> statement-breakpoint
create trigger outbound_email_items_immutable before update or delete on outbound_email_items
  for each row execute function outbound_email_items_immutable();
--> statement-breakpoint

-- A fine transazione: un sollecito ha esattamente le rate dichiarate e il loro totale.
create function outbound_emails_reminder_complete() returns trigger language plpgsql as $$
declare
  n integer;
  total numeric;
begin
  if new.origin <> 'payment_reminder' then
    return null;
  end if;
  select count(*), coalesce(sum(x.amount), 0) into n, total from outbound_email_items x
    where x.organization_id = new.organization_id and x.outbound_email_id = new.id;
  if n <> new.item_count or total <> new.total_amount then
    raise exception 'outbound_emails_reminder_complete: il sollecito dichiara % rate per %, trovate % per %',
      new.item_count, new.total_amount, n, total using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger outbound_emails_reminder_complete after insert on outbound_emails
  deferrable initially deferred
  for each row execute function outbound_emails_reminder_complete();
