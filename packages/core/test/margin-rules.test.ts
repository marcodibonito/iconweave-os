import { describe, expect, it } from 'vitest';
import {
  checkInternalCost,
  compareDailyCost,
  computeOfferMargin,
  costOfHalfDays,
  estimateHalfDays,
  formatHalfDays,
  halfDaysOf,
  marginBelowThreshold,
  MarginRuleError,
  parseThresholdHundredths,
  redactForModel,
} from '../src/index.js';

const COST = { dailyCost: '400.00', currency: 'EUR', marginThresholdPercent: '25' };
const PHASES = [
  { daysMin: 2, daysMax: 3.5 },
  { daysMin: 5, daysMax: 8 },
];

describe('giornate', () => {
  it('mezze giornate esatte; altri passi, negativi e non finiti ⇒ errore', () => {
    expect(halfDaysOf(3.5)).toBe(7n);
    expect(halfDaysOf(0)).toBe(0n);
    for (const bad of [0.3, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => halfDaysOf(bad)).toThrow(MarginRuleError);
    expect(formatHalfDays(25n)).toBe('12.5');
    expect(formatHalfDays(24n)).toBe('12.0');
  });

  it('somma delle fasi; minimo oltre il massimo ⇒ errore', () => {
    expect(estimateHalfDays(PHASES)).toEqual({ min: 14n, max: 23n });
    expect(() => estimateHalfDays([{ daysMin: 4, daysMax: 3 }])).toThrow(MarginRuleError);
  });

  it('costo al centesimo, half-up', () => {
    expect(costOfHalfDays(7n, 40000n)).toBe(140000n); // 3,5 × 400,00
    expect(costOfHalfDays(1n, 33333n)).toBe(16667n); // 0,5 × 333,33 = 166,665 ⇒ 166,67
    expect(costOfHalfDays(1n, 1n)).toBe(1n); // 0,005 ⇒ 0,01
  });
});

describe('soglia', () => {
  it('centesimi di punto, tra 0 e 100', () => {
    expect(parseThresholdHundredths('25')).toBe(2500n);
    expect(parseThresholdHundredths('25.5')).toBe(2550n);
    expect(parseThresholdHundredths('0')).toBe(0n);
    expect(parseThresholdHundredths('100.00')).toBe(10000n);
    for (const bad of ['100.01', '-1', '1.234', 'a']) expect(() => parseThresholdHundredths(bad)).toThrow(MarginRuleError);
  });

  it('confronto stretto sul valore esatto, non sull’arrotondato', () => {
    // 2499,99 / 10000 = 24,9999% < 25% anche se arrotondato fa 25,0
    expect(marginBelowThreshold(249999n, 1000000n, 2500n)).toBe(true);
    expect(marginBelowThreshold(250000n, 1000000n, 2500n)).toBe(false);
    expect(marginBelowThreshold(-1n, 1000000n, 0n)).toBe(true);
    expect(marginBelowThreshold(0n, 1000000n, 0n)).toBe(false);
  });
});

describe('computeOfferMargin', () => {
  it('margine minimo e massimo, percentuali e avviso sotto soglia per versione', () => {
    const result = computeOfferMargin({
      cost: COST,
      estimate: { status: 'ok', phases: PHASES },
      versions: [
        { id: 'a', version: 1, amount: '10000.00', currency: 'EUR', items: [] },
        { id: 'b', version: 2, amount: '6000.00', currency: 'EUR', items: [] },
      ],
    });
    expect(result.reasons).toEqual([]);
    expect(result.days).toEqual({ min: '7.0', max: '11.5' });
    expect(result.cost).toEqual({ min: '2800.00', max: '4600.00', currency: 'EUR' });
    expect(result.thresholdPercent).toBe('25');
    expect(result.versions[0]).toEqual({
      id: 'a',
      version: 1,
      total: '10000.00',
      currency: 'EUR',
      marginMin: '5400.00',
      marginMax: '7200.00',
      marginMinPercent: { value: '54.0', reason: null },
      marginMaxPercent: { value: '72.0', reason: null },
      belowThreshold: false,
      reason: null,
      basis: 'version_total',
      workTotal: null,
      productTotal: null,
      itemsKindUnknown: 0,
    });
    // 6000 − 4600 = 1400 ⇒ 23,3% < 25%
    expect(result.versions[1]).toMatchObject({ marginMin: '1400.00', marginMinPercent: { value: '23.3' }, belowThreshold: true });
  });

  it('margine negativo: percentuale negativa, sotto soglia', () => {
    const result = computeOfferMargin({
      cost: COST,
      estimate: { status: 'ok', phases: PHASES },
      versions: [{ id: 'a', version: 1, amount: '3000.00', currency: 'EUR', items: [] }],
    });
    expect(result.versions[0]).toMatchObject({ marginMin: '-1600.00', marginMax: '200.00', marginMinPercent: { value: '-53.3' }, belowThreshold: true });
  });

  it('motivi globali: costo non dichiarato, stima mancante o con errori; le giornate restano se la stima c’è', () => {
    const noCost = computeOfferMargin({ cost: null, estimate: { status: 'ok', phases: PHASES }, versions: [{ id: 'a', version: 1, amount: '100.00', currency: 'EUR', items: [] }] });
    expect(noCost.reasons).toEqual(['COST_NOT_SET']);
    expect(noCost.days).toEqual({ min: '7.0', max: '11.5' });
    expect(noCost.cost).toBeNull();
    expect(noCost.thresholdPercent).toBeNull();
    expect(noCost.versions[0]).toMatchObject({ marginMin: null, belowThreshold: null, reason: 'COST_NOT_SET' });

    const missing = computeOfferMargin({ cost: COST, estimate: { status: 'missing' }, versions: [{ id: 'a', version: 1, amount: '100.00', currency: 'EUR', items: [] }] });
    expect(missing.reasons).toEqual(['ESTIMATE_MISSING']);
    expect(missing.days).toBeNull();
    expect(missing.versions[0]?.reason).toBe('ESTIMATE_MISSING');

    const both = computeOfferMargin({ cost: null, estimate: { status: 'has_errors' }, versions: [] });
    expect(both.reasons).toEqual(['COST_NOT_SET', 'ESTIMATE_HAS_ERRORS']);
  });

  it('versioni senza importo o in altra valuta: motivo di riga, prima dei motivi globali', () => {
    const result = computeOfferMargin({
      cost: null,
      estimate: { status: 'missing' },
      versions: [
        { id: 'a', version: 1, amount: '0.00', currency: 'EUR', items: [] },
        { id: 'b', version: 2, amount: '500.00', currency: 'USD', items: [] },
      ],
    });
    expect(result.versions.map((v) => v.reason)).toEqual(['NO_AMOUNT', 'CURRENCY_UNSUPPORTED']);
  });

  it('con le righe: il costo del lavoro contro il solo totale del lavoro, i prodotti a parte', () => {
    // Banqueting Pro (prodotto, 2.400 €) + configurazione (lavoro, 6.000 €); costo 4.600 € nel caso peggiore.
    const result = computeOfferMargin({
      cost: COST,
      estimate: { status: 'ok', phases: PHASES },
      versions: [
        {
          id: 'a',
          version: 1,
          amount: '8400.00',
          currency: 'EUR',
          items: [
            { kind: 'product', lineAmount: '2400.00' },
            { kind: 'work', lineAmount: '6000.00' },
          ],
        },
      ],
    });
    expect(result.versions[0]).toEqual({
      id: 'a',
      version: 1,
      total: '8400.00',
      currency: 'EUR',
      // 6000 − 4600 = 1400 (23,3%: sotto il 25%), 6000 − 2800 = 3200 (53,3%)
      marginMin: '1400.00',
      marginMax: '3200.00',
      marginMinPercent: { value: '23.3', reason: null },
      marginMaxPercent: { value: '53.3', reason: null },
      belowThreshold: true,
      reason: null,
      basis: 'work_items',
      workTotal: '6000.00',
      productTotal: '2400.00',
      itemsKindUnknown: 0,
    });
  });

  it('solo prodotti ⇒ NO_WORK_ITEMS, anche senza costo né stima; i totali per tipo restano', () => {
    const result = computeOfferMargin({
      cost: null,
      estimate: { status: 'missing' },
      versions: [{ id: 'a', version: 1, amount: '2400.00', currency: 'EUR', items: [{ kind: 'product', lineAmount: '2400.00' }] }],
    });
    expect(result.versions[0]).toMatchObject({
      reason: 'NO_WORK_ITEMS',
      marginMin: null,
      belowThreshold: null,
      basis: 'work_items',
      workTotal: '0.00',
      productTotal: '2400.00',
    });
  });

  it('una riga senza tipo ⇒ ITEM_KIND_UNKNOWN, nessun totale parziale', () => {
    const result = computeOfferMargin({
      cost: COST,
      estimate: { status: 'ok', phases: PHASES },
      versions: [
        {
          id: 'a',
          version: 1,
          amount: '8400.00',
          currency: 'EUR',
          items: [
            { kind: null, lineAmount: '2400.00' },
            { kind: 'work', lineAmount: '6000.00' },
          ],
        },
      ],
    });
    expect(result.versions[0]).toMatchObject({ reason: 'ITEM_KIND_UNKNOWN', marginMin: null, workTotal: null, productTotal: null, itemsKindUnknown: 1 });
  });

  it('righe di lavoro a zero ⇒ NO_AMOUNT; stima senza fasi con righe di lavoro ⇒ ESTIMATE_MISSING', () => {
    const zero = computeOfferMargin({
      cost: COST,
      estimate: { status: 'ok', phases: PHASES },
      versions: [
        {
          id: 'a',
          version: 1,
          amount: '100.00',
          currency: 'EUR',
          items: [
            { kind: 'product', lineAmount: '100.00' },
            { kind: 'work', lineAmount: '0.00' },
          ],
        },
      ],
    });
    expect(zero.versions[0]?.reason).toBe('NO_AMOUNT');

    const noPhases = computeOfferMargin({
      cost: COST,
      estimate: { status: 'ok', phases: [] },
      versions: [{ id: 'a', version: 1, amount: '500.00', currency: 'EUR', items: [{ kind: 'work', lineAmount: '500.00' }] }],
    });
    expect(noPhases.days).toEqual({ min: '0.0', max: '0.0' });
    expect(noPhases.cost).toEqual({ min: '0.00', max: '0.00', currency: 'EUR' });
    expect(noPhases.versions[0]).toMatchObject({ reason: 'ESTIMATE_MISSING', marginMin: null });
  });

  it('i motivi della versione vengono prima dei globali: valuta, importo, tipo, solo prodotti', () => {
    const result = computeOfferMargin({
      cost: null,
      estimate: { status: 'missing' },
      versions: [
        { id: 'a', version: 1, amount: '500.00', currency: 'USD', items: [{ kind: null, lineAmount: '500.00' }] },
        { id: 'b', version: 2, amount: '500.00', currency: 'EUR', items: [{ kind: null, lineAmount: '500.00' }] },
        { id: 'c', version: 3, amount: '500.00', currency: 'EUR', items: [{ kind: 'product', lineAmount: '500.00' }] },
        { id: 'd', version: 4, amount: '500.00', currency: 'EUR', items: [{ kind: 'work', lineAmount: '500.00' }] },
      ],
    });
    expect(result.versions.map((v) => v.reason)).toEqual(['CURRENCY_UNSUPPORTED', 'ITEM_KIND_UNKNOWN', 'NO_WORK_ITEMS', 'COST_NOT_SET']);
  });

  it('costo in altra valuta: nessun costo né margine', () => {
    const result = computeOfferMargin({
      cost: { ...COST, currency: 'USD' },
      estimate: { status: 'ok', phases: PHASES },
      versions: [{ id: 'a', version: 1, amount: '100.00', currency: 'EUR', items: [] }],
    });
    expect(result.cost).toBeNull();
    expect(result.versions[0]?.reason).toBe('COST_NOT_SET');
  });
});

describe('costo interno', () => {
  it('coerenza con il campo', () => {
    expect(checkInternalCost({ dailyCost: '350.00', marginThresholdPercent: '30' })).toEqual({ ok: true });
    expect(checkInternalCost({ dailyCost: '0', marginThresholdPercent: '30' })).toMatchObject({ ok: false, field: 'dailyCost' });
    expect(checkInternalCost({ dailyCost: '100000000.00', marginThresholdPercent: '30' })).toMatchObject({ ok: false, field: 'dailyCost' });
    expect(checkInternalCost({ dailyCost: 'x', marginThresholdPercent: '30' })).toMatchObject({ ok: false, field: 'dailyCost' });
    expect(checkInternalCost({ dailyCost: '350', marginThresholdPercent: '101' })).toMatchObject({ ok: false, field: 'marginThresholdPercent' });
  });

  it('aumento o riduzione', () => {
    expect(compareDailyCost('400', '350.00')).toBe(1);
    expect(compareDailyCost('300', '350.00')).toBe(-1);
    expect(compareDailyCost('350', '350.00')).toBe(0);
  });
});

describe('redactForModel', () => {
  it('toglie indirizzi, importi e telefoni', () => {
    const out = redactForModel('Scrivete a mario.rossi@example.com o al +39 081 123 4567. Prezzo: 1.200,50 € oppure EUR 300.');
    expect(out.redacted).toBe(true);
    expect(out.text).toBe('Scrivete a [indirizzo omesso] o al [numero omesso]. Prezzo: [importo omesso] oppure [importo omesso].');
    expect(out.text).not.toMatch(/@|\d{3}/);
  });

  it('il resto resta com’è', () => {
    expect(redactForModel('Sito con 3 pagine e un modulo')).toEqual({ text: 'Sito con 3 pagine e un modulo', redacted: false });
  });
});
