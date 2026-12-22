import { MODEL_BUDGET_DENY_CODE_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { blockerFix, outcomeExplanation } from './agent-report-labels';
import { prepare } from './crm-forms';
import {
  barPercent,
  BUDGET_DENY_FIX,
  BUDGET_DENY_TEXT,
  BUDGET_DENY_TITLE,
  BUDGET_HREF,
  budgetConfirmText,
  budgetSummaryText,
  budgetWatch,
  callBudgetLines,
  callEurText,
  interruptedCallsText,
  eurText,
  monthLabelText,
  preflightBudgetLines,
  rateText,
  thresholdsText,
  windowLine,
  windowState,
} from './model-budget-labels';
import { denyText } from './model-labels';
import { BUDGET_OUTCOMES, modelBudgetSpec, readOutcome, thresholdsInput, thresholdsValue } from './model-forms';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

const FULL = {
  expectedVersion: '0',
  monthlyLimitEur: '120,00',
  dailyLimitEur: '8',
  perCallLimitEur: '2.00',
  usdEurRate: '0,92',
  alertThresholds: '50, 80',
  reason: 'Primo tetto',
};

const window = (over: Partial<Parameters<typeof windowState>[0]> = {}) => ({
  percent: 40,
  blocked: false,
  crossedThresholds: [] as number[],
  limitEur: '100.0000',
  ...over,
});

describe('tetto di spesa: parole', () => {
  it('ogni rifiuto del tetto ha titolo, testo e rimedio, e un testo nelle chiamate', () => {
    for (const code of MODEL_BUDGET_DENY_CODE_VALUES) {
      expect(BUDGET_DENY_TEXT[code]).toBeTruthy();
      expect(BUDGET_DENY_TITLE[code]).toBeTruthy();
      expect(BUDGET_DENY_FIX[code]).toBeTruthy();
      expect(denyText(code)).toBe(BUDGET_DENY_TEXT[code]);
    }
  });

  it('importi dell’API in forma italiana, mai arrotondati', () => {
    expect(eurText('1234.5000')).toBe('1.234,50 €');
    expect(eurText('0.0097')).toBe('0,0097 €');
    expect(eurText('-3.2000')).toBe('−3,20 €');
    expect(eurText('8')).toBe('8,00 €');
    expect(eurText(null)).toBe('—');
    expect(eurText('tanti')).toBe('tanti');
  });

  it('barra tra 0 e 100; stato sempre in parole', () => {
    expect(barPercent(null)).toBe(0);
    expect(barPercent(130)).toBe(100);
    expect(windowState(window())).toEqual({ label: 'Entro le soglie', tone: 'success' });
    expect(windowState(window({ percent: 82, crossedThresholds: [50, 80] })).label).toBe('Oltre la soglia del 80%');
    expect(windowState(window({ percent: 100, crossedThresholds: [50, 80, 100], blocked: true })).tone).toBe('danger');
    expect(windowState(window({ limitEur: null, percent: null })).label).toBe('Nessun tetto');
    expect(windowLine({ committedEur: '4.7500', limitEur: '10.0000', percent: 47 })).toBe('4,75 € su 10,00 € (47%)');
  });

  it('soglie, cambio e mese in parole', () => {
    expect(thresholdsText([50, 80])).toBe('50% e 80%, poi il blocco al 100%');
    expect(thresholdsText([])).toBe('nessun avviso prima del blocco al 100%');
    expect(rateText('0.920000')).toBe('0,92 € per un dollaro');
    expect(monthLabelText('2026-11')).toBe('novembre 2026');
    expect(monthLabelText('2026-13')).toBe('2026-13');
  });

  it('Home: tetto mancante solo con un agente che ha un modello; dall’80% del mese o del giorno', () => {
    expect(budgetWatch({ configured: false, monthPercent: null, dayPercent: null, agentsWithModel: 0 })).toBeNull();
    expect(budgetWatch({ configured: false, monthPercent: null, dayPercent: null, agentsWithModel: 2 })?.tone).toBe('warning');
    expect(budgetWatch({ configured: true, monthPercent: 79, dayPercent: 79, agentsWithModel: 2 })).toBeNull();
    expect(budgetWatch({ configured: true, monthPercent: 80, dayPercent: 10, agentsWithModel: 2 })?.detail).toBe('Spesa impegnata: mese al 80%');
    expect(budgetWatch({ configured: true, monthPercent: 10, dayPercent: 100, agentsWithModel: 2 })?.tone).toBe('danger');
    expect(budgetSummaryText({ configured: true, monthPercent: 12, dayPercent: 3, agentsWithModel: 1 })).toBe('Mese al 12%, giorno al 3%');
  });

  it('conferma: primo tetto, aumento, riduzione', () => {
    const base = { monthlyLimitEur: '120.00', dailyLimitEur: '8.00', perCallLimitEur: '2.00' };
    expect(budgetConfirmText(null, base).kind).toBe('first');
    expect(budgetConfirmText(base, { ...base, monthlyLimitEur: '150' }).message).toContain('aumento');
    expect(budgetConfirmText(base, { ...base, dailyLimitEur: '5' }).message).toContain('riduzione');
    expect(budgetConfirmText(base, { ...base, dailyLimitEur: 'x' }).kind).toBeNull();
  });

  it('chiamate: addebitato se chiusa, prenotato se in corso', () => {
    expect(callEurText({ status: 'completed', reservedEur: '0.2900', costEur: '0.0097' })).toBe('0,0097 €');
    expect(callEurText({ status: 'started', reservedEur: '0.2900', costEur: null })).toBe('0,29 € prenotati');
    expect(callEurText({ status: 'denied', reservedEur: null, costEur: null })).toBe('—');
    expect(callBudgetLines({ status: 'denied', reservedEur: null, costEur: null, budgetVersionId: null })).toEqual({ reserved: null, charged: null });
    expect(callBudgetLines({ status: 'started', reservedEur: '0.2900', costEur: null, budgetVersionId: 'v' }).charged).toContain('in corso');
  });

  it('verifica dei rapporti: costo massimo e resto, oppure tetto mancante', () => {
    expect(preflightBudgetLines({ configured: false, maxCostEur: '0.2900', monthRemainingEur: null, dayRemainingEur: null, perCallLimitEur: null })).toEqual({
      maxCost: '0,29 € al massimo, prenotati prima della chiamata',
      remaining: 'Nessun tetto deciso: nessuna chiamata parte',
    });
    expect(preflightBudgetLines({ configured: true, maxCostEur: null, monthRemainingEur: '17.3000', dayRemainingEur: '0.0000', perCallLimitEur: '2.00' }).remaining).toBe(
      '17,30 € nel mese, 0,00 € oggi',
    );
  });

  it('rapporti: i rifiuti del tetto hanno esito e rimedio verso la pagina della spesa', () => {
    const preflight = { taskKey: 'cto.system_report' as const, pending: null, candidates: [], dataClass: 'internal' as const, allowedRegions: ['local', 'eu', 'us'] as ('local' | 'eu' | 'us')[] };
    for (const code of ['BUDGET_NOT_SET', 'BUDGET_CALL_EXCEEDED', 'BUDGET_MONTH_EXCEEDED', 'BUDGET_DAY_EXCEEDED'] as const) {
      expect(blockerFix(code, preflight).href).toBe(BUDGET_HREF);
      expect(outcomeExplanation(code)?.fix.href).toBe(BUDGET_HREF);
    }
    expect(blockerFix('BUDGET_CURRENCY_UNSUPPORTED', preflight).href).toBe('/impostazioni/modelli/catalogo');
    expect(outcomeExplanation('INPUT_TOO_LARGE')?.title).toBe('Dati oltre la misura');
  });
});

describe('tetto di spesa: modulo', () => {
  it('importi italiani, cambio con la virgola, soglie come elenco', () => {
    const result = prepare(modelBudgetSpec, form(FULL));
    expect(result.ok && result.input).toEqual({
      expectedVersion: 0,
      monthlyLimitEur: '120.00',
      dailyLimitEur: '8',
      perCallLimitEur: '2.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Primo tetto',
    });
  });

  it('errori accanto al campo, anche per una sola soglia sbagliata', () => {
    const bad = prepare(modelBudgetSpec, form({ ...FULL, alertThresholds: '50, ottanta' }));
    expect(!bad.ok && bad.state.fieldErrors.alertThresholds).toBeTruthy();
    const over = prepare(modelBudgetSpec, form({ ...FULL, alertThresholds: '50, 100' }));
    expect(!over.ok && over.state.fieldErrors.alertThresholds).toContain('99');
    const reason = prepare(modelBudgetSpec, form({ ...FULL, reason: '  ' }));
    expect(!reason.ok && reason.state.fieldErrors.reason).toBeTruthy();
    const rate = prepare(modelBudgetSpec, form({ ...FULL, usdEurRate: '' }));
    expect(!rate.ok && rate.state.fieldErrors.usdEurRate).toBeTruthy();
    expect(prepare(modelBudgetSpec, form({ ...FULL, expectedVersion: 'x' })).ok).toBe(false);
  });

  it('soglie: vuoto ⇒ nessuna, simbolo % ammesso, andata e ritorno', () => {
    expect(thresholdsInput('')).toEqual([]);
    expect(thresholdsInput('50%; 80%')).toEqual([50, 80]);
    expect(thresholdsInput('5.5').every(Number.isNaN)).toBe(true);
    expect(thresholdsValue([50, 80])).toBe('50, 80');
  });

  it('esiti dopo il ricaricamento: solo i valori noti', () => {
    expect(readOutcome(BUDGET_OUTCOMES, 'tetto-salvato')).toBe('tetto-salvato');
    expect(readOutcome(BUDGET_OUTCOMES, 'tetto-in-conflitto')).toBe('tetto-in-conflitto');
    expect(readOutcome(BUDGET_OUTCOMES, '<script>')).toBeNull();
  });
});

describe('chiamate interrotte (puntata 106)', () => {
  it('addebito della chiamata interrotta detto in parole; nessuna parola senza interrotte', () => {
    expect(callEurText({ status: 'failed', reservedEur: '0.0600', costEur: '0.0600', errorCode: 'INTERRUPTED' })).toBe('0,06 € (interrotta)');
    expect(callEurText({ status: 'failed', reservedEur: '0.0600', costEur: '0.0600', errorCode: 'TIMEOUT' })).toBe('0,06 €');
    expect(callBudgetLines({ status: 'failed', reservedEur: '0.0600', costEur: '0.0600', budgetVersionId: 'v', errorCode: 'INTERRUPTED' }).charged).toMatch(
      /tutta la prenotazione/,
    );
    expect(interruptedCallsText({ interruptedCalls: 0, interruptedEur: '0.0000' })).toBeNull();
    expect(interruptedCallsText({ interruptedCalls: 1, interruptedEur: '0.1200' })).toBe('di cui 1 chiamata interrotta, 0,12 € (tutta la prenotazione)');
    expect(interruptedCallsText({ interruptedCalls: 2, interruptedEur: '0.5800' })).toBe('di cui 2 chiamate interrotte, 0,58 € (tutta la prenotazione)');
  });
});
