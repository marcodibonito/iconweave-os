import { MARGIN_REASON_CODE_VALUES, type OfferEstimateChecks, type OfferEstimateReportOutput } from '@iconweave/contracts';
import { MARGIN_REASON_CODES } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { pickEstimate } from './opportunity-margin.service.js';

// Scelta della stima usata per il margine e copia dei codici dei motivi tra core e contratti.

const output: OfferEstimateReportOutput = {
  solution: 'Portale.',
  phases: [{ name: 'Sviluppo', daysMin: 5, daysMax: 8, notes: null }],
  dependencies: [],
  risks: [],
  assumptions: [],
  confidence: 'alta',
};
const passed: OfferEstimateChecks = { results: [], graveErrors: [], warnings: [], passed: true };
const failed: OfferEstimateChecks = { results: [], graveErrors: ['AMOUNT_CLAIM'], warnings: [], passed: false };
const row = (reportId: string, checks: OfferEstimateChecks | null, out: OfferEstimateReportOutput | null = output) => ({
  reportId,
  finishedAt: '2026-11-19T10:00:00.000Z',
  output: out,
  checks,
});

describe('margine della trattativa', () => {
  it('i codici dei motivi dei contratti sono gli stessi di core, nello stesso ordine', () => {
    expect([...MARGIN_REASON_CODE_VALUES]).toEqual([...MARGIN_REASON_CODES]);
  });

  it('nessuna stima ⇒ missing; tutte con errori o fuori forma ⇒ has_errors', () => {
    expect(pickEstimate([])).toEqual({ status: 'missing' });
    expect(pickEstimate([row('a', failed), row('b', passed, null), row('c', null)])).toEqual({ status: 'has_errors' });
  });

  it('la più recente pulita; se una più recente ha errori gravi lo segnala', () => {
    const latest = pickEstimate([row('a', passed), row('b', passed)]);
    expect(latest).toMatchObject({ status: 'ok', used: { reportId: 'a' }, newerWithErrors: false });
    const older = pickEstimate([row('a', failed), row('b', passed)]);
    expect(older).toMatchObject({ status: 'ok', used: { reportId: 'b' }, newerWithErrors: true });
  });
});
