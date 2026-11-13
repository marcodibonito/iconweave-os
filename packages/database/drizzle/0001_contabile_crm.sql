-- Contabilità, CRM e scadenze: da docs/proposta-dati-contabile-crm.md

create table suppliers (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  kind            text not null check (kind in ('supplier', 'sales_agent')),
  name            text not null,
  vat_number      text,
  tax_code        text,
  email           text,
  phone           text,
  status          text not null default 'active' check (status in ('active', 'inactive')),
  fic_supplier_id text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index suppliers_fic_uq on suppliers (organization_id, fic_supplier_id)
  where fic_supplier_id is not null;

create table clients (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  kind            text not null check (kind in ('company', 'person')),
  name            text not null,
  vat_number      text,                       -- partita IVA
  tax_code        text,                       -- codice fiscale
  sdi_code        text,                       -- codice destinatario
  pec             text,
  email           text,
  phone           text,
  address         text,
  city            text,
  province        text,
  postal_code     text,
  country         char(2) not null default 'IT',
  status          text not null default 'prospect'
                  check (status in ('prospect', 'active', 'inactive')),
  fic_client_id   text,                       -- identificativo in Fatture in Cloud
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index clients_vat_uq on clients (organization_id, vat_number) where vat_number is not null;
create unique index clients_fic_uq on clients (organization_id, fic_client_id) where fic_client_id is not null;

create table client_contacts (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  client_id       uuid not null references clients(id),
  full_name       text not null,
  role            text,
  email           text,
  phone           text,
  is_primary      boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table leads (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  source           text not null check (source in ('site_form', 'email', 'referral', 'manual')),
  source_ref       text,                      -- id del messaggio o dell'invio del form, per la deduplica
  received_at      timestamptz not null,
  contact_name     text,
  company_name     text,
  email            text,
  phone            text,
  message          text,
  legal_basis      text not null,             -- base del contatto (sezione 17)
  status           text not null default 'new'
                   check (status in ('new', 'qualifying', 'qualified', 'discarded', 'converted')),
  discarded_reason text,
  client_id        uuid references clients(id),   -- valorizzato alla conversione
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index leads_source_uq on leads (organization_id, source, source_ref) where source_ref is not null;

create table opportunities (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  client_id           uuid not null references clients(id),
  lead_id             uuid references leads(id),
  sales_agent_id      uuid references suppliers(id),   -- agente umano, se c'è
  title               text not null,
  stage               text not null default 'open'
                      check (stage in ('open', 'proposal', 'won', 'lost')),
  estimated_value     numeric(14,2),
  currency            char(3) not null default 'EUR',
  expected_close_date date,
  lost_reason         text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table proposals (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  opportunity_id      uuid not null references opportunities(id),
  version             integer not null,
  status              text not null default 'draft'
                      check (status in ('draft', 'pending_approval', 'approved', 'sent',
                                        'accepted', 'rejected', 'expired')),
  amount              numeric(14,2) not null,
  currency            char(3) not null default 'EUR',
  valid_until         date,
  payload_hash        text,                   -- hash del contenuto approvato (consenso L2)
  approval_request_id uuid,                   -- collegamento al consenso
  document_ref        text,                   -- posizione del documento
  sent_at             timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (opportunity_id, version)
);

create table contracts (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  client_id           uuid not null references clients(id),
  proposal_id         uuid references proposals(id),
  code                text not null,          -- numero interno del contratto
  title               text not null,
  kind                text not null check (kind in ('one_off', 'recurring')),
  status              text not null default 'draft'
                      check (status in ('draft', 'active', 'suspended', 'terminated', 'expired')),
  signed_on           date,
  starts_on           date,
  ends_on             date,
  auto_renew          boolean not null default false,
  renewal_notice_days integer,                -- giorni di preavviso per la disdetta
  total_amount        numeric(14,2),
  currency            char(3) not null default 'EUR',
  document_ref        text,                   -- documento firmato (Drive)
  document_checksum   text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (organization_id, code)
);

create table subscriptions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  direction       text not null check (direction in ('sold', 'purchased')),
  client_id       uuid references clients(id),      -- se venduto a un cliente
  supplier_id     uuid references suppliers(id),    -- se acquistato da un fornitore
  contract_id     uuid references contracts(id),    -- obbligatorio solo per i venduti
  service_name    text not null,
  period          text not null check (period in ('monthly', 'quarterly', 'semiannual', 'yearly')),
  amount          numeric(14,2) not null,     -- canone per periodo, IVA esclusa
  currency        char(3) not null default 'EUR',
  starts_on       date not null,
  next_renewal_on date not null,
  auto_renew          boolean not null default true,
  renewal_notice_days integer,                      -- giorni di preavviso per la disdetta
  status          text not null default 'active'
                  check (status in ('active', 'suspended', 'cancelled')),
  cancelled_on    date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((direction = 'sold'      and client_id   is not null and contract_id is not null and supplier_id is null)
      or (direction = 'purchased' and supplier_id is not null and client_id   is null))
);
create index subscriptions_renewal_idx on subscriptions (organization_id, direction, status, next_renewal_on);

create table invoices (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  direction       text not null check (direction in ('issued', 'received')),
  document_type   text not null default 'invoice'
                  check (document_type in ('invoice', 'credit_note')),
  fic_document_id text not null,              -- identificativo remoto, base della deduplica
  number          text not null,
  issue_date      date not null,
  client_id       uuid references clients(id),
  supplier_id     uuid references suppliers(id),
  net_amount      numeric(14,2) not null,
  vat_amount      numeric(14,2) not null,
  total_amount    numeric(14,2) not null,
  currency        char(3) not null default 'EUR',
  due_date        date,
  contract_id     uuid references contracts(id),
  subscription_id uuid references subscriptions(id),
  source_hash     text not null,              -- hash del documento importato
  imported_at     timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, fic_document_id),
  check ((direction = 'issued'   and client_id   is not null and supplier_id is null)
      or (direction = 'received' and supplier_id is not null and client_id   is null))
);
create index invoices_due_idx on invoices (organization_id, direction, due_date);

create table invoice_payments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  invoice_id      uuid not null references invoices(id),
  fic_payment_id  text not null,                 -- identificativo remoto, base della deduplica
  due_date        date,                          -- scadenza della rata
  amount          numeric(14,2) not null,
  currency        char(3) not null default 'EUR',
  status          text not null check (status in ('not_paid', 'paid', 'reversed')),
  paid_on         date,                          -- valorizzata quando la rata è pagata
  method          text,                          -- come indicato in Fatture in Cloud
  source_hash     text not null,                 -- hash del dato importato
  imported_at     timestamptz not null default now(),
  removed_at      timestamptz,                   -- non più presente in Fatture in Cloud
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, fic_payment_id),
  check (status <> 'paid' or paid_on is not null)
);
create index invoice_payments_invoice_idx on invoice_payments (invoice_id);
create index invoice_payments_due_idx on invoice_payments (organization_id, status, due_date);

-- stato di pagamento calcolato, mai salvato
create view invoice_balances as
select i.id as invoice_id,
       i.organization_id,
       i.direction,
       i.total_amount,
       coalesce(sum(p.amount) filter (where p.status = 'paid'), 0)                  as paid_amount,
       i.total_amount - coalesce(sum(p.amount) filter (where p.status = 'paid'), 0) as open_amount,
       max(p.paid_on) filter (where p.status = 'paid')                              as last_paid_on,
       min(p.due_date) filter (where p.status = 'not_paid')                         as next_due_date,
       case when coalesce(sum(p.amount) filter (where p.status = 'paid'), 0) = 0              then 'unpaid'
            when coalesce(sum(p.amount) filter (where p.status = 'paid'), 0) < i.total_amount then 'partial'
            else 'paid' end                                                          as payment_status
from invoices i
left join invoice_payments p on p.invoice_id = i.id and p.removed_at is null
group by i.id;

create table commission_agreements (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  supplier_id     uuid not null references suppliers(id),   -- l'agente
  scope           text not null check (scope in ('contract', 'subscription', 'client_invoices')),
  contract_id     uuid references contracts(id),
  subscription_id uuid references subscriptions(id),
  client_id       uuid references clients(id),
  base            text not null check (base in ('contract_value', 'invoiced', 'collected')),
  rate_percent    numeric(5,2),
  fixed_amount    numeric(14,2),
  currency        char(3) not null default 'EUR',
  valid_from      date not null,
  valid_to        date,
  status          text not null default 'active' check (status in ('active', 'ended')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((rate_percent is not null) <> (fixed_amount is not null)),
  check ((scope = 'contract'        and contract_id     is not null)
      or (scope = 'subscription'    and subscription_id is not null)
      or (scope = 'client_invoices' and client_id       is not null))
);

create table commissions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  agreement_id    uuid not null references commission_agreements(id),
  supplier_id     uuid not null references suppliers(id),
  kind            text not null check (kind in ('accrual', 'reversal')),
  reverses_id     uuid references commissions(id),   -- la riga stornata
  invoice_id      uuid references invoices(id),      -- fattura di origine
  invoice_payment_id uuid references invoice_payments(id),  -- incasso di origine, se si matura sull'incassato
  contract_id     uuid references contracts(id),     -- contratto di origine
  base_amount     numeric(14,2) not null,
  amount          numeric(14,2) not null,            -- negativo per gli storni
  currency        char(3) not null default 'EUR',
  accrued_on      date not null,
  status          text not null default 'accrued'
                  check (status in ('accrued', 'payable', 'paid')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((kind = 'reversal') = (reverses_id is not null))
);
-- una sola maturazione per accordo e fattura, e uno solo storno per riga
create unique index commissions_accrual_uq on commissions (agreement_id, invoice_id)
  where kind = 'accrual' and invoice_id is not null and invoice_payment_id is null;
create unique index commissions_accrual_payment_uq on commissions (agreement_id, invoice_payment_id)
  where kind = 'accrual' and invoice_payment_id is not null;
create unique index commissions_reversal_uq on commissions (reverses_id) where kind = 'reversal';

create table commission_payments (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  supplier_id         uuid not null references suppliers(id),
  paid_on             date not null,
  amount              numeric(14,2) not null check (amount > 0),
  currency            char(3) not null default 'EUR',
  supplier_invoice_id uuid references invoices(id),  -- documento emesso dall'agente
  invoice_payment_id  uuid references invoice_payments(id),  -- il movimento su quel documento, se esiste
  proof_ref           text not null,                 -- prova del pagamento
  confirmed_by        uuid not null references users(id),
  confirmed_at        timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  unique (organization_id, proof_ref)                -- stesso pagamento, una sola registrazione
);

create table commission_payment_items (
  payment_id    uuid not null references commission_payments(id),
  commission_id uuid not null references commissions(id),
  amount        numeric(14,2) not null check (amount > 0),
  primary key (payment_id, commission_id)
);

create table deadlines (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id),
  kind               text not null
                     check (kind in ('contract_renewal', 'subscription_renewal', 'invoice_collection',
                                     'supplier_payment', 'commission_payment', 'f24', 'tax', 'manual')),
  title              text not null,
  due_on             date not null,
  origin_table       text,                    -- 'contracts', 'subscriptions', 'invoices', …
  origin_id          uuid,
  owner_user_id      uuid references users(id),
  notice_days        integer not null default 7,
  status             text not null default 'open'
                     check (status in ('open', 'closed', 'cancelled')),
  closed_at          timestamptz,
  closed_by          uuid references users(id),
  closure_evidence   text,                    -- obbligatoria alla chiusura
  calendar_event_ref text,                    -- evento derivato su Google Calendar
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (status <> 'closed' or (closed_at is not null and closure_evidence is not null))
);
-- la generazione automatica può ripetersi senza creare doppioni
create unique index deadlines_origin_uq on deadlines (organization_id, kind, origin_table, origin_id, due_on)
  where origin_id is not null;
create index deadlines_due_idx on deadlines (organization_id, status, due_on);

create table tax_payments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  form            text not null default 'f24' check (form in ('f24')),
  title           text not null,                 -- es. "IVA terzo trimestre 2026"
  reference_year  integer not null,
  reference_period text,                         -- mese o trimestre di riferimento
  due_on          date not null,
  amount          numeric(14,2) not null,        -- importo comunicato, mai calcolato dal sistema
  currency        char(3) not null default 'EUR',
  document_ref    text,                          -- il modello F24 ricevuto
  document_checksum text,
  source          text not null check (source in ('manual', 'email')),
  source_ref      text,                          -- identificativo dell'email di origine
  status          text not null default 'draft'
                  check (status in ('draft', 'to_pay', 'paid', 'cancelled')),
  paid_on         date,
  receipt_ref     text,                          -- quietanza di pagamento
  confirmed_by    uuid references users(id),
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (status <> 'paid' or (paid_on is not null and receipt_ref is not null and confirmed_by is not null)),
  check (source <> 'email' or source_ref is not null)
);
create index tax_payments_due_idx on tax_payments (organization_id, status, due_on);
-- la stessa email non genera due F24 uguali
create unique index tax_payments_source_uq on tax_payments (organization_id, source_ref, document_checksum)
  where source_ref is not null;
