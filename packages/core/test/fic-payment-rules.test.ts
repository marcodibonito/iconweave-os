import { describe, expect, it } from 'vitest';
import {
  FIC_DOCUMENT_CHANGED,
  ficInstallmentOutcome,
  ficPaymentBlockers,
  type FicPaymentInstallment,
  type FicPaymentRequestInput,
  ficPaymentLogicalActionId,
  type FicInstallmentChange,
  planPaymentsListUpdate,
} from '../src/index.js';

// Regole pure della registrazione di incassi, pagamenti e storni su Fatture in Cloud (puntata 58): ogni blocco e il
// piano dell'elenco delle rate che lascia identiche le altre rate. Dati inventati.

const installment = (over: Partial<FicPaymentInstallment> = {}): FicPaymentInstallment => ({
  status: 'not_paid',
  removed: false,
  documentMissing: false,
  documentReversed: false,
  amount: '122.00',
  allocated: '0',
  issueDate: '2026-10-01',
  ...over,
});

const request = (over: Partial<FicPaymentRequestInput> = {}): FicPaymentRequestInput => ({
  installment: installment(),
  action: 'paid',
  origin: 'manual',
  paidOn: '2026-11-20',
  hasAccount: true,
  today: '2026-11-25',
  ...over,
});

const codes = (input: FicPaymentRequestInput) => ficPaymentBlockers(input).map((b) => b.code);

describe('ficPaymentBlockers', () => {
  it('incasso di una rata aperta con data e conto: nessun blocco; storno senza data né conto: nessun blocco', () => {
    expect(codes(request())).toEqual([]);
    expect(codes(request({ action: 'reversed', paidOn: null, hasAccount: false }))).toEqual([]);
    // oggi stesso e il giorno dell'emissione vanno bene
    expect(codes(request({ paidOn: '2026-11-25' }))).toEqual([]);
    expect(codes(request({ paidOn: '2026-10-01' }))).toEqual([]);
  });

  it('rata o documento non aperti: gli stessi motivi della riconciliazione', () => {
    expect(codes(request({ installment: installment({ removed: true }) }))).toEqual(['INSTALLMENT_REMOVED']);
    expect(codes(request({ installment: installment({ status: 'reversed' }) }))).toEqual(['INSTALLMENT_REVERSED']);
    expect(codes(request({ installment: installment({ documentReversed: true }) }))).toEqual(['DOCUMENT_REVERSED']);
    expect(codes(request({ installment: installment({ status: 'paid' }) }))).toEqual(['INSTALLMENT_PAID_IN_FIC']);
    expect(codes(request({ installment: installment({ documentMissing: true }) }))).toEqual(['DOCUMENT_MISSING']);
  });

  it('importo a zero, rata abbinata in parte, storno di una rata abbinata', () => {
    expect(codes(request({ installment: installment({ amount: '0.00' }) }))).toEqual(['INSTALLMENT_ZERO_AMOUNT']);
    expect(codes(request({ installment: installment({ allocated: '50.00' }) }))).toEqual(['INSTALLMENT_PARTIALLY_MATCHED']);
    // tutta abbinata (pagata in banca, non in Fatture in Cloud): si registra per intero
    expect(codes(request({ installment: installment({ allocated: '122.00' }) }))).toEqual([]);
    expect(codes(request({ action: 'reversed', paidOn: null, hasAccount: false, installment: installment({ allocated: '122.00' }) }))).toEqual([
      'INSTALLMENT_MATCHED',
    ]);
  });

  it('dall’abbinamento: solo incasso o pagamento dell’intera rata', () => {
    const full = request({ origin: 'match', installment: installment({ allocated: '122.00' }), matchAllocated: '122.00' });
    expect(codes(full)).toEqual([]);
    expect(codes({ ...full, matchAllocated: '100.00' })).toEqual(['MATCH_NOT_FULL']);
    expect(codes({ ...full, matchAllocated: null })).toEqual(['MATCH_NOT_FULL']);
    expect(codes({ ...full, action: 'reversed', paidOn: null, hasAccount: false })).toContain('MATCH_NOT_FULL');
  });

  it('data mancante, non valida, nel futuro, prima dell’emissione; conto mancante', () => {
    expect(codes(request({ paidOn: null }))).toEqual(['DATE_MISSING']);
    expect(codes(request({ paidOn: '2026-02-30' }))).toEqual(['DATE_INVALID']);
    expect(codes(request({ paidOn: '2026-11-26' }))).toEqual(['DATE_IN_FUTURE']);
    expect(codes(request({ paidOn: '2026-09-30' }))).toEqual(['DATE_BEFORE_ISSUE']);
    expect(codes(request({ hasAccount: false }))).toEqual(['ACCOUNT_MISSING']);
  });

  it('lo storno non ha data né conto; ogni blocco ha il campo e le parole', () => {
    const blockers = ficPaymentBlockers(request({ action: 'reversed' }));
    expect(blockers.map((b) => [b.code, b.field])).toEqual([
      ['DATE_NOT_ALLOWED', 'paidOn'],
      ['ACCOUNT_NOT_ALLOWED', 'ficPaymentAccountId'],
    ]);
    for (const b of blockers) expect(b.message.length).toBeGreaterThan(10);
  });

  it('azione logica una per richiesta', () => {
    expect(ficPaymentLogicalActionId('7b0e6f4c-0000-4000-8000-000000000001')).toBe('fic:payment:7b0e6f4c-0000-4000-8000-000000000001');
  });
});

describe('planPaymentsListUpdate', () => {
  type Raw = Record<string, unknown>;
  const read = (item: Raw) => ({
    id: typeof item.id === 'string' ? item.id : null,
    amount: typeof item.amount === 'string' ? item.amount : null,
    dueDate: typeof item.due_date === 'string' ? item.due_date : null,
    status: typeof item.status === 'string' ? item.status : null,
    paidDate: typeof item.paid_date === 'string' ? item.paid_date : null,
  });
  const terms = { days: 30, type: 'standard' };
  const ei = { ei_payment_method: 'MP05' };
  const list = (): Raw[] => [
    { id: '11', amount: '61', due_date: '2026-10-31', status: 'paid', paid_date: '2026-10-30', payment_account: { id: '5' }, payment_terms: terms, ei_raw: ei },
    { id: '12', amount: '61', due_date: '2026-11-30', status: 'not_paid', payment_account: null, payment_terms: terms, ei_raw: ei },
    { id: '13', amount: '0', due_date: '2026-12-31', status: 'not_paid', payment_terms: terms, ei_raw: ei },
  ];
  const change = (over: Partial<FicInstallmentChange> = {}): FicInstallmentChange => ({
    paymentId: '12',
    action: 'paid',
    paidDate: '2026-11-20',
    paymentAccountId: 7,
    expectedAmount: '61.00',
    expectedDueDate: '2026-11-30',
    ...over,
  });

  it('incasso: solo la rata indicata cambia; le altre restano gli stessi oggetti, campo per campo', () => {
    const items = list();
    const plan = planPaymentsListUpdate(items, read, change());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.index).toBe(1);
    expect(plan.list).toHaveLength(3);
    expect(plan.list[0]).toBe(items[0]);
    expect(plan.list[2]).toBe(items[2]);
    expect(plan.list[1]).toEqual({
      id: '12',
      amount: '61',
      due_date: '2026-11-30',
      status: 'paid',
      paid_date: '2026-11-20',
      payment_account: { id: 7 },
      payment_terms: terms,
      ei_raw: ei,
    });
    // ei_raw e payment_terms rimandati come letti (stessi oggetti, mai ricalcolati)
    expect(plan.list[1]?.ei_raw).toBe(ei);
    expect(plan.list[1]?.payment_terms).toBe(terms);
    // l'elenco letto non cambia
    expect(items[1]?.status).toBe('not_paid');
  });

  it('storno: solo lo stato, conto e data come letti', () => {
    const plan = planPaymentsListUpdate(list(), read, change({ action: 'reversed', paidDate: null, paymentAccountId: null }));
    expect(plan.ok && plan.list[1]).toEqual({ ...list()[1], status: 'reversed' });
  });

  it('rata assente, ripetuta, con importo, scadenza o stato diversi ⇒ FIC_DOCUMENT_CHANGED, niente da scrivere', () => {
    const blocked = (items: Raw[], over: Partial<FicInstallmentChange> = {}) => {
      const plan = planPaymentsListUpdate(items, read, change(over));
      return plan.ok ? null : plan.code;
    };
    expect(blocked(list(), { paymentId: '99' })).toBe(FIC_DOCUMENT_CHANGED);
    expect(blocked([...list(), { ...list()[1] }])).toBe(FIC_DOCUMENT_CHANGED);
    expect(blocked(list(), { expectedAmount: '60.99' })).toBe(FIC_DOCUMENT_CHANGED);
    expect(blocked(list(), { expectedDueDate: '2026-11-29' })).toBe(FIC_DOCUMENT_CHANGED);
    expect(blocked(list(), { paymentId: '11', expectedDueDate: '2026-10-31' })).toBe(FIC_DOCUMENT_CHANGED);
    expect(blocked(list(), { paidDate: '2026-13-01' })).toBe(FIC_DOCUMENT_CHANGED);
    // importo scritto in un'altra forma ma uguale: ammesso
    expect(blocked(list(), { expectedAmount: '61' })).toBeNull();
  });

  it('ficInstallmentOutcome: applicata, invariata, altro', () => {
    const fields = list().map(read);
    expect(ficInstallmentOutcome(fields, change())).toBe('unchanged');
    const applied = fields.map((f) => (f.id === '12' ? { ...f, status: 'paid', paidDate: '2026-11-20' } : f));
    expect(ficInstallmentOutcome(applied, change())).toBe('applied');
    expect(ficInstallmentOutcome(applied.map((f) => (f.id === '12' ? { ...f, paidDate: '2026-11-21' } : f)), change())).toBe('other');
    expect(ficInstallmentOutcome(fields.filter((f) => f.id !== '12'), change())).toBe('other');
    const reversed = fields.map((f) => (f.id === '12' ? { ...f, status: 'reversed' } : f));
    expect(ficInstallmentOutcome(reversed, change({ action: 'reversed', paidDate: null }))).toBe('applied');
    expect(ficInstallmentOutcome(reversed, change())).toBe('other');
  });
});
