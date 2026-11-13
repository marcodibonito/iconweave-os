import { describe, expect, it } from 'vitest';
import {
  agreementCreateSpec,
  agreementEndSpec,
  agreementUpdateSpec,
  agreementValidToSpec,
  amountInputOf,
  apiCents,
  centsDecimal,
  inputCents,
  paymentCreateSpec,
  paymentField,
  reviewCloseSpec,
  sumInputs,
} from './commission-forms';
import { prepare } from './crm-forms';

const AGENT = '00000000-0000-4000-8000-000000000001';
const CONTRACT = '00000000-0000-4000-8000-000000000011';
const CLIENT = '00000000-0000-4000-8000-000000000033';
const ROW_A = '00000000-0000-4000-8000-0000000000a1';
const ROW_B = '00000000-0000-4000-8000-0000000000b2';
const INVOICE = '00000000-0000-4000-8000-000000000044';

const form = (values: Record<string, string | string[]>): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(name, item);
  }
  return data;
};

const errorsOf = (result: ReturnType<typeof prepare>) => (result.ok ? null : result.state.fieldErrors);

describe('importi esatti in centesimi', () => {
  it('legge quello che scrive una persona, in formato italiano o con il punto', () => {
    expect(inputCents('1.250,50')).toBe(125050n);
    expect(inputCents('1250.5')).toBe(125050n);
    expect(inputCents(' 0,01 € ')).toBe(1n);
    expect(inputCents('99999999999,99')).toBe(9999999999999n);
    expect(inputCents('')).toBeNull();
    expect(inputCents('12,345')).toBeNull();
    expect(inputCents('-5')).toBeNull();
    expect(inputCents('abc')).toBeNull();
  });

  it('legge gli importi dell\'API, anche negativi', () => {
    expect(apiCents('-200.00')).toBe(-20000n);
    expect(apiCents('0.1')).toBe(10n);
    expect(apiCents('x')).toBeNull();
  });

  it('scrive i centesimi come l\'API e come un campo del modulo', () => {
    expect(centsDecimal(125050n)).toBe('1250.50');
    expect(centsDecimal(-5n)).toBe('-0.05');
    expect(centsDecimal(0n)).toBe('0.00');
    expect(amountInputOf('1250.50')).toBe('1250,50');
  });

  it('somma senza virgola mobile: 0,10 + 0,20 fa 0,30', () => {
    expect(sumInputs(['0,10', '0,20'])).toEqual({ cents: 30n, invalid: 0 });
    expect(sumInputs(['1.000,00', 'abc', ''])).toEqual({ cents: 100000n, invalid: 2 });
  });
});

describe('accordo nuovo', () => {
  const base = {
    supplierId: AGENT,
    scope: 'contract',
    contractId: CONTRACT,
    subscriptionId: '',
    clientId: CLIENT,
    base: 'invoiced',
    measure: 'percent',
    ratePercent: '12,5',
    fixedAmount: '300',
    currency: 'EUR',
    validFrom: '2026-11-01',
    validTo: '',
  };

  it('invia solo l\'oggetto dell\'ambito scelto e la misura scelta', () => {
    expect(prepare(agreementCreateSpec, form(base))).toEqual({
      ok: true,
      input: {
        supplierId: AGENT,
        scope: 'contract',
        contractId: CONTRACT,
        base: 'invoiced',
        ratePercent: '12.5',
        currency: 'EUR',
        validFrom: '2026-11-01',
      },
    });
    const fixed = prepare(agreementCreateSpec, form({ ...base, scope: 'client_invoices', measure: 'fixed', fixedAmount: '1.000,50', validTo: '2027-10-31' }));
    expect(fixed).toEqual({
      ok: true,
      input: {
        supplierId: AGENT,
        scope: 'client_invoices',
        clientId: CLIENT,
        base: 'invoiced',
        fixedAmount: '1000.50',
        currency: 'EUR',
        validFrom: '2026-11-01',
        validTo: '2027-10-31',
      },
    });
  });

  it('campi mancanti: messaggi in parole accanto al campo', () => {
    const errors = errorsOf(prepare(agreementCreateSpec, form({ ...base, supplierId: '', contractId: '', ratePercent: '', validFrom: '' })));
    expect(errors).toMatchObject({
      supplierId: "Scegli l'agente di vendita",
      contractId: 'Scegli il contratto',
      ratePercent: 'Indica la percentuale',
      validFrom: "Indica la data d'inizio",
    });
    const fixed = errorsOf(prepare(agreementCreateSpec, form({ ...base, measure: 'fixed', fixedAmount: '' })));
    expect(fixed).toEqual({ fixedAmount: "Indica l'importo fisso" });
  });

  it('valore del contratto solo con l\'ambito contratto; percentuale oltre 100 respinta', () => {
    expect(errorsOf(prepare(agreementCreateSpec, form({ ...base, scope: 'client_invoices', base: 'contract_value' })))).toEqual({
      base: "Il valore del contratto vale solo con l'ambito Contratto",
    });
    expect(errorsOf(prepare(agreementCreateSpec, form({ ...base, ratePercent: '120' })))?.ratePercent).toBe('La percentuale è tra 0 (escluso) e 100');
    expect(errorsOf(prepare(agreementCreateSpec, form({ ...base, ratePercent: '12,345' })))?.ratePercent).toMatch(/^Percentuale non valida/);
  });

  it('fine prima dell\'inizio: errore sulla fine', () => {
    expect(errorsOf(prepare(agreementCreateSpec, form({ ...base, validTo: '2026-10-01' })))?.validTo).toBeTruthy();
  });
});

describe('modifica dell\'accordo', () => {
  it('prima della prima riga: tutti i campi, gli altri oggetti e l\'altra misura azzerati', () => {
    const result = prepare(
      agreementUpdateSpec,
      form({
        supplierId: AGENT,
        scope: 'client_invoices',
        contractId: CONTRACT,
        subscriptionId: '',
        clientId: CLIENT,
        base: 'collected',
        measure: 'fixed',
        ratePercent: '10',
        fixedAmount: '250',
        currency: '',
        validFrom: '2026-11-01',
        validTo: '',
      }),
    );
    expect(result).toEqual({
      ok: true,
      input: {
        supplierId: AGENT,
        scope: 'client_invoices',
        contractId: null,
        subscriptionId: null,
        clientId: CLIENT,
        base: 'collected',
        ratePercent: null,
        fixedAmount: '250',
        currency: '',
        validFrom: '2026-11-01',
        validTo: null,
      },
    });
  });

  it('la modifica completa controlla anche la coerenza dell\'accordo', () => {
    const errors = errorsOf(
      prepare(
        agreementUpdateSpec,
        form({ supplierId: AGENT, scope: 'subscription', subscriptionId: '', base: 'contract_value', measure: 'percent', ratePercent: '5', validFrom: '2026-11-01' }),
      ),
    );
    expect(errors).toMatchObject({ subscriptionId: "Scegli l'abbonamento venduto", base: "Il valore del contratto vale solo con l'ambito Contratto" });
  });

  it('dopo la prima riga: solo la fine della validità, vuota = senza fine', () => {
    expect(prepare(agreementValidToSpec, form({ validTo: '' }))).toEqual({ ok: true, input: { validTo: null } });
    expect(prepare(agreementValidToSpec, form({ validTo: '2027-01-31' }))).toEqual({ ok: true, input: { validTo: '2027-01-31' } });
  });

  it('chiusura: la data di fine è obbligatoria', () => {
    expect(errorsOf(prepare(agreementEndSpec, form({ validTo: '' })))).toEqual({ validTo: 'Indica la data di fine' });
    expect(prepare(agreementEndSpec, form({ validTo: '2026-12-31' }))).toEqual({ ok: true, input: { validTo: '2026-12-31' } });
  });
});

describe('chiusura dell\'esame di una nota di credito', () => {
  it('storno di più righe, con l\'importo di ciascuna', () => {
    const result = prepare(
      reviewCloseSpec,
      form({ outcome: 'reversed', reverse: [ROW_A, ROW_B], [`item.${ROW_A}`]: '100,00', [`item.${ROW_B}`]: '0,5', [`item.other`]: '9', note: '' }),
    );
    expect(result).toEqual({
      ok: true,
      input: {
        outcome: 'reversed',
        reversals: [
          { commissionId: ROW_A, amount: '100.00' },
          { commissionId: ROW_B, amount: '0.5' },
        ],
        note: '',
      },
    });
  });

  it('l\'errore di una riga va accanto al suo importo', () => {
    const errors = errorsOf(prepare(reviewCloseSpec, form({ outcome: 'reversed', reverse: [ROW_A, ROW_B], [`item.${ROW_A}`]: '10', [`item.${ROW_B}`]: '0' })));
    expect(errors).toEqual({ [`item.${ROW_B}`]: "L'importo deve essere maggiore di zero" });
    expect(errorsOf(prepare(reviewCloseSpec, form({ outcome: 'reversed', reverse: [ROW_A], [`item.${ROW_A}`]: '' })))).toEqual({
      [`item.${ROW_A}`]: "Indica l'importo",
    });
  });

  it('nessuna riga scelta: errore sull\'elenco delle righe', () => {
    expect(errorsOf(prepare(reviewCloseSpec, form({ outcome: 'reversed' })))).toEqual({ reversals: 'Scegli almeno una riga da stornare' });
  });

  it('«nessun effetto» chiede il motivo e non invia righe', () => {
    expect(errorsOf(prepare(reviewCloseSpec, form({ outcome: 'no_effect', note: ' ' })))).toEqual({
      note: "Scrivi il motivo: è obbligatorio quando l'esame si chiude senza effetto",
    });
    expect(prepare(reviewCloseSpec, form({ outcome: 'no_effect', note: 'Nota su una fattura senza agente', reverse: [ROW_A] }))).toEqual({
      ok: true,
      input: { outcome: 'no_effect', note: 'Nota su una fattura senza agente' },
    });
  });

  it('senza esito: scegli l\'esito', () => {
    expect(errorsOf(prepare(reviewCloseSpec, form({})))).toEqual({ outcome: "Scegli l'esito dell'esame" });
  });
});

describe('pagamento registrato', () => {
  const base = {
    supplierId: AGENT,
    paidOn: '2026-11-13',
    total: '1.100,50',
    currency: 'EUR',
    proofRef: 'CRO 123456',
    supplierInvoiceId: '',
    cover: [ROW_A, ROW_B],
    [`item.${ROW_A}`]: '1.000,00',
    [`item.${ROW_B}`]: '100,50',
  };

  it('invia le righe coperte con l\'importo di ciascuna', () => {
    expect(prepare(paymentCreateSpec, form({ ...base, supplierInvoiceId: INVOICE }))).toEqual({
      ok: true,
      input: {
        supplierId: AGENT,
        paidOn: '2026-11-13',
        amount: '1100.50',
        currency: 'EUR',
        proofRef: 'CRO 123456',
        supplierInvoiceId: INVOICE,
        items: [
          { commissionId: ROW_A, amount: '1000.00' },
          { commissionId: ROW_B, amount: '100.50' },
        ],
      },
    });
    const result = prepare(paymentCreateSpec, form(base));
    expect(result.ok && 'supplierInvoiceId' in result.input).toBe(false);
  });

  it('prova, data e righe obbligatorie, con messaggi in parole', () => {
    const errors = errorsOf(prepare(paymentCreateSpec, form({ ...base, proofRef: '', paidOn: '', total: '', cover: [] })));
    expect(errors).toEqual({
      proofRef: 'Indica la prova del pagamento',
      paidOn: 'Indica la data del pagamento',
      total: "Indica l'importo pagato",
      items: 'Scegli almeno una riga coperta dal pagamento',
    });
  });

  it('gli errori dell\'API sull\'importo vanno sul campo del totale', () => {
    expect(paymentField('amount')).toBe('total');
    expect(paymentField('proofRef')).toBe('proofRef');
  });

  it('importo di riga non valido: accanto alla riga', () => {
    expect(errorsOf(prepare(paymentCreateSpec, form({ ...base, [`item.${ROW_B}`]: '1,234' })))).toEqual({
      [`item.${ROW_B}`]: 'Importo non valido: per esempio 120,50 (al massimo 2 decimali)',
    });
  });
});
