import { createHash, randomBytes } from 'node:crypto';
import type postgres from 'postgres';

// Un'azienda con una riga in ogni tabella e tutti i riferimenti facoltativi valorizzati, dentro la stessa azienda.
// Serve alle prove dell'isolamento: se l'inserimento riesce, i riferimenti tra record della stessa azienda valgono.

export type Graph = Record<string, string>;

const hash = () => createHash('sha256').update(randomBytes(32)).digest('hex');

export async function seedGraph(sql: postgres.Sql, name: string): Promise<Graph> {
  const g: Graph = {};
  const insert = async (key: string, table: string, row: Record<string, unknown>) => {
    const [created] = await sql`insert into ${sql(table)} ${sql(row)} returning id`;
    g[key] = created?.id as string;
  };
  const org = (await sql`insert into organizations (name) values (${name}) returning id`)[0]?.id as string;
  g.organizations = org;
  const o = { organization_id: org };

  await insert('users', 'users', { ...o, email: `${randomBytes(4).toString('hex')}@example.test`, full_name: 'Utente' });
  await insert('suppliers', 'suppliers', { ...o, kind: 'sales_agent', name: 'Agente' });
  await insert('clients', 'clients', { ...o, kind: 'company', name: 'Cliente' });
  await insert('client_contacts', 'client_contacts', { ...o, client_id: g.clients, full_name: 'Referente' });
  await insert('leads', 'leads', {
    ...o,
    source: 'manual',
    received_at: new Date(),
    legal_basis: 'prova',
    status: 'converted',
    client_id: g.clients,
  });
  await insert('opportunities', 'opportunities', {
    ...o,
    client_id: g.clients,
    lead_id: g.leads,
    sales_agent_id: g.suppliers,
    title: 'Trattativa',
  });
  await insert('proposals', 'proposals', { ...o, opportunity_id: g.opportunities, version: 1, amount: '100' });
  await insert('contracts', 'contracts', {
    ...o,
    client_id: g.clients,
    proposal_id: g.proposals,
    code: 'C-1',
    title: 'Contratto',
    kind: 'recurring',
  });
  const subscription = { ...o, service_name: 'Servizio', period: 'monthly', amount: '10', starts_on: '2026-11-01', next_renewal_on: '2026-12-01' };
  await insert('subscriptions.sold', 'subscriptions', {
    ...subscription,
    direction: 'sold',
    client_id: g.clients,
    contract_id: g.contracts,
  });
  await insert('subscriptions.purchased', 'subscriptions', { ...subscription, direction: 'purchased', supplier_id: g.suppliers });
  const invoice = { ...o, number: '1', issue_date: '2026-11-01', net_amount: '10', vat_amount: '0', total_amount: '10', source_hash: 'h' };
  await insert('invoices.issued', 'invoices', {
    ...invoice,
    direction: 'issued',
    fic_document_id: 'F-1',
    client_id: g.clients,
    contract_id: g.contracts,
    subscription_id: g['subscriptions.sold'],
  });
  await insert('invoices.received', 'invoices', {
    ...invoice,
    direction: 'received',
    fic_document_id: 'F-2',
    supplier_id: g.suppliers,
  });
  await insert('invoice_payments', 'invoice_payments', {
    ...o,
    invoice_id: g['invoices.issued'],
    fic_payment_id: 'P-1',
    amount: '10',
    status: 'not_paid',
    source_hash: 'h',
  });
  await insert('commission_agreements', 'commission_agreements', {
    ...o,
    supplier_id: g.suppliers,
    scope: 'contract',
    contract_id: g.contracts,
    subscription_id: g['subscriptions.sold'],
    client_id: g.clients,
    base: 'collected',
    rate_percent: '10',
    valid_from: '2026-11-01',
  });
  const commission = { ...o, agreement_id: g.commission_agreements, supplier_id: g.suppliers, base_amount: '10', accrued_on: '2026-11-01' };
  await insert('commissions.accrual', 'commissions', {
    ...commission,
    kind: 'accrual',
    invoice_id: g['invoices.issued'],
    invoice_payment_id: g.invoice_payments,
    contract_id: g.contracts,
    amount: '1',
  });
  await insert('commissions.contract', 'commissions', {
    ...commission,
    kind: 'accrual',
    contract_id: g.contracts,
    amount: '1',
    status: 'payable',
    payable_declared_by: g.users,
    payable_declared_at: new Date(),
  });
  await insert('invoices.credit_note', 'invoices', {
    ...invoice,
    direction: 'issued',
    document_type: 'credit_note',
    fic_document_id: 'NC-1',
    client_id: g.clients,
  });
  await insert('commission_credit_note_reviews', 'commission_credit_note_reviews', {
    ...o,
    credit_note_id: g['invoices.credit_note'],
    client_id: g.clients,
  });
  await insert('commissions.reversal', 'commissions', {
    ...commission,
    kind: 'reversal',
    reverses_id: g['commissions.accrual'],
    credit_note_review_id: g.commission_credit_note_reviews,
    amount: '-1',
  });
  await sql`
    update commission_credit_note_reviews set status = 'reversed', closed_at = now(), closed_by = ${g.users ?? null}
    where id = ${g.commission_credit_note_reviews ?? null}`;
  // pagamento e righe coperte nella stessa transazione: la somma si controlla alla fine
  await sql.begin(async (tx) => {
    const [payment] = await tx`
      insert into commission_payments ${tx({
        ...o,
        supplier_id: g.suppliers,
        paid_on: '2026-11-10',
        amount: '1',
        supplier_invoice_id: g['invoices.received'],
        invoice_payment_id: g.invoice_payments,
        proof_ref: 'prova-1',
        confirmed_by: g.users,
      })} returning id`;
    g.commission_payments = payment?.id as string;
    await tx`
      insert into commission_payment_items (organization_id, payment_id, commission_id, amount)
      values (${org}, ${g.commission_payments ?? null}, ${g['commissions.accrual'] ?? null}, 1)`;
  });
  await insert('deadlines', 'deadlines', {
    ...o,
    kind: 'manual',
    title: 'Scadenza',
    due_on: '2026-12-01',
    owner_user_id: g.users,
    closed_by: g.users,
  });
  await insert('tax_payments', 'tax_payments', {
    ...o,
    title: 'F24',
    reference_year: 2026,
    due_on: '2026-12-16',
    amount: '10',
    source: 'manual',
    confirmed_by: g.users,
  });
  await insert('mail_runs', 'mail_runs', { ...o, purpose: 'leads', trigger: 'manual', requested_by: g.users });
  await insert('mail_lead_candidates', 'mail_lead_candidates', {
    ...o,
    run_id: g.mail_runs,
    message_id: `m${randomBytes(4).toString('hex')}`,
    thread_id: 't1',
    sender_address: 'mittente@example.test',
    received_at: new Date(),
  });
  await sql`update mail_lead_candidates set status = 'accepted', lead_id = ${g.leads ?? null}, decided_by = ${g.users ?? null},
    decided_at = now() where id = ${g.mail_lead_candidates ?? null}`;
  await insert('owner_sessions', 'owner_sessions', {
    ...o,
    user_id: g.users,
    token_hash: hash(),
    expires_at: new Date(Date.now() + 600_000),
  });
  return g;
}
