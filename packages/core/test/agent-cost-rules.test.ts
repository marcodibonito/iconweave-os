import { describe, expect, it } from 'vitest';
import {
  AGENT_COST_MIN_SAMPLE,
  AGENT_COST_REASON_CODES,
  agentCostIndicators,
  agentCostPeriod,
  agentCostRate,
  AgentCostRuleError,
  type AgentCostTaskFacts,
  agentCostTotal,
  checkManualBaseline,
  manualCostPerResultUnits,
} from '../src/index.js';

// Costo dei risultati degli agenti e confronto con il lavoro manuale (baseline sezione 26): tassi con il denominatore,
// soglia dei casi, costo unitario non determinabile senza accettati, confronto solo con il riferimento dichiarato.

const facts = (fields: Partial<AgentCostTaskFacts> = {}): AgentCostTaskFacts => ({
  taskKey: 'cto.system_report',
  requestedManual: 4,
  requestedScheduled: 2,
  completed: 5,
  denied: 0,
  failed: 1,
  active: 0,
  accepted: 3,
  rework: 1,
  rejected: 0,
  verdictsGiven: 5,
  calls: 6,
  chargedEur: '0.3000',
  reservedEur: '0.0200',
  baseline: { minutesPerResult: 30, hourlyCost: '40.00' },
  ...fields,
});

describe('tassi', () => {
  it('percentuale con una cifra decimale half-up, numeratore e denominatore sempre', () => {
    expect(agentCostRate(2, 3)).toEqual({ value: '66.7', numerator: 2, denominator: 3, reason: null });
    expect(agentCostRate(1, 3)).toEqual({ value: '33.3', numerator: 1, denominator: 3, reason: null });
    // 1/8 = 12,5% esatto; 1/16 = 6,25% ⇒ 6,3 (half-up)
    expect(agentCostRate(1, 8).value).toBe('12.5');
    expect(agentCostRate(1, 16).value).toBe('6.3');
    expect(agentCostRate(0, 4).value).toBe('0.0');
    expect(agentCostRate(4, 4).value).toBe('100.0');
  });

  it('sotto la soglia nessuna percentuale; denominatore zero con soglia zero ⇒ NON_POSITIVE_BASE', () => {
    expect(AGENT_COST_MIN_SAMPLE).toBe(3);
    expect(agentCostRate(2, 2)).toEqual({ value: null, numerator: 2, denominator: 2, reason: 'INSUFFICIENT_DATA' });
    expect(agentCostRate(0, 0)).toEqual({ value: null, numerator: 0, denominator: 0, reason: 'INSUFFICIENT_DATA' });
    expect(agentCostRate(0, 0, 0)).toEqual({ value: null, numerator: 0, denominator: 0, reason: 'NON_POSITIVE_BASE' });
    expect(() => agentCostRate(3, 2)).toThrow(AgentCostRuleError);
    expect(() => agentCostRate(-1, 2)).toThrow(AgentCostRuleError);
  });
});

describe('indicatori di un compito', () => {
  it('conteggi, tassi, costo per accettato, manuale e differenza', () => {
    const result = agentCostIndicators(facts());
    expect(result.requested).toEqual({ total: 6, manual: 4, scheduled: 2 });
    expect(result.judged).toEqual({ total: 4, accepted: 3, rework: 1, rejected: 0 });
    expect(result.unjudged).toBe(1);
    expect(result.acceptanceRate).toEqual({ value: '75.0', numerator: 3, denominator: 4, reason: null });
    expect(result.reworkRate).toEqual({ value: '25.0', numerator: 1, denominator: 4, reason: null });
    expect(result.chargedEur).toBe('0.3000');
    expect(result.reservedEur).toBe('0.0200');
    // 0,30 € ÷ 3 accettati
    expect(result.costPerAccepted).toEqual({ value: '0.1000', reason: null });
    // 30 minuti × 3
    expect(result.manualMinutes).toEqual({ value: 90, reason: null });
    // 30 minuti a 40 €/ora = 20 €
    expect(result.manualCostPerResult).toEqual({ value: '20.0000', reason: null });
    expect(result.manualCostTotal).toEqual({ value: '60.0000', reason: null });
    expect(result.differencePerAccepted).toEqual({ value: '19.9000', reason: null });
    expect(result.ownerInterventions).toEqual({ manualRequests: 4, verdictsGiven: 5 });
  });

  it('divisioni esatte half-up in decimillesimi', () => {
    // 0,0001 € ÷ 3 ⇒ 0,0000; 0,0002 € ÷ 3 = 0,0000667 ⇒ 0,0001
    expect(agentCostIndicators(facts({ chargedEur: '0.0001' })).costPerAccepted.value).toBe('0.0000');
    expect(agentCostIndicators(facts({ chargedEur: '0.0002' })).costPerAccepted.value).toBe('0.0001');
    // 7 minuti a 33,33 €/ora = 3,8885 €
    expect(manualCostPerResultUnits({ minutesPerResult: 7, hourlyCost: '33.33' })).toBe(38885n);
    // 1 minuto a 0,01 €/ora = 0,000166… ⇒ 0,0002
    expect(manualCostPerResultUnits({ minutesPerResult: 1, hourlyCost: '0.01' })).toBe(2n);
    expect(manualCostPerResultUnits({ minutesPerResult: 1, hourlyCost: null })).toBeNull();
  });

  it('l’agente che costa più del lavoro manuale dà una differenza negativa', () => {
    const result = agentCostIndicators(facts({ chargedEur: '90.0000' }));
    expect(result.costPerAccepted.value).toBe('30.0000');
    expect(result.differencePerAccepted).toEqual({ value: '-10.0000', reason: null });
  });

  it('sotto la soglia dei giudicati ⇒ INSUFFICIENT_DATA, mai zero', () => {
    const result = agentCostIndicators(facts({ accepted: 1, rework: 1, rejected: 0 }));
    expect(result.acceptanceRate.reason).toBe('INSUFFICIENT_DATA');
    expect(result.reworkRate.reason).toBe('INSUFFICIENT_DATA');
    expect(result.costPerAccepted).toEqual({ value: null, reason: 'INSUFFICIENT_DATA' });
    expect(result.differencePerAccepted).toEqual({ value: null, reason: 'INSUFFICIENT_DATA' });
    // i minuti equivalenti sono un prodotto: ci sono con un accettato
    expect(result.manualMinutes).toEqual({ value: 30, reason: null });
    expect(result.manualCostPerResult.value).toBe('20.0000');
  });

  it('senza accettati il costo unitario non è determinabile', () => {
    const result = agentCostIndicators(facts({ accepted: 0, rework: 2, rejected: 2 }));
    expect(result.acceptanceRate.value).toBe('0.0');
    expect(result.costPerAccepted).toEqual({ value: null, reason: 'NO_ACCEPTED' });
    expect(result.manualMinutes).toEqual({ value: null, reason: 'NO_ACCEPTED' });
    expect(result.manualCostTotal).toEqual({ value: null, reason: 'NO_ACCEPTED' });
    expect(result.differencePerAccepted).toEqual({ value: null, reason: 'NO_ACCEPTED' });
    // il costo addebitato resta: è speso
    expect(result.chargedEur).toBe('0.3000');
  });

  it('senza riferimento o senza costo orario il confronto manca col motivo', () => {
    const none = agentCostIndicators(facts({ baseline: null }));
    expect(none.costPerAccepted.value).toBe('0.1000');
    expect(none.manualMinutes).toEqual({ value: null, reason: 'BASELINE_NOT_SET' });
    expect(none.manualCostPerResult).toEqual({ value: null, reason: 'BASELINE_NOT_SET' });
    expect(none.differencePerAccepted).toEqual({ value: null, reason: 'BASELINE_NOT_SET' });
    const minutesOnly = agentCostIndicators(facts({ baseline: { minutesPerResult: 45, hourlyCost: null } }));
    expect(minutesOnly.manualMinutes).toEqual({ value: 135, reason: null });
    expect(minutesOnly.manualCostPerResult).toEqual({ value: null, reason: 'HOURLY_COST_NOT_SET' });
    expect(minutesOnly.manualCostTotal).toEqual({ value: null, reason: 'HOURLY_COST_NOT_SET' });
    expect(minutesOnly.differencePerAccepted).toEqual({ value: null, reason: 'HOURLY_COST_NOT_SET' });
  });

  it('fatti incoerenti ⇒ errore', () => {
    expect(() => agentCostIndicators(facts({ completed: 2 }))).toThrow(AgentCostRuleError);
    expect(() => agentCostIndicators(facts({ calls: -1 }))).toThrow(AgentCostRuleError);
    expect(() => agentCostIndicators(facts({ chargedEur: 'tanto' }))).toThrow();
  });
});

describe('totale del periodo', () => {
  it('conteggi e costi sommati, tassi sui totali, media pesata del costo manuale', () => {
    const a = facts();
    const b = facts({
      taskKey: 'ceo.briefing',
      requestedManual: 1,
      requestedScheduled: 0,
      completed: 2,
      failed: 0,
      accepted: 1,
      rework: 0,
      rejected: 1,
      verdictsGiven: 2,
      calls: 2,
      chargedEur: '0.1000',
      reservedEur: '0.0000',
      baseline: { minutesPerResult: 60, hourlyCost: '40.00' },
    });
    const total = agentCostTotal([a, b]);
    expect(total.requested).toEqual({ total: 7, manual: 5, scheduled: 2 });
    expect(total.judged).toEqual({ total: 6, accepted: 4, rework: 1, rejected: 1 });
    expect(total.acceptanceRate).toEqual({ value: '66.7', numerator: 4, denominator: 6, reason: null });
    expect(total.chargedEur).toBe('0.4000');
    expect(total.costPerAccepted.value).toBe('0.1000');
    // 30×3 + 60×1 minuti; 20×3 + 40×1 euro
    expect(total.manualMinutes).toEqual({ value: 150, reason: null });
    expect(total.manualCostTotal.value).toBe('100.0000');
    expect(total.manualCostPerResult.value).toBe('25.0000');
    expect(total.differencePerAccepted.value).toBe('24.9000');
  });

  it('un compito con accettati senza riferimento o senza costo orario ferma il confronto del totale', () => {
    const missing = agentCostTotal([facts(), facts({ taskKey: 'ceo.briefing', baseline: null })]);
    expect(missing.manualMinutes.reason).toBe('BASELINE_NOT_SET');
    expect(missing.differencePerAccepted.reason).toBe('BASELINE_NOT_SET');
    const minutesOnly = agentCostTotal([facts(), facts({ taskKey: 'ceo.briefing', baseline: { minutesPerResult: 10, hourlyCost: null } })]);
    expect(minutesOnly.manualMinutes).toEqual({ value: 120, reason: null });
    expect(minutesOnly.manualCostTotal.reason).toBe('HOURLY_COST_NOT_SET');
    // un compito senza accettati e senza riferimento non conta nel confronto
    const ignored = agentCostTotal([facts(), facts({ taskKey: 'ceo.briefing', accepted: 0, rework: 0, rejected: 0, baseline: null })]);
    expect(ignored.manualMinutes).toEqual({ value: 90, reason: null });
  });

  it('periodo vuoto: zero conteggi, niente indicatori', () => {
    const total = agentCostTotal([]);
    expect(total.requested.total).toBe(0);
    expect(total.chargedEur).toBe('0.0000');
    expect(total.acceptanceRate.reason).toBe('INSUFFICIENT_DATA');
    expect(total.costPerAccepted.reason).toBe('INSUFFICIENT_DATA');
    expect(total.manualMinutes.reason).toBe('NO_ACCEPTED');
  });
});

describe('riferimento manuale e periodo', () => {
  it('minuti interi tra 1 e 6000, costo orario facoltativo maggiore di zero', () => {
    expect(checkManualBaseline({ minutesPerResult: 30, hourlyCost: null })).toEqual({ ok: true });
    expect(checkManualBaseline({ minutesPerResult: 6000, hourlyCost: '45.50' })).toEqual({ ok: true });
    for (const minutesPerResult of [0, 6001, 1.5, -3]) {
      expect(checkManualBaseline({ minutesPerResult, hourlyCost: null })).toMatchObject({ ok: false, field: 'minutesPerResult' });
    }
    for (const hourlyCost of ['0', '0.00', '-1', '1.234', 'tanti']) {
      expect(checkManualBaseline({ minutesPerResult: 30, hourlyCost })).toMatchObject({ ok: false, field: 'hourlyCost' });
    }
  });

  it('anno o mese nel fuso di Roma, dicembre compreso', () => {
    expect(agentCostPeriod(2026, null)).toEqual({ from: '2026-01-01', until: '2027-01-01' });
    expect(agentCostPeriod(2026, 11)).toEqual({ from: '2026-11-01', until: '2026-12-01' });
    expect(agentCostPeriod(2026, 12)).toEqual({ from: '2026-12-01', until: '2027-01-01' });
    expect(() => agentCostPeriod(2026, 13)).toThrow(AgentCostRuleError);
  });

  it('i motivi sono un insieme chiuso', () => {
    expect(AGENT_COST_REASON_CODES).toEqual(['INSUFFICIENT_DATA', 'NO_ACCEPTED', 'BASELINE_NOT_SET', 'HOURLY_COST_NOT_SET', 'NON_POSITIVE_BASE']);
  });
});

describe('chiamate interrotte (puntata 106)', () => {
  it('contate a parte, già dentro l’addebitato: mai sommate due volte; assenti valgono zero', () => {
    const withInterrupted = agentCostTotal([
      facts({ interruptedCalls: 1, interruptedEur: '0.0600' }),
      facts({ taskKey: 'ceo.briefing', interruptedCalls: 2, interruptedEur: '0.1000' }),
      facts({ taskKey: 'cfo.commentary' }),
    ]);
    expect(withInterrupted.interruptedCalls).toBe(3);
    expect(withInterrupted.interruptedEur).toBe('0.1600');
    expect(withInterrupted.chargedEur).toBe('0.9000');
    const none = agentCostTotal([facts()]);
    expect(none).toMatchObject({ interruptedCalls: 0, interruptedEur: '0.0000' });
  });
});
