import { describe, expect, it } from 'vitest';
import {
  agentCostTotals,
  type ClosedOutcomeInput,
  elapsedBetween,
  elapsedMs,
  OUTCOME_MIN_SAMPLE,
  outcomeDurations,
  outcomeIndicators,
  OutcomeRuleError,
  parsePercentTenths,
  sumEur,
} from '../src/index.js';

const HOUR = 3_600_000;

describe('tempi', () => {
  it('ore e giorni con una cifra decimale, half-up dal valore esatto', () => {
    expect(elapsedBetween('2026-11-01T10:00:00.000Z', '2026-11-01T11:30:00.000Z')).toEqual({ hours: '1.5', days: '0.1' });
    // 1 ora e 3 minuti = 1,05 ore ⇒ 1,1 (half-up)
    expect(elapsedBetween('2026-11-01T10:00:00.000Z', '2026-11-01T11:03:00.000Z').hours).toBe('1.1');
    // 1 ora e 2 minuti e 59 secondi < 1,05 ⇒ 1,0
    expect(elapsedBetween('2026-11-01T10:00:00.000Z', '2026-11-01T11:02:59.000Z').hours).toBe('1.0');
    expect(elapsedBetween('2026-11-01T00:00:00.000Z', '2026-11-04T12:00:00.000Z')).toEqual({ hours: '84.0', days: '3.5' });
    // attraverso il cambio d'ora (25 ottobre 2026 a Roma): contano le ore vere, 24 ore = 1 giorno
    expect(elapsedBetween('2026-10-24T12:00:00.000Z', '2026-10-25T12:00:00.000Z')).toEqual({ hours: '24.0', days: '1.0' });
    expect(elapsedBetween('2026-11-01T11:00:00.000Z', '2026-11-01T10:00:00.000Z').hours).toBe('-1.0');
    expect(elapsedMs('2026-11-01T10:00:00.000Z', '2026-11-01T11:00:00.000Z')).toBe(HOUR);
    expect(() => elapsedBetween('ieri', '2026-11-01T10:00:00.000Z')).toThrow(OutcomeRuleError);
  });

  const base = {
    leadArrivedAt: '2026-11-01T08:00:00.000Z',
    opportunityCreatedAt: '2026-11-02T08:00:00.000Z',
    firstQualificationAt: '2026-11-01T20:00:00.000Z',
    firstSentAt: '2026-11-05T08:00:00.000Z',
    closed: true,
    closedAt: '2026-11-10T08:00:00.000Z',
  };

  it('percorso completo: tre tempi', () => {
    expect(outcomeDurations(base)).toEqual({
      qualification: { value: { hours: '12.0', days: '0.5' }, reason: null },
      toFirstSend: { value: { hours: '96.0', days: '4.0' }, reason: null, from: 'lead' },
      sendToClose: { value: { hours: '120.0', days: '5.0' }, reason: null },
    });
  });

  it('estremi mancanti: il motivo, mai uno zero', () => {
    const noLead = outcomeDurations({ ...base, leadArrivedAt: null, firstQualificationAt: null });
    expect(noLead.qualification).toEqual({ value: null, reason: 'NO_LEAD' });
    // senza lead l'arrivo è la creazione della trattativa
    expect(noLead.toFirstSend).toEqual({ value: { hours: '72.0', days: '3.0' }, reason: null, from: 'opportunity' });
    expect(outcomeDurations({ ...base, firstQualificationAt: null }).qualification.reason).toBe('NOT_QUALIFIED');
    const notSent = outcomeDurations({ ...base, firstSentAt: null });
    expect(notSent.toFirstSend.reason).toBe('NOT_SENT');
    expect(notSent.sendToClose.reason).toBe('NOT_SENT');
    expect(outcomeDurations({ ...base, closed: false, closedAt: null }).sendToClose.reason).toBe('NOT_CLOSED');
    expect(outcomeDurations({ ...base, closedAt: null }).sendToClose).toEqual({ value: null, reason: 'CLOSED_AT_MISSING' });
  });
});

describe('costi degli agenti', () => {
  it('somme esatte a quattro decimali, nessuna virgola mobile', () => {
    expect(sumEur(['0.1', '0.2'])).toBe('0.3000');
    expect(sumEur([])).toBe('0.0000');
    expect(sumEur(['0.0001', '1234.5678'])).toBe('1234.5679');
    const totals = agentCostTotals([
      { taskKey: 'cto.offer_estimate', reports: 2, calls: 3, chargedEur: '0.12', reservedEur: '0', interruptedCalls: 1, interruptedEur: '0.05' },
      { taskKey: 'cmo.lead_qualification', reports: 1, calls: 1, chargedEur: '0.0450', reservedEur: '0.30', interruptedCalls: 0, interruptedEur: '0' },
    ]);
    expect(totals.rows[0]?.chargedEur).toBe('0.1200');
    expect(totals.rows[0]?.interruptedEur).toBe('0.0500');
    // le chiamate interrotte (puntata 106) sono già dentro l'addebitato: si contano a parte, mai sommate di nuovo
    expect(totals.total).toEqual({ reports: 3, calls: 4, chargedEur: '0.1650', reservedEur: '0.3000', interruptedCalls: 1, interruptedEur: '0.0500' });
  });
});

const closed = (fields: Partial<ClosedOutcomeInput> = {}): ClosedOutcomeInput => ({
  stage: 'won',
  chargedEur: '0.1000',
  reservedEur: '0.0000',
  qualificationMs: null,
  interventions: 2,
  marginMinPercent: null,
  marginMaxPercent: null,
  ...fields,
});

describe('indicatori', () => {
  it('soglia proposta di 3 casi', () => expect(OUTCOME_MIN_SAMPLE).toBe(3));

  it('sotto la soglia: tutto null con INSUFFICIENT_DATA e il numero dei casi', () => {
    const result = outcomeIndicators([closed(), closed({ stage: 'lost' })]);
    expect(result.won).toBe(1);
    expect(result.lost).toBe(1);
    for (const indicator of [result.conversion, result.costPerWon, result.interventions]) {
      expect(indicator).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', sample: 2 });
    }
    expect(result.qualificationTime).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', sample: 0, days: null });
    expect(result.wonMarginMin).toEqual({ value: null, reason: 'INSUFFICIENT_DATA', sample: 0 });
    // le somme si danno comunque: non sono medie
    expect(result.costPerWon.chargedEur).toBe('0.2000');
    expect(outcomeIndicators([]).conversion).toEqual({ value: null, reason: 'INSUFFICIENT_DATA', sample: 0 });
  });

  it('conversione, costo per offerta accettata, interventi medi', () => {
    const result = outcomeIndicators([
      closed({ chargedEur: '1.0000', reservedEur: '0.30', interventions: 3 }),
      closed({ chargedEur: '0.5000', interventions: 4 }),
      closed({ stage: 'lost', chargedEur: '0.2500', interventions: 1 }),
    ]);
    expect(result.conversion).toEqual({ value: '66.7', reason: null, sample: 3 });
    // (1 + 0,5 + 0,25) ÷ 2 vinte = 0,875
    expect(result.costPerWon).toEqual({
      value: '0.8750',
      reason: null,
      sample: 3,
      chargedEur: '1.7500',
      reservedEur: '0.3000',
      reservedPerWon: '0.1500',
    });
    // 8 ÷ 3 = 2,666… ⇒ 2,7
    expect(result.interventions).toEqual({ value: '2.7', reason: null, sample: 3 });
  });

  it('nessuna vinta: costo per offerta accettata con NON_POSITIVE_BASE; conversione a zero', () => {
    const result = outcomeIndicators([closed({ stage: 'lost' }), closed({ stage: 'lost' }), closed({ stage: 'lost' })]);
    expect(result.conversion.value).toBe('0.0');
    expect(result.costPerWon).toMatchObject({ value: null, reason: 'NON_POSITIVE_BASE', chargedEur: '0.3000' });
  });

  it('tempo medio di qualificazione solo sulle qualificate', () => {
    const result = outcomeIndicators([
      closed({ qualificationMs: 10 * HOUR }),
      closed({ qualificationMs: 20 * HOUR }),
      closed({ qualificationMs: 31 * HOUR }),
      closed({ qualificationMs: null }),
    ]);
    // 61 ÷ 3 = 20,333 ore ⇒ 20,3; in giorni 0,847 ⇒ 0,8
    expect(result.qualificationTime).toEqual({ value: '20.3', reason: null, sample: 3, days: '0.8' });
  });

  it('margine previsto medio delle sole vinte con il margine calcolato, media semplice delle percentuali', () => {
    const result = outcomeIndicators([
      closed({ marginMinPercent: '10.0', marginMaxPercent: '30.0' }),
      closed({ marginMinPercent: '-620.0', marginMaxPercent: '-500.5' }),
      closed({ marginMinPercent: '20.5', marginMaxPercent: '40.0' }),
      closed({ marginMinPercent: null, marginMaxPercent: null }),
      closed({ stage: 'lost', marginMinPercent: '90.0', marginMaxPercent: '95.0' }),
    ]);
    // (10 − 620 + 20,5) ÷ 3 = −196,5; (30 − 500,5 + 40) ÷ 3 = −143,5
    expect(result.wonMarginMin).toEqual({ value: '-196.5', reason: null, sample: 3 });
    expect(result.wonMarginMax).toEqual({ value: '-143.5', reason: null, sample: 3 });
  });

  it('percentuali: forma con una cifra decimale', () => {
    expect(parsePercentTenths('12.3')).toBe(123n);
    expect(parsePercentTenths('-0.5')).toBe(-5n);
    expect(parsePercentTenths('7')).toBe(70n);
    expect(() => parsePercentTenths('12.34')).toThrow(OutcomeRuleError);
  });
});
