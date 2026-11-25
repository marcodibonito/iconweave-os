-- Migrazione 0056: incassi, pagamenti e storni registrati su Fatture in Cloud con il consenso del proprietario
-- (25/11/2026, Sprint 5, puntata 58, Prompt 1): la prima scrittura su Fatture in Cloud, sempre L2. Segue la 0055, che
-- resta com'era.
--
-- 1. `fic_payment_accounts`: i conti di pagamento letti da Fatture in Cloud dall'importazione (identificativo remoto,
--    nome, tipo, IBAN del conto dell'azienda). Si aggiornano a ogni lettura; un conto che non torna più si segna con
--    `missing_since`, mai cancellato.
-- 2. `bank_accounts.fic_payment_account_id`: il conto di Fatture in Cloud a cui il proprietario collega un conto
--    bancario o PayPal di Iconweave OS (chiave esterna composta nella stessa azienda; vuoto = non collegato).
-- 3. `invoice_payment_updates`: la richiesta di registrare una rata pagata (con data e conto) o stornata. Nasce solo
--    nella transazione che crea il consenso `PENDING` della stessa azione logica (`fic:payment:<id>`), con il payload
--    esattamente uguale ai dati della richiesta e della rata; mai modificata né cancellata; al più una richiesta attiva
--    per rata (consenso in attesa, dato e valido, oppure scrittura non ancora chiusa). Lo stato non si salva: si
--    calcola dal consenso e dalla riga del registro.
-- 4. Quando la riga del registro di una richiesta passa a COMPLETED (Fatture in Cloud ha confermato, oppure il
--    proprietario ha chiuso a mano come avvenuta), un trigger aggiorna nella stessa transazione la rata locale
--    (`status` e `paid_on`). È l'unica strada oltre all'importazione, che dopo ritrova gli stessi valori e li riscrive
--    uguali; il trigger non scrive nulla se la rata ha già quei valori.
--
-- Nessuna riga esistente viene modificata o cancellata.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Conti di pagamento di Fatture in Cloud
-- ---------------------------------------------------------------------------------------------------------------
create table fic_payment_accounts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  fic_account_id   text not null,
  name             text not null,
  type             text,
  -- IBAN del conto dell'azienda (non di una controparte), normalizzato; serve solo a proporre il collegamento
  iban             text,
  seen_at          timestamptz not null default now(),
  missing_since    timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint fic_payment_accounts_organization_id_id_uq unique (organization_id, id),
  constraint fic_payment_accounts_remote_uq unique (organization_id, fic_account_id),
  constraint fic_payment_accounts_remote_ck check (fic_account_id ~ '^[0-9]{1,19}$'),
  constraint fic_payment_accounts_name_ck check (btrim(name) <> '' and char_length(name) <= 200),
  constraint fic_payment_accounts_type_ck check (type is null or type ~ '^[a-z_]{1,30}$'),
  constraint fic_payment_accounts_iban_ck check (iban is null or iban ~ '^[A-Z]{2}[0-9]{2}[0-9A-Z]{11,30}$')
);
--> statement-breakpoint
create function fic_payment_accounts_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'fic_payment_accounts_guard: un conto di Fatture in Cloud non si cancella: si segna non più presente';
  end if;
  if new.organization_id <> old.organization_id or new.fic_account_id <> old.fic_account_id or new.created_at <> old.created_at then
    raise exception 'fic_payment_accounts_guard: azienda, identificativo remoto e data di creazione non cambiano'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger fic_payment_accounts_guard before update or delete on fic_payment_accounts
  for each row execute function fic_payment_accounts_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Collegamento dei conti di Iconweave OS
-- ---------------------------------------------------------------------------------------------------------------
alter table bank_accounts add column fic_payment_account_id uuid;
--> statement-breakpoint
alter table bank_accounts add constraint bank_accounts_fic_payment_account_fkey foreign key (organization_id, fic_payment_account_id)
  references fic_payment_accounts (organization_id, id);
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Richieste di registrazione su Fatture in Cloud
-- ---------------------------------------------------------------------------------------------------------------
create table invoice_payment_updates (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null references organizations(id),
  invoice_id              uuid not null,
  invoice_payment_id      uuid not null,
  direction               text not null,
  operation_type          text not null,
  action                  text not null,
  -- solo `paid`: data dell'incasso o del pagamento e conto di Fatture in Cloud (con il suo identificativo remoto)
  paid_on                 date,
  fic_payment_account_id  uuid,
  fic_account_ref         text,
  origin                  text not null,
  payment_match_id        uuid,
  note                    text,
  -- rata e documento come li conosce Iconweave OS alla richiesta (copiati nel payload)
  fic_document_id         text not null,
  fic_payment_id          text not null,
  amount                  numeric(14, 2) not null,
  currency                char(3) not null,
  due_date                date,
  -- azione logica e consenso (stessa transazione)
  logical_action_id       text not null,
  approval_id             uuid not null,
  payload_hash            text not null,
  created_by              uuid not null,
  created_at              timestamptz not null default now(),
  constraint invoice_payment_updates_organization_id_id_uq unique (organization_id, id),
  constraint invoice_payment_updates_logical_action_uq unique (organization_id, logical_action_id),
  constraint invoice_payment_updates_approval_uq unique (approval_id),
  constraint invoice_payment_updates_approval_fkey foreign key (organization_id, approval_id) references approvals (organization_id, id),
  constraint invoice_payment_updates_invoice_fkey foreign key (organization_id, invoice_id) references invoices (organization_id, id),
  constraint invoice_payment_updates_payment_fkey foreign key (organization_id, invoice_id, invoice_payment_id)
    references invoice_payments (organization_id, invoice_id, id),
  constraint invoice_payment_updates_account_fkey foreign key (organization_id, fic_payment_account_id)
    references fic_payment_accounts (organization_id, id),
  constraint invoice_payment_updates_match_fkey foreign key (organization_id, payment_match_id)
    references payment_matches (organization_id, id),
  constraint invoice_payment_updates_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint invoice_payment_updates_direction_ck check (coalesce(
    (direction = 'issued' and operation_type = 'fic.issued_invoice.payment.update')
    or (direction = 'received' and operation_type = 'fic.received_invoice.payment.update'), false)),
  constraint invoice_payment_updates_action_ck check (coalesce(
    (action = 'paid' and paid_on is not null and fic_payment_account_id is not null and fic_account_ref is not null)
    or (action = 'reversed' and paid_on is null and fic_payment_account_id is null and fic_account_ref is null), false)),
  constraint invoice_payment_updates_origin_ck check (coalesce(
    (origin = 'manual' and payment_match_id is null)
    or (origin = 'match' and payment_match_id is not null and action = 'paid'), false)),
  constraint invoice_payment_updates_note_ck check (note is null or (btrim(note) <> '' and char_length(note) <= 500)),
  constraint invoice_payment_updates_remote_ck check (
    fic_document_id ~ '^[0-9]{1,19}$' and fic_payment_id ~ '^[0-9]{1,19}$'
    and (fic_account_ref is null or fic_account_ref ~ '^[0-9]{1,19}$')),
  constraint invoice_payment_updates_amount_ck check (amount > 0),
  constraint invoice_payment_updates_currency_ck check (currency ~ '^[A-Z]{3}$'),
  constraint invoice_payment_updates_logical_action_ck check (logical_action_id = 'fic:payment:' || id::text),
  constraint invoice_payment_updates_payload_hash_ck check (payload_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
create index invoice_payment_updates_payment_idx on invoice_payment_updates (organization_id, invoice_payment_id, created_at desc);
--> statement-breakpoint
create index invoice_payment_updates_invoice_idx on invoice_payment_updates (organization_id, invoice_id, created_at desc);
--> statement-breakpoint

-- Alla creazione (dopo i vincoli di colonna e le chiavi esterne): consenso in attesa della stessa azienda, stessa
-- azione logica, agente `cfo` e operazione del verso; payload esattamente quello dei dati della richiesta con l'hash
-- dichiarato; rata e documento uguali a quelli copiati e ancora aperti (come la 0053); conto con lo stesso
-- identificativo remoto; dall'abbinamento, abbinamento confermato che copre l'intera rata; al più una richiesta attiva
-- per rata (rata bloccata `for update`: due richieste in corsa vanno in fila).
create function invoice_payment_updates_insert_guard() returns trigger language plpgsql as $$
declare
  a record;
  p record;
  expected jsonb;
  covered numeric;
begin
  select ap.status, ap.operation_type, ap.logical_action_id, ap.payload, ap.payload_hash, ag.key as agent_key
    into a
    from approvals ap
    join agents ag on ag.organization_id = ap.organization_id and ag.id = ap.agent_id
    where ap.organization_id = new.organization_id and ap.id = new.approval_id;
  if not found then
    raise exception 'invoice_payment_updates_insert_guard: consenso inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if a.status <> 'PENDING' then
    raise exception 'invoice_payment_updates_insert_guard: il consenso è %, non PENDING', a.status using errcode = 'check_violation';
  end if;
  expected := jsonb_build_object(
    'companyId', 'fic:azienda-configurata',
    'documentId', new.fic_document_id,
    'paymentId', new.fic_payment_id,
    'action', new.action,
    'amount', to_char(new.amount, 'FM999999999990.00'),
    'dueDate', case when new.due_date is null then 'null'::jsonb else to_jsonb(new.due_date::text) end);
  if new.action = 'paid' then
    expected := expected || jsonb_build_object('paidDate', new.paid_on::text, 'paymentAccountId', new.fic_account_ref);
  end if;
  if a.operation_type <> new.operation_type or a.logical_action_id <> new.logical_action_id or a.agent_key <> 'cfo'
     or a.payload_hash <> new.payload_hash or a.payload <> expected then
    raise exception 'invoice_payment_updates_insert_guard: la richiesta non corrisponde al consenso' using errcode = 'check_violation';
  end if;

  select q.status, q.removed_at, q.amount, q.currency, q.due_date, q.fic_payment_id,
      i.direction, i.fic_document_id, i.missing_since,
      exists (select 1 from invoice_payments r
        where r.organization_id = q.organization_id and r.invoice_id = q.invoice_id
          and r.status = 'reversed' and r.removed_at is null) as reversed_document
    into p
    from invoice_payments q
    join invoices i on i.organization_id = q.organization_id and i.id = q.invoice_id
    where q.organization_id = new.organization_id and q.id = new.invoice_payment_id
    for update of q;
  if not found then
    raise exception 'invoice_payment_updates_insert_guard: rata inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if p.fic_payment_id <> new.fic_payment_id or p.fic_document_id <> new.fic_document_id or p.direction <> new.direction
     or p.amount <> new.amount or p.currency <> new.currency or p.due_date is distinct from new.due_date then
    raise exception 'invoice_payment_updates_insert_guard: rata o documento diversi da quelli copiati nella richiesta'
      using errcode = 'check_violation';
  end if;
  if p.status <> 'not_paid' or p.removed_at is not null or p.missing_since is not null or p.reversed_document then
    raise exception 'invoice_payment_updates_installment_not_open: la rata non è aperta (pagata, stornata, rimossa o documento non presente)'
      using errcode = 'check_violation';
  end if;

  if new.action = 'paid' and not exists (
    select 1 from fic_payment_accounts f
    where f.organization_id = new.organization_id and f.id = new.fic_payment_account_id and f.fic_account_id = new.fic_account_ref
  ) then
    raise exception 'invoice_payment_updates_insert_guard: il conto non corrisponde al suo identificativo su Fatture in Cloud'
      using errcode = 'check_violation';
  end if;

  if new.origin = 'match' then
    select coalesce(sum(x.amount), 0) into covered
      from payment_match_allocations x
      join payment_matches m on m.organization_id = x.organization_id and m.id = x.match_id
      where x.organization_id = new.organization_id and x.match_id = new.payment_match_id
        and x.invoice_payment_id = new.invoice_payment_id and m.status = 'confirmed';
    if covered <> new.amount then
      raise exception 'invoice_payment_updates_insert_guard: l''abbinamento non è confermato o non copre l''intera rata'
        using errcode = 'check_violation';
    end if;
  end if;

  if exists (
    select 1 from invoice_payment_updates u
    join approvals ap on ap.organization_id = u.organization_id and ap.id = u.approval_id
    left join external_action_ledger l on l.organization_id = u.organization_id and l.approval_id = u.approval_id
    where u.organization_id = new.organization_id and u.invoice_payment_id = new.invoice_payment_id and u.id <> new.id
      and (ap.status = 'PENDING'
        or (ap.status = 'APPROVED' and (ap.expires_at is null or ap.expires_at > now()))
        or (ap.status = 'CONSUMED' and (l.id is null or l.status in ('PENDING', 'EXECUTING', 'UNKNOWN', 'RECONCILING'))))
  ) then
    raise exception 'invoice_payment_updates_active: la rata ha già una registrazione in attesa o in corso'
      using errcode = 'unique_violation', constraint = 'invoice_payment_updates_active_uq';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger invoice_payment_updates_insert_guard after insert on invoice_payment_updates
  for each row execute function invoice_payment_updates_insert_guard();
--> statement-breakpoint

create function invoice_payment_updates_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'invoice_payment_updates_immutable: una richiesta di registrazione non si cancella';
  end if;
  raise exception 'invoice_payment_updates_immutable: una richiesta di registrazione non cambia (dati diversi: nuova richiesta e nuovo consenso)';
end $$;
--> statement-breakpoint
create trigger invoice_payment_updates_immutable before update or delete on invoice_payment_updates
  for each row execute function invoice_payment_updates_immutable();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Rata locale aggiornata solo quando Fatture in Cloud conferma
-- ---------------------------------------------------------------------------------------------------------------
create function invoice_payment_updates_apply() returns trigger language plpgsql as $$
declare
  r record;
  target_paid_on date;
begin
  select u.invoice_payment_id, u.action, u.paid_on into r
    from invoice_payment_updates u
    where u.organization_id = new.organization_id and u.logical_action_id = new.logical_action_id
      and u.approval_id is not distinct from new.approval_id and u.operation_type = new.operation_type;
  if not found then
    return null;
  end if;
  target_paid_on := case when r.action = 'paid' then r.paid_on else null end;
  -- idempotente: se l'importazione ha già portato gli stessi valori, nessuna scrittura
  update invoice_payments p set status = r.action, paid_on = target_paid_on, updated_at = now()
    where p.organization_id = new.organization_id and p.id = r.invoice_payment_id
      and (p.status, p.paid_on) is distinct from (r.action, target_paid_on);
  return null;
end $$;
--> statement-breakpoint
create trigger invoice_payment_updates_apply after update of status on external_action_ledger
  for each row
  when (new.status = 'COMPLETED' and old.status is distinct from 'COMPLETED'
    and new.operation_type in ('fic.issued_invoice.payment.update', 'fic.received_invoice.payment.update'))
  execute function invoice_payment_updates_apply();
