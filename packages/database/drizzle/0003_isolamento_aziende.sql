-- Rafforzamento dello schema: le regole che proteggono i dati stanno nel database.
-- 1. Isolamento tra aziende: ogni riferimento tra record è una chiave esterna composta (organization_id, <colonna>)
--    verso un vincolo di unicità (organization_id, id). Un record non può puntare a un record di un'altra azienda.
--    Le colonne facoltative seguono MATCH SIMPLE: riferimento assente, nessun controllo. I riferimenti a
--    organizations restano semplici. deadlines.origin_id non ha chiave esterna e resta com'è.
-- 2. Un solo referente principale per cliente.
-- 3. Stati coerenti: lead convertito con il cliente, lead scartato con il motivo, trattativa persa con il motivo.
-- 4. Partita IVA del fornitore unica dentro l'azienda, come per i clienti.
-- Si applica a dati validi già presenti: solo vincoli che i dati validi rispettano già, e un riempimento.

-- Chiave (organization_id, id) delle tabelle riferite
alter table users add constraint users_organization_id_id_uq unique (organization_id, id);
alter table suppliers add constraint suppliers_organization_id_id_uq unique (organization_id, id);
alter table clients add constraint clients_organization_id_id_uq unique (organization_id, id);
alter table leads add constraint leads_organization_id_id_uq unique (organization_id, id);
alter table opportunities add constraint opportunities_organization_id_id_uq unique (organization_id, id);
alter table proposals add constraint proposals_organization_id_id_uq unique (organization_id, id);
alter table contracts add constraint contracts_organization_id_id_uq unique (organization_id, id);
alter table subscriptions add constraint subscriptions_organization_id_id_uq unique (organization_id, id);
alter table invoices add constraint invoices_organization_id_id_uq unique (organization_id, id);
alter table invoice_payments add constraint invoice_payments_organization_id_id_uq unique (organization_id, id);
alter table commission_agreements add constraint commission_agreements_organization_id_id_uq unique (organization_id, id);
alter table commissions add constraint commissions_organization_id_id_uq unique (organization_id, id);
alter table commission_payments add constraint commission_payments_organization_id_id_uq unique (organization_id, id);
alter table owner_sessions add constraint owner_sessions_organization_id_id_uq unique (organization_id, id);

-- commission_payment_items non aveva l'azienda: si ricava dal pagamento, poi diventa obbligatoria
alter table commission_payment_items add column organization_id uuid;
update commission_payment_items i set organization_id = p.organization_id
  from commission_payments p where p.id = i.payment_id;
alter table commission_payment_items alter column organization_id set not null;
alter table commission_payment_items add constraint commission_payment_items_organization_id_fkey
  foreign key (organization_id) references organizations(id);

-- Chiavi esterne composte al posto di quelle semplici (stesso nome)
alter table client_contacts drop constraint client_contacts_client_id_fkey;
alter table client_contacts add constraint client_contacts_client_id_fkey
  foreign key (organization_id, client_id) references clients (organization_id, id);
alter table leads drop constraint leads_client_id_fkey;
alter table leads add constraint leads_client_id_fkey
  foreign key (organization_id, client_id) references clients (organization_id, id);
alter table opportunities drop constraint opportunities_client_id_fkey;
alter table opportunities add constraint opportunities_client_id_fkey
  foreign key (organization_id, client_id) references clients (organization_id, id);
alter table opportunities drop constraint opportunities_lead_id_fkey;
alter table opportunities add constraint opportunities_lead_id_fkey
  foreign key (organization_id, lead_id) references leads (organization_id, id);
alter table opportunities drop constraint opportunities_sales_agent_id_fkey;
alter table opportunities add constraint opportunities_sales_agent_id_fkey
  foreign key (organization_id, sales_agent_id) references suppliers (organization_id, id);
alter table proposals drop constraint proposals_opportunity_id_fkey;
alter table proposals add constraint proposals_opportunity_id_fkey
  foreign key (organization_id, opportunity_id) references opportunities (organization_id, id);
alter table contracts drop constraint contracts_client_id_fkey;
alter table contracts add constraint contracts_client_id_fkey
  foreign key (organization_id, client_id) references clients (organization_id, id);
alter table contracts drop constraint contracts_proposal_id_fkey;
alter table contracts add constraint contracts_proposal_id_fkey
  foreign key (organization_id, proposal_id) references proposals (organization_id, id);
alter table subscriptions drop constraint subscriptions_client_id_fkey;
alter table subscriptions add constraint subscriptions_client_id_fkey
  foreign key (organization_id, client_id) references clients (organization_id, id);
alter table subscriptions drop constraint subscriptions_supplier_id_fkey;
alter table subscriptions add constraint subscriptions_supplier_id_fkey
  foreign key (organization_id, supplier_id) references suppliers (organization_id, id);
alter table subscriptions drop constraint subscriptions_contract_id_fkey;
alter table subscriptions add constraint subscriptions_contract_id_fkey
  foreign key (organization_id, contract_id) references contracts (organization_id, id);
alter table invoices drop constraint invoices_client_id_fkey;
alter table invoices add constraint invoices_client_id_fkey
  foreign key (organization_id, client_id) references clients (organization_id, id);
alter table invoices drop constraint invoices_supplier_id_fkey;
alter table invoices add constraint invoices_supplier_id_fkey
  foreign key (organization_id, supplier_id) references suppliers (organization_id, id);
alter table invoices drop constraint invoices_contract_id_fkey;
alter table invoices add constraint invoices_contract_id_fkey
  foreign key (organization_id, contract_id) references contracts (organization_id, id);
alter table invoices drop constraint invoices_subscription_id_fkey;
alter table invoices add constraint invoices_subscription_id_fkey
  foreign key (organization_id, subscription_id) references subscriptions (organization_id, id);
alter table invoice_payments drop constraint invoice_payments_invoice_id_fkey;
alter table invoice_payments add constraint invoice_payments_invoice_id_fkey
  foreign key (organization_id, invoice_id) references invoices (organization_id, id);
alter table commission_agreements drop constraint commission_agreements_supplier_id_fkey;
alter table commission_agreements add constraint commission_agreements_supplier_id_fkey
  foreign key (organization_id, supplier_id) references suppliers (organization_id, id);
alter table commission_agreements drop constraint commission_agreements_contract_id_fkey;
alter table commission_agreements add constraint commission_agreements_contract_id_fkey
  foreign key (organization_id, contract_id) references contracts (organization_id, id);
alter table commission_agreements drop constraint commission_agreements_subscription_id_fkey;
alter table commission_agreements add constraint commission_agreements_subscription_id_fkey
  foreign key (organization_id, subscription_id) references subscriptions (organization_id, id);
alter table commission_agreements drop constraint commission_agreements_client_id_fkey;
alter table commission_agreements add constraint commission_agreements_client_id_fkey
  foreign key (organization_id, client_id) references clients (organization_id, id);
alter table commissions drop constraint commissions_agreement_id_fkey;
alter table commissions add constraint commissions_agreement_id_fkey
  foreign key (organization_id, agreement_id) references commission_agreements (organization_id, id);
alter table commissions drop constraint commissions_supplier_id_fkey;
alter table commissions add constraint commissions_supplier_id_fkey
  foreign key (organization_id, supplier_id) references suppliers (organization_id, id);
alter table commissions drop constraint commissions_reverses_id_fkey;
alter table commissions add constraint commissions_reverses_id_fkey
  foreign key (organization_id, reverses_id) references commissions (organization_id, id);
alter table commissions drop constraint commissions_invoice_id_fkey;
alter table commissions add constraint commissions_invoice_id_fkey
  foreign key (organization_id, invoice_id) references invoices (organization_id, id);
alter table commissions drop constraint commissions_invoice_payment_id_fkey;
alter table commissions add constraint commissions_invoice_payment_id_fkey
  foreign key (organization_id, invoice_payment_id) references invoice_payments (organization_id, id);
alter table commissions drop constraint commissions_contract_id_fkey;
alter table commissions add constraint commissions_contract_id_fkey
  foreign key (organization_id, contract_id) references contracts (organization_id, id);
alter table commission_payments drop constraint commission_payments_supplier_id_fkey;
alter table commission_payments add constraint commission_payments_supplier_id_fkey
  foreign key (organization_id, supplier_id) references suppliers (organization_id, id);
alter table commission_payments drop constraint commission_payments_supplier_invoice_id_fkey;
alter table commission_payments add constraint commission_payments_supplier_invoice_id_fkey
  foreign key (organization_id, supplier_invoice_id) references invoices (organization_id, id);
alter table commission_payments drop constraint commission_payments_invoice_payment_id_fkey;
alter table commission_payments add constraint commission_payments_invoice_payment_id_fkey
  foreign key (organization_id, invoice_payment_id) references invoice_payments (organization_id, id);
alter table commission_payments drop constraint commission_payments_confirmed_by_fkey;
alter table commission_payments add constraint commission_payments_confirmed_by_fkey
  foreign key (organization_id, confirmed_by) references users (organization_id, id);
alter table commission_payment_items drop constraint commission_payment_items_payment_id_fkey;
alter table commission_payment_items add constraint commission_payment_items_payment_id_fkey
  foreign key (organization_id, payment_id) references commission_payments (organization_id, id);
alter table commission_payment_items drop constraint commission_payment_items_commission_id_fkey;
alter table commission_payment_items add constraint commission_payment_items_commission_id_fkey
  foreign key (organization_id, commission_id) references commissions (organization_id, id);
alter table deadlines drop constraint deadlines_owner_user_id_fkey;
alter table deadlines add constraint deadlines_owner_user_id_fkey
  foreign key (organization_id, owner_user_id) references users (organization_id, id);
alter table deadlines drop constraint deadlines_closed_by_fkey;
alter table deadlines add constraint deadlines_closed_by_fkey
  foreign key (organization_id, closed_by) references users (organization_id, id);
alter table tax_payments drop constraint tax_payments_confirmed_by_fkey;
alter table tax_payments add constraint tax_payments_confirmed_by_fkey
  foreign key (organization_id, confirmed_by) references users (organization_id, id);
alter table owner_sessions drop constraint owner_sessions_user_id_fkey;
alter table owner_sessions add constraint owner_sessions_user_id_fkey
  foreign key (organization_id, user_id) references users (organization_id, id);
alter table owner_totp_state drop constraint owner_totp_state_user_id_fkey;
alter table owner_totp_state add constraint owner_totp_state_user_id_fkey
  foreign key (organization_id, user_id) references users (organization_id, id);
alter table owner_login_failures drop constraint owner_login_failures_user_id_fkey;
alter table owner_login_failures add constraint owner_login_failures_user_id_fkey
  foreign key (organization_id, user_id) references users (organization_id, id);
alter table owner_login_failures drop constraint owner_login_failures_session_id_fkey;
alter table owner_login_failures add constraint owner_login_failures_session_id_fkey
  foreign key (organization_id, session_id) references owner_sessions (organization_id, id);

-- Un solo referente principale per cliente
create unique index client_contacts_primary_uq on client_contacts (organization_id, client_id) where is_primary;

-- Stati coerenti
alter table leads add constraint leads_converted_client_ck
  check (status <> 'converted' or client_id is not null);
alter table leads add constraint leads_discarded_reason_ck
  check (status <> 'discarded' or btrim(coalesce(discarded_reason, '')) <> '');
alter table opportunities add constraint opportunities_lost_reason_ck
  check (stage <> 'lost' or btrim(coalesce(lost_reason, '')) <> '');

-- Partita IVA del fornitore unica dentro l'azienda
create unique index suppliers_vat_uq on suppliers (organization_id, vat_number) where vat_number is not null;
