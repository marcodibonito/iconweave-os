import { describe, expect, it } from 'vitest';
import {
  allocationBlockers,
  checkPaymentMatch,
  comparableAmount,
  expectedMovementSign,
  INSTALLMENT_CLOSED_REASONS,
  INSTALLMENT_NOT_OPEN_REASONS,
  installmentClosedReason,
  installmentOpenBlockers,
  installmentSituation,
  invoiceNumberInText,
  isInstallmentOpen,
  PAYMENT_MATCH_INVALID_REASONS,
  type MatchInstallment,
  type MatchMovement,
  movementResidualCents,
  movementSituation,
  nameSimilarity,
  nameTokens,
  PAYMENT_MATCH_AMBIGUITY_MARGIN,
  PAYMENT_MATCH_MAX_COMBINATION_CANDIDATES,
  PAYMENT_MATCH_CONFIDENCE_REASONS,
  PAYMENT_MATCH_CONFIDENCES,
  PAYMENT_MATCH_MAX_DAYS,
  PAYMENT_MATCH_NEAR_DAYS,
  paymentMatchConfidence,
  paymentMatchProposalKey,
  proposePaymentMatches,
  scorePaymentMatch,
} from '../src/index.js';

// Riconciliazione delle rate con i movimenti (puntata 57): movimenti, rate e nomi inventati.

const move = (overrides: Partial<MatchMovement>): MatchMovement => ({
  id: 'm1',
  accountId: 'bank-1',
  bookingDate: '2026-11-10',
  amount: '122.00',
  currency: 'EUR',
  entryKind: 'transaction',
  originalAmount: null,
  originalCurrency: null,
  counterpartyName: 'ALFA SVILUPPO SRL',
  remittance: 'BONIFICO FATT 37/2026',
  transactionId: null,
  inInternalTransfer: false,
  allocated: '0.00',
  allocatedCurrency: null,
  ...overrides,
});

const rate = (overrides: Partial<MatchInstallment>): MatchInstallment => ({
  id: 'r1',
  invoiceId: 'f1',
  invoiceNumber: '37/2026',
  direction: 'issued',
  documentType: 'invoice',
  counterpartyId: 'c1',
  counterpartyName: 'Alfa Sviluppo S.r.l.',
  amount: '122.00',
  currency: 'EUR',
  // aperta: solo le rate da pagare si abbinano (Prompt 3); la data di pagamento resta per le prove del punteggio
  status: 'not_paid',
  paidOn: '2026-11-10',
  dueDate: '2026-11-30',
  removed: false,
  documentMissing: false,
  documentReversed: false,
  allocated: '0.00',
  ...overrides,
});

describe('verso, valuta e importo confrontabile', () => {
  it('segno atteso: emessa ⇒ entrata, ricevuta ⇒ uscita, nota di credito al contrario', () => {
    expect(expectedMovementSign('issued', 'invoice')).toBe(1);
    expect(expectedMovementSign('received', 'invoice')).toBe(-1);
    expect(expectedMovementSign('issued', 'credit_note')).toBe(-1);
    expect(expectedMovementSign('received', 'credit_note')).toBe(1);
  });

  it('euro, valuta d\'origine, valuta diversa, verso sbagliato', () => {
    expect(comparableAmount(move({}), rate({}))).toBe('122.00');
    const usd = move({ amount: '-18.50', originalAmount: '-20.00', originalCurrency: 'USD' });
    expect(comparableAmount(usd, rate({ direction: 'received', currency: 'USD' }))).toBe('20.00');
    expect(comparableAmount(usd, rate({ direction: 'received', currency: 'EUR' }))).toBe('18.50');
    expect(comparableAmount(usd, rate({ direction: 'received', currency: 'GBP' }))).toBeNull();
    expect(comparableAmount(move({}), rate({ direction: 'received' }))).toBeNull();
    expect(comparableAmount(move({ amount: '-50.00' }), rate({ documentType: 'credit_note' }))).toBe('50.00');
  });

  it('residuo del movimento: assegnato tolto; già abbinato in un\'altra valuta ⇒ null', () => {
    expect(movementResidualCents(move({ allocated: '22.00', allocatedCurrency: 'EUR' }), 'EUR')).toBe(10000n);
    const usd = move({ amount: '-18.50', originalAmount: '-20.00', originalCurrency: 'USD', allocated: '5.00', allocatedCurrency: 'USD' });
    expect(movementResidualCents(usd, 'USD')).toBe(1500n);
    expect(movementResidualCents(usd, 'EUR')).toBeNull();
  });

  it('coppie non ammesse con i motivi', () => {
    expect(allocationBlockers(move({}), rate({}))).toEqual([]);
    expect(allocationBlockers(move({ entryKind: 'fee', inInternalTransfer: true }), rate({ removed: true, status: 'reversed' }))).toEqual([
      'MOVEMENT_IS_FEE',
      'MOVEMENT_IN_TRANSFER',
      'INSTALLMENT_REMOVED',
      'INSTALLMENT_REVERSED',
    ]);
    expect(allocationBlockers(move({}), rate({ status: 'paid' }))).toEqual(['INSTALLMENT_PAID_IN_FIC']);
    expect(allocationBlockers(move({}), rate({ documentReversed: true }))).toEqual(['DOCUMENT_REVERSED']);
    expect(allocationBlockers(move({}), rate({ documentMissing: true }))).toEqual(['DOCUMENT_MISSING']);
    expect(allocationBlockers(move({ amount: '-122.00' }), rate({}))).toEqual(['DIRECTION_MISMATCH']);
    expect(allocationBlockers(move({}), rate({ currency: 'USD' }))).toEqual(['CURRENCY_MISMATCH']);
  });
});

describe('rata aperta', () => {
  it('codici chiusi: i motivi nuovi sono tra quelli di rifiuto', () => {
    expect([...INSTALLMENT_NOT_OPEN_REASONS]).toEqual(['INSTALLMENT_REMOVED', 'INSTALLMENT_REVERSED', 'DOCUMENT_REVERSED', 'INSTALLMENT_PAID_IN_FIC', 'DOCUMENT_MISSING']);
    for (const reason of INSTALLMENT_NOT_OPEN_REASONS) expect(PAYMENT_MATCH_INVALID_REASONS).toContain(reason);
    expect([...INSTALLMENT_CLOSED_REASONS]).toEqual(['INSTALLMENT_PAID_IN_FIC', 'DOCUMENT_REVERSED', 'DOCUMENT_MISSING']);
  });

  it('aperta: da pagare, presente, non stornata, con importo e residuo', () => {
    expect(isInstallmentOpen(rate({}))).toBe(true);
    expect(installmentOpenBlockers(rate({}))).toEqual([]);
    expect(isInstallmentOpen(rate({ allocated: '100.00' }))).toBe(true);
  });

  it('pagata in Fatture in Cloud', () => {
    expect(isInstallmentOpen(rate({ status: 'paid' }))).toBe(false);
    expect(installmentOpenBlockers(rate({ status: 'paid' }))).toEqual(['INSTALLMENT_PAID_IN_FIC']);
  });

  it('stornata lei, o documento stornato (anche per una sola rata): nessuna rata del documento è aperta', () => {
    expect(installmentOpenBlockers(rate({ status: 'reversed', documentReversed: true }))).toEqual(['INSTALLMENT_REVERSED']);
    expect(installmentOpenBlockers(rate({ documentReversed: true }))).toEqual(['DOCUMENT_REVERSED']);
    expect(isInstallmentOpen(rate({ documentReversed: true }))).toBe(false);
    // anche una nota di credito stornata
    expect(isInstallmentOpen(rate({ documentType: 'credit_note', documentReversed: true }))).toBe(false);
    expect(isInstallmentOpen(rate({ documentType: 'credit_note' }))).toBe(true);
  });

  it('rimossa, o documento non più presente in Fatture in Cloud', () => {
    expect(installmentOpenBlockers(rate({ removed: true }))).toEqual(['INSTALLMENT_REMOVED']);
    expect(installmentOpenBlockers(rate({ documentMissing: true }))).toEqual(['DOCUMENT_MISSING']);
    expect(isInstallmentOpen(rate({ documentMissing: true }))).toBe(false);
    expect(installmentOpenBlockers(rate({ status: 'paid', documentMissing: true, documentReversed: true }))).toEqual([
      'DOCUMENT_REVERSED',
      'INSTALLMENT_PAID_IN_FIC',
      'DOCUMENT_MISSING',
    ]);
  });

  it('importo zero o residuo zero: non aperta, ma nessun motivo di stato (lo dicono gli importi)', () => {
    expect(isInstallmentOpen(rate({ amount: '0.00' }))).toBe(false);
    expect(isInstallmentOpen(rate({ allocated: '122.00' }))).toBe(false);
    expect(installmentOpenBlockers(rate({ allocated: '122.00' }))).toEqual([]);
    expect(checkPaymentMatch([{ movement: move({}), installment: rate({ allocated: '122.00' }), amountCents: 100n }]).map((issue) => issue.kind)).toEqual([
      'residual_exceeded',
    ]);
  });

  it('proposte: solo rate aperte', () => {
    for (const closed of [rate({ status: 'paid' }), rate({ documentReversed: true }), rate({ documentMissing: true }), rate({ allocated: '122.00' })]) {
      expect(proposePaymentMatches([move({})], [closed]).proposals).toEqual([]);
    }
    expect(proposePaymentMatches([move({})], [rate({})]).proposals).toHaveLength(1);
    // un documento stornato non entra nemmeno nelle combinazioni
    const rates = [rate({ id: 'r1', amount: '100.00' }), rate({ id: 'r2', amount: '22.00', documentReversed: true })];
    expect(proposePaymentMatches([move({})], rates).proposals).toEqual([]);
  });

  it('nessuna regola sulle somiglianze: una nota di credito dello stesso cliente e importo non storna la fattura', () => {
    const invoice = rate({ id: 'r1', invoiceId: 'f1' });
    const credit = rate({ id: 'r2', invoiceId: 'nc1', documentType: 'credit_note' });
    expect(isInstallmentOpen(invoice)).toBe(true);
    expect(proposePaymentMatches([move({})], [invoice, credit]).proposals.map((p) => p.key)).toEqual(['m1:r1']);
  });
});

describe('controllo di un abbinamento chiesto', () => {
  it('forma: un movimento e N rate, o N movimenti e una rata', () => {
    const a = { movement: move({ id: 'm1', amount: '200.00' }), installment: rate({ id: 'r1', amount: '100.00' }), amountCents: 10000n };
    const b = { movement: move({ id: 'm1', amount: '200.00' }), installment: rate({ id: 'r2', amount: '100.00' }), amountCents: 10000n };
    expect(checkPaymentMatch([a, b])).toEqual([]);
    const half = { ...a, amountCents: 5000n };
    const c = { movement: move({ id: 'm2', amount: '200.00' }), installment: rate({ id: 'r1', amount: '100.00' }), amountCents: 5000n };
    expect(checkPaymentMatch([half, c])).toEqual([]);
    const d = { movement: move({ id: 'm2', amount: '200.00' }), installment: rate({ id: 'r3', amount: '100.00' }), amountCents: 5000n };
    expect(checkPaymentMatch([a, b, d]).map((issue) => issue.reason)).toContain('SHAPE_INVALID');
    expect(checkPaymentMatch([a, a]).map((issue) => [issue.index, issue.reason])).toEqual([[1, 'DUPLICATE_PAIR']]);
    expect(checkPaymentMatch([]).map((issue) => issue.reason)).toEqual(['SHAPE_INVALID']);
    const received = { movement: move({ id: 'm1', amount: '200.00' }), installment: rate({ id: 'r9', direction: 'received', documentType: 'credit_note' }), amountCents: 100n };
    expect(checkPaymentMatch([a, received]).map((issue) => issue.reason)).toEqual(['MIXED_DIRECTIONS']);
  });

  it('importi: oltre il totale ⇒ amount_too_high; oltre il residuo ⇒ residual_exceeded, con il limite', () => {
    const movement = move({ amount: '150.00', allocated: '30.00', allocatedCurrency: 'EUR' });
    const installment = rate({ amount: '200.00', allocated: '0.00' });
    expect(checkPaymentMatch([{ movement, installment, amountCents: 12000n }])).toEqual([]);
    expect(checkPaymentMatch([{ movement, installment, amountCents: 12001n }])).toEqual([
      { index: 0, kind: 'residual_exceeded', reason: null, limit: 'movement', available: '120.00' },
    ]);
    expect(checkPaymentMatch([{ movement, installment, amountCents: 15001n }])).toEqual([
      { index: 0, kind: 'amount_too_high', reason: null, limit: 'movement', available: '150.00' },
    ]);
    const used = rate({ amount: '100.00', allocated: '60.00' });
    const issues = checkPaymentMatch([{ movement: move({ amount: '500.00' }), installment: used, amountCents: 5000n }]);
    expect(issues).toEqual([{ index: 0, kind: 'residual_exceeded', reason: null, limit: 'installment', available: '40.00' }]);
    // due assegnazioni sulla stessa rata dentro la richiesta: si sommano, la seconda supera
    const twice = checkPaymentMatch([
      { movement: move({ id: 'a', amount: '60.00' }), installment: rate({ amount: '100.00' }), amountCents: 6000n },
      { movement: move({ id: 'b', amount: '60.00' }), installment: rate({ amount: '100.00' }), amountCents: 6000n },
    ]);
    expect(twice).toEqual([{ index: 1, kind: 'amount_too_high', reason: null, limit: 'installment', available: '100.00' }]);
  });
});

describe('nomi e numeri', () => {
  it('forme societarie, accenti e punteggiatura tolti', () => {
    expect(nameTokens('Alfa Sviluppo S.r.l.')).toEqual(['alfa', 'sviluppo']);
    expect(nameTokens('BETA CAFFÈ S.P.A.')).toEqual(['beta', 'caffe']);
    expect(nameTokens('Gamma Cloud Ltd')).toEqual(['gamma', 'cloud']);
    expect(nameTokens('Delta Systems GmbH')).toEqual(['delta', 'systems']);
    expect(nameTokens('Epsilon B.V.')).toEqual(['epsilon']);
    expect(nameTokens(null)).toEqual([]);
    expect(nameSimilarity('ALFA SVILUPPO SRL', 'Alfa Sviluppo S.r.l.')).toBe(100);
    expect(nameSimilarity('ALFA', 'Alfa Sviluppo S.r.l.')).toBe(66);
    expect(nameSimilarity('Zeta', 'Alfa Sviluppo')).toBe(0);
    expect(nameSimilarity(null, 'Alfa')).toBe(0);
  });

  it('numero della fattura come parola intera; numeri brevi solo dopo «fattura», «ft», «n.»', () => {
    expect(invoiceNumberInText('37/2026', 'BONIFICO FATT 37/2026 SALDO')).toBe(true);
    expect(invoiceNumberInText('37/2026', 'BONIFICO 137/2026')).toBe(false);
    expect(invoiceNumberInText('5', 'PAGAMENTO FT. 5 DEL 01/10')).toBe(true);
    expect(invoiceNumberInText('5', 'PAGAMENTO 5 RATE')).toBe(false);
    expect(invoiceNumberInText('00123', 'SALDO 123')).toBe(true);
    expect(invoiceNumberInText('A-77', 'ordine a-77.')).toBe(true);
    expect(invoiceNumberInText('A-77', null)).toBe(false);
  });
});

describe('punteggio', () => {
  it('stesso giorno, nome uguale, numero in causale', () => {
    expect(scorePaymentMatch(move({}), [rate({})])).toEqual({ score: 100, reasons: ['SAME_DAY', 'NAME_MATCH', 'INVOICE_NUMBER'], daysApart: 0 });
  });

  it('data dalla scadenza se manca «pagata il»; nome nella causale; riferimento PayPal', () => {
    const movement = move({ bookingDate: '2026-11-15', counterpartyName: null, remittance: 'PAGAMENTO ALFA SVILUPPO', transactionId: null });
    const scored = scorePaymentMatch(movement, [rate({ status: 'not_paid', paidOn: null, dueDate: '2026-11-10', invoiceNumber: '99' })]);
    expect(scored).toEqual({ score: 48, reasons: ['NEAR_DUE_DATE', 'NAME_IN_REMITTANCE'], daysApart: 5 });
    const paypal = move({ counterpartyName: 'Gamma Cloud Ltd', remittance: null, transactionId: 'ORD-4455' });
    expect(scorePaymentMatch(paypal, [rate({ invoiceNumber: 'ORD-4455', counterpartyName: 'Gamma Cloud', paidOn: '2026-11-13' })])).toEqual({
      score: 99,
      reasons: ['NEAR_PAYMENT_DATE', 'NAME_MATCH', 'INVOICE_NUMBER'],
      daysApart: 3,
    });
  });
});

describe('dettagli dell\'operazione (prompt 4)', () => {
  // movimento di un estratto Intesa letto con la colonna dei dettagli: niente controparte, «Operazione» breve
  const intesa = (overrides: Partial<MatchMovement> = {}) =>
    move({
      counterpartyName: null,
      remittance: 'Accredito bonifico istantaneo',
      transactionId: null,
      details: 'COD. DISP.: 0126111000123 SALDO FT 42 ORDINANTE ALFA SVILUPPO SRL IBAN IT00X0000000000000000000000',
      ...overrides,
    });

  it('numero della fattura solo nei dettagli, con la regola di sempre (FT 42 vale per la 42)', () => {
    const scored = scorePaymentMatch(intesa(), [rate({ invoiceNumber: '42' })]);
    expect(scored.reasons).toContain('INVOICE_NUMBER');
    // senza i dettagli il numero non c'è più
    expect(scorePaymentMatch(intesa({ details: null }), [rate({ invoiceNumber: '42' })]).reasons).not.toContain('INVOICE_NUMBER');
    // un numero breve senza parola davanti non conta, come nella causale
    expect(scorePaymentMatch(intesa({ details: 'ORDINANTE ROSSI 42' }), [rate({ invoiceNumber: '42', counterpartyName: 'Beta' })]).reasons).toEqual(['SAME_DAY']);
  });

  it('nome della controparte nella descrizione e nei dettagli presi insieme', () => {
    expect(scorePaymentMatch(intesa(), [rate({ invoiceNumber: '99' })])).toEqual({ score: 50, reasons: ['SAME_DAY', 'NAME_IN_REMITTANCE'], daysApart: 0 });
    // metà del nome nella descrizione e metà nei dettagli
    const split = intesa({ remittance: 'Bonifico da ALFA', details: 'SVILUPPO saldo' });
    expect(scorePaymentMatch(split, [rate({ invoiceNumber: '99' })]).reasons).toContain('NAME_IN_REMITTANCE');
    expect(scorePaymentMatch(intesa({ details: null }), [rate({ invoiceNumber: '99' })]).reasons).toEqual(['SAME_DAY']);
  });

  it('un riscontro trovato solo nei dettagli rende la proposta sicura', () => {
    const { proposals } = proposePaymentMatches([intesa()], [rate({ invoiceNumber: '42' })]);
    expect(proposals.map((p) => [p.key, p.confidence, p.scoreReasons])).toEqual([['m1:r1', 'sure', ['SAME_DAY', 'NAME_IN_REMITTANCE', 'INVOICE_NUMBER']]]);
    const without = proposePaymentMatches([intesa({ details: null })], [rate({ invoiceNumber: '42' })]);
    expect(without.proposals[0]).toMatchObject({ confidence: 'likely', confidenceReasons: ['NO_DOCUMENT_EVIDENCE'] });
  });
});

describe('proposte', () => {
  it('(a) un movimento e una rata con residui uguali; mai le scartate', () => {
    const { proposals, truncated } = proposePaymentMatches([move({})], [rate({}), rate({ id: 'r2', amount: '50.00' })]);
    expect(truncated).toBe(false);
    expect(proposals.map((p) => [p.key, p.kind, p.amount, p.ambiguous])).toEqual([['m1:r1', 'single', '122.00', false]]);
    const discarded = new Set([paymentMatchProposalKey('m1', ['r1'])]);
    expect(proposePaymentMatches([move({})], [rate({})], { discarded }).proposals).toEqual([]);
  });

  it('solo residui: una rata in parte già abbinata si propone per il resto', () => {
    const { proposals } = proposePaymentMatches([move({ amount: '22.00' })], [rate({ allocated: '100.00' })]);
    expect(proposals.map((p) => [p.key, p.amount])).toEqual([['m1:r1', '22.00']]);
    expect(proposePaymentMatches([move({ allocated: '122.00', allocatedCurrency: 'EUR' })], [rate({})]).proposals).toEqual([]);
  });

  it('esclusi: commissione, giroconto, verso sbagliato, rata rimossa o stornata, fuori finestra, senza data', () => {
    const rates = [rate({})];
    expect(proposePaymentMatches([move({ entryKind: 'fee' })], rates).proposals).toEqual([]);
    expect(proposePaymentMatches([move({ inInternalTransfer: true })], rates).proposals).toEqual([]);
    expect(proposePaymentMatches([move({ amount: '-122.00' })], rates).proposals).toEqual([]);
    expect(proposePaymentMatches([move({})], [rate({ removed: true })]).proposals).toEqual([]);
    expect(proposePaymentMatches([move({})], [rate({ status: 'reversed' })]).proposals).toEqual([]);
    expect(PAYMENT_MATCH_MAX_DAYS).toBe(60);
    expect(proposePaymentMatches([move({ bookingDate: '2027-01-10' })], [rate({ paidOn: '2026-11-10' })]).proposals).toEqual([]);
    expect(proposePaymentMatches([move({ bookingDate: '2027-01-09' })], [rate({ paidOn: '2026-11-10' })]).proposals).toHaveLength(1);
    expect(proposePaymentMatches([move({})], [rate({ paidOn: null, dueDate: null })]).proposals).toEqual([]);
  });

  it('valuta d\'origine: spesa PayPal in dollari con la fattura in dollari', () => {
    const usd = move({ amount: '-18.50', originalAmount: '-20.00', originalCurrency: 'USD', counterpartyName: 'Gamma Cloud' });
    const { proposals } = proposePaymentMatches([usd], [rate({ direction: 'received', currency: 'USD', amount: '20.00', counterpartyName: 'Gamma Cloud Ltd' })]);
    expect(proposals.map((p) => [p.currency, p.amount])).toEqual([['USD', '20.00']]);
  });

  it('note di credito: rimborso al cliente (uscita) e rimborso del fornitore (entrata)', () => {
    const refund = proposePaymentMatches([move({ amount: '-30.00' })], [rate({ documentType: 'credit_note', amount: '30.00' })]);
    expect(refund.proposals).toHaveLength(1);
    const back = proposePaymentMatches([move({ amount: '30.00' })], [rate({ direction: 'received', documentType: 'credit_note', amount: '30.00' })]);
    expect(back.proposals).toHaveLength(1);
  });

  it('(b) combinazioni della stessa controparte la cui somma è uguale, solo senza una rata singola', () => {
    const movement = move({ amount: '300.00' });
    const rates = [
      rate({ id: 'r1', amount: '100.00', invoiceId: 'f1' }),
      rate({ id: 'r2', amount: '200.00', invoiceId: 'f1' }),
      rate({ id: 'r3', amount: '200.00', counterpartyId: 'c2', counterpartyName: 'Altro' }),
    ];
    const { proposals } = proposePaymentMatches([movement], rates);
    expect(proposals.map((p) => [p.key, p.kind, p.amount])).toEqual([['m1:r1,r2', 'combination', '300.00']]);
    // con una rata singola uguale, nessuna combinazione
    const single = proposePaymentMatches([movement], [...rates, rate({ id: 'r4', amount: '300.00' })]);
    expect(single.proposals.map((p) => p.key)).toEqual(['m1:r4']);
  });

  it('combinazioni: al più 5 rate, tra le più vicine per data', () => {
    expect(PAYMENT_MATCH_MAX_COMBINATION_CANDIDATES).toBe(12);
    const six = Array.from({ length: 6 }, (_, i) => rate({ id: `r${i}`, amount: '10.00' }));
    expect(proposePaymentMatches([move({ amount: '60.00' })], six).proposals).toEqual([]);
    const five = proposePaymentMatches([move({ amount: '50.00' })], six).proposals;
    expect(five.length).toBe(6);
    expect(five.every((p) => p.lines.length === 5 && p.ambiguous)).toBe(true);
  });

  it('ambiguità: stessa rata in due proposte con punteggio vicino; lontano ⇒ non ambigue', () => {
    expect(PAYMENT_MATCH_AMBIGUITY_MARGIN).toBe(10);
    const near = proposePaymentMatches([move({ id: 'm1' }), move({ id: 'm2', bookingDate: '2026-11-11' })], [rate({})]);
    // stesso punteggio: prima il movimento più recente
    expect(near.proposals.map((p) => [p.key, p.ambiguous])).toEqual([
      ['m2:r1', true],
      ['m1:r1', true],
    ]);
    const far = proposePaymentMatches([move({ id: 'm1' }), move({ id: 'm2', bookingDate: '2026-12-30', counterpartyName: 'Zeta', remittance: null })], [rate({})]);
    expect(far.proposals.map((p) => [p.key, p.ambiguous])).toEqual([
      ['m1:r1', false],
      ['m2:r1', false],
    ]);
  });
});

describe('grado della proposta', () => {
  const base = {
    ambiguous: false,
    movementShared: false,
    installmentShared: false,
    daysApart: 0,
    dated: true,
    scoreReasons: ['SAME_DAY', 'INVOICE_NUMBER'] as const,
    complete: true,
  };

  it('codici chiusi e ordine', () => {
    expect([...PAYMENT_MATCH_CONFIDENCES]).toEqual(['sure', 'likely', 'to_choose']);
    expect(PAYMENT_MATCH_CONFIDENCE_REASONS).toContain('NO_DOCUMENT_EVIDENCE');
    expect(PAYMENT_MATCH_NEAR_DAYS).toBe(7);
  });

  it('sicura: unica, date vicine, un riscontro sul documento', () => {
    expect(paymentMatchConfidence({ ...base, scoreReasons: [...base.scoreReasons] })).toEqual({ confidence: 'sure', reasons: [] });
    for (const evidence of ['INVOICE_NUMBER', 'NAME_MATCH', 'NAME_IN_REMITTANCE'] as const) {
      expect(paymentMatchConfidence({ ...base, scoreReasons: [evidence] }).confidence).toBe('sure');
    }
    // al limite dei giorni vicini è ancora sicura; un giorno in più no
    expect(paymentMatchConfidence({ ...base, scoreReasons: ['NAME_MATCH'], daysApart: PAYMENT_MATCH_NEAR_DAYS }).confidence).toBe('sure');
    expect(paymentMatchConfidence({ ...base, scoreReasons: ['NAME_MATCH'], daysApart: PAYMENT_MATCH_NEAR_DAYS + 1 })).toEqual({
      confidence: 'likely',
      reasons: ['DATES_NOT_NEAR'],
    });
  });

  it('probabile: nome solo simile, elemento in un\'altra proposta, senza data, lettura incompleta', () => {
    expect(paymentMatchConfidence({ ...base, scoreReasons: ['SAME_DAY', 'NAME_PARTIAL'] })).toEqual({ confidence: 'likely', reasons: ['NO_DOCUMENT_EVIDENCE'] });
    expect(paymentMatchConfidence({ ...base, scoreReasons: ['INVOICE_NUMBER'], movementShared: true }).reasons).toEqual(['MOVEMENT_IN_OTHER_PROPOSAL']);
    expect(paymentMatchConfidence({ ...base, scoreReasons: ['INVOICE_NUMBER'], installmentShared: true }).reasons).toEqual(['INSTALLMENT_IN_OTHER_PROPOSAL']);
    expect(paymentMatchConfidence({ ...base, scoreReasons: ['INVOICE_NUMBER'], dated: false }).reasons).toEqual(['DATES_NOT_NEAR']);
    expect(paymentMatchConfidence({ ...base, scoreReasons: ['INVOICE_NUMBER'], complete: false })).toEqual({ confidence: 'likely', reasons: ['SEARCH_INCOMPLETE'] });
  });

  it('da scegliere: ogni proposta ambigua, con tutti i motivi in ordine', () => {
    expect(paymentMatchConfidence({ ...base, scoreReasons: [], ambiguous: true, installmentShared: true, daysApart: 20 })).toEqual({
      confidence: 'to_choose',
      reasons: ['AMBIGUOUS', 'INSTALLMENT_IN_OTHER_PROPOSAL', 'DATES_NOT_NEAR', 'NO_DOCUMENT_EVIDENCE'],
    });
  });

  it('nelle proposte: sicura, probabile per data lontana, da scegliere; prima le sicure', () => {
    const movements = [
      move({ id: 'm1' }),
      move({ id: 'm2', amount: '80.00', bookingDate: '2026-11-25', remittance: 'BONIFICO', counterpartyName: 'Alfa Sviluppo' }),
      move({ id: 'm3', amount: '50.00', bookingDate: '2026-11-12', remittance: 'saldo', counterpartyName: 'Beta' }),
      move({ id: 'm4', amount: '50.00', bookingDate: '2026-11-12', remittance: 'saldo', counterpartyName: 'Beta' }),
    ];
    const rates = [
      rate({ id: 'r1' }),
      rate({ id: 'r2', amount: '80.00', invoiceNumber: '40/2026', paidOn: null, dueDate: '2026-11-10' }),
      rate({ id: 'r3', amount: '50.00', invoiceNumber: '41/2026', counterpartyId: 'c3', counterpartyName: 'Beta Spa', paidOn: '2026-11-12' }),
    ];
    const { proposals } = proposePaymentMatches(movements, rates);
    expect(proposals.map((p) => [p.key, p.confidence, p.confidenceReasons])).toEqual([
      ['m1:r1', 'sure', []],
      ['m2:r2', 'likely', ['DATES_NOT_NEAR']],
      ['m3:r3', 'to_choose', ['AMBIGUOUS', 'INSTALLMENT_IN_OTHER_PROPOSAL']],
      ['m4:r3', 'to_choose', ['AMBIGUOUS', 'INSTALLMENT_IN_OTHER_PROPOSAL']],
    ]);
    // stessa rata in due proposte con punteggi lontani: non ambigue, ma nemmeno sicure
    const far = proposePaymentMatches([move({ id: 'm1' }), move({ id: 'm2', bookingDate: '2026-12-30', counterpartyName: 'Zeta', remittance: null })], [rate({})]);
    expect(far.proposals.map((p) => [p.key, p.confidence])).toEqual([
      ['m1:r1', 'likely'],
      ['m2:r1', 'likely'],
    ]);
    expect(far.proposals[0]?.confidenceReasons).toEqual(['INSTALLMENT_IN_OTHER_PROPOSAL']);
    // lettura dichiarata incompleta: nessuna sicura
    expect(proposePaymentMatches([move({})], [rate({})], { complete: false }).proposals[0]).toMatchObject({ confidence: 'likely', confidenceReasons: ['SEARCH_INCOMPLETE'] });
  });
});

describe('situazioni', () => {
  it('rata', () => {
    expect(installmentSituation(rate({ status: 'paid', allocated: '122.00' }))).toBe('matched');
    expect(installmentSituation(rate({ status: 'paid', allocated: '22.00' }))).toBe('partially_matched');
    expect(installmentSituation(rate({ status: 'paid' }))).toBe('paid_in_fic_without_movement');
    expect(installmentSituation(rate({ status: 'not_paid', allocated: '22.00' }))).toBe('paid_at_bank_not_in_fic');
    expect(installmentSituation(rate({ status: 'not_paid', allocated: '122.00' }))).toBe('paid_at_bank_not_in_fic');
    expect(installmentSituation(rate({ status: 'not_paid' }))).toBe('open');
    expect(installmentSituation(rate({ removed: true }))).toBeNull();
    expect(installmentSituation(rate({ status: 'reversed' }))).toBeNull();
    expect(installmentSituation(rate({ amount: '0.00' }))).toBeNull();
    // documento stornato o non più presente: fuori dalla riconciliazione, anche se abbinata prima
    expect(installmentSituation(rate({ documentReversed: true }))).toBeNull();
    expect(installmentSituation(rate({ documentReversed: true, allocated: '122.00' }))).toBeNull();
    expect(installmentSituation(rate({ documentMissing: true }))).toBeNull();
  });

  it('rate contate a parte nel riepilogo, una volta sola', () => {
    expect(installmentClosedReason(rate({ status: 'paid' }))).toBe('INSTALLMENT_PAID_IN_FIC');
    expect(installmentClosedReason(rate({ status: 'paid', allocated: '22.00' }))).toBeNull();
    expect(installmentClosedReason(rate({ status: 'paid', allocated: '122.00' }))).toBeNull();
    expect(installmentClosedReason(rate({ status: 'reversed' }))).toBe('DOCUMENT_REVERSED');
    expect(installmentClosedReason(rate({ documentReversed: true, documentMissing: true, status: 'paid' }))).toBe('DOCUMENT_REVERSED');
    expect(installmentClosedReason(rate({ documentMissing: true, status: 'paid' }))).toBe('DOCUMENT_MISSING');
    expect(installmentClosedReason(rate({}))).toBeNull();
    expect(installmentClosedReason(rate({ removed: true, status: 'paid' }))).toBeNull();
    expect(installmentClosedReason(rate({ amount: '0.00', status: 'paid' }))).toBeNull();
  });

  it('movimento', () => {
    expect(movementSituation(move({ entryKind: 'fee' }))).toBe('fee');
    expect(movementSituation(move({ inInternalTransfer: true }))).toBe('internal_transfer');
    expect(movementSituation(move({}))).toBe('unmatched');
    expect(movementSituation(move({ allocated: '122.00', allocatedCurrency: 'EUR' }))).toBe('matched');
    expect(movementSituation(move({ allocated: '22.00', allocatedCurrency: 'EUR' }))).toBe('partially_matched');
    expect(movementSituation(move({ amount: '-18.50', originalAmount: '-20.00', originalCurrency: 'USD', allocated: '20.00', allocatedCurrency: 'USD' }))).toBe('matched');
  });
});
