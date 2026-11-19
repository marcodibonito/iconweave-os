import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { internalCostSpec, percentInput } from './internal-cost-forms';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe('modulo del costo giornaliero interno', () => {
  it('importo in formato italiano e soglia con la virgola ⇒ forma dell’API', () => {
    const prepared = prepare(internalCostSpec, form({ expectedVersion: '2', dailyCost: '1.350,50', marginThresholdPercent: '12,5 %', reason: 'Revisione annuale' }));
    expect(prepared).toEqual({
      ok: true,
      input: { expectedVersion: 2, dailyCost: '1350.50', currency: 'EUR', marginThresholdPercent: '12.5', reason: 'Revisione annuale' },
    });
    expect(percentInput('25%')).toBe('25');
  });

  it('campi vuoti o malformati ⇒ errori accanto al campo', () => {
    const prepared = prepare(internalCostSpec, form({ expectedVersion: '0', dailyCost: '', marginThresholdPercent: 'tanto', reason: '' }));
    expect(prepared.ok).toBe(false);
    if (prepared.ok) return;
    expect(Object.keys(prepared.state.fieldErrors).sort()).toEqual(['dailyCost', 'marginThresholdPercent', 'reason']);
  });
});
