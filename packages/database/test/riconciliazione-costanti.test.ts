import * as contracts from '@iconweave/contracts';
import * as core from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// Le costanti della riconciliazione in `@iconweave/contracts` sono copie di quelle di core (i contratti non dipendono
// da core): questa prova le confronta. Sta qui perché il pacchetto del database dipende da entrambi.

describe('costanti della riconciliazione: contratti = core', () => {
  it('tetti e soglie', () => {
    expect(contracts.PAYMENT_MATCH_MAX_DAYS).toBe(core.PAYMENT_MATCH_MAX_DAYS);
    expect(contracts.PAYMENT_MATCH_AMBIGUITY_MARGIN).toBe(core.PAYMENT_MATCH_AMBIGUITY_MARGIN);
    expect(contracts.PAYMENT_MATCH_MAX_COMBINATION_SIZE).toBe(core.PAYMENT_MATCH_MAX_COMBINATION_SIZE);
    expect(contracts.PAYMENT_MATCH_NEAR_DAYS).toBe(core.PAYMENT_MATCH_NEAR_DAYS);
  });

  it('motivi e situazioni', () => {
    expect([...contracts.PAYMENT_MATCH_INVALID_REASONS]).toEqual([...core.PAYMENT_MATCH_INVALID_REASONS]);
    expect([...contracts.PAYMENT_MATCH_SCORE_REASONS]).toEqual([...core.PAYMENT_MATCH_SCORE_REASONS]);
    expect([...contracts.PAYMENT_MATCH_CONFIDENCES]).toEqual([...core.PAYMENT_MATCH_CONFIDENCES]);
    expect([...contracts.PAYMENT_MATCH_CONFIDENCE_REASONS]).toEqual([...core.PAYMENT_MATCH_CONFIDENCE_REASONS]);
    expect([...contracts.PAYMENT_MATCH_EXCLUSION_REASONS]).toEqual([...core.PAYMENT_MATCH_EXCLUSION_REASONS]);
    expect([...contracts.INSTALLMENT_NOT_OPEN_REASONS]).toEqual([...core.INSTALLMENT_NOT_OPEN_REASONS]);
    expect([...contracts.INSTALLMENT_CLOSED_REASONS]).toEqual([...core.INSTALLMENT_CLOSED_REASONS]);
    expect([...contracts.INSTALLMENT_MATCH_SITUATIONS]).toEqual([...core.INSTALLMENT_MATCH_SITUATIONS]);
    expect([...contracts.MOVEMENT_MATCH_SITUATIONS]).toEqual([...core.MOVEMENT_MATCH_SITUATIONS]);
  });
});
