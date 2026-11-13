import { describe, expect, it } from 'vitest';
import {
  checkPaymentAllocation,
  checkReversals,
  collectedShares,
  CommissionRuleError,
  commissionAmount,
  commissionResidual,
  commissionState,
  formatCents,
  invoiceInScope,
  measureOf,
  parseCents,
  parseRate,
  planCommissionRecalc,
  type RecalcAgreement,
  type RecalcCommission,
  type RecalcContract,
  type RecalcInput,
  type RecalcInvoice,
  reversibleResidual,
  roundHalfUp,
  withinValidity,
} from '../src/index.js';

// Regole delle provvigioni: funzioni pure, importi in centesimi interi (bigint), mai in virgola mobile.

describe('importi esatti', () => {
  it('testo ⇔ centesimi, con il segno', () => {
    expect(parseCents('1234567.89')).toBe(123456789n);
    expect(parseCents('0.1')).toBe(10n);
    expect(parseCents('-12.5')).toBe(-1250n);
    expect(parseCents('7')).toBe(700n);
    expect(formatCents(123456789n)).toBe('1234567.89');
    expect(formatCents(-5n)).toBe('-0.05');
    expect(formatCents(0n)).toBe('0.00');
  });

  it('più di due decimali o testo non numerico ⇒ errore con codice', () => {
    expect(() => parseCents('1.005')).toThrow(CommissionRuleError);
    expect(() => parseCents('1e3')).toThrow(/Importo non valido/);
    try {
      parseCents('abc');
    } catch (error) {
      expect((error as CommissionRuleError).code).toBe('AMOUNT_INVALID');
    }
  });

  it('percentuale in centesimi di punto, tra 0 escluso e 100', () => {
    expect(parseRate('12.5')).toBe(1250n);
    expect(parseRate('100.00')).toBe(10000n);
    expect(() => parseRate('0')).toThrow(CommissionRuleError);
    expect(() => parseRate('100.01')).toThrow(CommissionRuleError);
  });
});

describe('arrotondamento al centesimo: metà verso l\'alto in valore assoluto', () => {
  it('metà esatta ⇒ si allontana dallo zero, anche per i negativi', () => {
    expect(roundHalfUp(5n, 10n)).toBe(1n); // 0,5 → 1
    expect(roundHalfUp(-5n, 10n)).toBe(-1n); // −0,5 → −1
    expect(roundHalfUp(4n, 10n)).toBe(0n);
    expect(roundHalfUp(-4n, 10n)).toBe(0n);
    expect(roundHalfUp(15n, 10n)).toBe(2n);
    expect(roundHalfUp(14n, 10n)).toBe(1n);
  });

  it('percentuale con i centesimi: 10% di 0,05 = 0,01 (0,005 arrotondato), 3% di 33,33 = 1,00', () => {
    const tenPercent = measureOf({ ratePercent: '10.00', fixedAmount: null });
    expect(commissionAmount(5n, tenPercent)).toBe(1n);
    expect(commissionAmount(4n, tenPercent)).toBe(0n);
    expect(commissionAmount(3333n, measureOf({ ratePercent: '3', fixedAmount: null }))).toBe(100n); // 0,9999 → 1,00
    expect(commissionAmount(1999n, measureOf({ ratePercent: '12.5', fixedAmount: null }))).toBe(250n); // 2,49875 → 2,50
    expect(commissionAmount(-1999n, measureOf({ ratePercent: '12.5', fixedAmount: null }))).toBe(-250n);
  });

  it('importo fisso: non dipende dalla base', () => {
    const fixed = measureOf({ ratePercent: null, fixedAmount: '150.00' });
    expect(fixed).toEqual({ kind: 'fixed', amount: 15000n });
    expect(commissionAmount(99999n, fixed)).toBe(15000n);
  });

  it('percentuale e fisso insieme, o nessuno dei due ⇒ errore', () => {
    expect(() => measureOf({ ratePercent: '10', fixedAmount: '5' })).toThrow(CommissionRuleError);
    expect(() => measureOf({ ratePercent: null, fixedAmount: null })).toThrow(CommissionRuleError);
  });
});

describe('quote di imponibile sulle rate (incassato)', () => {
  it('due rate: quota proporzionale sulla prima, il resto sull\'ultima', () => {
    // imponibile 100, totale 122, rate 61 + 61: 61 × 100 / 122 = 50; l'ultima prende 100 − 50
    expect(collectedShares(10000n, 12200n, [6100n, 6100n])).toEqual([5000n, 5000n]);
    // imponibile 100, totale 122, rate 40,67 + 81,33: 40,67 × 100 / 122 = 33,336 → 33,34; resto 66,66
    expect(collectedShares(10000n, 12200n, [4067n, 8133n])).toEqual([3334n, 6666n]);
  });

  it('tre rate da un terzo: la somma delle basi è esattamente l\'imponibile', () => {
    const shares = collectedShares(10000n, 10000n, [3333n, 3333n, 3334n]);
    expect(shares).toEqual([3333n, 3333n, 3334n]);
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(10000n);
  });

  it('ritenuta d\'acconto: le rate sommano meno del totale, ma la base complessiva resta l\'imponibile', () => {
    // imponibile 1000, IVA 220, totale 1220, ritenuta 200 ⇒ una sola rata da 1020
    expect(collectedShares(100000n, 122000n, [102000n])).toEqual([100000n]);
    // due rate da 510: la prima 510 × 1000 / 1220 = 418,03; l'ultima prende il resto
    expect(collectedShares(100000n, 122000n, [51000n, 51000n])).toEqual([41803n, 58197n]);
  });

  it('rate oltre il totale: la somma delle basi non supera mai l\'imponibile', () => {
    const shares = collectedShares(10000n, 10000n, [8000n, 8000n, 8000n]);
    expect(shares).toEqual([8000n, 2000n, 0n]);
  });

  it('totale nullo ⇒ basi nulle', () => {
    expect(collectedShares(0n, 0n, [100n])).toEqual([0n]);
  });
});

describe('validità e ambito', () => {
  it('validità con gli estremi compresi; fine assente = senza termine', () => {
    expect(withinValidity('2026-01-01', { validFrom: '2026-01-01', validTo: null })).toBe(true);
    expect(withinValidity('2025-12-31', { validFrom: '2026-01-01', validTo: null })).toBe(false);
    expect(withinValidity('2026-06-30', { validFrom: '2026-01-01', validTo: '2026-06-30' })).toBe(true);
    expect(withinValidity('2026-07-01', { validFrom: '2026-01-01', validTo: '2026-06-30' })).toBe(false);
  });

  it('ambito: contratto, abbonamento o tutte le fatture del cliente', () => {
    const invoice = { clientId: 'cl', contractId: 'co', subscriptionId: null };
    expect(invoiceInScope({ scope: 'contract', contractId: 'co', subscriptionId: null, clientId: null }, invoice)).toBe(true);
    expect(invoiceInScope({ scope: 'contract', contractId: 'altro', subscriptionId: null, clientId: null }, invoice)).toBe(false);
    expect(invoiceInScope({ scope: 'subscription', contractId: null, subscriptionId: 'su', clientId: null }, invoice)).toBe(false);
    expect(invoiceInScope({ scope: 'client_invoices', contractId: null, subscriptionId: null, clientId: 'cl' }, invoice)).toBe(true);
  });
});

describe('residui e stato', () => {
  it('residuo = maturato − stornato − pagato; stornabile = maturato − stornato', () => {
    expect(commissionResidual({ amount: 1000n, reversed: 300n, paid: 200n })).toBe(500n);
    expect(reversibleResidual({ amount: 1000n, reversed: 300n })).toBe(700n);
  });

  it('stato esposto: stornata quando non resta nulla da stornare', () => {
    expect(commissionState({ status: 'payable', amount: 1000n, reversed: 1000n })).toBe('reversed');
    expect(commissionState({ status: 'payable', amount: 1000n, reversed: 10n })).toBe('payable');
    expect(commissionState({ status: 'paid', amount: 1000n, reversed: 0n })).toBe('paid');
  });
});

describe('controlli sullo storno', () => {
  const rows = new Map([
    ['a', { reversible: 1000n }],
    ['b', { reversible: 0n }],
  ]);

  it('storno totale o parziale entro il residuo stornabile', () => {
    expect(() => checkReversals([{ commissionId: 'a', amount: 1000n }], rows)).not.toThrow();
    expect(() => checkReversals([{ commissionId: 'a', amount: 1n }], rows)).not.toThrow();
  });

  it('oltre il residuo, riga senza residuo, riga ripetuta, importo nullo o assente ⇒ errore con codice', () => {
    const code = (fn: () => void) => {
      try {
        fn();
      } catch (error) {
        return error instanceof CommissionRuleError ? error.code : 'ALTRO';
      }
      return null;
    };
    expect(code(() => checkReversals([{ commissionId: 'a', amount: 1001n }], rows))).toBe('REVERSAL_EXCEEDS_RESIDUAL');
    expect(code(() => checkReversals([{ commissionId: 'b', amount: 1n }], rows))).toBe('REVERSAL_EXCEEDS_RESIDUAL');
    expect(code(() => checkReversals([{ commissionId: 'a', amount: 0n }], rows))).toBe('AMOUNT_INVALID');
    expect(code(() => checkReversals([{ commissionId: 'x', amount: 1n }], rows))).toBe('COMMISSION_NOT_REVERSIBLE');
    expect(
      code(() =>
        checkReversals(
          [
            { commissionId: 'a', amount: 1n },
            { commissionId: 'a', amount: 1n },
          ],
          rows,
        ),
      ),
    ).toBe('COMMISSION_REPEATED');
    expect(code(() => checkReversals([], rows))).toBe('REVERSALS_EMPTY');
  });
});

describe('controlli sul pagamento registrato', () => {
  const rows = new Map([
    ['p1', { supplierId: 'ag', status: 'payable' as const, kind: 'accrual' as const, currency: 'EUR', residual: 1000n }],
    ['p2', { supplierId: 'ag', status: 'payable' as const, kind: 'accrual' as const, currency: 'EUR', residual: 500n }],
    ['acc', { supplierId: 'ag', status: 'accrued' as const, kind: 'accrual' as const, currency: 'EUR', residual: 700n }],
    ['altro', { supplierId: 'x', status: 'payable' as const, kind: 'accrual' as const, currency: 'EUR', residual: 700n }],
  ]);
  const base = { supplierId: 'ag', currency: 'EUR' };
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error instanceof CommissionRuleError ? error.code : 'ALTRO';
    }
    return null;
  };

  it('parziale e a saldo: dice quali righe sono coperte per intero', () => {
    const partial = checkPaymentAllocation({ ...base, amount: 400n, items: [{ commissionId: 'p1', amount: 400n }] }, rows);
    expect(partial.fullyCovered).toEqual([]);
    const full = checkPaymentAllocation(
      {
        ...base,
        amount: 1500n,
        items: [
          { commissionId: 'p1', amount: 1000n },
          { commissionId: 'p2', amount: 500n },
        ],
      },
      rows,
    );
    expect(full.fullyCovered).toEqual(['p1', 'p2']);
  });

  it('oltre il residuo, riga non liquidabile, di un altro agente, somma diversa dal totale ⇒ errore', () => {
    expect(code(() => checkPaymentAllocation({ ...base, amount: 1001n, items: [{ commissionId: 'p1', amount: 1001n }] }, rows))).toBe(
      'PAYMENT_EXCEEDS_RESIDUAL',
    );
    expect(code(() => checkPaymentAllocation({ ...base, amount: 100n, items: [{ commissionId: 'acc', amount: 100n }] }, rows))).toBe(
      'COMMISSION_NOT_PAYABLE',
    );
    expect(code(() => checkPaymentAllocation({ ...base, amount: 100n, items: [{ commissionId: 'altro', amount: 100n }] }, rows))).toBe(
      'COMMISSION_OTHER_AGENT',
    );
    expect(code(() => checkPaymentAllocation({ ...base, amount: 100n, items: [{ commissionId: 'p1', amount: 90n }] }, rows))).toBe(
      'PAYMENT_TOTAL_MISMATCH',
    );
    expect(code(() => checkPaymentAllocation({ ...base, amount: 100n, items: [] }, rows))).toBe('PAYMENT_ITEMS_EMPTY');
    expect(
      code(() => checkPaymentAllocation({ ...base, currency: 'USD', amount: 100n, items: [{ commissionId: 'p1', amount: 100n }] }, rows)),
    ).toBe('CURRENCY_MISMATCH');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Ricalcolo pianificato: dati ⇒ piano, senza database.
// ---------------------------------------------------------------------------------------------------------------

const agreement = (fields: Partial<RecalcAgreement> = {}): RecalcAgreement => ({
  id: 'acc-1',
  supplierId: 'agente',
  scope: 'client_invoices',
  contractId: null,
  subscriptionId: null,
  clientId: 'cliente',
  base: 'invoiced',
  ratePercent: '10.00',
  fixedAmount: null,
  currency: 'EUR',
  validFrom: '2026-01-01',
  validTo: null,
  ...fields,
});

const invoice = (fields: Partial<RecalcInvoice> = {}): RecalcInvoice => ({
  id: 'fat-1',
  documentType: 'invoice',
  clientId: 'cliente',
  contractId: null,
  subscriptionId: null,
  issueDate: '2026-03-01',
  netAmount: '1000.00',
  totalAmount: '1220.00',
  currency: 'EUR',
  missing: false,
  paymentStatus: 'unpaid',
  installments: [],
  ...fields,
});

const row = (fields: Partial<RecalcCommission> = {}): RecalcCommission => ({
  id: 'riga-1',
  agreementId: 'acc-1',
  invoiceId: 'fat-1',
  invoicePaymentId: null,
  contractId: null,
  baseAmount: '1000.00',
  amount: '100.00',
  status: 'accrued',
  anomalyCode: null,
  reversed: '0.00',
  paid: '0.00',
  originDate: '2026-03-01',
  clientId: 'cliente',
  ...fields,
});

const input = (fields: Partial<RecalcInput> = {}): RecalcInput => ({
  agreements: [agreement()],
  invoices: [invoice()],
  contracts: [],
  commissions: [],
  reviewedCreditNoteIds: [],
  ...fields,
});

describe('ricalcolo: fatturato', () => {
  it('una riga per accordo e fattura emessa in ambito e in validità; maturata finché la fattura non è saldata', () => {
    const plan = planCommissionRecalc(input());
    expect(plan.create).toEqual([
      {
        agreementId: 'acc-1',
        supplierId: 'agente',
        invoiceId: 'fat-1',
        invoicePaymentId: null,
        contractId: null,
        baseAmount: '1000.00',
        amount: '100.00',
        currency: 'EUR',
        accruedOn: '2026-03-01',
        status: 'accrued',
      },
    ]);
  });

  it('fattura con ritenuta saldata (rate pagate, dovuto minore del totale) ⇒ base l\'imponibile, liquidabile', () => {
    const plan = planCommissionRecalc(input({ invoices: [invoice({ paymentStatus: 'paid' })] }));
    expect(plan.create[0]).toMatchObject({ baseAmount: '1000.00', amount: '100.00', status: 'payable' });
  });

  it('fuori validità, fattura senza collegamento al contratto, nota di credito, documento sparito ⇒ nulla', () => {
    expect(planCommissionRecalc(input({ invoices: [invoice({ issueDate: '2025-12-31' })] })).create).toEqual([]);
    expect(
      planCommissionRecalc(input({ agreements: [agreement({ validTo: '2026-02-28' })] })).create,
    ).toEqual([]);
    expect(
      planCommissionRecalc(
        input({ agreements: [agreement({ scope: 'contract', contractId: 'co', clientId: null })], invoices: [invoice()] }),
      ).create,
    ).toEqual([]);
    expect(planCommissionRecalc(input({ invoices: [invoice({ documentType: 'credit_note' })] })).create).toEqual([]);
    expect(planCommissionRecalc(input({ invoices: [invoice({ missing: true })] })).create).toEqual([]);
  });

  it('importo fisso per fattura', () => {
    const plan = planCommissionRecalc(input({ agreements: [agreement({ ratePercent: null, fixedAmount: '75.50' })] }));
    expect(plan.create[0]).toMatchObject({ baseAmount: '1000.00', amount: '75.50' });
  });

  it('valuta diversa o imponibile non positivo ⇒ nessuna riga, con segnalazione', () => {
    const currency = planCommissionRecalc(input({ invoices: [invoice({ currency: 'USD' })] }));
    expect(currency.create).toEqual([]);
    expect(currency.notices).toEqual([expect.objectContaining({ code: 'CURRENCY_MISMATCH', agreementId: 'acc-1', invoiceId: 'fat-1' })]);
    const zero = planCommissionRecalc(input({ invoices: [invoice({ netAmount: '0.00' })] }));
    expect(zero.notices).toEqual([expect.objectContaining({ code: 'BASE_NOT_POSITIVE' })]);
  });

  it('ripetuto con la riga già presente ⇒ nessuna differenza', () => {
    const plan = planCommissionRecalc(input({ commissions: [row()] }));
    expect(plan).toEqual({ create: [], statusChanges: [], anomalies: [], openReviews: [], notices: [] });
  });

  it('fattura saldata dopo ⇒ la riga diventa liquidabile', () => {
    const plan = planCommissionRecalc(input({ invoices: [invoice({ paymentStatus: 'paid' })], commissions: [row()] }));
    expect(plan.statusChanges).toEqual([{ commissionId: 'riga-1', from: 'accrued', to: 'payable' }]);
  });

  it('fattura non più saldata: torna maturata solo se non pagata nemmeno in parte; anomalia in ogni caso', () => {
    const back = planCommissionRecalc(input({ commissions: [row({ status: 'payable' })] }));
    expect(back.statusChanges).toEqual([{ commissionId: 'riga-1', from: 'payable', to: 'accrued' }]);
    expect(back.anomalies).toEqual([{ commissionId: 'riga-1', code: 'INVOICE_NO_LONGER_PAID' }]);
    const partlyPaid = planCommissionRecalc(input({ commissions: [row({ status: 'payable', paid: '10.00' })] }));
    expect(partlyPaid.statusChanges).toEqual([]);
    expect(partlyPaid.anomalies).toEqual([{ commissionId: 'riga-1', code: 'INVOICE_NO_LONGER_PAID' }]);
    // al giro dopo la riga è maturata e l'anomalia resta finché la fattura non torna saldata
    const again = planCommissionRecalc(input({ commissions: [row({ anomalyCode: 'INVOICE_NO_LONGER_PAID' })] }));
    expect(again).toMatchObject({ statusChanges: [], anomalies: [] });
    const healed = planCommissionRecalc(
      input({ invoices: [invoice({ paymentStatus: 'paid' })], commissions: [row({ anomalyCode: 'INVOICE_NO_LONGER_PAID' })] }),
    );
    expect(healed.statusChanges).toEqual([{ commissionId: 'riga-1', from: 'accrued', to: 'payable' }]);
    expect(healed.anomalies).toEqual([{ commissionId: 'riga-1', code: null }]);
  });

  it('righe pagate o stornate: lo stato non si tocca', () => {
    const paid = planCommissionRecalc(input({ commissions: [row({ status: 'paid', paid: '100.00' })] }));
    expect(paid.statusChanges).toEqual([]);
    const reversed = planCommissionRecalc(
      input({ invoices: [invoice({ paymentStatus: 'paid' })], commissions: [row({ reversed: '20.00' })] }),
    );
    expect(reversed.statusChanges).toEqual([]);
  });

  it('documento sparito, collegamento tolto, imponibile cambiato ⇒ anomalia, mai uno storno', () => {
    expect(planCommissionRecalc(input({ invoices: [invoice({ missing: true })], commissions: [row()] })).anomalies).toEqual([
      { commissionId: 'riga-1', code: 'INVOICE_MISSING' },
    ]);
    expect(
      planCommissionRecalc(
        input({
          agreements: [agreement({ scope: 'contract', contractId: 'co', clientId: null })],
          commissions: [row()],
        }),
      ).anomalies,
    ).toEqual([{ commissionId: 'riga-1', code: 'OUT_OF_SCOPE' }]);
    expect(
      planCommissionRecalc(input({ invoices: [invoice({ netAmount: '900.00' })], commissions: [row()] })).anomalies,
    ).toEqual([{ commissionId: 'riga-1', code: 'BASE_CHANGED' }]);
    // riga stornata per intero: nessuna anomalia nuova
    expect(
      planCommissionRecalc(input({ invoices: [invoice({ missing: true })], commissions: [row({ reversed: '100.00' })] })).anomalies,
    ).toEqual([]);
  });
});

describe('ricalcolo: incassato', () => {
  const collected = agreement({ base: 'collected' });
  const twoInstallments = invoice({
    installments: [
      { id: 'r2', ficPaymentId: 'p2', dueDate: '2026-05-01', amount: '610.00', status: 'not_paid', paidOn: null, removed: false },
      { id: 'r1', ficPaymentId: 'p1', dueDate: '2026-04-01', amount: '610.00', status: 'paid', paidOn: '2026-04-03', removed: false },
    ],
  });

  it('una riga per rata pagata valida: quota di imponibile, data dell\'incasso, subito liquidabile', () => {
    const plan = planCommissionRecalc(input({ agreements: [collected], invoices: [twoInstallments] }));
    expect(plan.create).toEqual([
      expect.objectContaining({ invoicePaymentId: 'r1', baseAmount: '500.00', amount: '50.00', accruedOn: '2026-04-03', status: 'payable' }),
    ]);
  });

  it('seconda rata pagata dopo ⇒ prende il resto; somma delle basi = imponibile', () => {
    const odd = invoice({
      netAmount: '100.00',
      totalAmount: '122.00',
      installments: [
        { id: 'r1', ficPaymentId: 'p1', dueDate: '2026-04-01', amount: '40.67', status: 'paid', paidOn: '2026-04-03', removed: false },
        { id: 'r2', ficPaymentId: 'p2', dueDate: '2026-05-01', amount: '81.33', status: 'paid', paidOn: '2026-05-02', removed: false },
      ],
    });
    const first = row({ id: 'c1', invoicePaymentId: 'r1', baseAmount: '33.34', amount: '3.33', status: 'payable' });
    const plan = planCommissionRecalc(input({ agreements: [collected], invoices: [odd], commissions: [first] }));
    // 10% di 66,66 = 6,666 → 6,67; il totale 3,33 + 6,67 = 10,00 = 10% dell'imponibile
    expect(plan.create).toEqual([expect.objectContaining({ invoicePaymentId: 'r2', baseAmount: '66.66', amount: '6.67' })]);
  });

  it('importo fisso diviso tra le rate in proporzione, il resto sull\'ultima', () => {
    const fixed = agreement({ base: 'collected', ratePercent: null, fixedAmount: '100.00' });
    const paidBoth = invoice({
      installments: [
        { id: 'r1', ficPaymentId: 'p1', dueDate: '2026-04-01', amount: '406.67', status: 'paid', paidOn: '2026-04-03', removed: false },
        { id: 'r2', ficPaymentId: 'p2', dueDate: '2026-05-01', amount: '813.33', status: 'paid', paidOn: '2026-05-03', removed: false },
      ],
    });
    const plan = planCommissionRecalc(input({ agreements: [fixed], invoices: [paidBoth] }));
    expect(plan.create.map((c) => [c.baseAmount, c.amount])).toEqual([
      ['333.34', '33.33'],
      ['666.66', '66.67'],
    ]);
  });

  it('rate rimosse o stornate non maturano; rata pagata diventata non pagata ⇒ anomalia, nessuno storno', () => {
    const changed = invoice({
      installments: [
        { id: 'r1', ficPaymentId: 'p1', dueDate: '2026-04-01', amount: '610.00', status: 'not_paid', paidOn: null, removed: false },
        { id: 'r2', ficPaymentId: 'p2', dueDate: '2026-05-01', amount: '610.00', status: 'paid', paidOn: '2026-05-01', removed: true },
        { id: 'r3', ficPaymentId: 'p3', dueDate: '2026-06-01', amount: '610.00', status: 'reversed', paidOn: null, removed: false },
      ],
    });
    const existing = row({ id: 'c1', invoicePaymentId: 'r1', baseAmount: '500.00', amount: '50.00', status: 'payable' });
    const plan = planCommissionRecalc(input({ agreements: [collected], invoices: [changed], commissions: [existing] }));
    expect(plan.create).toEqual([]);
    expect(plan.statusChanges).toEqual([]);
    expect(plan.anomalies).toEqual([{ commissionId: 'c1', code: 'PAYMENT_NOT_VALID' }]);
  });
});

describe('ricalcolo: valore del contratto', () => {
  const onContract = agreement({ scope: 'contract', contractId: 'co', clientId: null, base: 'contract_value', ratePercent: '5' });
  const contract = (fields: Partial<RecalcContract> = {}): RecalcContract => ({
    id: 'co',
    clientId: 'cliente',
    status: 'active',
    signedOn: '2026-02-01',
    totalAmount: '20000.00',
    currency: 'EUR',
    ...fields,
  });

  it('contratto attivo con valore ⇒ una riga maturata alla firma (liquidabilità dichiarata a mano)', () => {
    const plan = planCommissionRecalc(input({ agreements: [onContract], invoices: [], contracts: [contract()] }));
    expect(plan.create).toEqual([
      expect.objectContaining({ contractId: 'co', invoiceId: null, baseAmount: '20000.00', amount: '1000.00', accruedOn: '2026-02-01', status: 'accrued' }),
    ]);
  });

  it('bozza o firmato fuori validità ⇒ nulla; senza valore ⇒ nulla e segnalazione', () => {
    expect(planCommissionRecalc(input({ agreements: [onContract], invoices: [], contracts: [contract({ status: 'draft', signedOn: null })] })).create).toEqual([]);
    expect(planCommissionRecalc(input({ agreements: [onContract], invoices: [], contracts: [contract({ signedOn: '2025-01-01' })] })).create).toEqual([]);
    const noValue = planCommissionRecalc(input({ agreements: [onContract], invoices: [], contracts: [contract({ totalAmount: null })] }));
    expect(noValue.create).toEqual([]);
    expect(noValue.notices).toEqual([expect.objectContaining({ code: 'CONTRACT_VALUE_MISSING', contractId: 'co' })]);
  });

  it('contratto sospeso o cessato dopo la maturazione ⇒ anomalia; scaduto no', () => {
    const existing = row({ invoiceId: null, contractId: 'co', baseAmount: '20000.00', amount: '1000.00' });
    for (const status of ['suspended', 'terminated'] as const) {
      const plan = planCommissionRecalc(input({ agreements: [onContract], invoices: [], contracts: [contract({ status })], commissions: [existing] }));
      expect(plan.anomalies).toEqual([{ commissionId: 'riga-1', code: 'CONTRACT_NOT_ACTIVE' }]);
      expect(plan.create).toEqual([]);
    }
    const expired = planCommissionRecalc(
      input({ agreements: [onContract], invoices: [], contracts: [contract({ status: 'expired' })], commissions: [existing] }),
    );
    expect(expired.anomalies).toEqual([]);
  });
});

describe('ricalcolo: note di credito', () => {
  const creditNote = invoice({ id: 'nc-1', documentType: 'credit_note', issueDate: '2026-04-01', netAmount: '200.00', totalAmount: '244.00' });

  it('nota di credito a un cliente con righe di maturato ⇒ esame aperto, nessuna provvigione', () => {
    const plan = planCommissionRecalc(input({ invoices: [invoice(), creditNote] }));
    expect(plan.create).toHaveLength(1);
    expect(plan.create[0]?.invoiceId).toBe('fat-1');
    expect(plan.openReviews).toEqual([{ creditNoteId: 'nc-1', clientId: 'cliente' }]);
  });

  it('esame già aperto, cliente senza righe, nota anteriore a ogni maturato ⇒ nessun esame nuovo', () => {
    expect(planCommissionRecalc(input({ invoices: [invoice(), creditNote], reviewedCreditNoteIds: ['nc-1'] })).openReviews).toEqual([]);
    expect(planCommissionRecalc(input({ agreements: [], invoices: [invoice(), creditNote] })).openReviews).toEqual([]);
    const earlier = invoice({ id: 'nc-0', documentType: 'credit_note', issueDate: '2026-02-01' });
    expect(planCommissionRecalc(input({ invoices: [invoice(), earlier] })).openReviews).toEqual([]);
  });
});

describe('ricalcolo: ordine dei dati', () => {
  it('lo stesso insieme di dati in qualunque ordine ⇒ lo stesso piano, segnalazioni comprese', () => {
    const agreements = [agreement(), agreement({ id: 'acc-2', ratePercent: '5.00' })];
    const invoices = [
      invoice(),
      invoice({ id: 'fat-2', issueDate: '2026-04-01', paymentStatus: 'paid' }),
      invoice({ id: 'fat-3', currency: 'USD' }),
      invoice({ id: 'fat-4', netAmount: '0.00' }),
      invoice({ id: 'nc-1', documentType: 'credit_note', issueDate: '2026-05-01' }),
      invoice({ id: 'nc-2', documentType: 'credit_note', issueDate: '2026-06-01' }),
    ];
    const commissions = [row(), row({ id: 'riga-2', agreementId: 'acc-2', amount: '50.00', status: 'payable' })];
    const reference = planCommissionRecalc(input({ agreements, invoices, commissions }));
    expect(reference.notices.length).toBeGreaterThan(2);
    expect(reference.openReviews.length).toBe(2);
    const reversed = planCommissionRecalc(
      input({ agreements: [...agreements].reverse(), invoices: [...invoices].reverse(), commissions: [...commissions].reverse() }),
    );
    const rotated = planCommissionRecalc(
      input({ agreements, invoices: [...invoices.slice(3), ...invoices.slice(0, 3)], commissions: [...commissions].reverse() }),
    );
    expect(reversed).toEqual(reference);
    expect(rotated).toEqual(reference);
  });
});
