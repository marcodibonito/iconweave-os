import { describe, expect, it } from 'vitest';
import { hourlyCostInput, manualBaselineSpec, minutesInput, verdictSpec } from './agent-cost-forms';
import { prepare } from './crm-forms';

// Moduli del giudizio e del riferimento manuale: lettura del modulo e controllo con gli schemi dei contratti.

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('giudizio', () => {
  it('esito, nota facoltativa e versione letta dalla pagina', () => {
    const ok = prepare(verdictSpec, form({ verdict: 'rework', note: ' Rifare ', expectedVersion: '2' }));
    expect(ok.ok && ok.input).toEqual({ verdict: 'rework', note: ' Rifare ', expectedVersion: 2 });
    const missing = prepare(verdictSpec, form({ verdict: '', expectedVersion: '0' }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(Object.keys(missing.state.fieldErrors)).toContain('verdict');
    const badVersion = prepare(verdictSpec, form({ verdict: 'accepted', expectedVersion: 'x' }));
    expect(badVersion.ok).toBe(false);
  });
});

describe('riferimento manuale', () => {
  it('minuti interi, costo orario facoltativo in formato italiano, campione e motivo obbligatori', () => {
    expect(minutesInput(' 45 ')).toBe(45);
    expect(minutesInput('4,5')).toBe('4,5');
    expect(hourlyCostInput('')).toBeNull();
    expect(hourlyCostInput('40,50')).toBe('40.50');
    const ok = prepare(manualBaselineSpec, form({ expectedVersion: '0', minutesPerResult: '45', hourlyCost: '40,00', sample: 'Cinque', reason: 'Prima' }));
    expect(ok.ok && ok.input).toEqual({ expectedVersion: 0, minutesPerResult: 45, hourlyCost: '40.00', currency: 'EUR', sample: 'Cinque', reason: 'Prima' });
    const noHourly = prepare(manualBaselineSpec, form({ expectedVersion: '1', minutesPerResult: '45', hourlyCost: '', sample: 'Cinque', reason: 'Prima' }));
    expect(noHourly.ok && noHourly.input.hourlyCost).toBeNull();
    const bad = prepare(manualBaselineSpec, form({ expectedVersion: '0', minutesPerResult: 'tanti', hourlyCost: '', sample: '', reason: '' }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.state.fieldErrors).sort()).toEqual(['minutesPerResult', 'reason', 'sample']);
  });
});
