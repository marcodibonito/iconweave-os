import {
  type FicConnectionResponse,
  IMPORT_OUTCOME_CODES,
  IMPORT_STATUSES,
  IMPORT_TRIGGERS,
  IMPORT_WARNING_CODES,
  type ImportCounts,
  type ImportRunResponse,
  INSTALLMENT_STATUSES,
  INVOICE_DIRECTIONS,
  INVOICE_DOCUMENT_TYPES,
  INVOICE_PAYMENT_STATUSES,
  type InvoiceResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  connectionHeadline,
  connectionIssues,
  counterpartyOf,
  documentLabel,
  documentRefLabel,
  DOCUMENT_TYPE,
  IMPORT_COUNT_LABELS,
  IMPORT_OUTCOME,
  IMPORT_STATUS,
  IMPORT_TRIGGER,
  IMPORT_WARNING,
  importCountsText,
  installmentLabel,
  isActiveImport,
  paymentStatusFilterLabel,
  paymentStatusLabel,
  REVERSED_NOTE,
  sameAmount,
} from './invoice-labels';

const counts: ImportCounts = {
  documentsRead: 0,
  documentsCreated: 0,
  documentsUpdated: 0,
  documentsUnchanged: 0,
  documentsSkipped: 0,
  documentsMissing: 0,
  paymentsRemoved: 0,
  entitiesCreated: 0,
  deadlinesCreated: 0,
  deadlinesClosed: 0,
  deadlinesCancelled: 0,
  emailsFilled: 0,
};

const run = (overrides: Partial<ImportRunResponse> = {}): ImportRunResponse => ({
  id: '00000000-0000-4000-8000-000000000001',
  source: 'fatture_in_cloud',
  trigger: 'manual',
  requestedBy: null,
  status: 'completed',
  outcomeCode: null,
  ruleCode: null,
  message: null,
  windowFrom: '2025-01-01',
  windowTo: '2026-11-13',
  requestedAt: '2026-11-13T08:00:00.000Z',
  startedAt: '2026-11-13T08:00:01.000Z',
  finishedAt: '2026-11-13T08:00:09.000Z',
  counts,
  clientEmailsRead: true,
  warnings: [],
  ...overrides,
});

const allowed = { operationType: 'fic.issued_invoices.list', allowed: true, ruleCode: 'ALLOWED', reason: 'ok' };
const allowedReceived = { ...allowed, operationType: 'fic.received_invoices.list' };

const connection = (overrides: Partial<FicConnectionResponse> = {}): FicConnectionResponse => ({
  resource: 'fic:azienda-configurata',
  agentKey: 'cfo',
  permission: { allowed: true, checks: [allowed, allowedReceived] },
  optionalChecks: [],
  configured: 'yes',
  lastRun: run(),
  activeRun: null,
  ...overrides,
});

const invoice = (overrides: Partial<InvoiceResponse> = {}): InvoiceResponse => ({
  id: '00000000-0000-4000-8000-0000000000aa',
  direction: 'issued',
  documentType: 'invoice',
  ficDocumentId: '101',
  number: '12/2026',
  issueDate: '2026-10-01',
  client: { id: 'c1', name: 'Rossi Srl', vatNumber: '01234567897', createdByImport: false },
  supplier: null,
  netAmount: '1000.00',
  vatAmount: '220.00',
  totalAmount: '1220.00',
  currency: 'EUR',
  dueDate: '2026-11-01',
  dueAmount: '1220.00',
  paidAmount: '0.00',
  openAmount: '1220.00',
  paymentStatus: 'unpaid',
  category: null,
  nextDueDate: '2026-11-01',
  lastPaidOn: null,
  contractId: null,
  subscriptionId: null,
  missingSince: null,
  importedAt: '2026-11-13T08:00:05.000Z',
  updatedAt: '2026-11-13T08:00:05.000Z',
  ...overrides,
});

describe('documenti', () => {
  it('fattura e nota di credito hanno nomi distinti, nei due versi', () => {
    expect(DOCUMENT_TYPE.invoice.label).toBe('Fattura');
    expect(DOCUMENT_TYPE.credit_note.label).toBe('Nota di credito');
    expect(documentLabel('issued', 'invoice')).toBe('Fattura emessa');
    expect(documentLabel('received', 'invoice')).toBe('Fattura ricevuta');
    expect(documentLabel('issued', 'credit_note')).toBe('Nota di credito emessa');
    expect(documentLabel('received', 'credit_note')).toBe('Nota di credito ricevuta');
  });

  it('ogni stato di pagamento ha un nome per ogni verso e tipo', () => {
    for (const direction of INVOICE_DIRECTIONS) {
      for (const type of INVOICE_DOCUMENT_TYPES) {
        for (const status of INVOICE_PAYMENT_STATUSES) expect(paymentStatusLabel(direction, type, status).label).toBeTruthy();
      }
      for (const status of INVOICE_PAYMENT_STATUSES) expect(paymentStatusFilterLabel(direction, status)).toBeTruthy();
    }
  });

  it('la fattura emessa si incassa, la ricevuta si paga', () => {
    expect(paymentStatusLabel('issued', 'invoice', 'unpaid').label).toBe('Da incassare');
    expect(paymentStatusLabel('received', 'invoice', 'unpaid').label).toBe('Da pagare');
    expect(paymentStatusLabel('issued', 'invoice', 'paid')).toEqual({ label: 'Incassata', tone: 'success' });
    expect(paymentStatusLabel('received', 'invoice', 'partial').label).toBe('Pagata in parte');
  });

  it('stornata (0057): etichetta neutra «Stornata», distinta da «Da incassare» e «Da pagare»; filtro «Stornate»', () => {
    expect(INVOICE_PAYMENT_STATUSES).toContain('reversed');
    expect(paymentStatusLabel('issued', 'invoice', 'reversed')).toEqual({ label: 'Stornata', tone: 'neutral' });
    expect(paymentStatusLabel('received', 'invoice', 'reversed')).toEqual({ label: 'Stornata', tone: 'neutral' });
    expect(paymentStatusLabel('issued', 'invoice', 'unpaid').tone).not.toBe('neutral');
    expect(paymentStatusLabel('issued', 'credit_note', 'reversed')).toEqual({ label: 'Nota di credito · stornata', tone: 'neutral' });
    for (const direction of INVOICE_DIRECTIONS) {
      expect(paymentStatusFilterLabel(direction, 'reversed')).toBe('Stornate');
      expect(paymentStatusLabel(direction, 'invoice', 'reversed').label).not.toMatch(/incass|pagar|scadut/i);
    }
    expect(REVERSED_NOTE).toContain('dovuto e residuo valgono zero');
  });

  it('la nota di credito non sembra un credito da incassare né un debito: etichetta neutra, senza allarme', () => {
    for (const direction of INVOICE_DIRECTIONS) {
      for (const status of INVOICE_PAYMENT_STATUSES) {
        const label = paymentStatusLabel(direction, 'credit_note', status);
        expect(label.tone).toBe('neutral');
        expect(label.label).not.toMatch(/incass|pagar|scadut/i);
      }
    }
    expect(paymentStatusLabel('issued', 'credit_note', 'unpaid').label).toBe('Nota di credito');
  });

  it('confronta importi decimali senza numeri in virgola mobile', () => {
    expect(sameAmount('1220.00', '1220.00')).toBe(true);
    expect(sameAmount('1220', '1220.00')).toBe(true);
    expect(sameAmount('1220.5', '1220.50')).toBe(true);
    expect(sameAmount('1000.00', '1220.00')).toBe(false);
    // 0.1 + 0.2 in virgola mobile non fa 0.3: qui conta solo il testo
    expect(sameAmount('0.30', '0.3')).toBe(true);
    expect(sameAmount('99999999999.99', '99999999999.98')).toBe(false);
    expect(sameAmount('abc', 'abc')).toBe(false);
  });

  it('controparte: cliente per le emesse, fornitore per le ricevute, con la loro scheda', () => {
    expect(counterpartyOf(invoice())).toEqual({ label: 'Cliente', name: 'Rossi Srl', href: '/clienti/c1', createdByImport: false });
    const received = invoice({
      direction: 'received',
      client: null,
      supplier: { id: 's 1', name: 'Hosting Spa', vatNumber: null, createdByImport: true },
    });
    expect(counterpartyOf(received)).toEqual({ label: 'Fornitore', name: 'Hosting Spa', href: '/fornitori/s%201', createdByImport: true });
    expect(counterpartyOf(invoice({ client: null }))).toBeNull();
  });
});

describe('rate', () => {
  it('ogni stato della rata ha un nome, nei due versi', () => {
    for (const direction of INVOICE_DIRECTIONS) {
      for (const status of INSTALLMENT_STATUSES) expect(installmentLabel({ status, removedAt: null }, direction).label).toBeTruthy();
    }
  });

  it('rata rimossa e rata stornata sono distinte da quelle valide', () => {
    expect(installmentLabel({ status: 'paid', removedAt: '2026-11-10T00:00:00Z' }, 'issued')).toEqual({ label: 'Rimossa', tone: 'neutral' });
    expect(installmentLabel({ status: 'reversed', removedAt: null }, 'issued')).toEqual({ label: 'Stornata', tone: 'neutral' });
    expect(installmentLabel({ status: 'not_paid', removedAt: null }, 'issued').label).toBe('Da incassare');
    expect(installmentLabel({ status: 'paid', removedAt: null }, 'received').label).toBe('Pagata');
  });
});

describe('importazioni', () => {
  it('ogni stato, esito, avviso e origine ha un nome in italiano', () => {
    for (const status of IMPORT_STATUSES) expect(IMPORT_STATUS[status].label).toBeTruthy();
    for (const code of IMPORT_OUTCOME_CODES) expect(IMPORT_OUTCOME[code]).toBeTruthy();
    for (const code of IMPORT_WARNING_CODES) expect(IMPORT_WARNING[code]).toBeTruthy();
    for (const trigger of IMPORT_TRIGGERS) expect(IMPORT_TRIGGER[trigger]).toBeTruthy();
  });

  it('ogni conteggio ha la sua etichetta, una sola volta', () => {
    const keys = IMPORT_COUNT_LABELS.map((item) => item.key).sort();
    expect(keys).toEqual(Object.keys(counts).sort());
  });

  it('in coda e in corso sono attive; le altre no', () => {
    expect(isActiveImport('queued')).toBe(true);
    expect(isActiveImport('running')).toBe(true);
    for (const status of ['completed', 'failed', 'skipped'] as const) expect(isActiveImport(status)).toBe(false);
  });

  it('riassume i conteggi diversi da zero, sempre con i letti', () => {
    expect(importCountsText(counts)).toBe('0 documenti letti');
    expect(importCountsText({ ...counts, documentsRead: 12, documentsCreated: 1, documentsUpdated: 3 })).toBe(
      '12 documenti letti · 1 nuovo · 3 aggiornati',
    );
  });

  it('riferimento del documento negli avvisi', () => {
    expect(documentRefLabel('issued:123')).toBe('emesso con identificativo 123 in Fatture in Cloud');
    expect(documentRefLabel('received:9')).toBe('ricevuto con identificativo 9 in Fatture in Cloud');
    expect(documentRefLabel(null)).toBeNull();
    expect(documentRefLabel('altro')).toBe('altro');
  });
});

describe('stato del collegamento', () => {
  it('pronto: permesso concesso e chiave provata', () => {
    expect(connectionIssues(connection())).toEqual([]);
    expect(connectionHeadline(connection())).toEqual({ label: 'Pronto', tone: 'success' });
  });

  it('permesso non concesso: indica le letture negate e la regola', () => {
    const denied = { ...allowedReceived, allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'manca' };
    const issues = connectionIssues(connection({ permission: { allowed: false, checks: [allowed, denied] } }));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.kind).toBe('permission');
    expect(issues[0]?.details).toEqual(["Lettura delle fatture ricevute: L'agente non ha il permesso per questa operazione."]);
    expect(connectionHeadline(connection({ permission: { allowed: false, checks: [allowed, denied] } })).label).toBe('Permesso non concesso');
  });

  it("arresto di emergenza: detto come tale, non come permesso mancante", () => {
    const stopped = { ...allowed, allowed: false, ruleCode: 'EMERGENCY_STOP', reason: 'stop' };
    const value = connection({ permission: { allowed: false, checks: [stopped, { ...stopped, operationType: 'fic.received_invoices.list' }] } });
    expect(connectionIssues(value).map((issue) => issue.kind)).toEqual(['emergency-stop']);
    expect(connectionHeadline(value)).toEqual({ label: 'Arresto di emergenza', tone: 'danger' });
  });

  it('chiave non configurata e mai provata sono due stati diversi', () => {
    expect(connectionIssues(connection({ configured: 'no' })).map((issue) => issue.kind)).toEqual(['not-configured']);
    expect(connectionHeadline(connection({ configured: 'no' })).label).toBe('Chiave non configurata');
    expect(connectionIssues(connection({ configured: 'unknown', lastRun: null })).map((issue) => issue.kind)).toEqual(['unverified']);
    expect(connectionHeadline(connection({ configured: 'unknown', lastRun: null })).label).toBe('Da verificare');
  });

  it("l'ultima importazione non completata si segnala anche con la chiave configurata", () => {
    const failed = run({ status: 'failed', outcomeCode: 'UNAUTHORIZED', message: 'Token non valido.' });
    const issues = connectionIssues(connection({ lastRun: failed }));
    expect(issues.map((issue) => issue.kind)).toEqual(['last-failed']);
    expect(issues[0]?.text).toContain(IMPORT_OUTCOME.UNAUTHORIZED);
  });

  it('più problemi insieme: tutti elencati, il titolo dice il primo', () => {
    const denied = { ...allowed, allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'manca' };
    const value = connection({ configured: 'no', permission: { allowed: false, checks: [denied, allowedReceived] } });
    expect(connectionIssues(value).map((issue) => issue.kind)).toEqual(['permission', 'not-configured']);
    expect(connectionHeadline(value).label).toBe('Permesso non concesso');
  });

  it('mai valori della chiave: i testi non contengono la risorsa interna né variabili del worker con valori', () => {
    const value = connection({ configured: 'no' });
    const text = JSON.stringify(connectionIssues(value));
    expect(text).toContain('FIC_ACCESS_TOKEN');
    expect(text).not.toMatch(/FIC_ACCESS_TOKEN=/);
  });
});
