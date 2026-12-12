import { describe, expect, it } from 'vitest';
import * as core from '../../core/src/budget-rules.js';
import {
  AGENT_BUDGET_AGENT_KEY_VALUES,
  AGENT_BUDGET_ALERT_THRESHOLD_VALUES,
  AGENT_REPORT_SKIP_CODES,
  agentBudgetAboveGeneral,
  agentBudgetChangeKind,
  agentBudgetUpdateSchema,
  agentBudgetVersionsQuerySchema,
  AUDIT_KINDS,
  COMMERCIAL_CHAIN_BLOCKERS,
  MODEL_AUDIT_KINDS,
  NOTIFICATION_KIND_VALUES,
} from '../src/index.js';

// Tetto mensile per agente (puntata 86): copie controllate, forma della richiesta, natura del cambio.

describe('tetto per agente: contratti', () => {
  it('le copie coincidono con le regole di core', () => {
    expect(AGENT_BUDGET_AGENT_KEY_VALUES).toEqual(core.AGENT_BUDGET_AGENT_KEYS);
    expect([...AGENT_BUDGET_ALERT_THRESHOLD_VALUES]).toEqual([...core.AGENT_BUDGET_ALERT_THRESHOLDS]);
  });

  it('audit, notifica, salto dei turni e ostacolo della catena', () => {
    expect(AUDIT_KINDS).toContain('agent_budget_changed');
    expect(MODEL_AUDIT_KINDS).toContain('agent_budget_changed');
    expect(NOTIFICATION_KIND_VALUES).toContain('agent_budget_threshold');
    expect(AGENT_REPORT_SKIP_CODES).toContain('AGENT_BUDGET_REACHED');
    expect(COMMERCIAL_CHAIN_BLOCKERS).toContain('BUDGET_AGENT_MONTH_EXCEEDED');
  });

  it('richiesta: versione, importo con al più due decimali o null, motivo obbligatorio fino a 500', () => {
    const valid = { expectedVersion: 0, monthlyLimitEur: '30.00', reason: 'Primo tetto del CFO' };
    expect(agentBudgetUpdateSchema.parse(valid)).toEqual(valid);
    expect(agentBudgetUpdateSchema.parse({ ...valid, monthlyLimitEur: null }).monthlyLimitEur).toBeNull();
    expect(agentBudgetUpdateSchema.parse({ ...valid, monthlyLimitEur: ' 0 ' }).monthlyLimitEur).toBe('0');
    for (const bad of [
      { ...valid, monthlyLimitEur: '1.234' },
      { ...valid, monthlyLimitEur: '-1' },
      { ...valid, monthlyLimitEur: 30 },
      { ...valid, reason: '   ' },
      { ...valid, reason: 'x'.repeat(501) },
      { ...valid, expectedVersion: -1 },
      { ...valid, extra: true },
      { expectedVersion: 0, reason: 'manca il tetto' },
    ]) {
      expect(agentBudgetUpdateSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(agentBudgetVersionsQuerySchema.parse({})).toMatchObject({ limit: 50, offset: 0 });
  });

  it('natura del cambio e confronto col tetto generale in centesimi esatti', () => {
    expect(agentBudgetChangeKind(null, '10')).toBe('first');
    expect(agentBudgetChangeKind('10.00', null)).toBe('removed');
    expect(agentBudgetChangeKind('10.00', '10.01')).toBe('increase');
    expect(agentBudgetChangeKind('10.00', '9.99')).toBe('decrease');
    expect(agentBudgetChangeKind('10.00', '10')).toBe('unchanged');
    expect(agentBudgetChangeKind(null, null)).toBe('none');
    expect(agentBudgetChangeKind('10.00', 'abc')).toBeNull();
    expect(agentBudgetAboveGeneral('120.01', '120.00')).toBe(true);
    expect(agentBudgetAboveGeneral('120.00', '120')).toBe(false);
    expect(agentBudgetAboveGeneral(null, '120.00')).toBe(false);
    expect(agentBudgetAboveGeneral('500', null)).toBe(false);
  });
});
