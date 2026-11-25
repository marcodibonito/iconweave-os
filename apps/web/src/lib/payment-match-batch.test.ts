import { describe, expect, it } from 'vitest';
import {
  PAYMENT_MATCH_CONFIDENCE_REASONS,
  PAYMENT_MATCH_CONFIDENCES,
  type PaymentMatchBatchItemResult,
  type PaymentMatchProposalResponse,
} from '@iconweave/contracts';
import { prepare } from './crm-forms';
import {
  BATCH_CHOICE_FIELD,
  batchLabels,
  batchProposalOf,
  batchSelectable,
  paymentMatchBatchSpec,
  paymentMatchDiscardBatchSpec,
  proposalChoiceValue,
  readProposalChoice,
  selectionSummary,
} from './payment-match-forms';
import {
  batchFailureText,
  batchResultState,
  confidenceWhy,
  MATCH_CONFIDENCE,
  MATCH_CONFIDENCE_REASON,
  selectionTotalsText,
  sureMeaning,
} from './payment-match-labels';

// Proposte sicure e operazioni in blocco della riconciliazione (puntata 57, Prompt 2): valori delle caselle, moduli,
// somma esatta della selezione, esito riga per riga in parole. Dati inventati.

const MOVE = '11111111-2222-4333-8444-555555555555';
const RATE_A = '66666666-7777-4888-9999-000000000001';
const RATE_B = '66666666-7777-4888-9999-000000000002';

const proposal = (overrides: Partial<PaymentMatchProposalResponse> = {}): PaymentMatchProposalResponse =>
  ({
    key: `${MOVE}:${RATE_A},${RATE_B}`,
    kind: 'combination',
    movement: { transactionId: MOVE, bookingDate: '2026-10-15' },
    lines: [
      { installment: { installmentId: RATE_A, invoiceNumber: '38/2026' }, amount: '1000.10', daysApart: 1, dateBasis: 'due_date' },
      { installment: { installmentId: RATE_B, invoiceNumber: '39/2026' }, amount: '0.20', daysApart: 1, dateBasis: 'due_date' },
    ],
    currency: 'EUR',
    amount: '1000.30',
    confidence: 'sure',
    confidenceReasons: [],
    ...overrides,
  }) as PaymentMatchProposalResponse;

const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

describe('valore della casella di una proposta', () => {
  it('movimento e rate con gli importi; si rilegge uguale', () => {
    const value = proposalChoiceValue(proposal());
    expect(value).toBe(`${MOVE}|${RATE_A}=1000.10;${RATE_B}=0.20`);
    expect(readProposalChoice(value)).toEqual({
      bankTransactionId: MOVE,
      lines: [
        { invoicePaymentId: RATE_A, amount: '1000.10' },
        { invoicePaymentId: RATE_B, amount: '0.20' },
      ],
    });
  });

  it('forma rotta ⇒ null', () => {
    for (const value of ['', MOVE, `${MOVE}|`, `${MOVE}|${RATE_A}`, `${MOVE}|${RATE_A}=1=2`, `${MOVE}|${RATE_A}=1|x`]) expect(readProposalChoice(value)).toBeNull();
  });
});

describe('moduli in blocco', () => {
  it('conferma: ogni casella diventa una proposta con le sue assegnazioni', () => {
    const prepared = prepare(paymentMatchBatchSpec, form([[BATCH_CHOICE_FIELD, proposalChoiceValue(proposal())]]));
    expect(prepared).toEqual({
      ok: true,
      input: {
        proposals: [
          {
            allocations: [
              { bankTransactionId: MOVE, invoicePaymentId: RATE_A, amount: '1000.10' },
              { bankTransactionId: MOVE, invoicePaymentId: RATE_B, amount: '0.20' },
            ],
          },
        ],
      },
    });
  });

  it('nessuna scelta ⇒ errore sul campo delle proposte; una scelta rotta non passa', () => {
    const empty = prepare(paymentMatchBatchSpec, form([]));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.state.fieldErrors.proposals).toBe('Scegli almeno una proposta');
    expect(prepare(paymentMatchBatchSpec, form([[BATCH_CHOICE_FIELD, 'rotta']])).ok).toBe(false);
  });

  it('scarto: un solo motivo obbligatorio per tutte', () => {
    const choice: [string, string] = [BATCH_CHOICE_FIELD, proposalChoiceValue(proposal())];
    const missing = prepare(paymentMatchDiscardBatchSpec, form([choice, ['reason', '  ']]));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.state.fieldErrors.reason).toBe('Scrivi il motivo dello scarto');
    expect(prepare(paymentMatchDiscardBatchSpec, form([choice, ['reason', 'Altro cliente']]))).toEqual({
      ok: true,
      input: { proposals: [{ bankTransactionId: MOVE, invoicePaymentIds: [RATE_A, RATE_B] }], reason: 'Altro cliente' },
    });
  });
});

describe('selezione', () => {
  it('le «da scegliere» non si scelgono in blocco', () => {
    expect(PAYMENT_MATCH_CONFIDENCES.filter(batchSelectable)).toEqual(['sure', 'likely']);
  });

  it('somma in centesimi esatti, per valuta, mai tra valute; fatture senza doppioni', () => {
    // in virgola mobile 0.1 + 0.2 non fa 0.3: qui sì
    const items = [
      { amount: '0.10', currency: 'EUR', invoiceNumbers: ['1'] },
      { amount: '0.20', currency: 'EUR', invoiceNumbers: ['1', '2'] },
      { amount: '20.00', currency: 'USD', invoiceNumbers: ['U-3'] },
      { amount: '9999999999.01', currency: 'EUR', invoiceNumbers: ['4'] },
    ];
    expect(selectionSummary(items)).toEqual({
      count: 4,
      totals: [
        { currency: 'EUR', amount: '9999999999.31' },
        { currency: 'USD', amount: '20.00' },
      ],
      invoices: ['1', '2', 'U-3', '4'],
    });
    expect(selectionSummary([])).toEqual({ count: 0, totals: [], invoices: [] });
    expect(selectionTotalsText([{ currency: 'EUR', amount: '1000.30' }])).toContain('1.000,30');
  });

  it('dati per il browser: chiave, valore, grado, importo, fatture e nome senza controparte', () => {
    const item = batchProposalOf(proposal());
    expect(item).toMatchObject({ key: `${MOVE}:${RATE_A},${RATE_B}`, confidence: 'sure', amount: '1000.30', invoiceNumbers: ['38/2026', '39/2026'] });
    expect(item.label).toContain('fatture 38/2026, 39/2026');
    expect(item.label).toContain('15 ott 2026');
    expect(batchLabels([item])).toEqual({ [item.key]: item.label });
  });
});

describe('grado in parole', () => {
  it('ogni grado e ogni motivo hanno le loro parole; la sicura dice che cosa vuol dire', () => {
    for (const grade of PAYMENT_MATCH_CONFIDENCES) expect(MATCH_CONFIDENCE[grade].label).not.toBe('');
    expect(MATCH_CONFIDENCE.sure.label).toBe('Proposta sicura');
    for (const reason of PAYMENT_MATCH_CONFIDENCE_REASONS) expect(MATCH_CONFIDENCE_REASON[reason]).not.toBe('');
    expect(sureMeaning(7)).toContain('al più 7 giorni');
    expect(confidenceWhy([])).toBe('');
    expect(confidenceWhy(['AMBIGUOUS'])).toBe('');
    expect(confidenceWhy(['DATES_NOT_NEAR', 'NO_DOCUMENT_EVIDENCE'])).toBe(
      'Non è sicura: le date non sono vicine; né il numero della fattura né il nome della controparte compaiono nel movimento.',
    );
  });
});

describe('esito in blocco', () => {
  const base: PaymentMatchBatchItemResult = {
    index: 0,
    key: 'k0',
    ok: true,
    matchId: 'm',
    discardId: null,
    code: null,
    message: null,
    field: null,
    reasons: [],
    limit: null,
    available: null,
  };
  const failed = (overrides: Partial<PaymentMatchBatchItemResult>): PaymentMatchBatchItemResult => ({ ...base, ok: false, matchId: null, ...overrides });

  it('motivi in parole dal codice, mai dal testo dell’API quando il codice è noto', () => {
    expect(batchFailureText(failed({ code: 'PAYMENT_MATCH_INVALID', reasons: ['DIRECTION_MISMATCH'], message: '<b>x</b>' }))).toContain('il verso non torna');
    expect(batchFailureText(failed({ code: 'PAYMENT_MATCH_AMOUNT_TOO_HIGH', limit: 'movement', available: '90.00' }))).toBe(
      'L’importo supera il totale del movimento (al più 90,00).',
    );
    expect(batchFailureText(failed({ code: 'PAYMENT_MATCH_RESIDUAL_EXCEEDED', limit: 'installment', available: '0.00' }))).toBe(
      'Nel frattempo il movimento o la rata sono stati abbinati: resta 0,00 della rata.',
    );
    expect(batchFailureText(failed({ code: 'PAYMENT_MATCH_CONFLICT' }))).toBe('La proposta era già stata scartata.');
    expect(batchFailureText(failed({ code: 'NOT_FOUND' }))).toBe('Il movimento o una rata non ci sono più.');
    expect(batchFailureText(failed({ code: 'DATA_INVALID', message: 'Dati non validi.' }))).toBe('Dati non validi.');
  });

  it('esito misto: riuscito con il conteggio in cima e una riga per proposta, con il nome dato', () => {
    const state = batchResultState(
      'confirm',
      { succeeded: 1, failed: 2, results: [base, failed({ index: 1, key: 'k1', code: 'NOT_FOUND' }), failed({ index: 2, key: null, code: 'PAYMENT_MATCH_CONFLICT' })] },
      { k0: '122,00 € del 15/10/2026 · fattura 1', k1: '90,00 € del 15/10/2026 · fattura 2' },
    );
    expect(state.status).toBe('success');
    expect(state.message).toBe('1 confermata, 2 non riuscite.');
    expect(state.results?.map((row) => [row.tone, row.title])).toEqual([
      ['success', '122,00 € del 15/10/2026 · fattura 1'],
      ['error', '90,00 € del 15/10/2026 · fattura 2'],
      ['error', 'Proposta 3'],
    ]);
    expect(state.results?.[1]?.text).toBe('Non riuscita. Il movimento o una rata non ci sono più.');
  });

  it('nessuna riuscita ⇒ errore con le righe; scarti con le loro parole', () => {
    const none = batchResultState('discard', { succeeded: 0, failed: 1, results: [failed({ code: 'PAYMENT_MATCH_CONFLICT' })] }, {});
    expect(none).toMatchObject({ status: 'error', formError: '0 scartate, 1 non riuscita.' });
    const all = batchResultState('discard', { succeeded: 2, failed: 0, results: [base, { ...base, index: 1, key: 'k1' }] }, { __proto__: 'x' } as Record<string, string>);
    expect(all.message).toBe('2 scartate, 0 non riuscite.');
    expect(all.results?.[0]?.text).toBe('Scartata: non torna tra le proposte.');
  });
});
