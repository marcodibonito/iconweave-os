import { describe, expect, it } from 'vitest';
import { comparisonOutcomeOf } from './runner.js';

// Esito della porta dei modelli ⇒ esito della riga del confronto: nessun nuovo tentativo, codici conservati.

describe('esito della riga', () => {
  it('risposta strutturata ⇒ completed con la risposta; risposta non oggetto ⇒ failed OUTPUT_INVALID', () => {
    const base = { callId: 'c', text: '{}', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, estimatedCost: '0', currency: 'USD' as const, reservedEur: '0', costEur: '0' };
    expect(comparisonOutcomeOf({ status: 'completed', parsed: { label: 'spam' }, ...base })).toEqual({ status: 'completed', output: { label: 'spam' } });
    expect(comparisonOutcomeOf({ status: 'completed', parsed: null, ...base })).toEqual({ status: 'failed', outcomeCode: 'OUTPUT_INVALID' });
    expect(comparisonOutcomeOf({ status: 'completed', parsed: [1], ...base })).toEqual({ status: 'failed', outcomeCode: 'OUTPUT_INVALID' });
  });

  it('rifiuto, errore, negazione e tetto del confronto con il loro codice', () => {
    expect(comparisonOutcomeOf({ status: 'refused', callId: 'c', category: 'policy', reservedEur: '0', costEur: '0' })).toEqual({ status: 'refused', outcomeCode: 'MODEL_REFUSED' });
    expect(comparisonOutcomeOf({ status: 'failed', callId: 'c', code: 'TIMEOUT', reservedEur: '0', costEur: '0' })).toEqual({ status: 'failed', outcomeCode: 'TIMEOUT' });
    expect(comparisonOutcomeOf({ status: 'denied', callId: 'c', code: 'EMERGENCY_STOP' })).toEqual({ status: 'denied', outcomeCode: 'EMERGENCY_STOP' });
    expect(comparisonOutcomeOf({ status: 'skipped', code: 'COMPARISON_CAP_REACHED', reservedEur: '0.10' })).toEqual({ status: 'skipped', outcomeCode: 'COMPARISON_CAP_REACHED' });
  });
});
