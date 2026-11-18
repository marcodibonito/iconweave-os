import { describe, expect, it } from 'vitest';
import * as core from '../../core/src/budget-rules.js';
import {
  AGENT_REPORT_BLOCKERS,
  AGENT_REPORT_OUTCOME_CODES,
  AGENT_REPORT_TASKS,
  AUDIT_KINDS,
  budgetChangeKind,
  MODEL_AUDIT_KINDS,
  MODEL_BUDGET_DENY_CODE_VALUES,
  MODEL_BUDGET_MAX_ALERT_THRESHOLDS,
  modelBudgetUpdateSchema,
  modelBudgetVersionsQuerySchema,
  PROPOSED_MODEL_BUDGET_VALUES,
  SYSTEM_REPORT_CODES,
  MAX_LIMIT,
} from '../src/index.js';

const valid = {
  expectedVersion: 0,
  monthlyLimitEur: '120.00',
  dailyLimitEur: '8.00',
  perCallLimitEur: '2.00',
  usdEurRate: '0.92',
  alertThresholds: [50, 80],
  reason: 'Primo tetto, valori della scheda D06',
};

describe('tetto di spesa dei modelli: contratti', () => {
  it('le copie coincidono con le regole di packages/core', () => {
    expect(MODEL_BUDGET_DENY_CODE_VALUES).toEqual(core.BUDGET_DENY_CODES);
    expect(PROPOSED_MODEL_BUDGET_VALUES).toEqual(core.PROPOSED_MODEL_BUDGET);
    expect(MODEL_BUDGET_MAX_ALERT_THRESHOLDS).toBe(core.BUDGET_MAX_ALERT_THRESHOLDS);
  });

  it('i codici del tetto sono blocchi della verifica preliminare, esiti dei rapporti e codici ammessi nei dati', () => {
    for (const code of MODEL_BUDGET_DENY_CODE_VALUES) {
      expect(AGENT_REPORT_BLOCKERS).toContain(code);
      expect(AGENT_REPORT_OUTCOME_CODES).toContain(code);
      expect(SYSTEM_REPORT_CODES).toContain(code);
    }
    expect(AGENT_REPORT_OUTCOME_CODES).toContain('INPUT_TOO_LARGE');
  });

  it('l’audit del cambio del tetto è tra i tipi dei modelli e tra quelli filtrabili', () => {
    expect(MODEL_AUDIT_KINDS).toContain('model_budget_changed');
    expect(AUDIT_KINDS).toContain('model_budget_changed');
  });

  it('ogni compito di rapporto dichiara la richiesta massima e i token d’uscita', () => {
    for (const spec of Object.values(AGENT_REPORT_TASKS)) {
      expect(spec.maxInputBytes).toBeGreaterThan(0);
      expect(Number.isSafeInteger(spec.maxInputBytes)).toBe(true);
      expect(spec.maxOutputTokens).toBeGreaterThan(0);
    }
  });

  it('modifica: forma esatta, importi con al più due decimali, cambio con al più sei, motivo obbligatorio', () => {
    expect(modelBudgetUpdateSchema.parse(valid)).toEqual(valid);
    expect(modelBudgetUpdateSchema.parse({ ...valid, monthlyLimitEur: ' 120 ' }).monthlyLimitEur).toBe('120');
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...valid, monthlyLimitEur: '120,00' }, 'monthlyLimitEur'],
      [{ ...valid, dailyLimitEur: '8.001' }, 'dailyLimitEur'],
      [{ ...valid, perCallLimitEur: '-2' }, 'perCallLimitEur'],
      [{ ...valid, perCallLimitEur: 2 }, 'perCallLimitEur'],
      [{ ...valid, usdEurRate: '0.9234567' }, 'usdEurRate'],
      [{ ...valid, alertThresholds: [0] }, 'alertThresholds'],
      [{ ...valid, alertThresholds: [100] }, 'alertThresholds'],
      [{ ...valid, alertThresholds: [10, 20, 30, 40, 50] }, 'alertThresholds'],
      [{ ...valid, alertThresholds: [50.5] }, 'alertThresholds'],
      [{ ...valid, reason: '   ' }, 'reason'],
      [{ ...valid, expectedVersion: -1 }, 'expectedVersion'],
      [(({ reason: _r, ...rest }) => rest)(valid), 'reason'],
    ];
    for (const [body, field] of cases) {
      const parsed = modelBudgetUpdateSchema.safeParse(body);
      expect(parsed.success, JSON.stringify(body)).toBe(false);
      expect(parsed.error?.issues[0]?.path[0], JSON.stringify(body)).toBe(field);
    }
    expect(modelBudgetUpdateSchema.safeParse({ ...valid, organizationId: '00000000-0000-4000-8000-000000000001' }).success).toBe(false);
  });

  it('versioni: tetto comune delle pagine', () => {
    expect(modelBudgetVersionsQuerySchema.parse({})).toMatchObject({ offset: 0 });
    expect(modelBudgetVersionsQuerySchema.safeParse({ limit: String(MAX_LIMIT + 1) }).success).toBe(false);
  });

  it('natura del cambio: primo, aumento, riduzione, misto, invariato', () => {
    const base = { monthlyLimitEur: '120.00', dailyLimitEur: '8.00', perCallLimitEur: '2.00' };
    expect(budgetChangeKind(null, base)).toBe('first');
    expect(budgetChangeKind(base, { ...base, monthlyLimitEur: '150' })).toBe('increase');
    expect(budgetChangeKind(base, { ...base, dailyLimitEur: '7.99' })).toBe('decrease');
    expect(budgetChangeKind(base, { ...base, dailyLimitEur: '9', perCallLimitEur: '1.5' })).toBe('mixed');
    expect(budgetChangeKind(base, { monthlyLimitEur: '120', dailyLimitEur: '8.0', perCallLimitEur: '2' })).toBe('unchanged');
    expect(budgetChangeKind(base, { ...base, monthlyLimitEur: 'tanti' })).toBeNull();
  });
});
