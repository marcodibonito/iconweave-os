// Dati dimostrativi della riconciliazione (puntata 57) per /anteprima-stile: inventati, nessun dato reale.
import type {
  PaymentMatchBatchResponse,
  PaymentMatchCitation,
  InvoicePaymentReconciliation,
  PaymentMatchInstallmentView,
  PaymentMatchMovementView,
  PaymentMatchProposalListResponse,
  PaymentMatchResponse,
  PaymentMatchSummaryResponse,
  BankTransactionReconciliation,
} from '@iconweave/contracts';

const BANK = '00000000-0000-4000-8000-0000000000a1';
const PAYPAL = '00000000-0000-4000-8000-0000000000a2';

const movement = (
  id: string,
  accountKind: 'bank' | 'paypal',
  bookingDate: string,
  amount: string,
  counterpartyName: string | null,
  remittance: string | null,
  details: string | null = null,
): PaymentMatchMovementView => ({
  transactionId: id,
  accountId: accountKind === 'bank' ? BANK : PAYPAL,
  accountName: accountKind === 'bank' ? 'Conto corrente principale' : 'PayPal aziendale',
  accountKind,
  bookingDate,
  amount,
  currency: 'EUR',
  originalAmount: null,
  originalCurrency: null,
  counterpartyName,
  remittance,
  reference: null,
  details,
});

const installment = (
  id: string,
  invoiceNumber: string,
  direction: 'issued' | 'received',
  amount: string,
  overrides: Partial<PaymentMatchInstallmentView> = {},
): PaymentMatchInstallmentView => ({
  installmentId: id,
  invoiceId: `00000000-0000-4000-8000-0000000001${id.slice(-2)}`,
  invoiceNumber,
  direction,
  documentType: 'invoice',
  counterpartyId: null,
  counterpartyName: direction === 'issued' ? 'Cliente Dimostrativo Srl' : 'Fornitore Esempio Spa',
  amount,
  currency: 'EUR',
  status: 'not_paid',
  paidOn: null,
  dueDate: '2026-10-31',
  issueDate: '2026-10-01',
  removed: false,
  documentMissing: false,
  documentReversed: false,
  allocated: '0.00',
  residual: amount,
  situation: 'open',
  open: true,
  notOpenReasons: [],
  ...overrides,
});

const MOVE_IN = movement('00000000-0000-4000-8000-0000000000e1', 'bank', '2026-10-30', '2400.00', 'Cliente Dimostrativo Srl', 'Saldo fattura 41/2026');
// estratto in stile Intesa Sanpaolo (puntata 57, prompt 4): nessuna controparte, numeri e nome solo nei dettagli
const MOVE_COMBO = movement(
  '00000000-0000-4000-8000-0000000000e2',
  'bank',
  '2026-10-15',
  '1500.00',
  null,
  'Bonifico a vostro favore',
  'Bonifico disposto da CLIENTE DIMOSTRATIVO SRL Via Esempio 1 Città Inventata causale SALDO FT 38/2026 E FT 39/2026 ' +
    'riferimento operazione 0000000000000000000000000001 codice identificativo dimostrativo',
);
const MOVE_OUT = movement('00000000-0000-4000-8000-0000000000e3', 'paypal', '2026-10-25', '-89.90', 'Fornitore <b>Esempio</b>', '<script>alert(1)</script> canone');

// Rata aperta (da pagare in FIC) che scade il giorno del bonifico: la proposta sicura la copre.
const RATE_41 = installment('00000000-0000-4000-8000-0000000000c1', '41/2026', 'issued', '2400.00', { dueDate: '2026-10-30' });
const RATE_38 = installment('00000000-0000-4000-8000-0000000000c2', '38/2026', 'issued', '1000.00');
const RATE_39 = installment('00000000-0000-4000-8000-0000000000c3', '39/2026', 'issued', '500.00');
const RATE_40 = installment('00000000-0000-4000-8000-0000000000c4', '40/2026', 'issued', '1500.00', { dueDate: '2026-10-20' });
const RATE_IN = installment('00000000-0000-4000-8000-0000000000c5', 'A-77', 'received', '89.90', {
  allocated: '89.90',
  residual: '0.00',
  situation: 'paid_at_bank_not_in_fic',
  open: false,
});

// Rate che non si abbinano (Prompt 3): pagata in FIC senza movimento, di un documento stornato, di uno non più presente.
const RATE_PAID = installment('00000000-0000-4000-8000-0000000000c8', '35/2026', 'issued', '900.00', {
  status: 'paid',
  paidOn: '2026-09-30',
  situation: 'paid_in_fic_without_movement',
  open: false,
  notOpenReasons: ['INSTALLMENT_PAID_IN_FIC'],
});
const RATE_REVERSED = installment('00000000-0000-4000-8000-0000000000c9', '36/2026', 'issued', '400.00', {
  documentReversed: true,
  situation: null,
  open: false,
  notOpenReasons: ['DOCUMENT_REVERSED'],
});

const MOVE_SURE_OUT = movement('00000000-0000-4000-8000-0000000000e4', 'paypal', '2026-10-27', '-61.00', 'Fornitore Esempio Spa', 'Fattura A-81');
const MOVE_LIKELY = movement('00000000-0000-4000-8000-0000000000e5', 'bank', '2026-10-28', '320.00', 'Studio Rossi', 'Bonifico');
const RATE_A81 = installment('00000000-0000-4000-8000-0000000000c6', 'A-81', 'received', '61.00', { dueDate: '2026-10-26' });
const RATE_42 = installment('00000000-0000-4000-8000-0000000000c7', '42/2026', 'issued', '320.00', { dueDate: '2026-10-10' });

export const DEMO_MATCH_PROPOSALS: PaymentMatchProposalListResponse = {
  maxDays: 60,
  nearDays: 7,
  ambiguityMargin: 10,
  truncated: false,
  byConfidence: { sure: 2, likely: 1, to_choose: 2 },
  excludedByReason: { CITES_OTHER_INVOICE: 1, BEFORE_ISSUE_DATE: 0 },
  total: 5,
  limit: 50,
  offset: 0,
  items: [
    {
      key: `${MOVE_IN.transactionId}:${RATE_41.installmentId}`,
      kind: 'single',
      movement: MOVE_IN,
      lines: [{ installment: RATE_41, amount: '2400.00', daysApart: 0, dateBasis: 'due_date' }],
      currency: 'EUR',
      amount: '2400.00',
      daysApart: 0,
      score: 160,
      scoreReasons: ['SAME_DAY', 'NAME_MATCH', 'INVOICE_NUMBER'],
      ambiguous: false,
      confidence: 'sure',
      confidenceReasons: [],
      citations: [
        {
          number: '41',
          year: 2026,
          strength: 'strong',
          invoices: [
            {
              invoiceId: RATE_41.invoiceId,
              invoiceNumber: '41/2026',
              direction: 'issued',
              documentType: 'invoice',
              issueDate: '2026-10-01',
              counterpartyId: null,
              counterpartyName: 'Cliente Dimostrativo Srl',
              state: 'open',
              counterpartyInMovement: true,
            },
          ],
        },
      ],
    },
    {
      key: `${MOVE_SURE_OUT.transactionId}:${RATE_A81.installmentId}`,
      kind: 'single',
      movement: MOVE_SURE_OUT,
      lines: [{ installment: RATE_A81, amount: '61.00', daysApart: 1, dateBasis: 'due_date' }],
      currency: 'EUR',
      amount: '61.00',
      daysApart: 1,
      score: 140,
      scoreReasons: ['NEAR_DUE_DATE', 'NAME_MATCH', 'INVOICE_NUMBER'],
      ambiguous: false,
      confidence: 'sure',
      confidenceReasons: [],
      citations: [],
    },
    {
      key: `${MOVE_LIKELY.transactionId}:${RATE_42.installmentId}`,
      kind: 'single',
      movement: MOVE_LIKELY,
      lines: [{ installment: RATE_42, amount: '320.00', daysApart: 18, dateBasis: 'due_date' }],
      currency: 'EUR',
      amount: '320.00',
      daysApart: 18,
      score: 21,
      scoreReasons: [],
      ambiguous: false,
      confidence: 'likely',
      confidenceReasons: ['DATES_NOT_NEAR', 'NO_DOCUMENT_EVIDENCE'],
      citations: [],
    },
    {
      key: `${MOVE_COMBO.transactionId}:${RATE_38.installmentId},${RATE_39.installmentId}`,
      kind: 'combination',
      movement: MOVE_COMBO,
      lines: [
        { installment: RATE_38, amount: '1000.00', daysApart: 16, dateBasis: 'due_date' },
        { installment: RATE_39, amount: '500.00', daysApart: 16, dateBasis: 'due_date' },
      ],
      currency: 'EUR',
      amount: '1500.00',
      daysApart: 16,
      score: 75,
      scoreReasons: ['NEAR_DUE_DATE', 'NAME_MATCH'],
      ambiguous: true,
      confidence: 'to_choose',
      confidenceReasons: ['AMBIGUOUS', 'MOVEMENT_IN_OTHER_PROPOSAL', 'NO_DOCUMENT_EVIDENCE'],
      citations: [],
    },
    {
      key: `${MOVE_COMBO.transactionId}:${RATE_40.installmentId}`,
      kind: 'single',
      movement: MOVE_COMBO,
      lines: [{ installment: RATE_40, amount: '1500.00', daysApart: 5, dateBasis: 'due_date' }],
      currency: 'EUR',
      amount: '1500.00',
      daysApart: 5,
      score: 80,
      scoreReasons: ['NEAR_DUE_DATE', 'NAME_MATCH'],
      ambiguous: true,
      confidence: 'to_choose',
      confidenceReasons: ['AMBIGUOUS', 'MOVEMENT_IN_OTHER_PROPOSAL', 'NO_DOCUMENT_EVIDENCE'],
      citations: [],
    },
  ],
};

/** Esito misto di una conferma in blocco: una riuscita, una abbinata nel frattempo, una con l'importo oltre il totale. */
export const DEMO_BATCH_RESPONSE: PaymentMatchBatchResponse = {
  succeeded: 1,
  failed: 2,
  results: [
    { index: 0, key: `${MOVE_IN.transactionId}:${RATE_41.installmentId}`, ok: true, matchId: '00000000-0000-4000-8000-0000000000f9', discardId: null, code: null, message: null, field: null, reasons: [], limit: null, available: null },
    {
      index: 1,
      key: `${MOVE_SURE_OUT.transactionId}:${RATE_A81.installmentId}`,
      ok: false,
      matchId: null,
      discardId: null,
      code: 'PAYMENT_MATCH_RESIDUAL_EXCEEDED',
      message: 'L’importo supera quanto resta del movimento (resta 0.00).',
      field: 'allocations.0.amount',
      reasons: [],
      limit: 'movement',
      available: '0.00',
    },
    {
      index: 2,
      key: `${MOVE_LIKELY.transactionId}:${RATE_42.installmentId}`,
      ok: false,
      matchId: null,
      discardId: null,
      code: 'PAYMENT_MATCH_INVALID',
      message: 'Il movimento e le rate scelti non si possono abbinare.',
      field: 'allocations.0.bankTransactionId',
      reasons: ['MOVEMENT_IN_TRANSFER'],
      limit: null,
      available: null,
    },
  ],
};

export const DEMO_MATCHES: PaymentMatchResponse[] = [
  {
    id: '00000000-0000-4000-8000-0000000000f5',
    status: 'confirmed',
    direction: 'received',
    note: 'Canone pagato con PayPal',
    confirmedAt: '2026-11-03T10:00:00.000Z',
    cancelledAt: null,
    cancelReason: null,
    allocations: [{ id: '00000000-0000-4000-8000-0000000000f6', amount: '89.90', currency: 'EUR', movement: MOVE_OUT, installment: RATE_IN }],
  },
  {
    id: '00000000-0000-4000-8000-0000000000f7',
    status: 'cancelled',
    direction: 'issued',
    note: null,
    confirmedAt: '2026-11-01T09:00:00.000Z',
    cancelledAt: '2026-11-02T08:30:00.000Z',
    cancelReason: 'Rata sbagliata: il bonifico pagava la fattura 40',
    allocations: [{ id: '00000000-0000-4000-8000-0000000000f8', amount: '1500.00', currency: 'EUR', movement: MOVE_COMBO, installment: RATE_40 }],
  },
];

export const DEMO_MATCH_SUMMARY: PaymentMatchSummaryResponse = {
  confirmedMatches: 1,
  installments: [
    { direction: 'issued', situation: 'open', currency: 'EUR', count: 4, amount: '5400.00', allocated: '0.00' },
    { direction: 'received', situation: 'paid_at_bank_not_in_fic', currency: 'EUR', count: 1, amount: '89.90', allocated: '89.90' },
  ],
  closed: [
    { direction: 'issued', reason: 'INSTALLMENT_PAID_IN_FIC', currency: 'EUR', count: 1, amount: '900.00' },
    { direction: 'issued', reason: 'DOCUMENT_REVERSED', currency: 'EUR', count: 1, amount: '400.00' },
    { direction: 'received', reason: 'DOCUMENT_MISSING', currency: 'EUR', count: 1, amount: '120.00' },
  ],
  movements: [
    { direction: 'incoming', situation: 'unmatched', count: 2, amount: '3900.00' },
    { direction: 'outgoing', situation: 'matched', count: 1, amount: '-89.90' },
  ],
};

export const DEMO_REVIEW_INSTALLMENTS: PaymentMatchInstallmentView[] = [RATE_IN];

export const DEMO_MOVEMENT_RECONCILIATION: BankTransactionReconciliation = {
  situation: 'partially_matched',
  allocated: '1000.00',
  allocatedCurrency: 'EUR',
  comparable: '1500.00',
  citations: [],
  matches: [{ matchId: '00000000-0000-4000-8000-0000000000f9', confirmedAt: '2026-11-04T11:00:00.000Z', amount: '1000.00', currency: 'EUR', installment: { ...RATE_38, allocated: '1000.00', residual: '0.00', situation: 'paid_at_bank_not_in_fic' } }],
};

export const DEMO_INSTALLMENT_RECONCILIATION: InvoicePaymentReconciliation = {
  situation: 'paid_at_bank_not_in_fic',
  allocated: '89.90',
  residual: '0.00',
  open: false,
  notOpenReasons: [],
  matches: [{ matchId: '00000000-0000-4000-8000-0000000000f5', confirmedAt: '2026-11-03T10:00:00.000Z', amount: '89.90', currency: 'EUR', movement: MOVE_OUT }],
};

/** Rate della scheda della fattura che non si abbinano, con il perché in parole (Prompt 3). */
export const DEMO_CLOSED_INSTALLMENT_RECONCILIATIONS: ReadonlyArray<{ key: string; title: string; reconciliation: InvoicePaymentReconciliation }> = [
  {
    key: RATE_PAID.installmentId,
    title: 'Fattura 35/2026, pagata in Fatture in Cloud',
    reconciliation: { situation: RATE_PAID.situation, allocated: '0.00', residual: '900.00', open: false, notOpenReasons: RATE_PAID.notOpenReasons, matches: [] },
  },
  {
    key: RATE_REVERSED.installmentId,
    title: 'Fattura 36/2026, documento stornato',
    reconciliation: { situation: null, allocated: '0.00', residual: '400.00', open: false, notOpenReasons: RATE_REVERSED.notOpenReasons, matches: [] },
  },
  {
    key: 'missing',
    title: 'Fattura A-90, non più presente',
    reconciliation: { situation: null, allocated: '0.00', residual: '120.00', open: false, notOpenReasons: ['DOCUMENT_MISSING'], matches: [] },
  },
];

/** Rate proposte nell'abbinamento a mano (residuo del movimento: 500,00 €). */
export const DEMO_MANUAL_ROWS: PaymentMatchInstallmentView[] = [RATE_39, RATE_40];

// Il caso del 4/9 (puntata 57, prompt 6), con dati inventati: un'entrata del 4/9 da 4.880 € con «SALDO FT 38» nei dettagli
// e un codice di disposizione lungo, che non è un numero di fattura. La fattura 38 dello stesso cliente è già pagata in
// Fatture in Cloud; la 42, stesso cliente e stesso importo, è emessa il 2/11. Nessuna proposta: la scheda del movimento
// dice che paga la 38, già chiusa; l'abbinamento a mano con la 42 resta possibile, con l'avviso.
export const DEMO_CITED_MOVEMENT_DATE = '2026-09-04';
const RATE_CITED_42 = installment('00000000-0000-4000-8000-0000000000ca', '42', 'issued', '4880.00', {
  counterpartyName: 'Cliente Esempio Due Srl',
  issueDate: '2026-11-02',
  dueDate: '2026-11-02',
});
export const DEMO_CITED_MOVEMENT_DETAILS =
  'COD.DISP. 0000000000000001 CASH NOTPROVIDED SALDO FT 38 Bonifico a vostro favore disposto da CLIENTE ESEMPIO DUE SRL';
export const DEMO_CITED_CITATIONS: PaymentMatchCitation[] = [
  {
    number: '38',
    year: null,
    strength: 'strong',
    invoices: [
      {
        invoiceId: '00000000-0000-4000-8000-0000000001cb',
        invoiceNumber: '38',
        direction: 'issued',
        documentType: 'invoice',
        issueDate: '2026-08-01',
        counterpartyId: null,
        counterpartyName: 'Cliente Esempio Due Srl',
        state: 'paid_in_fic',
        counterpartyInMovement: true,
      },
    ],
  },
];
export const DEMO_CITED_RECONCILIATION: BankTransactionReconciliation = {
  situation: 'unmatched',
  allocated: '0.00',
  allocatedCurrency: null,
  comparable: null,
  matches: [],
  citations: DEMO_CITED_CITATIONS,
};
export const DEMO_CITED_MANUAL_ROWS: PaymentMatchInstallmentView[] = [RATE_CITED_42];
export const DEMO_CITED_WARNINGS: Record<string, ('CITES_OTHER_INVOICE' | 'BEFORE_ISSUE_DATE')[]> = {
  [RATE_CITED_42.installmentId]: ['CITES_OTHER_INVOICE', 'BEFORE_ISSUE_DATE'],
};
