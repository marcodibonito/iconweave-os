import {
  COMMISSION_AGREEMENT_STATUSES,
  COMMISSION_ANOMALY_CODES,
  COMMISSION_BASES,
  COMMISSION_KINDS,
  COMMISSION_NOTICE_CODES,
  COMMISSION_REVIEW_STATUSES,
  COMMISSION_SCOPES,
  COMMISSION_STATES,
  type CommissionResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  AGREEMENT_STATUS,
  ANOMALY,
  canDeclarePayable,
  COMMISSION_BASE,
  COMMISSION_KIND,
  COMMISSION_SCOPE,
  COMMISSION_STATE,
  commissionOrigin,
  commissionOutcome,
  formatSignedAmount,
  isNegative,
  isPositive,
  measureText,
  NOTICE,
  percentText,
  recalcSummary,
  residualText,
  REVIEW_STATUS,
} from './commission-labels';

/** Intl separa la valuta con uno spazio non divisibile: nelle prove si confronta il testo semplice. */
const plain = (text: string): string => text.replace(/\u00a0|\u202f/g, ' ');

const row = (changes: Partial<CommissionResponse> = {}): CommissionResponse => ({
  id: 'c1',
  agreementId: 'a1',
  supplierId: 's1',
  supplierName: 'Mario Rossi',
  kind: 'accrual',
  reversesId: null,
  creditNoteReviewId: null,
  invoiceId: null,
  invoicePaymentId: null,
  contractId: 'k1',
  baseAmount: '10000.00',
  amount: '1000.00',
  currency: 'EUR',
  accruedOn: '2026-11-13',
  status: 'accrued',
  state: 'accrued',
  reversedAmount: '0.00',
  paidAmount: '0.00',
  residual: '1000.00',
  reversible: '1000.00',
  anomaly: null,
  payableDeclaredAt: null,
  payableDeclaredBy: null,
  createdAt: '2026-11-13T09:00:00Z',
  updatedAt: '2026-11-13T09:00:00Z',
  ...changes,
});

describe('nomi in italiano', () => {
  it('ogni valore dei contratti ha il suo nome', () => {
    for (const scope of COMMISSION_SCOPES) expect(COMMISSION_SCOPE[scope].label).toBeTruthy();
    for (const base of COMMISSION_BASES) expect(COMMISSION_BASE[base].rule).toBeTruthy();
    for (const state of COMMISSION_STATES) expect(COMMISSION_STATE[state].label).toBeTruthy();
    for (const kind of COMMISSION_KINDS) expect(COMMISSION_KIND[kind]).toBeTruthy();
    for (const status of COMMISSION_AGREEMENT_STATUSES) expect(AGREEMENT_STATUS[status].label).toBeTruthy();
    for (const status of COMMISSION_REVIEW_STATUSES) expect(REVIEW_STATUS[status].label).toBeTruthy();
  });

  it('ogni codice di anomalia e di segnalazione è detto in parole', () => {
    for (const code of COMMISSION_ANOMALY_CODES) {
      expect(ANOMALY[code].label).toBeTruthy();
      expect(ANOMALY[code].meaning.length).toBeGreaterThan(20);
    }
    for (const code of COMMISSION_NOTICE_CODES) {
      expect(NOTICE[code].label).toBeTruthy();
      expect(NOTICE[code].meaning.length).toBeGreaterThan(20);
    }
  });

  it('le regole della liquidabilità sono quelle decise', () => {
    expect(COMMISSION_BASE.invoiced.rule).toContain('saldata per intero');
    expect(COMMISSION_BASE.collected.rule).toContain('subito liquidabile');
    expect(COMMISSION_BASE.contract_value.rule).toContain('la dichiari liquidabile tu');
  });
});

describe('importi con il segno', () => {
  it('riconosce il segno sul testo, senza virgola mobile', () => {
    expect(isNegative('-0.01')).toBe(true);
    expect(isNegative('-0.00')).toBe(false);
    expect(isNegative('0.00')).toBe(false);
    expect(isPositive('0.01')).toBe(true);
    expect(isPositive('0.00')).toBe(false);
    expect(isPositive('-5.00')).toBe(false);
    expect(isPositive('99999999999.99')).toBe(true);
  });

  it('negativo con il segno meno tipografico, positivo come formatAmount', () => {
    expect(plain(formatSignedAmount('-1250.5', 'EUR'))).toBe('−1.250,50 €');
    expect(plain(formatSignedAmount('1250.5', 'EUR'))).toBe('1.250,50 €');
    expect(plain(formatSignedAmount('-0.00', 'EUR'))).toBe('0,00 €');
  });

  it('residuo negativo: somma che l\'agente deve restituire', () => {
    const view = (amount: string) => {
      const result = residualText(amount, 'EUR');
      return { ...result, text: plain(result.text) };
    };
    expect(view('-200.00')).toEqual({ text: '200,00 € da restituire', owed: true });
    expect(view('150.00')).toEqual({ text: '150,00 €', owed: false });
    expect(view('0.00')).toEqual({ text: '0,00 €', owed: false });
  });
});

describe('misura dell\'accordo', () => {
  it('percentuale con la virgola, sull\'imponibile o sul valore del contratto', () => {
    expect(percentText('12.5')).toBe('12,5%');
    expect(percentText('10')).toBe('10%');
    expect(measureText({ ratePercent: '12.50', fixedAmount: null, currency: 'EUR', base: 'invoiced' })).toBe("12,50% dell'imponibile");
    expect(measureText({ ratePercent: '5', fixedAmount: null, currency: 'EUR', base: 'contract_value' })).toBe('5% del valore del contratto');
  });

  it('importo fisso: per contratto o per fattura', () => {
    expect(plain(measureText({ ratePercent: null, fixedAmount: '500.00', currency: 'EUR', base: 'contract_value' }))).toBe('500,00 € fissi per contratto');
    expect(plain(measureText({ ratePercent: null, fixedAmount: '500.00', currency: 'EUR', base: 'invoiced' }))).toBe('500,00 € fissi per fattura');
    expect(plain(measureText({ ratePercent: null, fixedAmount: '500.00', currency: 'EUR', base: 'collected' }))).toBe(
      '500,00 € fissi per fattura, ripartiti sulle rate incassate',
    );
  });
});

describe('riga di maturato', () => {
  it('si dichiara liquidabile a mano solo il maturato sul valore del contratto ancora maturato', () => {
    expect(canDeclarePayable(row())).toBe(true);
    expect(canDeclarePayable(row({ status: 'payable', state: 'payable' }))).toBe(false);
    expect(canDeclarePayable(row({ invoiceId: 'f1', contractId: null }))).toBe(false);
    expect(canDeclarePayable(row({ kind: 'reversal', amount: '-100.00' }))).toBe(false);
    // tutta stornata: non c'è nulla da rendere liquidabile
    expect(canDeclarePayable(row({ state: 'reversed', reversedAmount: '1000.00', residual: '0.00', reversible: '0.00' }))).toBe(false);
  });

  it('origine: la fattura se c\'è, altrimenti il contratto', () => {
    expect(commissionOrigin(row({ invoiceId: 'f 1', contractId: null }))).toEqual({ kind: 'invoice', href: '/fatture/f%201' });
    expect(commissionOrigin(row())).toEqual({ kind: 'contract', href: '/contratti/k1' });
    expect(commissionOrigin(row({ contractId: null }))).toBeNull();
  });
});

describe('esito di un\'operazione', () => {
  it('solo i valori conosciuti', () => {
    expect(commissionOutcome('registrato')).toContain('non ha pagato nulla');
    expect(commissionOutcome(['creato', 'x'])).toBeTruthy();
    expect(commissionOutcome('toString')).toBeNull();
    expect(commissionOutcome(undefined)).toBeNull();
  });
});

describe('esito del ricalcolo', () => {
  const zero = { created: 0, madePayable: 0, revertedToAccrued: 0, anomaliesFlagged: 0, anomaliesCleared: 0, reviewsOpened: 0 };
  it('solo i conteggi diversi da zero, al singolare o al plurale', () => {
    expect(recalcSummary({ ...zero, created: 3, madePayable: 1, reviewsOpened: 2 })).toEqual([
      '3 righe nuove di maturato',
      '1 riga diventata liquidabile',
      '2 note di credito da esaminare',
    ]);
  });
  it('tutto a zero: lo dice', () => {
    expect(recalcSummary(zero)).toEqual(['nessun cambiamento, il maturato era già in pari con i fatti.']);
  });
});
