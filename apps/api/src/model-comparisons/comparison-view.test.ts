import type { ModelCatalogEntryRow } from '@iconweave/database';
import { describe, expect, it } from 'vitest';
import { addEur4, entryBlockers, entryMaxCost, runRequests } from './comparison-view.js';

// Regole pure dell'anteprima del confronto: costo massimo di una voce (somma delle chiamate, ognuna al centesimo per
// eccesso), blocchi per voce, somma degli importi a quattro decimali.

const row = (over: Partial<ModelCatalogEntryRow> = {}): ModelCatalogEntryRow =>
  ({
    id: '00000000-0000-4000-8000-000000000001',
    key: 'uno',
    label: 'Uno',
    route: 'anthropic_api',
    modelId: 'claude-uno',
    routeConfig: {},
    active: true,
    inputPricePerMtok: '3',
    outputPricePerMtok: '15',
    priceCurrency: 'EUR',
    capabilities: { structured_output: true, max_context_tokens: 200000 },
    ...over,
  }) as ModelCatalogEntryRow;
const ready = { route: 'yes', endpoint: null, reauthorizationRequired: false } as const;

describe('costo massimo', () => {
  it('una chiamata per caso e ingresso, somma al centesimo per eccesso, la più cara a parte', () => {
    const runs = runRequests(['mail_triage', 'lead_qualification']);
    expect(runs).toHaveLength(4);
    const cost = entryMaxCost(row(), runs, 920_000n);
    expect(cost.code).toBeNull();
    expect(cost.totalEur).not.toBeNull();
    expect((cost.totalEur as bigint) % 100n).toBe(0n);
    expect(cost.maxCallEur as bigint).toBeLessThanOrEqual(cost.totalEur as bigint);
  });

  it('voce a prezzo zero: costo zero', () => {
    expect(entryMaxCost(row({ inputPricePerMtok: '0', outputPricePerMtok: '0' }), runRequests(['mail_triage']), 920_000n).totalEur).toBe(0n);
  });
});

describe('blocchi per voce', () => {
  it('nessuno con la strada pronta', () => {
    expect(entryBlockers({ row: row(), connection: ready, cost: null, perCallLimitEur: null })).toEqual([]);
  });

  it('voce inattiva, strada non dichiarata o da riautorizzare, chiamata oltre il tetto per chiamata', () => {
    expect(entryBlockers({ row: row({ active: false }), connection: ready, cost: null, perCallLimitEur: null })).toEqual(['MODEL_INACTIVE']);
    expect(entryBlockers({ row: row(), connection: { ...ready, route: 'unknown' }, cost: null, perCallLimitEur: null })).toEqual([
      'PROVIDER_NOT_CONFIGURED',
    ]);
    expect(entryBlockers({ row: row(), connection: { ...ready, reauthorizationRequired: true }, cost: null, perCallLimitEur: null })).toEqual([
      'REAUTHORIZATION_REQUIRED',
    ]);
    const cost = { calls: 2, totalEur: 400n, maxCallEur: 300n, code: null };
    expect(entryBlockers({ row: row(), connection: ready, cost, perCallLimitEur: 200n })).toEqual(['BUDGET_CALL_EXCEEDED']);
    expect(entryBlockers({ row: row(), connection: ready, cost, perCallLimitEur: 300n })).toEqual([]);
  });
});

describe('importi', () => {
  it('somma a quattro decimali', () => {
    expect(addEur4('0.1200', '1.0005')).toBe('1.1205');
    expect(addEur4('0', '0')).toBe('0.0000');
  });
});
