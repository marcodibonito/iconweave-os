import { describe, expect, it } from 'vitest';
import {
  alertThresholdsValid,
  BUDGET_DENY_CODES,
  type BudgetLimits,
  budgetLimitsOf,
  budgetNotificationKey,
  budgetPercent,
  budgetRemaining,
  chargedCostEur,
  checkBudgetLimits,
  crossedThresholds,
  decideBudget,
  estimateModelCost,
  formatEurAmount,
  formatEurCents,
  INPUT_TOKEN_OVERHEAD,
  INPUT_TOKEN_OVERHEAD_PER_MESSAGE,
  isBudgetDenyCode,
  maxCallCostEur,
  maxInputTokens,
  parseEurAmount,
  parseUsdEurRate,
  PROPOSED_MODEL_BUDGET,
  romeDayWindow,
  romeMonthWindow,
  usageCostEur,
} from '../src/index.js';

// Regole pure del tetto di spesa dei modelli (D06): importi esatti, stima per eccesso, cambio, decisione, Roma.

const eur = (text: string) => parseEurAmount(text);

const limits = (fields: Partial<BudgetLimits> = {}): BudgetLimits => ({
  versionId: '00000000-0000-4000-8000-000000000001',
  version: 1,
  monthlyEur: eur('120'),
  dailyEur: eur('8'),
  perCallEur: eur('2'),
  usdEurRate: parseUsdEurRate('0.92'),
  alertThresholds: [50, 80],
  ...fields,
});

const anthropic = { route: 'anthropic_api', inputPricePerMTok: '5', outputPricePerMTok: '25', priceCurrency: 'USD' };

describe('importi in euro', () => {
  it('decimillesimi esatti, andata e ritorno', () => {
    expect(eur('120')).toBe(1_200_000n);
    expect(eur('0.0001')).toBe(1n);
    expect(formatEurAmount(1_234_567n)).toBe('123.4567');
    expect(formatEurAmount(-5n)).toBe('-0.0005');
    expect(formatEurCents(1_200_000n)).toBe('120.00');
    expect(() => formatEurCents(1n)).toThrow();
    expect(() => parseEurAmount('1,5')).toThrow();
    expect(() => parseEurAmount('1.12345')).toThrow();
  });

  it('cambio in milionesimi, mai zero', () => {
    expect(parseUsdEurRate('0.92')).toBe(920_000n);
    expect(parseUsdEurRate('1')).toBe(1_000_000n);
    expect(() => parseUsdEurRate('0')).toThrow();
    expect(() => parseUsdEurRate('0.0000001')).toThrow();
    expect(() => parseUsdEurRate('-1')).toThrow();
  });
});

describe('controllo dei valori del tetto', () => {
  const ok = { monthlyLimitEur: '120.00', dailyLimitEur: '8.00', perCallLimitEur: '2.00', usdEurRate: '0.92', alertThresholds: [50, 80] };

  it('i valori proposti da D06 sono validi', () => {
    expect(checkBudgetLimits({ ...PROPOSED_MODEL_BUDGET, usdEurRate: '0.92' })).toEqual({ ok: true });
    expect(checkBudgetLimits(ok)).toEqual({ ok: true });
  });

  it('il primo problema, con il campo esatto', () => {
    expect(checkBudgetLimits({ ...ok, monthlyLimitEur: '0' })).toMatchObject({ ok: false, field: 'monthlyLimitEur' });
    expect(checkBudgetLimits({ ...ok, monthlyLimitEur: '12.345' })).toMatchObject({ ok: false, field: 'monthlyLimitEur' });
    expect(checkBudgetLimits({ ...ok, monthlyLimitEur: '1000000.01' })).toMatchObject({ ok: false, field: 'monthlyLimitEur' });
    expect(checkBudgetLimits({ ...ok, dailyLimitEur: '121' })).toMatchObject({ ok: false, field: 'dailyLimitEur' });
    expect(checkBudgetLimits({ ...ok, perCallLimitEur: '8.01' })).toMatchObject({ ok: false, field: 'perCallLimitEur' });
    expect(checkBudgetLimits({ ...ok, usdEurRate: '0' })).toMatchObject({ ok: false, field: 'usdEurRate' });
    expect(checkBudgetLimits({ ...ok, usdEurRate: 'uno' })).toMatchObject({ ok: false, field: 'usdEurRate' });
    expect(checkBudgetLimits({ ...ok, alertThresholds: [80, 50] })).toMatchObject({ ok: false, field: 'alertThresholds' });
  });

  it('soglie: 1–99, crescenti, al più quattro; nessuna è ammesso', () => {
    expect(alertThresholdsValid([])).toBe(true);
    expect(alertThresholdsValid([50, 80])).toBe(true);
    expect(alertThresholdsValid([10, 20, 30, 40])).toBe(true);
    expect(alertThresholdsValid([10, 20, 30, 40, 50])).toBe(false);
    expect(alertThresholdsValid([50, 50])).toBe(false);
    expect(alertThresholdsValid([0])).toBe(false);
    expect(alertThresholdsValid([100])).toBe(false);
    expect(alertThresholdsValid([50.5])).toBe(false);
  });

  it('budgetLimitsOf converte in interi esatti', () => {
    const parsed = budgetLimitsOf({ ...ok, versionId: 'v', version: 3 });
    expect(parsed).toMatchObject({ monthlyEur: 1_200_000n, dailyEur: 80_000n, perCallEur: 20_000n, usdEurRate: 920_000n, version: 3 });
  });
});

describe('costo massimo di una chiamata', () => {
  it('token d’ingresso: byte UTF-8 più i token aggiunti dal fornitore', () => {
    expect(maxInputTokens({ inputBytes: 1000, messageCount: 2 })).toBe(1000 + INPUT_TOKEN_OVERHEAD + 2 * INPUT_TOKEN_OVERHEAD_PER_MESSAGE);
    expect(() => maxInputTokens({ inputBytes: -1, messageCount: 1 })).toThrow();
  });

  it('i byte sono sempre almeno i caratteri (anche con accenti e simboli)', () => {
    const text = 'Già più così € 😀';
    expect(new TextEncoder().encode(text).length).toBeGreaterThanOrEqual([...text].length);
  });

  it('USD: ingresso al moltiplicatore più alto della cache, uscita intera, cambio, centesimo per eccesso', () => {
    // ingresso: (10000 + 2048 + 64) × 5 $ × 1,25 / 1e6 = 0,075725 $; uscita: 4096 × 25 / 1e6 = 0,1024 $
    // totale 0,178125 $ × 0,92 = 0,163875 € ⇒ 0,17 €
    const cost = maxCallCostEur(anthropic, { inputBytes: 10_000, messageCount: 1, maxOutputTokens: 4096 }, parseUsdEurRate('0.92'));
    expect(cost).toEqual({ ok: true, reservationEur: eur('0.17'), inputTokens: 12_112, outputTokens: 4096 });
  });

  it('la stima non scende mai sotto il costo del registro con gli stessi token', () => {
    const request = { inputBytes: 50_000, messageCount: 3, maxOutputTokens: 8000 };
    const cost = maxCallCostEur(anthropic, request, parseUsdEurRate('1'));
    if (!cost.ok) throw new Error('attesa ammessa');
    // peggior caso del registro: tutto l'ingresso come scrittura della cache, tutta l'uscita.
    const worst = estimateModelCost(
      { inputTokens: 0, outputTokens: request.maxOutputTokens, cacheReadTokens: 0, cacheWriteTokens: cost.inputTokens },
      { inputPerMTok: '5', outputPerMTok: '25' },
    );
    expect(cost.reservationEur).toBeGreaterThanOrEqual(eur(worst));
  });

  it('EUR tale e quale; lettura della cache a prezzo pieno su OpenRouter (moltiplicatore massimo 1,25)', () => {
    const cost = maxCallCostEur(
      { route: 'openrouter', inputPricePerMTok: '1', outputPricePerMTok: '1', priceCurrency: 'EUR' },
      { inputBytes: 997_952 - 64, messageCount: 1, maxOutputTokens: 0 },
      parseUsdEurRate('5'),
    );
    // (997888 + 2048 + 64) = 1.000.000 token × 1 € × 1,25 = 1,25 €
    expect(cost).toMatchObject({ ok: true, reservationEur: eur('1.25') });
  });

  it('LM Studio a prezzo zero ⇒ prenotazione zero', () => {
    const cost = maxCallCostEur(
      { route: 'lmstudio', inputPricePerMTok: '0', outputPricePerMTok: '0', priceCurrency: 'EUR' },
      { inputBytes: 100_000, messageCount: 1, maxOutputTokens: 100_000 },
      parseUsdEurRate('1'),
    );
    expect(cost).toMatchObject({ ok: true, reservationEur: 0n });
  });

  it('ChatGPT con l’abbonamento: zero se il prezzo è zero, non calcolabile con un prezzo d’uscita', () => {
    const plan = { route: 'openai_chatgpt', inputPricePerMTok: '0', outputPricePerMTok: '0', priceCurrency: 'USD' };
    expect(maxCallCostEur(plan, { inputBytes: 10, messageCount: 1, maxOutputTokens: 10 }, 1n)).toMatchObject({ ok: true, reservationEur: 0n });
    expect(maxCallCostEur({ ...plan, outputPricePerMTok: '10' }, { inputBytes: 10, messageCount: 1, maxOutputTokens: 10 }, 1n)).toEqual({
      ok: false,
      code: 'BUDGET_COST_UNBOUNDED',
    });
  });

  it('valuta senza cambio ⇒ BUDGET_CURRENCY_UNSUPPORTED', () => {
    expect(maxCallCostEur({ ...anthropic, priceCurrency: 'GBP' }, { inputBytes: 1, messageCount: 1, maxOutputTokens: 1 }, 1n)).toEqual({
      ok: false,
      code: 'BUDGET_CURRENCY_UNSUPPORTED',
    });
  });
});

describe('costo in euro dei token consumati', () => {
  it('stessi prezzi del registro, convertito e arrotondato per eccesso al decimillesimo', () => {
    // 0,051 $ (prova della porta dei modelli) × 0,92 = 0,04692 €
    const usage = { inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 10_000, cacheWriteTokens: 4000 };
    expect(usageCostEur(usage, { ...anthropic, inputPricePerMTok: '3', outputPricePerMTok: '15' }, parseUsdEurRate('0.92'))).toBe(470n);
    // 1 token a 1 $/M × 0,92 = 0,00000092 € ⇒ 0,0001 € (per eccesso)
    expect(usageCostEur({ inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, { ...anthropic, inputPricePerMTok: '1' }, 920_000n)).toBe(1n);
    expect(usageCostEur(usage, { ...anthropic, priceCurrency: 'JPY' }, 1n)).toBeNull();
  });

  it('a carico: token se noti, prenotazione intera dopo un errore incerto, zero dopo un rifiuto certo', () => {
    const base = { reservationEur: 1700n, usageCost: null };
    expect(chargedCostEur({ ...base, status: 'completed', errorCode: null, usageCost: 300n })).toBe(300n);
    expect(chargedCostEur({ ...base, status: 'failed', errorCode: 'TIMEOUT' })).toBe(1700n);
    expect(chargedCostEur({ ...base, status: 'failed', errorCode: 'NETWORK' })).toBe(1700n);
    expect(chargedCostEur({ ...base, status: 'failed', errorCode: 'UNKNOWN' })).toBe(1700n);
    expect(chargedCostEur({ ...base, status: 'failed', errorCode: 'RATE_LIMITED' })).toBe(0n);
    expect(chargedCostEur({ ...base, status: 'failed', errorCode: 'AUTH' })).toBe(0n);
    expect(chargedCostEur({ ...base, status: 'refused', errorCode: null })).toBe(0n);
    expect(chargedCostEur({ ...base, status: 'failed', errorCode: 'OUTPUT_INVALID', usageCost: 12n })).toBe(12n);
  });
});

describe('decisione sulla prenotazione', () => {
  const cost = (reservation: string) => ({ ok: true as const, reservationEur: eur(reservation), inputTokens: 1, outputTokens: 1 });
  const none = { month: 0n, day: 0n };

  it('tetto assente ⇒ BUDGET_NOT_SET, anche per una voce a prezzo zero', () => {
    expect(decideBudget({ limits: null, cost: cost('0'), committed: none })).toMatchObject({ allowed: false, code: 'BUDGET_NOT_SET' });
  });

  it('costo non calcolabile ⇒ il suo codice', () => {
    expect(decideBudget({ limits: limits(), cost: { ok: false, code: 'BUDGET_CURRENCY_UNSUPPORTED' }, committed: none })).toMatchObject({
      allowed: false,
      code: 'BUDGET_CURRENCY_UNSUPPORTED',
    });
  });

  it('per chiamata, mese, giorno: confronti stretti, arrivare al tetto è ammesso', () => {
    expect(decideBudget({ limits: limits(), cost: cost('2'), committed: none })).toEqual({ allowed: true, reservationEur: eur('2') });
    expect(decideBudget({ limits: limits(), cost: cost('2.01'), committed: none })).toMatchObject({ code: 'BUDGET_CALL_EXCEEDED' });
    expect(decideBudget({ limits: limits(), cost: cost('1'), committed: { month: eur('119'), day: 0n } })).toMatchObject({ allowed: true });
    expect(decideBudget({ limits: limits(), cost: cost('1'), committed: { month: eur('119.01'), day: 0n } })).toMatchObject({
      code: 'BUDGET_MONTH_EXCEEDED',
    });
    expect(decideBudget({ limits: limits(), cost: cost('1'), committed: { month: eur('7.01'), day: eur('7.01') } })).toMatchObject({
      code: 'BUDGET_DAY_EXCEEDED',
      reservationEur: eur('1'),
    });
  });

  it('il mese viene prima del giorno', () => {
    expect(decideBudget({ limits: limits(), cost: cost('1'), committed: { month: eur('120'), day: eur('8') } })).toMatchObject({
      code: 'BUDGET_MONTH_EXCEEDED',
    });
  });

  it('prenotazione zero ⇒ ammessa anche oltre il tetto (non consuma)', () => {
    expect(decideBudget({ limits: limits(), cost: cost('0'), committed: { month: eur('500'), day: eur('500') } })).toEqual({
      allowed: true,
      reservationEur: 0n,
    });
  });

  it('codici noti', () => {
    expect(BUDGET_DENY_CODES.every(isBudgetDenyCode)).toBe(true);
    expect(isBudgetDenyCode('MODEL_INACTIVE')).toBe(false);
  });
});

describe('mese e giorno a Roma', () => {
  it('il mese parte alla mezzanotte di Roma, non di UTC', () => {
    // 31 ottobre 2026, 23:30 UTC = 1 novembre 00:30 a Roma (ora solare, +1).
    const window = romeMonthWindow(new Date('2026-10-31T23:30:00Z'));
    expect(window.label).toBe('2026-11');
    expect(window.start.toISOString()).toBe('2026-10-31T23:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-11-30T23:00:00.000Z');
  });

  it('il mese del cambio d’ora: marzo inizia a +1 e finisce a +2', () => {
    const window = romeMonthWindow(new Date('2027-03-15T12:00:00Z'));
    expect(window.start.toISOString()).toBe('2027-02-28T23:00:00.000Z');
    expect(window.end.toISOString()).toBe('2027-03-31T22:00:00.000Z');
  });

  it('dicembre passa all’anno dopo', () => {
    expect(romeMonthWindow(new Date('2026-12-31T22:59:59Z')).end.toISOString()).toBe('2026-12-31T23:00:00.000Z');
    expect(romeMonthWindow(new Date('2026-12-31T23:00:00Z')).label).toBe('2027-01');
  });

  it('il giorno del cambio d’ora dura 23 o 25 ore', () => {
    const spring = romeDayWindow(new Date('2027-03-28T12:00:00Z'));
    expect(spring.end.getTime() - spring.start.getTime()).toBe(23 * 3_600_000);
    const autumn = romeDayWindow(new Date('2026-10-25T12:00:00Z'));
    expect(autumn.label).toBe('2026-10-25');
    expect(autumn.end.getTime() - autumn.start.getTime()).toBe(25 * 3_600_000);
  });
});

describe('percentuali e soglie', () => {
  it('percentuale per difetto; soglie raggiunte con il blocco al 100', () => {
    expect(budgetPercent(eur('95.99'), eur('120'))).toBe(79);
    expect(budgetPercent(eur('96'), eur('120'))).toBe(80);
    expect(budgetPercent(0n, eur('120'))).toBe(0);
    expect(crossedThresholds(eur('59.99'), eur('120'), [50, 80])).toEqual([]);
    expect(crossedThresholds(eur('60'), eur('120'), [50, 80])).toEqual([50]);
    expect(crossedThresholds(eur('130'), eur('120'), [50, 80])).toEqual([50, 80, 100]);
    expect(budgetRemaining(eur('120'), eur('130'))).toBe(-eur('10'));
  });

  it('chiave dell’avviso per mese, soglia e versione', () => {
    expect(budgetNotificationKey('2026-11', 80, 'abc')).toBe('model-budget:2026-11:80:abc');
  });
});
