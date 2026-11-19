import { MARGIN_REASON_CODE_VALUES, type OpportunityMarginVersion } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  internalCostConfirmText,
  MARGIN_REASON_TEXT,
  marginPercentText,
  marginRangeText,
  marginState,
  moneyText,
  sendMarginWarning,
  thresholdText,
} from './margin-labels';

const row: OpportunityMarginVersion = {
  proposalId: 'p1',
  version: 2,
  status: 'draft',
  total: '9000.00',
  currency: 'EUR',
  marginMin: '2800.00',
  marginMax: '5000.00',
  marginMinPercent: { value: '31.1', reason: null },
  marginMaxPercent: { value: '55.6', reason: null },
  belowThreshold: true,
  reason: null,
};

describe('etichette del margine', () => {
  it('ogni motivo ha le sue parole; il costo non dichiarato rimanda alla pagina', () => {
    expect(Object.keys(MARGIN_REASON_TEXT).sort()).toEqual([...MARGIN_REASON_CODE_VALUES].sort());
    expect(MARGIN_REASON_TEXT.COST_NOT_SET.href).toBe('/amministrazione/costo-interno');
  });

  it('importi e percentuali come arrivano, anche negativi', () => {
    expect(moneyText('-1200.50')).toMatch(/^−1\.200,50\s€$/);
    expect(marginPercentText({ value: '-12.3', reason: null })).toBe('−12,3%');
    expect(marginPercentText({ value: null, reason: 'NON_POSITIVE_BASE' })).toBe('non calcolabile');
    expect(thresholdText('25.00')).toBe('25%');
    expect(thresholdText('12.50')).toBe('12,5%');
    expect(marginRangeText({ ...row })).toMatch(/^da 2\.800,00\s€ a 5\.000,00\s€$/);
    expect(marginRangeText({ ...row, marginMin: null, marginMax: null, reason: 'COST_NOT_SET' })).toBe('Costo giornaliero non dichiarato');
  });

  it('stato: sotto, sopra, in perdita, non calcolato', () => {
    expect(marginState(row).label).toBe('Sotto la soglia');
    expect(marginState({ ...row, belowThreshold: false }).tone).toBe('success');
    expect(marginState({ ...row, marginMin: '-10.00' }).label).toBe('In perdita nel caso peggiore');
    expect(marginState({ ...row, belowThreshold: null, reason: 'NO_AMOUNT' }).label).toBe('Versione senza totale');
  });

  it('conferma del costo: primo, aumento, riduzione, invariato, illeggibile (centesimi esatti)', () => {
    expect(internalCostConfirmText(null, { dailyCost: '350', marginThresholdPercent: '25' }).kind).toBe('first');
    const current = { dailyCost: '350.00', marginThresholdPercent: '25.00' };
    expect(internalCostConfirmText(current, { dailyCost: '350.01', marginThresholdPercent: '25' }).kind).toBe('increase');
    expect(internalCostConfirmText(current, { dailyCost: '349.99', marginThresholdPercent: '25' }).kind).toBe('decrease');
    expect(internalCostConfirmText(current, { dailyCost: '350', marginThresholdPercent: '30' }).kind).toBe('unchanged');
    expect(internalCostConfirmText(current, { dailyCost: 'abc', marginThresholdPercent: '30' }).kind).toBeNull();
  });

  it('avviso dell’invio: sotto la soglia, in perdita, non calcolato; niente sopra la soglia', () => {
    const margin = { opportunityId: 'o1', versions: [row] };
    expect(sendMarginWarning(margin, 'p1', '40.00')).toMatchObject({ tone: 'info', text: expect.stringContaining('31,1%, sotto la soglia del 40%') });
    expect(sendMarginWarning({ ...margin, versions: [{ ...row, marginMin: '-5.00' }] }, 'p1', '40.00')?.tone).toBe('error');
    expect(sendMarginWarning({ ...margin, versions: [{ ...row, belowThreshold: null, reason: 'COST_NOT_SET' }] }, 'p1', null)).toMatchObject({
      href: '/amministrazione/costo-interno',
    });
    expect(sendMarginWarning({ ...margin, versions: [{ ...row, belowThreshold: false }] }, 'p1', '40.00')).toBeNull();
    expect(sendMarginWarning(margin, 'altra', '40.00')).toBeNull();
  });
});
