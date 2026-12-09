import { MODEL_CALL_ATTRIBUTION_KINDS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { CALL_FILTERS } from './model-forms';
import { CALL_ATTRIBUTION_FILTER_TEXT, CALL_ATTRIBUTION_NONE_TEXT, callAttributionView } from './model-call-attribution-labels';

// A chi appartiene una chiamata (puntata 76): rimandi al rapporto e al confronto, «Nessuno» senza rimando, filtro con la
// regola comune degli elenchi (`?attribuzione=` ⇒ `attribution`).

const ID = '00000000-0000-4000-8000-000000000001';

describe('attribuzione delle chiamate', () => {
  it('rapporto: rimando al rapporto, compito nell’etichetta se noto', () => {
    expect(callAttributionView({ kind: 'report', reportId: ID, taskKey: 'cto.system_report' }, 'Rapporto tecnico')).toMatchObject({
      label: 'Rapporto · Rapporto tecnico',
      href: `/rapporti/${ID}`,
    });
    expect(callAttributionView({ kind: 'report', reportId: ID, taskKey: 'cto.system_report' }).label).toBe('Rapporto');
  });

  it('confronto: rimando al confronto (non alla riga)', () => {
    const view = callAttributionView({ kind: 'comparison', comparisonId: ID, itemId: '00000000-0000-4000-8000-000000000002' });
    expect(view).toMatchObject({ label: 'Confronto tra modelli', href: `/impostazioni/modelli/confronto/${ID}` });
  });

  it('nessuno: senza rimando, con la spiegazione', () => {
    expect(callAttributionView({ kind: 'none' })).toEqual({ kind: 'none', label: 'Nessuno', href: null, text: CALL_ATTRIBUTION_NONE_TEXT });
    expect(CALL_ATTRIBUTION_NONE_TEXT).toContain('9/12/2026');
  });

  it('filtro: ogni valore ha le parole; parametro comune degli elenchi', () => {
    expect(Object.keys(CALL_ATTRIBUTION_FILTER_TEXT).sort()).toEqual([...MODEL_CALL_ATTRIBUTION_KINDS].sort());
    expect(CALL_FILTERS.find((item) => item.param === 'attribuzione')).toEqual({ param: 'attribuzione', apiParam: 'attribution', values: MODEL_CALL_ATTRIBUTION_KINDS });
  });
});
