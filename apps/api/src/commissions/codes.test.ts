import * as contracts from '@iconweave/contracts';
import * as core from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// I codici delle anomalie e delle segnalazioni esistono in due copie: nelle regole (`@iconweave/core`) e negli schemi
// condivisi con l'interfaccia (`@iconweave/contracts`), che non dipendono dalle regole. Devono coincidere.
describe('codici delle provvigioni', () => {
  it('anomalie e segnalazioni coincidono tra regole e schemi', () => {
    expect([...contracts.COMMISSION_ANOMALY_CODES]).toEqual([...core.COMMISSION_ANOMALY_CODES]);
    expect([...contracts.COMMISSION_NOTICE_CODES]).toEqual([...core.COMMISSION_NOTICE_CODES]);
  });
});
