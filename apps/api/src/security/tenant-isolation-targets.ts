import type { ApiRoute } from './route-inventory.js';
import { routeKey } from './route-inventory.js';

// Catalogo CHIUSO della prova T09 (puntata 81): per ogni rotta dell'API con un parametro nel percorso, da dove prendere
// il valore dell'azienda B e il corpo valido (senza, la validazione risponderebbe 400 prima del controllo dell'azienda e
// la prova non varrebbe). Una rotta nuova con parametri non elencata qui, o una voce senza rotta, fa fallire la prova.

/** Tabelle da cui si prende una riga dell'azienda B (`organization_id` = B). */
export const TENANT_TABLES = [
  'agent_reports',
  'agent_tasks',
  'approvals',
  'backup_runs',
  'bank_accounts',
  'bank_statement_imports',
  'bank_transactions',
  'calendar_sync_runs',
  'client_contacts',
  'clients',
  'commercial_chains',
  'commission_agreements',
  'commission_credit_note_reviews',
  'commission_payments',
  'commissions',
  'contracts',
  'deadlines',
  'external_action_ledger',
  'fic_expense_categories',
  'gate_decisions',
  'import_runs',
  'initiative_journal_entries',
  'initiatives',
  'internal_transfers',
  'invoice_payment_updates',
  'invoices',
  'leads',
  'mail_lead_candidates',
  'mail_runs',
  'manual_expenses',
  'model_calls',
  'model_catalog_entries',
  'model_comparison_items',
  'model_comparisons',
  'model_data_class_overrides',
  'notifications',
  'opportunities',
  'outbound_emails',
  'payment_matches',
  'proposals',
  'retention_runs',
  'service_catalog_items',
  'subscriptions',
  'suppliers',
  'tax_payments',
] as const;
export type TenantTable = (typeof TENANT_TABLES)[number];

export type ParamSource =
  /** Identificativo di una riga di B nella tabella. */
  | { kind: 'row'; table: TenantTable }
  /** Azione logica di una riga del registro di B. */
  | { kind: 'logical_action' }
  /** Chiave del gruppo di un'uscita di B (impronta del testo del movimento). */
  | { kind: 'expense_group' }
  /** Chiave fissa (non un identificativo di un'azienda: vale per tutte). */
  | { kind: 'key'; value: string };

export type TenantTarget =
  | {
      kind: 'tested';
      params: Readonly<Record<string, ParamSource>>;
      /** Corpo JSON valido per la rotta (assente per GET e per le rotte senza corpo). */
      body?: unknown;
    }
  | {
      /** Rotta con soli parametri-chiave: legge o scrive i dati dell'azienda della sessione, non ha un id di B da provare. */
      kind: 'exempt';
      reason: string;
    };

const row = (table: TenantTable): ParamSource => ({ kind: 'row', table });
const key = (value: string): ParamSource => ({ kind: 'key', value });
const id = (table: TenantTable, body?: unknown): TenantTarget => ({ kind: 'tested', params: { id: row(table) }, ...(body === undefined ? {} : { body }) });

const KEY_ONLY = 'Solo una chiave (gate, agente o compito), uguale per ogni azienda: la rotta lavora sull’azienda della sessione.';
const REASON = 'Prova di sicurezza: tentativo su un’altra azienda';
const DATE = '2026-11-20';
/** Identificativo fisso dentro un corpo (mai cercato: la rotta deve fermarsi prima, sull'identificativo del percorso). */
const FIXED_ID = '00000000-0000-4000-8000-000000000000';
const CSV_PROFILE = {
  format: 'csv',
  delimiter: ',',
  encoding: 'utf-8',
  headerRow: 1,
  skipTop: 0,
  skipBottom: 0,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  columns: {
    bookingDate: { kind: 'header', header: 'Data' },
    valueDate: null,
    amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
    description: null,
    counterparty: null,
    reference: null,
  },
};

export const TENANT_TARGETS: Readonly<Record<string, TenantTarget>> = Object.freeze({
  'GET /actions/:id': { kind: 'tested', params: { id: { kind: 'logical_action' } } },
  'POST /actions/:id/reconcile': { kind: 'tested', params: { id: { kind: 'logical_action' } }, body: {} },
  'GET /agent-reports/:id': id('agent_reports'),
  'GET /agent-reports/:id/claim-review': id('agent_reports'),
  'POST /agent-reports/:id/resume': id('agent_reports', {}),
  'PUT /agent-reports/:id/verdict': id('agent_reports', { verdict: 'accepted', note: null, expectedVersion: 0 }),
  'PUT /agent-reports/manual-baselines/:taskKey': { kind: 'exempt', reason: KEY_ONLY },
  'GET /agent-reports/manual-baselines/:taskKey/versions': { kind: 'exempt', reason: KEY_ONLY },
  'PUT /agent-reports/schedules/:taskKey': { kind: 'exempt', reason: KEY_ONLY },
  'GET /agent-reports/schedules/:taskKey/preview': { kind: 'exempt', reason: KEY_ONLY },
  'GET /approvals/:id': id('approvals'),
  'POST /approvals/:id/decision': id('approvals', {
    decision: 'approve',
    expectedPayloadHash: 'a'.repeat(64),
    expectedVersion: 1,
  }),
  'POST /approvals/:id/present': id('approvals', { expectedVersion: 1 }),
  'POST /approvals/:id/requeue': id('approvals', { expectedVersion: 1 }),
  'POST /approvals/:id/revoke': id('approvals', { expectedVersion: 1, reason: REASON }),
  'GET /backups/:id': id('backup_runs'),
  'POST /backups/:id/restore-test': id('backup_runs', {}),
  'GET /bank-accounts/:id': id('bank_accounts'),
  'PATCH /bank-accounts/:id': id('bank_accounts', { name: 'Conto rinominato' }),
  'PUT /bank-accounts/:id/fic-payment-account': id('bank_accounts', { ficPaymentAccountId: null }),
  'GET /bank-accounts/:id/import-profiles': id('bank_accounts'),
  'PUT /bank-accounts/:id/import-profiles/:format': { kind: 'tested', params: { id: row('bank_accounts'), format: key('csv') }, body: { expectedVersion: 0, config: CSV_PROFILE } },
  'GET /bank-statements/:id': id('bank_statement_imports'),
  'GET /bank-transactions/:id': id('bank_transactions'),
  'GET /bank-transactions/:id/classification': id('bank_transactions'),
  'POST /bank-transactions/:id/classification': id('bank_transactions', { outcome: 'not_expense', reason: REASON, expectedVersion: 0 }),
  'POST /bank-transactions/:id/classification/cancel': id('bank_transactions', { reason: REASON, expectedVersion: 1 }),
  'GET /calendar/deadlines/:deadlineId': { kind: 'tested', params: { deadlineId: row('deadlines') } },
  'GET /calendar/sync-runs/:id': id('calendar_sync_runs'),
  'GET /clients/:id': id('clients'),
  'PATCH /clients/:id': id('clients', { name: 'Nome cambiato' }),
  'POST /clients/:id/fic-email': id('clients', { address: 'scelta@example.test' }),
  'POST /clients/:id/contacts': id('clients', { fullName: 'Referente estraneo' }),
  'PATCH /clients/:id/contacts/:contactId': { kind: 'tested', params: { id: row('clients'), contactId: row('client_contacts') }, body: { fullName: 'Altro' } },
  'GET /commercial-chains/:id': id('commercial_chains'),
  'POST /commercial-chains/:id/cancel': id('commercial_chains', { reason: REASON }),
  'GET /commission-agreements/:id': id('commission_agreements'),
  'PATCH /commission-agreements/:id': id('commission_agreements', { validTo: '2027-12-31' }),
  'POST /commission-agreements/:id/end': id('commission_agreements', { validTo: DATE }),
  'GET /commission-payments/:id': id('commission_payments'),
  'GET /commission-reviews/:id': id('commission_credit_note_reviews'),
  'POST /commission-reviews/:id/close': id('commission_credit_note_reviews', { outcome: 'no_effect', note: REASON }),
  'GET /commissions/:id': id('commissions'),
  'POST /commissions/:id/payable': id('commissions', {}),
  'GET /contracts/:id': id('contracts'),
  'PATCH /contracts/:id': id('contracts', { title: 'Titolo cambiato' }),
  'POST /contracts/:id/status': id('contracts', { status: 'active' }),
  'GET /deadlines/:id': id('deadlines'),
  'PATCH /deadlines/:id': id('deadlines', { title: 'Titolo cambiato' }),
  'POST /deadlines/:id/cancel': id('deadlines', { reason: REASON }),
  'POST /deadlines/:id/close': id('deadlines', { evidence: REASON }),
  'GET /expenses/categories/:id/vat-rate': id('fic_expense_categories'),
  'PUT /expenses/categories/:id/vat-rate': id('fic_expense_categories', { vatRate: '22', reason: null, expectedVersion: 0 }),
  'GET /expenses/unclassified/groups/:key': { kind: 'tested', params: { key: { kind: 'expense_group' } } },
  'GET /gates/:gateKey': { kind: 'exempt', reason: KEY_ONLY },
  'GET /gates/:gateKey/decisions': { kind: 'exempt', reason: KEY_ONLY },
  'POST /gates/:gateKey/decisions': { kind: 'exempt', reason: KEY_ONLY },
  'GET /gates/:gateKey/decisions/:id': { kind: 'tested', params: { gateKey: key('G1'), id: row('gate_decisions') } },
  'GET /imports/:id': id('import_runs'),
  'GET /initiatives/:id': id('initiatives'),
  'PATCH /initiatives/:id': id('initiatives', { expectedVersion: 1, title: 'Titolo cambiato' }),
  'GET /initiatives/:id/journal': id('initiatives'),
  'POST /initiatives/:id/journal': id('initiatives', { kind: 'note', text: 'Nota estranea' }),
  'POST /initiatives/:id/journal/:entryId/reversal': {
    kind: 'tested',
    params: { id: row('initiatives'), entryId: row('initiative_journal_entries') },
    body: { reason: REASON },
  },
  'POST /initiatives/:id/transitions': id('initiatives', { to: 'CANCELLED', expectedVersion: 1, reason: REASON }),
  'GET /internal-transfers/:id': id('internal_transfers'),
  'POST /internal-transfers/:id/cancel': id('internal_transfers', { reason: REASON }),
  'GET /invoice-payment-updates/:id': id('invoice_payment_updates'),
  'GET /invoices/:id': id('invoices'),
  'PATCH /invoices/:id': id('invoices', { contractId: null, subscriptionId: null }),
  'GET /leads/:id': id('leads'),
  'PATCH /leads/:id': id('leads', { message: 'Messaggio cambiato' }),
  'POST /leads/:id/convert': id('leads', { clientId: FIXED_ID }),
  'POST /leads/:id/discard': id('leads', { reason: REASON }),
  'GET /ledger/:id': id('external_action_ledger'),
  'POST /ledger/:id/manual-reconciliation': id('external_action_ledger', {
    outcome: 'not_occurred',
    checked: REASON,
    duplicatePrevention: REASON,
  }),
  'POST /ledger/:id/verification': id('external_action_ledger', {}),
  'GET /mail/candidates/:id': id('mail_lead_candidates'),
  'POST /mail/candidates/:id/accept': id('mail_lead_candidates', {}),
  'POST /mail/candidates/:id/discard': id('mail_lead_candidates', { reason: REASON }),
  'GET /mail/imports/:id': id('mail_runs'),
  'GET /manual-expenses/:id': id('manual_expenses'),
  'POST /manual-expenses/:id/cancel': id('manual_expenses', { reason: REASON }),
  'PUT /models/assignments/:agentKey': { kind: 'exempt', reason: KEY_ONLY },
  'GET /models/assignments/:agentKey/history': { kind: 'exempt', reason: KEY_ONLY },
  // tetto mensile per agente (puntata 86): chiave dell'agente, dati dell'azienda della sessione
  'PUT /models/budget/agents/:agentKey': { kind: 'exempt', reason: KEY_ONLY },
  'GET /models/budget/agents/:agentKey/versions': { kind: 'exempt', reason: KEY_ONLY },
  'GET /models/calls/:id': id('model_calls'),
  'GET /models/catalog/:id': id('model_catalog_entries'),
  'PATCH /models/catalog/:id': id('model_catalog_entries', { expectedVersion: 1, label: 'Voce cambiata' }),
  'GET /models/comparisons/:id': id('model_comparisons'),
  'POST /models/comparisons/:id/cancel': id('model_comparisons', {}),
  'PUT /models/comparisons/:id/items/:itemId/vote': {
    kind: 'tested',
    params: { id: row('model_comparisons'), itemId: row('model_comparison_items') },
    body: { scores: {}, note: null, expectedVersion: 0 },
  },
  'POST /models/comparisons/:id/reveal': id('model_comparisons', { confirmEarly: true }),
  'GET /models/overrides/:id': id('model_data_class_overrides'),
  'POST /models/overrides/:id/renew': id('model_data_class_overrides', { reason: REASON }),
  'POST /models/overrides/:id/revoke': id('model_data_class_overrides', { note: REASON }),
  'GET /notifications/:id': id('notifications'),
  'GET /opportunities/:id': id('opportunities'),
  'PATCH /opportunities/:id': id('opportunities', { title: 'Titolo cambiato' }),
  'POST /opportunities/:id/close': id('opportunities', { outcome: 'lost', reason: REASON }),
  'GET /opportunities/:id/margin': id('opportunities'),
  'GET /opportunities/:id/outcome': id('opportunities'),
  'POST /opportunities/:id/proposals': id('opportunities', { amount: '100.00' }),
  'PATCH /opportunities/:id/proposals/:proposalId/status': {
    kind: 'tested',
    params: { id: row('opportunities'), proposalId: row('proposals') },
    body: { status: 'sent' },
  },
  'GET /outbound-emails/:id': id('outbound_emails'),
  'GET /outbound-emails/:id/attachment': id('outbound_emails'),
  'GET /payment-matches/:id': id('payment_matches'),
  'POST /payment-matches/:id/cancel': id('payment_matches', { reason: REASON }),
  'GET /retention/runs/:id': id('retention_runs'),
  'GET /service-catalog/:id': id('service_catalog_items'),
  'PATCH /service-catalog/:id': id('service_catalog_items', { description: 'Descrizione cambiata' }),
  'GET /subscriptions/:id': id('subscriptions'),
  'PATCH /subscriptions/:id': id('subscriptions', { serviceName: 'Servizio cambiato' }),
  'POST /subscriptions/:id/cancel': id('subscriptions', { cancelledOn: DATE }),
  'POST /subscriptions/:id/renew': id('subscriptions', { evidence: REASON }),
  'POST /subscriptions/:id/resume': id('subscriptions', {}),
  'POST /subscriptions/:id/suspend': id('subscriptions', {}),
  'GET /suppliers/:id': id('suppliers'),
  'PATCH /suppliers/:id': id('suppliers', { name: 'Nome cambiato' }),
  'POST /suppliers/:id/fic-email': id('suppliers', { address: 'scelta@example.test' }),
  'GET /tasks/:id': id('agent_tasks'),
  'PATCH /tasks/:id': id('agent_tasks', { expectedVersion: 1, title: 'Titolo cambiato' }),
  'POST /tasks/:id/questions/answer': id('agent_tasks', { reportId: '00000000-0000-4000-8000-000000000091', answers: [{ index: 0, text: REASON }] }),
  'POST /tasks/:id/closure/accept': id('agent_tasks', { reportId: '00000000-0000-4000-8000-000000000091', expectedVersion: 1 }),
  'POST /tasks/:id/closure/decline': id('agent_tasks', { reportId: '00000000-0000-4000-8000-000000000091', expectedVersion: 1, reason: REASON }),
  'GET /tasks/:id/notes': id('agent_tasks'),
  'GET /tasks/:id/timeline': id('agent_tasks'),
  'POST /tasks/:id/notes': id('agent_tasks', { body: 'Nota estranea' }),
  'POST /tasks/:id/take-over': id('agent_tasks', { expectedVersion: 1 }),
  'POST /tasks/:id/transitions': id('agent_tasks', { to: 'cancelled', expectedVersion: 1, reason: REASON }),
  'GET /tax-payments/:id': id('tax_payments'),
  'PATCH /tax-payments/:id': id('tax_payments', { title: 'Titolo cambiato' }),
  'POST /tax-payments/:id/cancel': id('tax_payments', { reason: REASON }),
  'POST /tax-payments/:id/confirm': id('tax_payments', {}),
  'POST /tax-payments/:id/pay': id('tax_payments', { paidOn: DATE, receiptRef: 'quietanza-estranea' }),
});

export interface CoverageResult {
  /** Rotte con parametri senza voce nel catalogo. */
  missing: string[];
  /** Voci del catalogo senza rotta (rotta tolta o rinominata). */
  stale: string[];
  /** Voci con parametri diversi da quelli della rotta. */
  mismatched: string[];
}

/** Confronto puro tra l'inventario e il catalogo: tutto deve combaciare, parametro per parametro. */
export function compareCoverage(routes: readonly ApiRoute[], targets: Readonly<Record<string, TenantTarget>>): CoverageResult {
  const withParams = routes.filter((route) => route.params.length > 0);
  const keys = new Set(withParams.map(routeKey));
  const missing = withParams.map(routeKey).filter((k) => !Object.hasOwn(targets, k));
  const stale = Object.keys(targets).filter((k) => !keys.has(k));
  const mismatched: string[] = [];
  for (const route of withParams) {
    const target = targets[routeKey(route)];
    if (!target || target.kind === 'exempt') continue;
    const declared = Object.keys(target.params).sort().join(',');
    if (declared !== [...route.params].sort().join(',')) mismatched.push(routeKey(route));
  }
  return { missing, stale, mismatched };
}
